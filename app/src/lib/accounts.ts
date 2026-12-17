import type { AppState } from '../types';

/**
 * Checks a proposed account name. Returns an error message, or null if the name is fine.
 * Names are trimmed and must be unique (case-insensitive) so accounts can be told apart
 * in filters, rules and the import picker.
 */
export function accountNameError(state: Pick<AppState, 'accounts'>, name: string, exceptId?: string): string | null {
  const trimmed = name.trim();
  if (!trimmed) return 'Account name can’t be empty.';
  const lower = trimmed.toLowerCase();
  if (state.accounts.some((a) => a.id !== exceptId && a.name.trim().toLowerCase() === lower)) {
    return `Another account is already called “${trimmed}”.`;
  }
  return null;
}

/** Renames an account. Returns the state unchanged if the name is invalid or the same. */
export function renameAccount(state: AppState, id: string, name: string): AppState {
  const trimmed = name.trim();
  const acct = state.accounts.find((a) => a.id === id);
  if (!acct || acct.name === trimmed || accountNameError(state, trimmed, id)) return state;
  // Transactions, rules and import history refer to accounts by id, so only the account itself changes.
  return { ...state, accounts: state.accounts.map((a) => (a.id === id ? { ...a, name: trimmed } : a)) };
}
