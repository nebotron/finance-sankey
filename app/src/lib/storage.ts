import { get, set, del } from 'idb-keyval';
import type { AppState, Category, ImportRecord } from '../types';
import { adoptUntracked } from './accounts';
import { pruneAccounts } from './imports';
import { normalizeRule } from './categorize';
import { BUILTIN_CATEGORY_IDS, DEFAULT_CATEGORIES, EXCLUDED_ID, EXPENSES_GROUP_ID, TAX_CATEGORY_ID, emptyState } from './defaults';

const KEY = 'finance-sankey/state-v1';

/** Ensures loaded/imported data has every field and the built-in fallback categories. */
export function normalizeState(raw: unknown): AppState {
  const base = emptyState();
  if (!raw || typeof raw !== 'object') return base;
  const s = raw as Partial<AppState>;
  const state: AppState = {
    version: 3,
    accounts: Array.isArray(s.accounts) ? s.accounts.map(({ id, name }) => ({ id, name })) : [] /* older data also had a type */,
    // Drop malformed per-transaction category overrides and notes.
    transactions: Array.isArray(s.transactions)
      ? s.transactions.map((t) => {
          let out = t;
          if ('override' in out && !(typeof out.override === 'string' && out.override)) {
            const { override: _ignored, ...rest } = out;
            out = rest;
          }
          if ('note' in out && !(typeof out.note === 'string' && out.note.trim())) {
            const { note: _ignored, ...rest } = out;
            out = rest;
          }
          return out;
        })
      : [],
    categories: Array.isArray(s.categories) && s.categories.length ? s.categories : base.categories,
    rules: Array.isArray(s.rules) ? s.rules.map(normalizeRule) : base.rules,
    mappings: s.mappings && typeof s.mappings === 'object' ? s.mappings : {},
    imports: Array.isArray(s.imports) ? dropRemovedImports(s.imports) : [],
  };
  const version = typeof s.version === 'number' ? s.version : 1;
  if (version < 2) state.categories = addExpensesGroup(state.categories as LegacyCategory[]);
  if (version < 3) state.categories = dropKinds(state.categories as LegacyCategory[]);
  for (const id of BUILTIN_CATEGORY_IDS) {
    if (!state.categories.some((c) => c.id === id)) {
      const cat = { ...DEFAULT_CATEGORIES.find((c) => c.id === id)! };
      // Built-ins added to older data (e.g. "Savings") go just before "Excluded".
      const at = state.categories.findIndex((c) => c.id === EXCLUDED_ID);
      if (at >= 0 && id !== EXCLUDED_ID) state.categories.splice(at, 0, cat);
      else state.categories.push(cat);
    }
  }
  return state;
}

/** Older versions kept removed imports in the history, marked with `removedAt`; they no longer belong there. */
export function dropRemovedImports(imports: ImportRecord[]): ImportRecord[] {
  return imports.filter((r) => !(r as ImportRecord & { removedAt?: string }).removedAt);
}

/** Categories as saved before version 3, when each had an income/expense/transfer kind. */
type LegacyCategory = Category & { kind?: 'income' | 'expense' | 'transfer' };

/**
 * Data saved before categories could be nested gets an "Expenses" parent holding
 * every expense category except taxes, so the diagram shows income → taxes /
 * expenses / saved. Users can rearrange or remove it under Categories & data.
 */
function addExpensesGroup(categories: LegacyCategory[]): LegacyCategory[] {
  if (categories.some((c) => c.parentId)) return categories;
  const group: LegacyCategory = { id: EXPENSES_GROUP_ID, name: 'Expenses', kind: 'expense' };
  let out = categories;
  if (!out.some((c) => c.id === EXPENSES_GROUP_ID)) {
    const at = out.findIndex((c) => c.id === TAX_CATEGORY_ID);
    out = at >= 0 ? [...out.slice(0, at + 1), group, ...out.slice(at + 1)] : [...out, group];
  } else if (out.find((c) => c.id === EXPENSES_GROUP_ID)!.kind !== 'expense') {
    return categories;
  }
  return out.map((c) =>
    c.kind === 'expense' && c.id !== EXPENSES_GROUP_ID && c.id !== TAX_CATEGORY_ID ? { ...c, parentId: EXPENSES_GROUP_ID } : c,
  );
}

/**
 * Version 3 dropped category kinds: the diagram side now follows the sign of each
 * top-level category's net. Old "transfer" categories move under the built-in
 * "Excluded" parent, and parent links across kinds (which used to be ignored) are dropped.
 */
function dropKinds(categories: LegacyCategory[]): Category[] {
  const kindOf = new Map(categories.map((c) => [c.id, c.kind]));
  const out: Category[] = categories.map(({ kind, parentId, ...c }) => {
    const sameKindParent = parentId && kindOf.has(parentId) && kindOf.get(parentId) === kind ? parentId : undefined;
    if (kind === 'transfer' && !sameKindParent && c.id !== EXCLUDED_ID) return { ...c, parentId: EXCLUDED_ID };
    return sameKindParent ? { ...c, parentId: sameKindParent } : c;
  });
  if (!out.some((c) => c.id === EXCLUDED_ID)) {
    const at = out.findIndex((c) => c.parentId === EXCLUDED_ID);
    const group = { ...DEFAULT_CATEGORIES.find((c) => c.id === EXCLUDED_ID)! };
    if (at >= 0) out.splice(at, 0, group);
    else out.push(group);
  }
  return out;
}

/** Throws if storage can't be read, so callers never mistake a failure for "no data". */
export async function loadState(): Promise<AppState> {
  return pruneAccounts(adoptUntracked(normalizeState(await get(KEY))));
}

export async function saveState(state: AppState): Promise<void> {
  await set(KEY, state);
}

export async function clearState(): Promise<void> {
  await del(KEY);
}

/** Ask the browser not to evict our IndexedDB data under storage pressure. */
export async function requestPersistence(): Promise<boolean> {
  try {
    if (navigator.storage?.persisted && (await navigator.storage.persisted())) return true;
    return (await navigator.storage?.persist?.()) ?? false;
  } catch {
    return false;
  }
}
