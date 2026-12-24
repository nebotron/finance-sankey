import type { Account, AppState, Category, ColumnMapping, ImportRecord, Rule, Transaction } from '../types';
import { dropRemovedImports, normalizeState } from './storage';
import { normalizeRule } from './categorize';

/**
 * Backup files are JSON with a small envelope around the app state:
 *
 *   { app: 'finance-sankey', format: 1, exportedAt, contents: 'all' | 'transactions' | 'rules', partial?, data: { …AppState fields } }
 *
 * `contents: 'rules'` files carry only categories and rules (for sharing a rule setup
 * or copying it to another browser without moving transactions), and
 * `contents: 'transactions'` files carry everything but those. `partial: true` marks
 * a file that holds only some of the accounts. Files saved by
 * earlier versions, which were the bare AppState, are still accepted.
 */
export const BACKUP_APP = 'finance-sankey';
export const BACKUP_FORMAT = 1;

export type BackupContents = 'all' | 'transactions' | 'rules';

export interface BackupFile {
  app: typeof BACKUP_APP;
  format: typeof BACKUP_FORMAT;
  exportedAt: string;
  contents: BackupContents;
  /** Set when only some of the accounts were exported. */
  partial?: true;
  data: Partial<AppState>;
}

export interface ParsedBackup {
  contents: BackupContents;
  /** True when the file holds only the accounts picked at export time. */
  partial: boolean;
  /** ISO timestamp from the file, or null for files from earlier versions. */
  exportedAt: string | null;
  /** AppState version the data was saved with (1 = before nested categories, 2 = before kinds were dropped). */
  dataVersion: number;
  accounts: Account[];
  transactions: Transaction[];
  imports: ImportRecord[];
  categories: Category[];
  rules: Rule[];
  mappings: Record<string, ColumnMapping>;
  /** Entries that were malformed and left out, by section. */
  invalid: Partial<Record<'accounts' | 'transactions' | 'imports' | 'categories' | 'rules' | 'mappings', number>>;
}

export type RestoreMode = 'merge' | 'replace';

export interface MergeSummary {
  accounts: number;
  transactions: number;
  imports: number;
  categories: number;
  rules: number;
}

export function createBackup(state: AppState, contents: BackupContents = 'all', now = new Date()): BackupFile {
  const { categories, rules, ...rest } = state;
  const data: Partial<AppState> =
    contents === 'all' ? { ...state } : contents === 'rules' ? { version: state.version, categories, rules } : rest;
  return { app: BACKUP_APP, format: BACKUP_FORMAT, exportedAt: now.toISOString(), contents, data };
}

export interface ExportChoice {
  /** Accounts to include, with their transactions and import history. */
  accountIds: ReadonlySet<string>;
  /** Whether to include categories and rules. They aren't tied to an account, so it's all or none. */
  rules: boolean;
}

/** Backs up only what was chosen. CSV column layouts come along with any account. */
export function createExport(state: AppState, { accountIds, rules }: ExportChoice, now = new Date()): BackupFile {
  const accounts = state.accounts.filter((a) => accountIds.has(a.id));
  if (!accounts.length && rules) return createBackup(state, 'rules', now);
  const partial = accounts.length < state.accounts.length;
  const subset: AppState = partial
    ? {
        ...state,
        accounts,
        transactions: state.transactions.filter((t) => accountIds.has(t.accountId)),
        imports: state.imports.filter((r) => accountIds.has(r.accountId)),
      }
    : state;
  const file = createBackup(subset, rules ? 'all' : 'transactions', now);
  return partial ? { ...file, partial: true } : file;
}

export function backupFileName({ contents, partial }: Pick<BackupFile, 'contents' | 'partial'>, now = new Date()): string {
  const day = now.toISOString().slice(0, 10);
  const kind = contents === 'rules' ? 'rules' : partial ? 'accounts' : contents === 'transactions' ? 'transactions' : 'backup';
  return `finance-sankey-${kind}-${day}.json`;
}

// ---------- validation ----------

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === 'string';
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isDate = (v: unknown): v is string => isStr(v) && /^\d{4}-\d{2}-\d{2}$/.test(v);

function isAccount(v: unknown): v is Account {
  return isObj(v) && isStr(v.id) && isStr(v.name);
}
function isTransaction(v: unknown): v is Transaction {
  return (
    isObj(v) &&
    isStr(v.id) &&
    isStr(v.accountId) &&
    isDate(v.date) &&
    isStr(v.description) &&
    isNum(v.amount) &&
    (v.importId === undefined || isStr(v.importId)) &&
    (v.override === undefined || isStr(v.override)) &&
    (v.note === undefined || isStr(v.note))
  );
}
function isCategory(v: unknown): v is Category {
  return (
    isObj(v) &&
    isStr(v.id) &&
    isStr(v.name) &&
    // Backups from before version 3 also carry a kind (income/expense/transfer).
    (v.kind === undefined || v.kind === 'income' || v.kind === 'expense' || v.kind === 'transfer') &&
    (v.parentId === undefined || isStr(v.parentId))
  );
}
function isRule(v: unknown): v is Rule {
  return (
    isObj(v) &&
    isStr(v.id) &&
    isStr(v.pattern) &&
    isStr(v.categoryId)
  );
}
function isImport(v: unknown): v is ImportRecord {
  return isObj(v) && isStr(v.id) && isStr(v.at) && isStr(v.fileName) && isStr(v.accountId) && isNum(v.added);
}
function isMapping(v: unknown): v is ColumnMapping {
  return (
    isObj(v) &&
    isNum(v.headerRow) &&
    isNum(v.date) &&
    Array.isArray(v.description) &&
    v.description.every(isNum) &&
    isNum(v.amount) &&
    isNum(v.debit) &&
    isNum(v.credit) &&
    typeof v.invert === 'boolean'
  );
}

function pick<T>(raw: unknown, ok: (v: unknown) => v is T, invalid: ParsedBackup['invalid'], key: keyof ParsedBackup['invalid']): T[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) throw new Error(`"${key}" should be a list.`);
  const good = raw.filter(ok);
  // Later duplicates of an id are dropped as well.
  const seen = new Set<string>();
  const unique = good.filter((x) => {
    const id = (x as { id: string }).id;
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
  if (raw.length !== unique.length) invalid[key] = raw.length - unique.length;
  return unique;
}

/**
 * Parses and validates a backup file's text. Throws with a readable message if the
 * file isn't a Finance Sankey backup at all; malformed individual entries are
 * dropped and counted in `invalid`.
 */
export function parseBackup(text: string): ParsedBackup {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error('The file is not valid JSON.');
  }
  if (!isObj(json)) throw new Error('Not a Finance Sankey backup file.');

  let data: Record<string, unknown>;
  let contents: BackupContents = 'all';
  let partial = false;
  let exportedAt: string | null = null;
  if (json.app === BACKUP_APP) {
    if (!isNum(json.format) || json.format > BACKUP_FORMAT) {
      throw new Error('This backup was made by a newer version of Finance Sankey. Reload the page to update, then try again.');
    }
    if (!isObj(json.data)) throw new Error('The backup file has no data.');
    data = json.data;
    contents = json.contents === 'rules' || json.contents === 'transactions' ? json.contents : 'all';
    partial = contents !== 'rules' && json.partial === true;
    exportedAt = isStr(json.exportedAt) ? json.exportedAt : null;
  } else if (Array.isArray(json.transactions)) {
    // Bare AppState saved by earlier versions.
    data = json;
  } else {
    throw new Error('Not a Finance Sankey backup file.');
  }

  const dataVersion = isNum(data.version) ? data.version : 1;
  const invalid: ParsedBackup['invalid'] = {};
  let categories = pick(data.categories, isCategory, invalid, 'categories');
  // Older backups get the same migration (an "Expenses" group, kinds replaced by the "Excluded" parent) as loading old data does.
  if (dataVersion < 3 && categories.length) categories = normalizeState({ version: dataVersion, categories }).categories;
  const rules = pick(data.rules, isRule, invalid, 'rules').map(normalizeRule);
  if (contents === 'rules') {
    if (!categories.length && !rules.length) throw new Error('The backup file contains no rules or categories.');
    return { contents, partial, exportedAt, dataVersion, accounts: [], transactions: [], imports: [], categories, rules, mappings: {}, invalid };
  }

  const accounts = pick(data.accounts, isAccount, invalid, 'accounts').map(({ id, name }) => ({ id, name }));
  const transactions = pick(data.transactions, isTransaction, invalid, 'transactions');
  const imports = dropRemovedImports(pick(data.imports, isImport, invalid, 'imports'));
  const mappings: Record<string, ColumnMapping> = {};
  if (isObj(data.mappings)) {
    let bad = 0;
    for (const [k, v] of Object.entries(data.mappings)) {
      if (isMapping(v)) mappings[k] = v;
      else bad++;
    }
    if (bad) invalid.mappings = bad;
  }
  return { contents, partial, exportedAt, dataVersion, accounts, transactions, imports, categories, rules, mappings, invalid };
}

// ---------- restoring ----------

const ruleKey = (r: Rule) => `${r.pattern.trim().toLowerCase()}|${r.categoryId}`;

/**
 * Applies a parsed backup to the current state.
 *
 * - `replace`: the sections the backup contains replace the current ones. A rules-only
 *   backup replaces categories and rules and keeps accounts and transactions; a
 *   transactions-only backup does the opposite.
 * - `merge`: adds what's missing. Accounts, transactions and imports are matched by id;
 *   categories by id or, failing that, by the same name; rules by pattern
 *   and category. New rules go after the existing ones, so current
 *   rules keep priority (first match wins).
 */
export function restoreBackup(current: AppState, backup: ParsedBackup, mode: RestoreMode): { state: AppState; added: MergeSummary } {
  if (mode === 'replace') {
    const base: AppState =
      backup.contents === 'rules'
        ? { ...current, categories: backup.categories, rules: backup.rules }
        : {
            version: 3,
            accounts: backup.accounts,
            transactions: backup.transactions,
            imports: backup.imports,
            categories: backup.contents === 'transactions' ? current.categories : backup.categories,
            rules: backup.contents === 'transactions' ? current.rules : backup.rules,
            mappings: backup.mappings,
          };
    if (backup.contents === 'transactions') {
      // Categories set by hand may not exist here, since the file doesn't carry them.
      const known = new Set(current.categories.map((c) => c.id));
      base.transactions = base.transactions.map(({ override, ...t }) => (override && known.has(override) ? { ...t, override } : t));
    }
    // Rules-only replace may drop categories that no longer exist; normalizeState restores
    // the built-in fallbacks and fills defaults if the backup had no categories.
    const state = normalizeState(base);
    return {
      state,
      added: {
        accounts: state.accounts.length,
        transactions: state.transactions.length,
        imports: state.imports.length,
        categories: state.categories.length,
        rules: state.rules.length,
      },
    };
  }

  // Categories: map incoming ids onto existing ones where possible.
  const catIds = new Set(current.categories.map((c) => c.id));
  const byName = new Map(current.categories.map((c) => [c.name.trim().toLowerCase(), c.id]));
  const catMap = new Map<string, string>();
  const newCats: Category[] = [];
  for (const c of backup.categories) {
    if (catIds.has(c.id)) {
      catMap.set(c.id, c.id);
      continue;
    }
    const same = byName.get(c.name.trim().toLowerCase());
    if (same) {
      catMap.set(c.id, same);
      continue;
    }
    catMap.set(c.id, c.id);
    catIds.add(c.id);
    newCats.push(c);
  }

  // Re-point parents of added categories; drop a parent that doesn't exist.
  const known = new Set([...current.categories, ...newCats].map((c) => c.id));
  const mergedCats = newCats.map(({ parentId, ...c }) => {
    const p = parentId && (catMap.get(parentId) ?? parentId);
    return p && p !== c.id && known.has(p) ? { ...c, parentId: p } : c;
  });

  const ruleKeys = new Set(current.rules.map(ruleKey));
  const ruleIds = new Set(current.rules.map((r) => r.id));
  const newRules: Rule[] = [];
  for (const r of backup.rules) {
    const categoryId = catMap.get(r.categoryId) ?? r.categoryId;
    if (!catIds.has(categoryId)) continue; // points at a category neither side has
    const mapped = { ...r, categoryId, id: ruleIds.has(r.id) ? `${r.id}-${newRules.length}-m` : r.id };
    const key = ruleKey(mapped);
    if (ruleKeys.has(key)) continue;
    ruleKeys.add(key);
    ruleIds.add(mapped.id);
    newRules.push(mapped);
  }

  const acctIds = new Set(current.accounts.map((a) => a.id));
  const newAccounts = backup.accounts.filter((a) => !acctIds.has(a.id));
  const allAcctIds = new Set([...acctIds, ...newAccounts.map((a) => a.id)]);
  const txIds = new Set(current.transactions.map((t) => t.id));
  const newTx = backup.transactions
    .filter((t) => !txIds.has(t.id) && allAcctIds.has(t.accountId))
    .map(({ override, ...t }) => {
      const o = override && (catMap.get(override) ?? override);
      return o && catIds.has(o) ? { ...t, override: o } : t;
    });
  const impIds = new Set(current.imports.map((i) => i.id));
  const newImports = backup.imports.filter((i) => !impIds.has(i.id));

  const state = normalizeState({
    ...current,
    accounts: [...current.accounts, ...newAccounts],
    transactions: [...current.transactions, ...newTx],
    imports: [...current.imports, ...newImports].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0)),
    categories: [...current.categories, ...mergedCats],
    rules: [...current.rules, ...newRules],
    mappings: { ...backup.mappings, ...current.mappings },
  });
  return {
    state,
    added: {
      accounts: newAccounts.length,
      transactions: newTx.length,
      imports: newImports.length,
      categories: newCats.length,
      rules: newRules.length,
    },
  };
}
