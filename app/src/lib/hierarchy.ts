import type { Category } from '../types';

/**
 * Valid parent of each category. A parent link is ignored (the category is
 * treated as top-level) when the parent doesn't exist, has a different kind,
 * or would create a cycle, so bad data can never break the diagram.
 */
export function resolveParents(categories: Category[]): Map<string, string | undefined> {
  const byId = new Map(categories.map((c) => [c.id, c]));
  const out = new Map<string, string | undefined>();
  for (const c of categories) {
    const p = c.parentId ? byId.get(c.parentId) : undefined;
    out.set(c.id, p && p.kind === c.kind && p.id !== c.id ? p.id : undefined);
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

/** Categories that may become the parent of `id`: same kind, and not `id` itself or anything under it. */
export function parentOptions(categories: Category[], id: string): Category[] {
  const self = categories.find((c) => c.id === id);
  if (!self) return [];
  const below = descendantIds(categories, id);
  return categories.filter((c) => c.kind === self.kind && !below.has(c.id));
}

/** Full path like "Expenses › Food › Restaurants". */
export function categoryPath(categories: Category[], id: string): string {
  const byId = new Map(categories.map((c) => [c.id, c]));
  const parents = resolveParents(categories);
  return [...ancestors(id, parents).reverse(), id].map((x) => byId.get(x)?.name ?? '?').join(' › ');
}
