import type { Category } from '../types';
import { EXCLUDED_ID, SAVINGS_ID } from './defaults';

/** Built-in categories that always stay at the top level. */
const TOP_LEVEL_ONLY = new Set([EXCLUDED_ID, SAVINGS_ID]);

/**
 * Valid parent of each category. A parent link is ignored (the category is
 * treated as top-level) when the parent doesn't exist or would create a cycle, so bad data can never break the diagram.
 */
export function resolveParents(categories: Category[]): Map<string, string | undefined> {
  const byId = new Map(categories.map((c) => [c.id, c]));
  const out = new Map<string, string | undefined>();
  for (const c of categories) {
    const p = c.parentId ? byId.get(c.parentId) : undefined;
    // "Excluded" and "Savings" always stay at the top level.
    out.set(c.id, p && p.id !== c.id && !TOP_LEVEL_ONLY.has(c.id) ? p.id : undefined);
  }
  // Break cycles: walk up from each node; if we revisit a node, cut its link.
  for (const c of categories) {
    const seen = new Set<string>([c.id]);
    let cur = c.id;
    for (;;) {
      const p = out.get(cur);
      if (!p) break;
      if (seen.has(p)) {
        out.set(cur, undefined);
        break;
      }
      seen.add(p);
      cur = p;
    }
  }
  return out;
}

/** Ancestors of a category, nearest first. */
export function ancestors(id: string, parents: Map<string, string | undefined>): string[] {
  const out: string[] = [];
  for (let p = parents.get(id); p; p = parents.get(p)) out.push(p);
  return out;
}

/** The category itself plus every category nested under it. */
export function descendantIds(categories: Category[], id: string): Set<string> {
  const parents = resolveParents(categories);
  const out = new Set<string>([id]);
  for (const c of categories) if (ancestors(c.id, parents).includes(id)) out.add(c.id);
  return out;
}

export interface TreeEntry {
  category: Category;
  depth: number;
  hasChildren: boolean;
}

/** Categories in tree order (each parent followed by its children), keeping the original order among siblings. */
export function categoryTree(categories: Category[]): TreeEntry[] {
  const parents = resolveParents(categories);
  const children = new Map<string | undefined, Category[]>();
  for (const c of categories) {
    const p = parents.get(c.id);
    children.set(p, [...(children.get(p) ?? []), c]);
  }
  const out: TreeEntry[] = [];
  const walk = (parent: string | undefined, depth: number) => {
    for (const c of children.get(parent) ?? []) {
      out.push({ category: c, depth, hasChildren: children.has(c.id) });
      walk(c.id, depth + 1);
    }
  };
  walk(undefined, 0);
  return out;
}

/** Categories that may become the parent of `id`: anything but `id` itself and what is nested under it. */
export function parentOptions(categories: Category[], id: string): Category[] {
  if (TOP_LEVEL_ONLY.has(id) || !categories.some((c) => c.id === id)) return [];
  const below = descendantIds(categories, id);
  return categories.filter((c) => !below.has(c.id));
}

/** The top-level category each category sits under (a top-level category maps to itself). */
export function rootIds(categories: Category[]): Map<string, string> {
  const parents = resolveParents(categories);
  const out = new Map<string, string>();
  for (const c of categories) {
    let r = c.id;
    for (let p = parents.get(r); p; p = parents.get(r)) r = p;
    out.set(c.id, r);
  }
  return out;
}

/** "Excluded" and every category nested under it. */
export function excludedIds(categories: Category[]): Set<string> {
  return descendantIds(categories, EXCLUDED_ID);
}

/** "Savings" and every category nested under it. */
export function savingsIds(categories: Category[]): Set<string> {
  return descendantIds(categories, SAVINGS_ID);
}

/** Full path like "Expenses › Food › Restaurants". */
export function categoryPath(categories: Category[], id: string): string {
  const byId = new Map(categories.map((c) => [c.id, c]));
  const parents = resolveParents(categories);
  return [...ancestors(id, parents).reverse(), id].map((x) => byId.get(x)?.name ?? '?').join(' › ');
}
