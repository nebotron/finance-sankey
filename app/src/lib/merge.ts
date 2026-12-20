import type { AppState, Rule } from '../types';
import { BUILTIN_CATEGORY_IDS } from './defaults';
import { descendantIds, resolveParents } from './hierarchy';

export interface MergeSummary {
  /** Rules that pointed at the source and now point at the target. */
  rules: number;
  /** Rules dropped because the merge made them identical to an earlier rule. */
  duplicateRules: number;
  /** Transactions whose hand-set category moved from the source to the target. */
  overrides: number;
  /** Categories nested under the source that moved under the target (or to the top level). */
  children: number;
}

/** Why `sourceId` can't be merged into `targetId`, or null if it can. */
export function mergeError(state: AppState, sourceId: string, targetId: string): string | null {
  if (!sourceId || !targetId) return 'Pick both categories.';
  if (sourceId === targetId) return 'Pick two different categories.';
  if (!state.categories.some((c) => c.id === sourceId) || !state.categories.some((c) => c.id === targetId)) return 'Category not found.';
  if (BUILTIN_CATEGORY_IDS.has(sourceId)) return 'Built-in fallback categories can be merged into, but not merged away.';
  return null;
}

const ruleKey = (r: Rule) => `${r.pattern.trim().toLowerCase()}|${r.categoryId}|${r.scope}|${r.direction}`;

/** What merging would change, for the confirmation prompt. */
export function mergeSummary(state: AppState, sourceId: string, targetId: string): MergeSummary {
  return mergeCategories(state, sourceId, targetId).summary;
}

/**
 * Merges the source category into the target and deletes the source: rules and
 * per-transaction categories that used the source now use the target, and
 * categories nested under the source move under the target. Rules keep their
 * order; a retargeted rule that duplicates an earlier one is dropped.
 */
export function mergeCategories(state: AppState, sourceId: string, targetId: string): { state: AppState; summary: MergeSummary } {
  const summary: MergeSummary = { rules: 0, duplicateRules: 0, overrides: 0, children: 0 };
  if (mergeError(state, sourceId, targetId)) return { state, summary };

  const source = state.categories.find((c) => c.id === sourceId)!;
  const target = state.categories.find((c) => c.id === targetId)!;
  const parents = resolveParents(state.categories);
  const sourceParent = parents.get(sourceId);
  // If the target sits under the source, it takes the source's place in the tree.
  const targetUnderSource = descendantIds(state.categories, sourceId).has(targetId);
  const sameKind = source.kind === target.kind;

  const categories = state.categories
    .filter((c) => c.id !== sourceId)
    .map((c) => {
      if (c.id === targetId) {
        if (!targetUnderSource) return c;
        const { parentId: _old, ...rest } = c;
        return sameKind && sourceParent ? { ...rest, parentId: sourceParent } : rest;
      }
      if (parents.get(c.id) !== sourceId) return c;
      summary.children++;
      const { parentId: _old, ...rest } = c;
      // Children must share their parent's kind; otherwise they move to the top level.
      return c.kind === target.kind ? { ...rest, parentId: targetId } : rest;
    });

  // Identical rules match the same transactions, so only the first of a pair the merge creates is kept.
  const seen = new Map<string, boolean>(); // key → whether a retargeted rule produced it
  const rules: Rule[] = [];
  for (const r of state.rules) {
    const moved = r.categoryId === sourceId;
    const rule = moved ? { ...r, categoryId: targetId } : r;
    if (moved) summary.rules++;
    const key = ruleKey(rule);
    if (seen.has(key) && (moved || seen.get(key))) {
      summary.duplicateRules++;
      continue;
    }
    seen.set(key, moved || (seen.get(key) ?? false));
    rules.push(rule);
  }

  const transactions = state.transactions.map((t) => {
    if (t.override !== sourceId) return t;
    summary.overrides++;
    return { ...t, override: targetId };
  });

  return { state: { ...state, categories, rules, transactions }, summary };
}
