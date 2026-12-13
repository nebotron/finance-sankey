import type { Category, Transaction } from '../types';
import type { Categorized } from './categorize';
import { TAX_CATEGORY_ID } from './defaults';
import { categoryTree, resolveParents } from './hierarchy';

export { TAX_CATEGORY_ID };

export type FlowGroup = 'income' | 'tax' | 'spend' | 'saved' | 'shortfall' | 'hub';

export interface FlowNode {
  id: string;
  name: string;
  group: FlowGroup;
  /** Category id for category nodes (lets the UI drill into transactions). */
  categoryId?: string;
  /** Diagram column relative to the hub: negative on the income side, positive on the spending side. */
  column: number;
}

export interface FlowLink {
  source: string;
  target: string;
  value: number;
  group: FlowGroup;
}

export interface CategoryTotal {
  category: Category;
  /** Net total of this category and everything nested under it, as a positive magnitude in its natural direction. */
  total: number;
  /** Transactions in this category and everything nested under it. */
  count: number;
  /** Net total of transactions tagged with this category directly. */
  ownTotal: number;
  ownCount: number;
  /** Nesting depth (0 = top level). */
  depth: number;
  hasChildren: boolean;
}

export interface FlowSummary {
  income: number;
  expenses: number;
  taxes: number;
  net: number;
  /** Income and expense categories with transactions, in tree order (largest first among siblings). */
  totals: CategoryTotal[];
  transferCount: number;
  nodes: FlowNode[];
  links: FlowLink[];
}

export const HUB_ID = '__hub';

const round = (v: number) => Math.round(v * 100) / 100;

/**
 * Income categories flow into a central "Income" hub, which flows out to each
 * expense category plus "Saved" (or is topped up by "From savings" when
 * spending exceeds income). Transfers are excluded entirely.
 *
 * Categories can be nested: a parent's node collects its children (income) or
 * fans out to them (expenses), and its value is its own net plus its children's.
 * Totals are net per category, so refunds reduce their expense category; a
 * category whose net goes the "wrong" way (refunds exceeding spending) is left
 * out of the diagram and of its parent's total.
 */
export function buildFlows(
  txs: Transaction[],
  cats: Map<string, Categorized>,
  categories: Category[],
): FlowSummary {
  const byId = new Map(categories.map((c) => [c.id, c]));
  const parents = resolveParents(categories);
  const own = new Map<string, { total: number; count: number }>();
  let transferCount = 0;
  for (const tx of txs) {
    const cid = cats.get(tx.id)?.categoryId;
    const cat = cid ? byId.get(cid) : undefined;
    if (!cat) continue;
    if (cat.kind === 'transfer') {
      transferCount++;
      continue;
    }
    const s = own.get(cat.id) ?? { total: 0, count: 0 };
    // Positive magnitudes in the category's natural direction.
    s.total += cat.kind === 'income' ? tx.amount : -tx.amount;
    s.count += 1;
    own.set(cat.id, s);
  }

  // Roll totals up the tree, deepest categories first.
  const tree = categoryTree(categories).filter((e) => e.category.kind !== 'transfer');
  const rolled = new Map<string, { total: number; count: number }>();
  for (const e of [...tree].sort((a, b) => b.depth - a.depth)) {
    const id = e.category.id;
    const r = rolled.get(id) ?? { total: 0, count: 0 };
    const o = own.get(id);
    if (o) {
      r.total += o.total;
      r.count += o.count;
    }
    rolled.set(id, r);
    const p = parents.get(id);
    if (p) {
      const pr = rolled.get(p) ?? { total: 0, count: 0 };
      if (r.total > 0) pr.total += r.total;
      pr.count += r.count;
      rolled.set(p, pr);
    }
  }

  // Tree order, siblings sorted largest first.
  const kids = new Map<string | undefined, Category[]>();
  for (const e of tree) {
    const p = parents.get(e.category.id);
    kids.set(p, [...(kids.get(p) ?? []), e.category]);
  }
  const totals: CategoryTotal[] = [];
  const walk = (parent: string | undefined, depth: number) => {
    const list = (kids.get(parent) ?? []).filter((c) => (rolled.get(c.id)?.count ?? 0) > 0);
    list.sort((a, b) => rolled.get(b.id)!.total - rolled.get(a.id)!.total);
    for (const c of list) {
      const r = rolled.get(c.id)!;
      const o = own.get(c.id);
      totals.push({
        category: c,
        total: round(r.total),
        count: r.count,
        ownTotal: round(o?.total ?? 0),
        ownCount: o?.count ?? 0,
        depth,
        hasChildren: kids.has(c.id),
      });
      walk(c.id, depth + 1);
    }
  };
  walk(undefined, 0);

  const top = (kind: Category['kind']) => totals.filter((t) => t.depth === 0 && t.category.kind === kind && t.total > 0);
  const income = top('income').reduce((a, t) => a + t.total, 0);
  const expenses = top('expense').reduce((a, t) => a + t.total, 0);
  const taxes = Math.max(0, totals.find((t) => t.category.id === TAX_CATEGORY_ID)?.total ?? 0);
  const net = income - expenses;

  const nodes: FlowNode[] = [];
  const links: FlowLink[] = [];
  if (income > 0 || expenses > 0) {
    nodes.push({ id: HUB_ID, name: 'Income', group: 'hub', column: 0 });
    // A node is drawn only if it and all its ancestors have a positive total.
    const shown = new Set<string>();
    for (const t of totals) {
      const p = parents.get(t.category.id);
      if (t.total <= 0 || (p && !shown.has(p))) continue;
      shown.add(t.category.id);
      const id = t.category.id;
      if (t.category.kind === 'income') {
        nodes.push({ id: `in:${id}`, name: t.category.name, group: 'income', categoryId: id, column: -(t.depth + 1) });
        links.push({ source: `in:${id}`, target: p ? `in:${p}` : HUB_ID, value: t.total, group: 'income' });
      } else {
        const isTax = id === TAX_CATEGORY_ID || (p !== undefined && nodes.some((n) => n.id === `out:${p}` && n.group === 'tax'));
        const group: FlowGroup = isTax ? 'tax' : 'spend';
        nodes.push({ id: `out:${id}`, name: t.category.name, group, categoryId: id, column: t.depth + 1 });
        links.push({ source: p ? `out:${p}` : HUB_ID, target: `out:${id}`, value: t.total, group });
      }
    }
    if (net < 0) {
      nodes.push({ id: '__shortfall', name: 'From savings', group: 'shortfall', column: -1 });
      links.push({ source: '__shortfall', target: HUB_ID, value: -net, group: 'shortfall' });
    }
    if (net > 0) {
      nodes.push({ id: '__saved', name: 'Saved', group: 'saved', column: 1 });
      links.push({ source: HUB_ID, target: '__saved', value: net, group: 'saved' });
    }
  }

  return { income, expenses, taxes, net, totals, transferCount, nodes, links };
}
