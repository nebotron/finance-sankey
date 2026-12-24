import type { Account, AppState, ImportRecord } from '../types';
import { uid } from './defaults';
import { moveImport, pruneAccounts } from './imports';

/*
 * Accounts are just names that imports are filed under. They come into being when an import
 * is given a new name and go away with their last import, so there's nothing else to manage.
 */

/** Finds an account by name, ignoring case and surrounding spaces. */
export function findAccount(accounts: Account[], name: string): Account | undefined {
  const wanted = name.trim().toLowerCase();
  return accounts.find((a) => a.name.trim().toLowerCase() === wanted);
}

/** Returns the account with this name, adding it if there isn't one. */
export function ensureAccount(state: AppState, name: string): { state: AppState; id: string } {
  const found = findAccount(state.accounts, name);
  if (found) return { state, id: found.id };
  const id = uid('acct');
  return { state: { ...state, accounts: [...state.accounts, { id, name: name.trim() }] }, id };
}

const setName = (state: AppState, id: string, name: string): AppState => ({
  ...state,
  accounts: state.accounts.map((a) => (a.id === id ? { ...a, name } : a)),
});

/**
 * Files one import under the account with this name, creating the account if needed. Other
 * imports stay where they are. When the import is all its account holds, that account is
 * simply renamed. `duplicates` counts transactions the target already had, which are dropped.
 */
export function assignImport(state: AppState, importId: string, name: string): { state: AppState; duplicates: number } {
  const trimmed = name.trim();
  const record = state.imports.find((r) => r.id === importId);
  if (!record || !trimmed) return { state, duplicates: 0 };
  const target = findAccount(state.accounts, trimmed);
  const current = state.accounts.find((a) => a.id === record.accountId);
  if (target && target === current) {
    // Only the capitalization or spacing can differ here.
    return { state: target.name === trimmed ? state : setName(state, target.id, trimmed), duplicates: 0 };
  }
  const shared =
    state.imports.some((r) => r.id !== importId && r.accountId === record.accountId) ||
    state.transactions.some((t) => t.importId !== importId && t.accountId === record.accountId);
  if (!target && current && !shared) return { state: setName(state, current.id, trimmed), duplicates: 0 };
  const { state: withAccount, id } = ensureAccount(state, trimmed);
  const moved = moveImport(withAccount, importId, id);
  return { state: pruneAccounts(moved.state), duplicates: moved.duplicates };
}

/** Renames an account for all of its imports. If the name is already taken, the imports join that account. */
export function renameAccount(state: AppState, id: string, name: string): { state: AppState; duplicates: number } {
  const trimmed = name.trim();
  const target = findAccount(state.accounts, trimmed);
  if (!trimmed || !state.accounts.some((a) => a.id === id)) return { state, duplicates: 0 };
  if (!target || target.id === id) return { state: setName(state, id, trimmed), duplicates: 0 };
  let next = state;
  let duplicates = 0;
  for (const r of state.imports.filter((x) => x.accountId === id)) {
    const moved = moveImport(next, r.id, target.id);
    next = moved.state;
    duplicates += moved.duplicates;
  }
  return { state: pruneAccounts(next), duplicates };
}

/** "Chase_2026-03 (1).csv" and "Chase_2026-04.csv" are the same export from different months. */
const fileStem = (name: string) =>
  name
    .replace(/\.[^.]+$/, '')
    .toLowerCase()
    .replace(/[^a-z]+/g, ' ')
    .trim();

/** Suggests the account for a new file: where a similarly named file last went, else the file's own name. */
export function suggestAccountName(state: AppState, fileName: string): string {
  const stem = fileStem(fileName);
  const before = stem && state.imports.find((r) => fileStem(r.fileName) === stem && state.accounts.some((a) => a.id === r.accountId));
  const account = before && state.accounts.find((a) => a.id === before.accountId);
  return account ? account.name : fileName.replace(/\.[^.]+$/, '').trim() || fileName;
}

/** Makes loaded or restored data fit the import history: every transaction belongs to an import, and no account is empty. */
export function tidyAccounts(state: AppState): AppState {
  return pruneAccounts(adoptUntracked(state));
}

const EARLIER_PREFIX = 'imp-earlier-';

/**
 * Transactions from before import history existed belong to no import. Lists them as one
 * entry per account, so they can be renamed and removed like any other import.
 */
export function adoptUntracked(state: AppState): AppState {
  const known = new Set(state.imports.map((r) => r.id));
  const entryFor = new Map<string, string>();
  const transactions = state.transactions.map((t) => {
    if (t.importId && known.has(t.importId)) return t;
    let id = entryFor.get(t.accountId);
    if (!id) {
      id = EARLIER_PREFIX + t.accountId;
      // An entry made earlier may since have been moved to another account; leave that one alone.
      while (state.imports.some((r) => r.id === id && r.accountId !== t.accountId)) id += '-2';
      entryFor.set(t.accountId, id);
    }
    return { ...t, importId: id };
  });
  if (!entryFor.size) return state;
  let imports = state.imports;
  for (const [accountId, id] of entryFor) {
    const mine = transactions.filter((t) => t.importId === id);
    const dates = mine.map((t) => t.date).sort();
    const record: ImportRecord = {
      id,
      at: '',
      fileName: 'Earlier imports',
      source: 'file',
      accountId,
      accountName: state.accounts.find((a) => a.id === accountId)?.name ?? '',
      rows: mine.length,
      added: mine.length,
      duplicates: 0,
      skipped: 0,
      dateFrom: dates[0],
      dateTo: dates[dates.length - 1],
      net: Math.round(mine.reduce((a, t) => a + t.amount, 0) * 100) / 100,
    };
    imports = [...imports.filter((r) => r.id !== id), record];
  }
  return { ...state, transactions, imports };
}
