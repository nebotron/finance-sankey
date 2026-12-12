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
