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

/** Removes the transactions an import added and marks it as undone in the history. */
export function undoImport(state: AppState, importId: string, now = new Date()): AppState {
  return {
    ...state,
    transactions: state.transactions.filter((t) => t.importId !== importId),
    imports: state.imports.map((r) => (r.id === importId ? { ...r, removedAt: now.toISOString() } : r)),
  };
}
