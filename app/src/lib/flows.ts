import type { Category, Transaction } from '../types';
import type { Categorized } from './categorize';

export type FlowGroup = 'income' | 'tax' | 'spend' | 'saved' | 'shortfall' | 'hub';

export interface FlowNode {
  id: string;
  name: string;
  group: FlowGroup;
  /** Category id for category nodes (lets the UI drill into transactions). */
  categoryId?: string;
}

export interface FlowLink {
  source: string;
  target: string;
  value: number;
  group: FlowGroup;
}

export interface CategoryTotal {
  category: Category;
  total: number;
  count: number;
}

export interface FlowSummary {
  income: number;
  expenses: number;
  taxes: number;
  net: number;
  totals: CategoryTotal[];
  transferCount: number;
  nodes: FlowNode[];
  links: FlowLink[];
}

export const HUB_ID = '__hub';
export const TAX_CATEGORY_ID = 'taxes';

/**
 * Income categories flow into a central "Income" hub, which flows out to each
 * expense category plus "Saved" (or is topped up by "From savings" when
 * spending exceeds income). Transfers are excluded entirely.
 * Totals are net per category, so refunds reduce their expense category.
 */
export function buildFlows(
  txs: Transaction[],
  cats: Map<string, Categorized>,
  categories: Category[],
): FlowSummary {
  const byId = new Map(categories.map((c) => [c.id, c]));
  const sums = new Map<string, { total: number; count: number }>();
  let transferCount = 0;
  for (const tx of txs) {
    const cid = cats.get(tx.id)?.categoryId;
    const cat = cid ? byId.get(cid) : undefined;
    if (!cat) continue;
    if (cat.kind === 'transfer') {
      transferCount++;
      continue;
    }
    const s = sums.get(cat.id) ?? { total: 0, count: 0 };
    s.total += tx.amount;
    s.count += 1;
    sums.set(cat.id, s);
  }

  const totals: CategoryTotal[] = [];
  for (const [id, s] of sums) {
    const category = byId.get(id)!;
    // Display totals as positive magnitudes in the category's natural direction.
    const total = category.kind === 'income' ? s.total : -s.total;
    totals.push({ category, total: Math.round(total * 100) / 100, count: s.count });
  }
  totals.sort((a, b) => b.total - a.total);

  const incomeTotals = totals.filter((t) => t.category.kind === 'income' && t.total > 0);
  const expenseTotals = totals.filter((t) => t.category.kind === 'expense' && t.total > 0);
  const income = incomeTotals.reduce((a, t) => a + t.total, 0);
  const expenses = expenseTotals.reduce((a, t) => a + t.total, 0);
  const taxes = expenseTotals.find((t) => t.category.id === TAX_CATEGORY_ID)?.total ?? 0;
  const net = income - expenses;

  const nodes: FlowNode[] = [];
  const links: FlowLink[] = [];
  if (income > 0 || expenses > 0) {
    nodes.push({ id: HUB_ID, name: 'Income', group: 'hub' });
    for (const t of incomeTotals) {
      nodes.push({ id: `in:${t.category.id}`, name: t.category.name, group: 'income', categoryId: t.category.id });
      links.push({ source: `in:${t.category.id}`, target: HUB_ID, value: t.total, group: 'income' });
    }
    if (net < 0) {
      nodes.push({ id: '__shortfall', name: 'From savings', group: 'shortfall' });
      links.push({ source: '__shortfall', target: HUB_ID, value: -net, group: 'shortfall' });
    }
    for (const t of expenseTotals) {
      const group: FlowGroup = t.category.id === TAX_CATEGORY_ID ? 'tax' : 'spend';
      nodes.push({ id: `out:${t.category.id}`, name: t.category.name, group, categoryId: t.category.id });
      links.push({ source: HUB_ID, target: `out:${t.category.id}`, value: t.total, group });
    }
    if (net > 0) {
      nodes.push({ id: '__saved', name: 'Saved', group: 'saved' });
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
  const kindOf = new Map(categories.map((c) => [c.id, c.kind]));
  return months.map((month) => {
    const list = byMonth.get(month)!;
    let value: number;
    if (target.kind === 'category') {
      const sign = kindOf.get(target.categoryId) === 'income' ? 1 : -1;
      value = 0;
      for (const tx of list) if (cats.get(tx.id)?.categoryId === target.categoryId) value += sign * tx.amount;
    } else {
      const f = buildFlows(list, cats, categories);
      value = target.kind === 'hub' ? Math.max(f.income, f.expenses) : target.kind === 'saved' ? f.net : -f.net;
    }
    return { month, value: Math.round(value * 100) / 100 };
  });
}
