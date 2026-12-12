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
    transactions: Array.isArray(s.transactions) ? s.transactions : [],
    categories: Array.isArray(s.categories) && s.categories.length ? s.categories : base.categories,
    rules: Array.isArray(s.rules) ? s.rules : base.rules,
    mappings: s.mappings && typeof s.mappings === 'object' ? s.mappings : {},
  };
  for (const id of BUILTIN_CATEGORY_IDS) {
    if (!state.categories.some((c) => c.id === id)) {
      state.categories.push({ ...DEFAULT_CATEGORIES.find((c) => c.id === id)! });
    }
  }
  return state;
}

export async function loadState(): Promise<AppState> {
  try {
    return normalizeState(await get(KEY));
  } catch (err) {
    console.error('Failed to load saved data', err);
    return emptyState();
  }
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
