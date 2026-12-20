import { get, set, del } from 'idb-keyval';
import type { AppState } from '../types';
import { BUILTIN_CATEGORY_IDS, DEFAULT_CATEGORIES, emptyState } from './defaults';

const KEY = 'finance-sankey/state-v1';

/** Ensures loaded/imported data has every field and the built-in fallback categories. */
export function normalizeState(raw: unknown): AppState {
  const base = emptyState();
  if (!raw || typeof raw !== 'object') return base;
  const s = raw as Partial<AppState>;
  const state: AppState = {
    version: 1,
    accounts: Array.isArray(s.accounts) ? s.accounts : [],
    // Categories come only from rules: drop per-transaction overrides saved by older versions.
    transactions: Array.isArray(s.transactions)
      ? s.transactions.map((t) => {
          if (!('override' in t)) return t;
          const { override: _ignored, ...rest } = t as typeof t & { override?: string };
          return rest;
        })
      : [],
    // Older versions had an "excluded" (transfer) kind; treat those categories as expenses.
    categories:
      Array.isArray(s.categories) && s.categories.length
        ? s.categories.map((c) => ((c.kind as string) === 'transfer' ? { ...c, kind: 'expense' as const } : c))
        : base.categories,
    rules: Array.isArray(s.rules) ? s.rules : base.rules,
    mappings: s.mappings && typeof s.mappings === 'object' ? s.mappings : {},
    imports: Array.isArray(s.imports) ? s.imports : [],
  };
  for (const id of BUILTIN_CATEGORY_IDS) {
    if (!state.categories.some((c) => c.id === id)) {
      state.categories.push({ ...DEFAULT_CATEGORIES.find((c) => c.id === id)! });
    }
  }
  return state;
}

/** Throws if storage can't be read, so callers never mistake a failure for "no data". */
export async function loadState(): Promise<AppState> {
  return normalizeState(await get(KEY));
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
