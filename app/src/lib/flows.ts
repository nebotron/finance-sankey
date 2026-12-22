import type { Category, Transaction } from '../types';
import type { Categorized } from './categorize';
import { EXPENSES_GROUP_ID, SAVINGS_ID, TAX_CATEGORY_ID } from './defaults';
import { categoryTree, descendantIds, excludedIds, resolveParents, rootIds, savingsIds } from './hierarchy';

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
  /** Money in, not counting withdrawals from "Savings" categories. */
  income: number;
  /** Money spent, not counting money moved into "Savings" categories. */
  expenses: number;
  taxes: number;
  /** Income minus expenses: everything saved, including money moved into "Savings" categories. */
  net: number;
  /** Net money moved into "Savings" categories (negative when more was taken out). */
  savings: number;
  /** Money taken out of "Savings" categories that had more come out than go in. */
  fromSavings: number;
  /** What's left after spending and savings categories; below zero it was drawn from other savings. */
  leftover: number;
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
 *
 * Money moved into categories under the built-in "Savings" category counts as
 * saved rather than spent: "Saved" splits into those categories plus "Other
 * savings" (whatever income is left over). Each category directly under
 * "Savings" takes its own side: one that had more taken out than put in feeds
 * the hub from the income side through "From savings", without counting as
 * income, alongside any spending beyond income ("Other savings" there).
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
  const saving = savingsIds(categories);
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
  // Each category nested directly under "Savings" picks its own side, so money taken out of
  // one savings category and put into another shows both moves instead of netting them.
  const sideRoot = (id: string) => {
    if (roots.get(id) !== SAVINGS_ID || id === SAVINGS_ID) return roots.get(id)!;
    let r = id;
    while (parents.get(r) !== SAVINGS_ID) r = parents.get(r)!;
    return r;
  };
  const sideNet = new Map<string, number>();
  for (const [id, s] of signed) {
    const r = sideRoot(id);
    sideNet.set(r, (sideNet.get(r) ?? 0) + s.total);
  }
  if (rootNet.has(SAVINGS_ID)) sideNet.set(SAVINGS_ID, rootNet.get(SAVINGS_ID)!);
  const sideOf = (id: string): 'in' | 'out' => ((sideNet.get(sideRoot(id)) ?? 0) > 0 ? 'in' : 'out');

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
      // "Savings" nets categories on either side against each other.
      if (r.total > 0) pr.total += p === SAVINGS_ID && sideOf(id) !== sideOf(p) ? -r.total : r.total;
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

  const top = (side: CategoryTotal['side']) =>
    totals.filter((t) => t.depth === 0 && t.side === side && t.total > 0 && t.category.id !== SAVINGS_ID);
  const income = round(top('in').reduce((a, t) => a + t.total, 0));
  const expenses = round(top('out').reduce((a, t) => a + t.total, 0));
  const taxTotal = totals.find((t) => t.category.id === TAX_CATEGORY_ID);
  const taxes = taxTotal?.side === 'out' ? Math.max(0, taxTotal.total) : 0;
  const net = round(income - expenses);
  // Money into and out of savings: each category directly under "Savings" on its own side,
  // plus anything tagged "Savings" itself.
  let savingsOut = 0;
  let savingsIn = 0;
  for (const t of totals) {
    if (parents.get(t.category.id) !== SAVINGS_ID || t.total <= 0) continue;
    if (t.side === 'out') savingsOut += t.total;
    else savingsIn += t.total;
  }
  const ownSavings = signed.get(SAVINGS_ID)?.total ?? 0;
  if (ownSavings < 0) savingsOut -= ownSavings;
  else savingsIn += ownSavings;
  savingsOut = round(savingsOut);
  savingsIn = round(savingsIn);
  const savings = round(savingsOut - savingsIn);
  const leftover = round(net - savings);
  const saved = round(savingsOut + Math.max(0, leftover));
  const fromSavings = round(savingsIn + Math.max(0, -leftover));

  const nodes: FlowNode[] = [];
  const links: FlowLink[] = [];
  if (income > 0 || expenses > 0 || savingsOut > 0 || savingsIn > 0) {
    nodes.push({ id: HUB_ID, name: 'Income', group: 'hub', column: 0 });
    // A node is drawn only if it and all its ancestors have a positive total.
    const shown = new Set<string>();
    let savedChildren = 0;
    let fromChildren = 0;
    for (const t of totals) {
      const id = t.category.id;
      // "Savings" itself is drawn as "Saved" (money in) and "From savings" (money out);
      // what's nested under it fans out from whichever fits its own side.
      if (id === SAVINGS_ID) {
        shown.add(id);
        continue;
      }
      const p = parents.get(id);
      if (t.total <= 0 || (p && !shown.has(p))) continue;
      shown.add(id);
      const isSaving = saving.has(id);
      if (t.side === 'in' && isSaving) {
        const target = p === SAVINGS_ID ? '__shortfall' : `in:${p}`;
        if (p === SAVINGS_ID) fromChildren += t.total;
        nodes.push({ id: `in:${id}`, name: t.category.name, group: 'shortfall', categoryId: id, column: -(t.depth + 1) });
        links.push({ source: `in:${id}`, target, value: t.total, group: 'shortfall' });
      } else if (t.side === 'in') {
        nodes.push({ id: `in:${id}`, name: t.category.name, group: 'income', categoryId: id, column: -(t.depth + 1) });
        links.push({ source: `in:${id}`, target: p ? `in:${p}` : HUB_ID, value: t.total, group: 'income' });
      } else if (isSaving) {
        const source = p === SAVINGS_ID ? '__saved' : `out:${p}`;
        if (p === SAVINGS_ID) savedChildren += t.total;
        nodes.push({ id: `out:${id}`, name: t.category.name, group: 'saved', categoryId: id, column: t.depth + 1 });
        links.push({ source, target: `out:${id}`, value: t.total, group: 'saved' });
      } else {
        const isTax = id === TAX_CATEGORY_ID || (p !== undefined && nodes.some((n) => n.id === `out:${p}` && n.group === 'tax'));
        const group: FlowGroup = isTax ? 'tax' : 'spend';
        nodes.push({ id: `out:${id}`, name: t.category.name, group, categoryId: id, column: t.depth + 1 });
        links.push({ source: p ? `out:${p}` : HUB_ID, target: `out:${id}`, value: t.total, group });
      }
    }
    if (fromSavings > 0) {
      nodes.push({ id: '__shortfall', name: 'From savings', group: 'shortfall', column: -1 });
      links.push({ source: '__shortfall', target: HUB_ID, value: fromSavings, group: 'shortfall' });
      const rest = round(fromSavings - fromChildren);
      if (fromChildren > 0 && rest > 0) {
        nodes.push({ id: '__shortfall_rest', name: 'Other savings', group: 'shortfall', column: -2 });
        links.push({ source: '__shortfall_rest', target: '__shortfall', value: rest, group: 'shortfall' });
      }
    }
    if (saved > 0) {
      nodes.push({ id: '__saved', name: 'Saved', group: 'saved', column: 1 });
      links.push({ source: HUB_ID, target: '__saved', value: saved, group: 'saved' });
      const rest = round(saved - savedChildren);
      if (savedChildren > 0 && rest > 0) {
        nodes.push({ id: '__saved_rest', name: 'Other savings', group: 'saved', column: 2 });
        links.push({ source: '__saved', target: '__saved_rest', value: rest, group: 'saved' });
      }
    }
  }

  return { income, expenses, taxes, net, savings, fromSavings, leftover, totals, transferCount, nodes, links };
}

/** What a tapped part of the Sankey measures, for the month-by-month chart. */
export type SeriesTarget =
  | { kind: 'category'; categoryId: string }
  | { kind: 'hub' }
  | { kind: 'saved' }
  | { kind: 'shortfall' }
  /** "Other savings": what's saved (or drawn) beyond the categories under "Savings". */
  | { kind: 'savedRest' }
  | { kind: 'shortfallRest' };

/** Maps a Sankey node id (or a link's non-hub end) to the series it represents. */
export function seriesTargetFor(nodeId: string): SeriesTarget | null {
  if (nodeId === HUB_ID) return { kind: 'hub' };
  if (nodeId === '__saved') return { kind: 'saved' };
  if (nodeId === '__shortfall') return { kind: 'shortfall' };
  if (nodeId === '__saved_rest') return { kind: 'savedRest' };
  if (nodeId === '__shortfall_rest') return { kind: 'shortfallRest' };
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
  /** YYYY-MM the bucket is labeled with (the month holding its midpoint). */
  month: string;
  /** Inclusive ISO dates the bucket covers. */
  from: string;
  to: string;
  /** Set when the bucket is cut short by the start of the range or data. */
  partial?: boolean;
  value: number;
}

/** A normalized month: 365.25 / 12 days. Exact in binary (487/16), so bucket edges never drift. */
export const MONTH_DAYS = 365.25 / 12;

const DAY_MS = 86_400_000;
const dayNum = (iso: string) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / DAY_MS;
const isoOf = (day: number) => new Date(day * DAY_MS).toISOString().slice(0, 10);
const lastOfMonth = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

type Bucket = Omit<MonthPoint, 'value'>;

/**
 * The month buckets for a chart. Without a range, calendar months spanning the data.
 * With one, the range (open ends filled from the data) is split into calendar months
 * when it starts on a 1st and ends on a month's last day; otherwise into equal
 * normalized months counted back from its end, so every bar covers the same number
 * of days whatever today's date is. Only the earliest bucket can come up short.
 */
export function monthBuckets(dates: string[], range?: { from: string; to: string }): Bucket[] {
  if (!dates.length && !(range?.from && range?.to)) return [];
  let min = dates[0] ?? range!.from;
  let max = dates[0] ?? range!.to;
  for (const d of dates) {
    if (d < min) min = d;
    if (d > max) max = d;
  }
  const from = range?.from || min;
  const to = range?.to || max;
  if (from > to) return [];
  const [ty, tm, td] = to.split('-').map(Number);
  if (!range || (from.endsWith('-01') && td === lastOfMonth(ty, tm))) {
    return monthKeys([from, to]).map((month) => {
      const [y, m] = month.split('-').map(Number);
      const start = `${month}-01`;
      const end = `${month}-${String(lastOfMonth(y, m)).padStart(2, '0')}`;
      const b: Bucket = { month, from: start < from ? from : start, to: end > to ? to : end };
      if (b.from !== start || b.to !== end) b.partial = true;
      return b;
    });
  }
  const s = dayNum(from);
  const e = dayNum(to);
  // A sliver under a couple of days (e.g. a 365-day year vs. 12 × 30.44) isn't worth its own bar.
  const count = Math.max(1, Math.ceil((e - s + 1) / MONTH_DAYS - 0.07));
  const out: Bucket[] = [];
  for (let j = count - 1; j >= 0; j--) {
    // Bucket j (0 = latest) holds the days d with floor((e - d) / MONTH_DAYS) === j.
    const fullStart = e - Math.ceil((j + 1) * MONTH_DAYS) + 1;
    const end = e - Math.ceil(j * MONTH_DAYS);
    // The earliest bucket starts at the range start: later than usual when the range
    // doesn't fill it, earlier when it absorbs a leftover sliver.
    const start = j === count - 1 ? s : fullStart;
    const b: Bucket = { month: isoOf(Math.floor((start + end) / 2)).slice(0, 7), from: isoOf(start), to: isoOf(end) };
    // A day of rounding (a 365-day year is 12 × 30.44 days less a quarter) isn't short.
    if (start - fullStart >= 2) b.partial = true;
    out.push(b);
  }
  return out;
}

/**
 * Value of one Sankey element for each month in the range. Category values can
 * go negative (refunds exceeding spending). "Saved" is the signed monthly net
 * (income minus spending), so a month that went the other way shows below zero;
 * "From savings" is money taken out of savings categories plus any spending
 * beyond income and money moved into savings. "Other savings" on the saved side
 * is income minus spending minus money moved into the categories under "Savings"
 * (what's left over, plus anything tagged "Savings" itself); on the "From savings"
 * side it is the same amount with the sign flipped. Either goes below zero in a
 * month that went the other way.
 */
export function monthlySeries(
  txs: Transaction[],
  cats: Map<string, Categorized>,
  categories: Category[],
  target: SeriesTarget,
  range?: { from: string; to: string },
): MonthPoint[] {
  const buckets = monthBuckets(
    txs.map((t) => t.date),
    range,
  );
  const lists: Transaction[][] = buckets.map(() => []);
  for (const tx of txs) {
    // Buckets are contiguous and sorted; find the one holding this date.
    let lo = 0;
    let hi = buckets.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (buckets[mid].from <= tx.date) lo = mid;
      else hi = mid - 1;
    }
    if (buckets[lo] && tx.date >= buckets[lo].from && tx.date <= buckets[lo].to) lists[lo].push(tx);
  }
  // A parent category's series includes what is nested under it, matching the
  // diagram: a child whose net over the whole range goes the "wrong" way is left
  // out of its parent there, so it (and everything under it) is left out here too.
  const ids = new Set<string>();
  // Values are positive in the direction of the category's side (in or out) over the whole range.
  let sign = -1;
  const saving = savingsIds(categories);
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
  return buckets.map((bucket, i) => {
    const list = lists[i];
    let value: number;
    if (target.kind === 'category') {
      value = 0;
      for (const tx of list) {
        const cid = cats.get(tx.id)?.categoryId;
        if (cid && ids.has(cid)) value += sign * tx.amount;
      }
    } else if (target.kind === 'savedRest' || target.kind === 'shortfallRest') {
      // Net income, less money moved into (plus money taken out of) savings subcategories.
      let rest = buildFlows(list, cats, categories).net;
      for (const tx of list) {
        const cid = cats.get(tx.id)?.categoryId;
        if (cid && cid !== SAVINGS_ID && saving.has(cid)) rest += tx.amount;
      }
      value = target.kind === 'savedRest' ? rest : -rest;
    } else {
      const f = buildFlows(list, cats, categories);
      // The hub carries income, withdrawals from savings categories, and any shortfall.
      if (target.kind === 'hub') value = f.income + f.fromSavings;
      else value = target.kind === 'saved' ? f.net : f.fromSavings;
    }
    return { ...bucket, value: Math.round(value * 100) / 100 };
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
