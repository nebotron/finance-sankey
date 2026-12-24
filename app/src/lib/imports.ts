import type { AppState, ImportRecord } from '../types';
import type { ParsedRow } from './csv';
import { toTransactions } from './csv';
import { uid } from './defaults';

export interface ImportInput {
  fileName: string;
  source: ImportRecord['source'];
  accountId: string;
  rows: ParsedRow[];
  skipped: number;
}

/**
 * Adds parsed rows to an account, skipping ones already imported, and records
 * the import in the history. The account must already exist in `state`.
 */
export function applyImport(state: AppState, input: ImportInput, now = new Date()): { state: AppState; record: ImportRecord } {
  const importId = uid('imp');
  const have = new Set(state.transactions.map((t) => t.id));
  const all = toTransactions(input.rows, input.accountId);
  const fresh = all.filter((t) => !have.has(t.id)).map((t) => ({ ...t, importId }));
  const dates = input.rows.map((r) => r.date).sort();
  const record: ImportRecord = {
    id: importId,
    at: now.toISOString(),
    fileName: input.fileName,
    source: input.source,
    accountId: input.accountId,
    accountName: state.accounts.find((a) => a.id === input.accountId)?.name ?? '',
    rows: input.rows.length,
    added: fresh.length,
    duplicates: all.length - fresh.length,
    skipped: input.skipped,
    dateFrom: dates[0] ?? '',
    dateTo: dates[dates.length - 1] ?? '',
    net: Math.round(fresh.reduce((a, t) => a + t.amount, 0) * 100) / 100,
  };
  return {
    state: { ...state, transactions: [...state.transactions, ...fresh], imports: [record, ...state.imports] },
    record,
  };
}

/** Drops accounts that no import or transaction belongs to any more. */
export function pruneAccounts(state: AppState): AppState {
  const used = new Set([...state.imports.map((r) => r.accountId), ...state.transactions.map((t) => t.accountId)]);
  const accounts = state.accounts.filter((a) => used.has(a.id));
  return accounts.length === state.accounts.length ? state : { ...state, accounts };
}

/** Removes an import entirely: the transactions it added, its entry in the history, and its account if that's now empty. */
export function removeImport(state: AppState, importId: string): AppState {
  return pruneAccounts({
    ...state,
    transactions: state.transactions.filter((t) => t.importId !== importId),
    imports: state.imports.filter((r) => r.id !== importId),
  });
}

/** Removes every import, and with them all transactions and accounts. */
export function clearImports(state: AppState): AppState {
  return { ...state, transactions: [], imports: [], accounts: [] };
}

/**
 * Moves an import's transactions to another account. Transaction ids include
 * the account, so they are re-derived; any that the target account already has
 * are dropped as duplicates. Returns how many moved and how many were dropped.
 */
export function moveImport(
  state: AppState,
  importId: string,
  accountId: string,
): { state: AppState; moved: number; duplicates: number } {
  const record = state.imports.find((r) => r.id === importId);
  const account = state.accounts.find((a) => a.id === accountId);
  if (!record || !account || record.accountId === accountId) return { state, moved: 0, duplicates: 0 };
  const mine = state.transactions.filter((t) => t.importId === importId);
  const others = state.transactions.filter((t) => t.importId !== importId);
  const have = new Set(others.map((t) => t.id));
  const rederived = toTransactions(mine, accountId).map((t, i) => ({ ...mine[i], id: t.id, accountId }));
  const kept = rederived.filter((t) => !have.has(t.id));
  return {
    state: {
      ...state,
      transactions: [...others, ...kept],
      imports: state.imports.map((r) => (r.id === importId ? { ...r, accountId, accountName: account.name } : r)),
    },
    moved: kept.length,
    duplicates: rederived.length - kept.length,
  };
}

/** "Jan 2 – Mar 31, 2026" plus a rough length such as "3 months" or "12 days". */
export function describeRange(from: string, to: string): { range: string; span: string } {
  if (!from) return { range: '—', span: '' };
  const d = (iso: string) => new Date(`${iso}T00:00:00`);
  const a = d(from);
  const b = d(to || from);
  const sameYear = a.getFullYear() === b.getFullYear();
  const fa = a.toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) });
  const fb = b.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  const days = Math.round((b.getTime() - a.getTime()) / 86400000) + 1;
  const months = Math.round(days / 30.44);
  const span = days < 45 ? `${days} day${days === 1 ? '' : 's'}` : months < 24 ? `${months} months` : `${+(days / 365.25).toFixed(1)} years`;
  return { range: from === to || !to ? fb : `${fa} – ${fb}`, span };
}
