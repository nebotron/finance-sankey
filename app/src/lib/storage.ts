import { get, set, del } from 'idb-keyval';
import type { AppState, Category } from '../types';
import { normalizeRule } from './categorize';
import { BUILTIN_CATEGORY_IDS, DEFAULT_CATEGORIES, EXPENSES_GROUP_ID, TAX_CATEGORY_ID, emptyState } from './defaults';

const KEY = 'finance-sankey/state-v1';

/** Ensures loaded/imported data has every field and the built-in fallback categories. */
export function normalizeState(raw: unknown): AppState {
  const base = emptyState();
  if (!raw || typeof raw !== 'object') return base;
  const s = raw as Partial<AppState>;
  const state: AppState = {
    version: 2,
    accounts: Array.isArray(s.accounts) ? s.accounts : [],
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
    imports: Array.isArray(s.imports) ? s.imports : [],
  };
  for (const id of BUILTIN_CATEGORY_IDS) {
    if (!state.categories.some((c) => c.id === id)) {
      state.categories.push({ ...DEFAULT_CATEGORIES.find((c) => c.id === id)! });
    }
  }
  if (typeof s.version !== 'number' || s.version < 2) state.categories = addExpensesGroup(state.categories);
  return state;
}

/**
 * Data saved before categories could be nested gets an "Expenses" parent holding
 * every expense category except taxes, so the diagram shows income → taxes /
 * expenses / saved. Users can rearrange or remove it under Accounts & categories.
 */
function addExpensesGroup(categories: Category[]): Category[] {
  if (categories.some((c) => c.parentId)) return categories;
  const group: Category = { id: EXPENSES_GROUP_ID, name: 'Expenses', kind: 'expense' };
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
