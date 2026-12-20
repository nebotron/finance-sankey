import type { Category, Transaction } from '../types';
import type { Categorized } from './categorize';
import { EXPENSES_GROUP_ID, TAX_CATEGORY_ID } from './defaults';
import { categoryTree, descendantIds, excludedIds, resolveParents, rootIds } from './hierarchy';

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
  /**
   * Side of the diagram, taken from the sign of the top-level category's net:
   * 'in' (money in, left) or 'out' (money out, right). Nested categories share their top-level category's side.
   */
  side: 'in' | 'out';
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
 * Top-level categories with a positive net flow into a central "Income" hub,
 * which flows out to each top-level category with a negative net plus "Saved"
 * (or is topped up by "From savings" when spending exceeds income). Everything
 * under the "Excluded" category (transfers) is left out entirely.
 *
 * Categories can be nested: a parent's node collects its children (money in) or
 * fans out to them (money out), and its value is its own net plus its children's.
 * Totals are net per category, so refunds reduce their spending category; a
 * nested category whose net goes the other way from its top-level category
 * (refunds exceeding spending) is left out of the diagram and of its parent's total.
 */
export function buildFlows(
  txs: Transaction[],
  cats: Map<string, Categorized>,
  categories: Category[],
): FlowSummary {
  const byId = new Map(categories.map((c) => [c.id, c]));
  const parents = resolveParents(categories);
  const roots = rootIds(categories);
  const excluded = excludedIds(categories);
  // Signed net per category (positive = money in).
  const signed = new Map<string, { total: number; count: number }>();
  let transferCount = 0;
  for (const tx of txs) {
    const cid = cats.get(tx.id)?.categoryId;
    const cat = cid ? byId.get(cid) : undefined;
    if (!cat) continue;
    if (excluded.has(cat.id)) {
      transferCount++;
      continue;
    }
    const s = signed.get(cat.id) ?? { total: 0, count: 0 };
    s.total += tx.amount;
    s.count += 1;
    signed.set(cat.id, s);
  }

  // Each top-level category's side comes from the sign of everything under it.
  const rootNet = new Map<string, number>();
  for (const [id, s] of signed) {
    const r = roots.get(id)!;
    rootNet.set(r, (rootNet.get(r) ?? 0) + s.total);
  }
  const sideOf = (id: string): 'in' | 'out' => ((rootNet.get(roots.get(id)!) ?? 0) > 0 ? 'in' : 'out');

  // Positive magnitudes in the direction of the category's side.
  const own = new Map<string, { total: number; count: number }>();
  for (const [id, s] of signed) own.set(id, { total: sideOf(id) === 'in' ? s.total : -s.total, count: s.count });

  // Roll totals up the tree, deepest categories first.
  const tree = categoryTree(categories).filter((e) => !excluded.has(e.category.id));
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
        side: sideOf(c.id),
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

  const top = (side: CategoryTotal['side']) => totals.filter((t) => t.depth === 0 && t.side === side && t.total > 0);
  const income = round(top('in').reduce((a, t) => a + t.total, 0));
  const expenses = round(top('out').reduce((a, t) => a + t.total, 0));
  const taxTotal = totals.find((t) => t.category.id === TAX_CATEGORY_ID);
  const taxes = taxTotal?.side === 'out' ? Math.max(0, taxTotal.total) : 0;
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
      if (t.side === 'in') {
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

/** What a tapped part of the Sankey measures, for the month-by-month chart. */
export type SeriesTarget =
  | { kind: 'category'; categoryId: string }
  | { kind: 'hub' }
  | { kind: 'saved' }
  | { kind: 'shortfall' };

/** Maps a Sankey node id (or a link's non-hub end) to the series it represents. */
export function seriesTargetFor(nodeId: string): SeriesTarget | null {
  if (nodeId === HUB_ID) return { kind: 'hub' };
  if (nodeId === '__saved') return { kind: 'saved' };
  if (nodeId === '__shortfall') return { kind: 'shortfall' };
  const m = /^(?:in|out):(.+)$/.exec(nodeId);
  return m ? { kind: 'category', categoryId: m[1] } : null;
}

/** Every YYYY-MM from the earliest to the latest date, inclusive. */
export function monthKeys(dates: string[]): string[] {
  if (!dates.length) return [];
  let min = dates[0];
  let max = dates[0];
  for (const d of dates) {
    if (d < min) min = d;
    if (d > max) max = d;
  }
  let [y, m] = min.split('-').map(Number);
  const [y2, m2] = max.split('-').map(Number);
  const out: string[] = [];
  while (y < y2 || (y === y2 && m <= m2)) {
    out.push(`${y}-${String(m).padStart(2, '0')}`);
    m++;
    if (m > 12) {
      m = 1;
      y++;
    }
  }
  return out;
}

export interface MonthPoint {
  month: string;
  value: number;
}

/**
 * Value of one Sankey element for each month in the range. Category values can
 * go negative (refunds exceeding spending); "Saved" and "From savings" are the
 * signed monthly net, so a month that went the other way shows below zero.
 */
export function monthlySeries(
  txs: Transaction[],
  cats: Map<string, Categorized>,
  categories: Category[],
  target: SeriesTarget,
): MonthPoint[] {
  const months = monthKeys(txs.map((t) => t.date));
  const byMonth = new Map<string, Transaction[]>(months.map((m) => [m, []]));
  for (const tx of txs) byMonth.get(tx.date.slice(0, 7))?.push(tx);
  // A parent category's series includes what is nested under it, matching the
  // diagram: a child whose net over the whole range goes the "wrong" way is left
  // out of its parent there, so it (and everything under it) is left out here too.
  const ids = new Set<string>();
  // Values are positive in the direction of the category's side (in or out) over the whole range.
  let sign = -1;
  if (target.kind === 'category') {
    const parents = resolveParents(categories);
    const totals = buildFlows(txs, cats, categories).totals;
    if (totals.find((t) => t.category.id === target.categoryId)?.side === 'in') sign = 1;
    const rolled = new Map(totals.map((t) => [t.category.id, t.total]));
    for (const id of descendantIds(categories, target.categoryId)) {
      let ok = true;
      for (let c: string | undefined = id; c && c !== target.categoryId; c = parents.get(c)) {
        if ((rolled.get(c) ?? 0) <= 0) {
          ok = false;
          break;
        }
      }
      if (ok) ids.add(id);
    }
  }
  return months.map((month) => {
    const list = byMonth.get(month)!;
    let value: number;
    if (target.kind === 'category') {
      value = 0;
      for (const tx of list) {
        const cid = cats.get(tx.id)?.categoryId;
        if (cid && ids.has(cid)) value += sign * tx.amount;
      }
    } else {
      const f = buildFlows(list, cats, categories);
      value = target.kind === 'hub' ? Math.max(f.income, f.expenses) : target.kind === 'saved' ? f.net : -f.net;
    }
    return { month, value: Math.round(value * 100) / 100 };
  });
}

/**
 * Average monthly total of the "Expenses" category (everything nested under it included,
 * taxes and other top-level spending excluded) over the last `months` months of data,
 * ending with the latest transaction's month.
 * Returns null when there are no transactions or no "Expenses" category.
 */
export function averageMonthlyExpenses(
  txs: Transaction[],
  cats: Map<string, Categorized>,
  categories: Category[],
  months = 12,
): { monthly: number; months: number } | null {
  const group =
    categories.find((c) => c.id === EXPENSES_GROUP_ID) ??
    categories.find((c) => c.name.trim().toLowerCase() === 'expenses');
  if (!group) return null;
  const keys = monthKeys(txs.map((t) => t.date)).slice(-months);
  if (!keys.length) return null;
  const from = keys[0];
  const recent = txs.filter((t) => t.date.slice(0, 7) >= from);
  const t = buildFlows(recent, cats, categories).totals.find((x) => x.category.id === group.id);
  const total = t?.side === 'out' ? t.total : 0;
  return { monthly: round(Math.max(0, total) / keys.length), months: keys.length };
}
