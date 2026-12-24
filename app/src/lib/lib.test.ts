import { describe, expect, it } from 'vitest';
import { applyMapping, guessMapping, parseAmount, parseCsvText, parseDate, toTransactions } from './csv';
import { categorize } from './categorize';
import { buildFlows, monthBuckets, monthKeys, monthlySeries, seriesTargetFor } from './flows';
import { findMatchedTransfers } from './transfers';
import { DEFAULT_CATEGORIES, defaultRules } from './defaults';
import type { AppState, Rule, Transaction } from '../types';

/** Categories as saved before nesting (version 1), when each had a kind. */
const LEGACY_V1_CATEGORIES = [
  { id: 'salary', name: 'Salary', kind: 'income' },
  { id: 'uncat-income', name: 'Other income', kind: 'income' },
  { id: 'taxes', name: 'Taxes', kind: 'expense' },
  { id: 'groceries', name: 'Groceries', kind: 'expense' },
  { id: 'uncat-expense', name: 'Uncategorized', kind: 'expense' },
  { id: 'transfer', name: 'Transfers & card payments', kind: 'transfer' },
  { id: 'investments', name: 'Investment buys/sells', kind: 'transfer' },
];

describe('parseAmount', () => {
  it.each([
    ['$1,234.56', 1234.56],
    ['-45.00', -45],
    ['(12.50)', -12.5],
    ['+3', 3],
    ['$-7.10', -7.1],
    ['20.00-', -20],
    ['', null],
    ['--', null],
    ['abc', null],
  ])('%s → %s', (raw, expected) => expect(parseAmount(raw)).toBe(expected));
});

describe('parseDate', () => {
  it.each([
    ['2025-03-04', '2025-03-04'],
    ['03/04/2025', '2025-03-04'],
    ['3/4/25', '2025-03-04'],
    ['Mar 4, 2025', '2025-03-04'],
    ['04-Mar-2025', '2025-03-04'],
    ['03/04/2025 as of 03/03/2025', '2025-03-04'],
    ['02/30/2025', null],
    ['Total', null],
  ])('%s → %s', (raw, expected) => expect(parseDate(raw)).toBe(expected));
});

describe('CSV mapping', () => {
  it('handles a credit card export where purchases are positive', () => {
    const rows = parseCsvText('Date,Description,Amount\n01/02/2025,TRADER JOE S #123,45.10\n01/03/2025,PAYMENT THANK YOU,-500.00\n01/05/2025,NETFLIX.COM,15.49\n');
    const m = guessMapping(rows);
    expect(m.invert).toBe(true);
    const { rows: parsed } = applyMapping(rows, m);
    expect(parsed.map((r) => r.amount)).toEqual([-45.1, 500, -15.49]);
  });

  it('finds the header after preamble lines and handles debit/credit columns', () => {
    const rows = parseCsvText(
      'Account Summary,,,\n"Checking ...1234",,,\n\nPosting Date,Details,Debit,Credit\n2025-01-15,ACME CORP PAYROLL,,3000.00\n2025-01-16,RENT PAYMENT,2200.00,\nTotal,,2200.00,3000.00\n',
    );
    const m = guessMapping(rows);
    expect(m.headerRow).toBe(2);
    const { rows: parsed, skipped } = applyMapping(rows, m);
    expect(parsed).toEqual([
      { date: '2025-01-15', description: 'ACME CORP PAYROLL', amount: 3000 },
      { date: '2025-01-16', description: 'RENT PAYMENT', amount: -2200 },
    ]);
    expect(skipped).toBe(1);
  });

  it('produces stable ids so re-imports dedupe, while keeping identical same-day rows', () => {
    const rows = [
      { date: '2025-01-01', description: 'COFFEE', amount: -4 },
      { date: '2025-01-01', description: 'COFFEE', amount: -4 },
    ];
    const a = toTransactions(rows, 'acct1');
    const b = toTransactions(rows, 'acct1');
    expect(a[0].id).not.toBe(a[1].id);
    expect(a.map((t) => t.id)).toEqual(b.map((t) => t.id));
  });
});

describe('categorize', () => {
  const tx = (description: string, amount: number, accountId = 'cc'): Transaction => ({ id: description, accountId, date: '2025-01-01', description, amount });
  const rules = defaultRules();

  it('uses first matching rule (specific before general)', () => {
    expect(categorize(tx('UBER EATS 123', -20), rules).categoryId).toBe('restaurants');
    expect(categorize(tx('UBER TRIP', -20), rules).categoryId).toBe('transport');
  });
  it('matches a plain case-insensitive substring, regardless of account or direction', () => {
    const r: Rule[] = [{ id: 'r', pattern: 'venmo', categoryId: 'rent' }];
    expect(categorize(tx('VENMO', -100), r).categoryId).toBe('rent');
    expect(categorize(tx('Paid via Venmo', 100, 'brk'), r).categoryId).toBe('rent');
    expect(categorize(tx('YOU BOUGHT VTI', -1000, 'brk'), rules).categoryId).toBe('investments');
  });
  it('lowercases rule patterns and drops old scope/direction fields when loading', () => {
    const s = normalizeState({ rules: [{ id: 'r', pattern: 'Trader JOE', categoryId: 'groceries', scope: 'acct:x', direction: 'out' }] });
    expect(s.rules).toEqual([{ id: 'r', pattern: 'trader joe', categoryId: 'groceries' }]);
  });
  it('lets a manual override beat every rule, unless its category is gone', () => {
    const r: Rule[] = [{ id: 'r', pattern: 'venmo', categoryId: 'rent' }];
    expect(categorize({ ...tx('VENMO', -100), override: 'travel' }, r)).toEqual({ categoryId: 'travel', source: 'override' });
    expect(categorize({ ...tx('VENMO', -100), override: 'gone' }, r, new Set(['rent'])).categoryId).toBe('rent');
  });
});

describe('buildFlows', () => {
  it('balances income against expenses, nets refunds, and skips transfers', () => {
    const txs: Transaction[] = [
      { id: '1', accountId: 'a', date: '2025-01-01', description: '', amount: 5000 },
      { id: '2', accountId: 'a', date: '2025-01-02', description: '', amount: -1000 },
      { id: '3', accountId: 'a', date: '2025-01-03', description: '', amount: -300 },
      { id: '4', accountId: 'a', date: '2025-01-04', description: '', amount: 50 },
      { id: '5', accountId: 'a', date: '2025-01-05', description: '', amount: -2000 },
    ];
    const cats = new Map([
      ['1', { categoryId: 'salary', source: 'rule' as const }],
      ['2', { categoryId: 'taxes', source: 'rule' as const }],
      ['3', { categoryId: 'shopping', source: 'rule' as const }],
      ['4', { categoryId: 'shopping', source: 'rule' as const }],
      ['5', { categoryId: 'transfer', source: 'rule' as const }],
    ]);
    const f = buildFlows(txs, cats, DEFAULT_CATEGORIES);
    expect(f.income).toBe(5000);
    expect(f.expenses).toBe(1250);
    expect(f.taxes).toBe(1000);
    expect(f.net).toBe(3750);
    expect(f.transferCount).toBe(1);
    const saved = f.links.find((l) => l.target === '__saved');
    expect(saved?.value).toBe(3750);
  });
});

import { applyImport, describeRange, moveImport, removeImport } from './imports';
import { emptyState } from './defaults';

describe('import history', () => {
  it('records counts, dedupes on re-import, and removing an import deletes only it and its entry', () => {
    let s: AppState = { ...emptyState(), accounts: [{ id: 'a', name: 'Card' }] };
    const rows = [
      { date: '2026-01-02', description: 'X', amount: -10 },
      { date: '2026-01-05', description: 'Y', amount: 25 },
    ];
    const first = applyImport(s, { fileName: 'jan.csv', source: 'file', accountId: 'a', rows, skipped: 2 });
    s = first.state;
    expect(first.record).toMatchObject({ fileName: 'jan.csv', accountName: 'Card', rows: 2, added: 2, duplicates: 0, skipped: 2, dateFrom: '2026-01-02', dateTo: '2026-01-05', net: 15 });

    const more = [...rows, { date: '2026-02-01', description: 'Z', amount: -4 }];
    const second = applyImport(s, { fileName: 'jan-feb.csv', source: 'file', accountId: 'a', rows: more, skipped: 0 });
    s = second.state;
    expect(second.record).toMatchObject({ added: 1, duplicates: 2, net: -4 });
    expect(s.imports.map((r) => r.fileName)).toEqual(['jan-feb.csv', 'jan.csv']);

    s = removeImport(s, first.record.id);
    expect(s.transactions.map((t) => t.description)).toEqual(['Z']);
    expect(s.imports.map((r) => r.fileName)).toEqual(['jan-feb.csv']);
  });

  it('drops imports that older versions kept in the history as removed', () => {
    const s = applyImport(emptyState(), { fileName: 'jan.csv', source: 'file', accountId: 'a', rows: [], skipped: 0 }).state;
    const old = { ...s, imports: [...s.imports, { ...s.imports[0], id: 'gone', removedAt: '2026-01-01T00:00:00Z' }] };
    expect(normalizeState(old).imports).toEqual(s.imports);
  });
});

import { normalizeState } from './storage';

describe('normalizeState', () => {
  it('keeps manual category overrides and drops malformed ones', () => {
    const s = normalizeState({
      transactions: [
        { id: '1', accountId: 'a', date: '2026-01-01', description: 'X', amount: -1, override: 'travel' },
        { id: '2', accountId: 'a', date: '2026-01-01', description: 'Y', amount: -1, override: '' },
      ],
    });
    expect(s.transactions[0].override).toBe('travel');
    expect(s.transactions[1]).not.toHaveProperty('override');
    expect(s.imports).toEqual([]);
  });
});

describe('monthlySeries', () => {
  const txs: Transaction[] = [
    { id: '1', accountId: 'a', date: '2025-01-01', description: '', amount: 5000 },
    { id: '2', accountId: 'a', date: '2025-01-15', description: '', amount: -300 },
    { id: '3', accountId: 'a', date: '2025-03-02', description: '', amount: -6000 },
    { id: '4', accountId: 'a', date: '2025-03-09', description: '', amount: 40 },
  ];
  const cats = new Map([
    ['1', { categoryId: 'salary', source: 'rule' as const }],
    ['2', { categoryId: 'shopping', source: 'rule' as const }],
    ['3', { categoryId: 'shopping', source: 'rule' as const }],
    ['4', { categoryId: 'shopping', source: 'rule' as const }],
  ]);

  it('fills every month in the range, including empty ones', () => {
    expect(monthKeys(['2024-11-30', '2025-02-01'])).toEqual(['2024-11', '2024-12', '2025-01', '2025-02']);
  });

  it('charts a category, the hub and the signed net', () => {
    const shop = monthlySeries(txs, cats, DEFAULT_CATEGORIES, seriesTargetFor('out:shopping')!);
    expect(shop).toEqual([
      { month: '2025-01', from: '2025-01-01', to: '2025-01-31', value: 300 },
      { month: '2025-02', from: '2025-02-01', to: '2025-02-28', value: 0 },
      { month: '2025-03', from: '2025-03-01', to: '2025-03-09', partial: true, value: 5960 },
    ]);
    const hub = monthlySeries(txs, cats, DEFAULT_CATEGORIES, seriesTargetFor('__hub')!);
    expect(hub.map((p) => p.value)).toEqual([5000, 0, 5960]);
    const saved = monthlySeries(txs, cats, DEFAULT_CATEGORIES, seriesTargetFor('__saved')!);
    expect(saved.map((p) => p.value)).toEqual([4700, 0, -5960]);
  });

  it('splits a range that ends mid-month into equal months counted back from its end', () => {
    // "Last 12 months" on 2026-12-20.
    const b = monthBuckets([], { from: '2025-12-21', to: '2026-12-20' });
    expect(b).toHaveLength(12);
    expect(b.at(-1)).toEqual({ month: '2026-12', from: '2026-11-20', to: '2026-12-20' });
    expect(b[0]).toEqual({ month: '2026-01', from: '2025-12-21', to: '2026-01-19' });
    for (let i = 1; i < b.length; i++) {
      const prevEnd = Date.parse(b[i - 1].to);
      expect(Date.parse(b[i].from) - prevEnd).toBe(86_400_000);
      const days = (Date.parse(b[i].to) - Date.parse(b[i].from)) / 86_400_000 + 1;
      expect(days === 30 || days === 31).toBe(true);
    }
    // The same preset a few days later gives the same shape, just shifted.
    const later = monthBuckets([], { from: '2025-12-25', to: '2026-12-24' });
    expect(later.map((x) => x.month)).toEqual(b.map((x) => x.month));
    expect(later.some((x) => x.partial)).toBe(false);
  });

  it('marks a short first bucket as partial and buckets transactions by date', () => {
    const b = monthBuckets([], { from: '2026-01-01', to: '2026-12-20' });
    expect(b[0]).toMatchObject({ from: '2026-01-01', partial: true });
    const series = monthlySeries(txs, cats, DEFAULT_CATEGORIES, seriesTargetFor('out:shopping')!, { from: '2025-01-01', to: '2025-03-10' });
    expect(series.map((p) => [p.from, p.to, p.value])).toEqual([
      ['2025-01-01', '2025-01-08', 0],
      ['2025-01-09', '2025-02-07', 300],
      ['2025-02-08', '2025-03-10', 5960],
    ]);
  });

  it('keeps calendar months for a range of whole months', () => {
    expect(monthBuckets([], { from: '2025-01-01', to: '2025-12-31' }).map((x) => x.month)).toEqual(monthKeys(['2025-01-01', '2025-12-31']));
  });

  it('rolls a parent up the way the diagram does, leaving out children whose net is refunds', () => {
    const t2: Transaction[] = [
      { id: 'a', accountId: 'a', date: '2025-01-05', description: '', amount: -100 },
      { id: 'b', accountId: 'a', date: '2025-02-05', description: '', amount: -50 },
      { id: 'c', accountId: 'a', date: '2025-02-06', description: '', amount: 80 },
    ];
    const c2 = new Map([
      ['a', { categoryId: 'groceries', source: 'rule' as const }],
      ['b', { categoryId: 'groceries', source: 'rule' as const }],
      ['c', { categoryId: 'shopping', source: 'rule' as const }],
    ]);
    const parent = buildFlows(t2, c2, DEFAULT_CATEGORIES).totals.find((t) => t.category.id === 'expenses')!;
    const series = monthlySeries(t2, c2, DEFAULT_CATEGORIES, seriesTargetFor('out:expenses')!);
    expect(series.map((p) => p.value)).toEqual([100, 50]);
    expect(series.reduce((a, p) => a + p.value, 0)).toBe(parent.total);
  });
});

describe('moveImport', () => {
  it('moves an import to another account, dropping duplicates there', () => {
    let s: AppState = {
      ...emptyState(),
      accounts: [
        { id: 'a', name: 'Card' },
        { id: 'b', name: 'Checking' },
      ],
    };
    const rows = [
      { date: '2026-01-02', description: 'X', amount: -10 },
      { date: '2026-01-05', description: 'Y', amount: 25 },
    ];
    s = applyImport(s, { fileName: 'b.csv', source: 'file', accountId: 'b', rows: rows.slice(0, 1), skipped: 0 }).state;
    const wrong = applyImport(s, { fileName: 'a.csv', source: 'file', accountId: 'a', rows, skipped: 0 });
    const res = moveImport(wrong.state, wrong.record.id, 'b');
    expect(res).toMatchObject({ moved: 1, duplicates: 1 });
    expect(res.state.transactions.every((t) => t.accountId === 'b')).toBe(true);
    expect(res.state.transactions).toHaveLength(2);
    expect(res.state.imports.find((r) => r.id === wrong.record.id)).toMatchObject({ accountId: 'b', accountName: 'Checking' });

    expect(removeImport(res.state, wrong.record.id).imports.map((r) => r.fileName)).toEqual(['b.csv']);
  });

  it('describes time ranges', () => {
    expect(describeRange('2026-01-02', '2026-01-31').span).toBe('30 days');
    expect(describeRange('2025-04-01', '2026-03-31').span).toBe('12 months');
    expect(describeRange('', '')).toEqual({ range: '—', span: '' });
  });
});

import { categoryTree, descendantIds, parentOptions, resolveParents } from './hierarchy';
import type { Category } from '../types';

describe('category hierarchy', () => {
  const tx = (id: string, amount: number): Transaction => ({ id, accountId: 'a', date: '2025-01-01', description: '', amount });

  it('rolls nested expenses up into their parent and draws parent → child links', () => {
    const txs = [tx('1', 5000), tx('2', -1000), tx('3', -300), tx('4', -200), tx('5', 50)];
    const cats = new Map([
      ['1', { categoryId: 'salary', source: 'rule' as const }],
      ['2', { categoryId: 'taxes', source: 'rule' as const }],
      ['3', { categoryId: 'groceries', source: 'rule' as const }],
      ['4', { categoryId: 'rent', source: 'rule' as const }],
      ['5', { categoryId: 'groceries', source: 'rule' as const }],
    ]);
    const f = buildFlows(txs, cats, DEFAULT_CATEGORIES);
    expect(f.expenses).toBe(1450);
    expect(f.net).toBe(3550);
    const link = (s: string, t: string) => f.links.find((l) => l.source === s && l.target === t)?.value;
    expect(link('__hub', 'out:expenses')).toBe(450);
    expect(link('__hub', 'out:taxes')).toBe(1000);
    expect(link('out:expenses', 'out:groceries')).toBe(250);
    expect(link('out:expenses', 'out:rent')).toBe(200);
    expect(link('__hub', 'out:groceries')).toBeUndefined();
    expect(f.nodes.find((n) => n.id === 'out:groceries')?.column).toBe(2);
    expect(f.nodes.find((n) => n.id === '__saved')?.column).toBe(1);
    const exp = f.totals.find((t) => t.category.id === 'expenses')!;
    expect(exp).toMatchObject({ total: 450, count: 3, ownCount: 0, depth: 0, hasChildren: true });
  });

  it('nests income categories on the left', () => {
    const categories: Category[] = [
      { id: 'work', name: 'Work' },
      { id: 'salary', name: 'Salary', parentId: 'work' },
      { id: 'bonus', name: 'Bonus', parentId: 'work' },
    ];
    const f = buildFlows(
      [tx('1', 100), tx('2', 30)],
      new Map([
        ['1', { categoryId: 'salary', source: 'rule' as const }],
        ['2', { categoryId: 'bonus', source: 'rule' as const }],
      ]),
      categories,
    );
    expect(f.income).toBe(130);
    expect(f.links.find((l) => l.source === 'in:work')).toMatchObject({ target: '__hub', value: 130 });
    expect(f.nodes.find((n) => n.id === 'in:salary')?.column).toBe(-2);
  });

  it('ignores cycles and missing parents, and keeps Excluded at the top level', () => {
    const categories: Category[] = [
      { id: 'a', name: 'A', parentId: 'b' },
      { id: 'b', name: 'B', parentId: 'a' },
      { id: 'c', name: 'C', parentId: 'nope' },
      { id: 'excluded', name: 'Excluded', parentId: 'c' },
    ];
    const p = resolveParents(categories);
    expect([p.get('a'), p.get('b')].filter(Boolean)).toHaveLength(1);
    expect(p.get('c')).toBeUndefined();
    expect(p.get('excluded')).toBeUndefined();
    expect(categoryTree(categories)).toHaveLength(4);
  });

  it('lists descendants and valid parents', () => {
    expect(descendantIds(DEFAULT_CATEGORIES, 'expenses').has('groceries')).toBe(true);
    expect(descendantIds(DEFAULT_CATEGORIES, 'expenses').has('taxes')).toBe(false);
    const opts = parentOptions(DEFAULT_CATEGORIES, 'expenses').map((c) => c.id);
    expect(opts).toContain('taxes');
    expect(opts).not.toContain('groceries');
    expect(opts).toContain('salary');
    expect(parentOptions(DEFAULT_CATEGORIES, 'excluded')).toEqual([]);
  });

  it('groups everything but taxes under Expenses when loading older data', () => {
    const old = [...LEGACY_V1_CATEGORIES, { id: 'kids', name: 'Childcare', kind: 'expense' }];
    const s = normalizeState({ version: 1, categories: old as Category[], transactions: [] });
    expect(s.version).toBe(3);
    const byId = new Map(s.categories.map((c) => [c.id, c]));
    expect(byId.get('expenses')).toBeDefined();
    expect(byId.get('kids')?.parentId).toBe('expenses');
    expect(byId.get('uncat-expense')?.parentId).toBe('expenses');
    expect(byId.get('taxes')?.parentId).toBeUndefined();
    expect(byId.get('salary')?.parentId).toBeUndefined();
    // Kinds are gone; transfer categories move under Excluded.
    expect(s.categories.some((c) => 'kind' in c)).toBe(false);
    expect(byId.get('transfer')?.parentId).toBe('excluded');
    expect(byId.get('investments')?.parentId).toBe('excluded');
    expect(byId.get('excluded')?.parentId).toBeUndefined();
    // Already-migrated data is left alone, even if the user removed every parent.
    const flat = normalizeState({ ...s, categories: s.categories.map(({ parentId: _p, ...c }) => c) });
    expect(flat.categories.some((c) => c.parentId)).toBe(false);
  });
});

describe('sides inferred from the sign of each top-level category', () => {
  const tx = (id: string, amount: number): Transaction => ({ id, accountId: 'a', date: '2025-01-01', description: '', amount });
  const categories: Category[] = [
    { id: 'side', name: 'Side gig' },
    { id: 'gig-pay', name: 'Gig pay', parentId: 'side' },
    { id: 'gig-costs', name: 'Gig costs', parentId: 'side' },
    { id: 'home', name: 'Home' },
    { id: 'excluded', name: 'Excluded' },
    { id: 'cc', name: 'Card payments', parentId: 'excluded' },
  ];
  const cats = (m: Record<string, string>) => new Map(Object.entries(m).map(([k, v]) => [k, { categoryId: v, source: 'rule' as const }]));

  it('puts net-positive top-level categories on the income side and net-negative ones on the spending side', () => {
    const f = buildFlows(
      [tx('1', 1000), tx('2', -200), tx('3', -300), tx('4', 25), tx('5', -999)],
      cats({ 1: 'gig-pay', 2: 'gig-costs', 3: 'home', 4: 'home', 5: 'cc' }),
      categories,
    );
    expect(f.income).toBe(1000);
    expect(f.expenses).toBe(275);
    expect(f.transferCount).toBe(1);
    expect(f.totals.find((t) => t.category.id === 'side')).toMatchObject({ side: 'in', total: 1000 });
    expect(f.totals.find((t) => t.category.id === 'gig-costs')).toMatchObject({ side: 'in', total: -200 });
    expect(f.totals.find((t) => t.category.id === 'home')).toMatchObject({ side: 'out', total: 275 });
    expect(f.links.find((l) => l.source === 'in:side')).toMatchObject({ target: '__hub', value: 1000 });
    expect(f.links.find((l) => l.target === 'out:home')).toMatchObject({ source: '__hub', value: 275 });
    expect(f.nodes.some((n) => n.id.endsWith(':cc'))).toBe(false);
  });

  it('moves a category to the other side when its net flips', () => {
    const f = buildFlows([tx('1', 100), tx('2', -400)], cats({ 1: 'gig-pay', 2: 'gig-costs' }), categories);
    expect(f.totals.find((t) => t.category.id === 'side')).toMatchObject({ side: 'out', total: 400 });
    expect(f.links.find((l) => l.target === 'out:side')).toMatchObject({ source: '__hub', value: 400 });
    expect(f.income).toBe(0);
    expect(f.net).toBe(-400);
  });

  it('uses the side for month-by-month values', () => {
    expect(monthlySeries([tx('1', 1000), tx('2', -200)], cats({ 1: 'gig-pay', 2: 'gig-costs' }), categories, { kind: 'category', categoryId: 'side' })).toMatchObject([
      { month: '2025-01', value: 1000 },
    ]);
    expect(monthlySeries([tx('3', -300)], cats({ 3: 'home' }), categories, { kind: 'category', categoryId: 'home' })).toMatchObject([{ month: '2025-01', value: 300 }]);
  });
});

describe('monthlySeries with nested categories', () => {
  it("includes a parent's children", () => {
    const txs: Transaction[] = [
      { id: '1', accountId: 'a', date: '2025-01-03', description: '', amount: -100 },
      { id: '2', accountId: 'a', date: '2025-01-09', description: '', amount: -40 },
      { id: '3', accountId: 'a', date: '2025-01-10', description: '', amount: -500 },
    ];
    const cats = new Map([
      ['1', { categoryId: 'groceries', source: 'rule' as const }],
      ['2', { categoryId: 'restaurants', source: 'rule' as const }],
      ['3', { categoryId: 'taxes', source: 'rule' as const }],
    ]);
    expect(monthlySeries(txs, cats, DEFAULT_CATEGORIES, { kind: 'category', categoryId: 'expenses' })).toMatchObject([{ month: '2025-01', value: 140 }]);
  });
});

describe('averageMonthlyExpenses', () => {
  it('averages the Expenses category over the last 12 months of data', async () => {
    const { averageMonthlyExpenses } = await import('./flows');
    const categories = [
      { id: 'expenses', name: 'Expenses' },
      { id: 'food', name: 'Food', parentId: 'expenses' },
      { id: 'taxes', name: 'Taxes' },
      { id: 'pay', name: 'Pay' },
    ] as never[];
    const txs = [
      { id: 'old', date: '2024-12-15', amount: -9999 },
      ...Array.from({ length: 12 }, (_, i) => ({ id: `f${i}`, date: `2025-${String(i + 1).padStart(2, '0')}-10`, amount: -1000 })),
      { id: 'tax', date: '2025-04-15', amount: -12000 },
      { id: 'p', date: '2025-06-01', amount: 5000 },
    ] as never[];
    const cats = new Map<string, never>(
      (txs as { id: string; amount: number }[]).map((t) => [
        t.id,
        { categoryId: t.amount > 0 ? 'pay' : t.id === 'tax' ? 'taxes' : 'food' } as never,
      ]),
    );
    expect(averageMonthlyExpenses(txs, cats, categories)).toEqual({ monthly: 1000, months: 12 });
    expect(averageMonthlyExpenses([], cats, categories)).toBeNull();
  });
});

import { backupFileName, createBackup, createExport, parseBackup, restoreBackup } from './backup';

describe('backup export/import', () => {
  const withData = (): AppState => {
    const s = emptyState();
    s.accounts = [{ id: 'acct-1', name: 'Card' }];
    s.transactions = [{ id: 'tx-1', accountId: 'acct-1', date: '2026-01-02', description: 'Daycare', amount: -500 }];
    s.categories = [...s.categories, { id: 'cat-child', name: 'Childcare' }];
    s.rules = [{ id: 'r-child', pattern: 'daycare', categoryId: 'cat-child' }, ...s.rules];
    s.mappings = { sig: { headerRow: 0, date: 0, description: [1], amount: 2, debit: -1, credit: -1, invert: false } };
    return s;
  };

  it('round-trips the full state', () => {
    const s = withData();
    const b = parseBackup(JSON.stringify(createBackup(s)));
    expect(b.contents).toBe('all');
    expect(b.invalid).toEqual({});
    const { state } = restoreBackup(emptyState(), b, 'replace');
    expect(state.accounts).toEqual(s.accounts);
    expect(state.transactions).toEqual(s.transactions);
    expect(state.rules).toEqual(s.rules);
    expect(state.categories).toEqual(s.categories);
    expect(state.mappings).toEqual(s.mappings);
  });

  it('exports only the chosen accounts, and merges them back without touching others', () => {
    const s = withData();
    s.accounts.push({ id: 'acct-2', name: 'Checking' });
    s.transactions.push({ id: 'tx-2', accountId: 'acct-2', date: '2026-01-03', description: 'Secret', amount: -9 });
    const imp = (id: string, accountId: string, accountName: string) => ({
      id, accountId, accountName, at: '2026-02-01T00:00:00Z', fileName: 'f.csv', source: 'file' as const,
      rows: 1, added: 1, duplicates: 0, skipped: 0, dateFrom: '2026-01-02', dateTo: '2026-01-02', net: -1,
    });
    s.imports = [imp('imp-1', 'acct-1', 'Card'), imp('imp-2', 'acct-2', 'Checking')];

    const file = createExport(s, { accountIds: new Set(['acct-1']), rules: true });
    expect(backupFileName(file, new Date('2026-03-04T12:00:00Z'))).toBe('finance-sankey-accounts-2026-03-04.json');
    expect(JSON.stringify(file)).not.toMatch(/Secret|Checking|acct-2/);
    const b = parseBackup(JSON.stringify(file));
    expect(b.partial).toBe(true);
    expect(b.transactions.map((t) => t.id)).toEqual(['tx-1']);
    expect(b.imports.map((r) => r.id)).toEqual(['imp-1']);
    expect(b.rules).toEqual(s.rules);

    const other = { ...s, accounts: [s.accounts[1]], transactions: [s.transactions[1]], imports: [s.imports[1]] };
    const { state } = restoreBackup(other, b, 'merge');
    expect(state.accounts.map((a) => a.id)).toEqual(['acct-2', 'acct-1']);
    expect(state.transactions.map((t) => t.id)).toEqual(['tx-2', 'tx-1']);

    // Choosing every account is just a full backup.
    const all = new Set(['acct-1', 'acct-2']);
    expect(createExport(s, { accountIds: all, rules: true })).toMatchObject({ contents: 'all', data: s });
    expect(createExport(s, { accountIds: all, rules: true }).partial).toBeUndefined();
    expect(createExport(s, { accountIds: new Set(), rules: true }).contents).toBe('rules');
  });

  it('exports transactions without rules, which leave the current rules and categories alone', () => {
    const s = withData();
    s.transactions = [{ ...s.transactions[0], override: 'cat-child' }];
    const file = createExport(s, { accountIds: new Set(['acct-1']), rules: false });
    expect(file.data.rules).toBeUndefined();
    expect(file.data.categories).toBeUndefined();
    const b = parseBackup(JSON.stringify(file));
    expect(b.contents).toBe('transactions');
    for (const mode of ['merge', 'replace'] as const) {
      const current = emptyState();
      const { state } = restoreBackup(current, b, mode);
      expect(state.rules).toEqual(current.rules);
      expect(state.categories).toEqual(current.categories);
      expect(state.transactions).toHaveLength(1);
      // Its hand-picked category doesn't exist here.
      expect(state.transactions[0].override).toBeUndefined();
      expect(restoreBackup(s, b, mode).state.transactions[0].override).toBe('cat-child');
    }
  });

  it('accepts bare-state files from earlier versions', () => {
    const b = parseBackup(JSON.stringify(withData()));
    expect(b.exportedAt).toBeNull();
    expect(b.transactions).toHaveLength(1);
  });

  it('rejects files that are not backups and drops malformed entries', () => {
    expect(() => parseBackup('nope')).toThrow(/valid JSON/);
    expect(() => parseBackup('{"foo":1}')).toThrow(/Not a Finance Sankey/);
    expect(() => parseBackup(JSON.stringify({ app: 'finance-sankey', format: 99, data: {} }))).toThrow(/newer version/);
    const file = createBackup(withData());
    (file.data.transactions as unknown[]).push({ id: 'bad', amount: 'x' }, { ...file.data.transactions![0] });
    const b = parseBackup(JSON.stringify(file));
    expect(b.transactions).toHaveLength(1);
    expect(b.invalid).toEqual({ transactions: 2 });
  });

  it('rules-only backups leave transactions alone', () => {
    const src = withData();
    const b = parseBackup(JSON.stringify(createBackup(src, 'rules')));
    expect(b.contents).toBe('rules');
    expect(b.transactions).toEqual([]);
    const target = emptyState();
    target.transactions = [{ id: 'tx-9', accountId: 'a', date: '2026-02-01', description: 'X', amount: -1 }];
    const { state } = restoreBackup(target, b, 'replace');
    expect(state.transactions).toEqual(target.transactions);
    expect(state.rules).toEqual(src.rules);
  });

  it('merges without duplicating, matching categories by name and keeping current rule priority', () => {
    const current = emptyState();
    current.categories.push({ id: 'cat-mine', name: 'childcare' });
    current.rules = [{ id: 'r-0', pattern: 'nanny', categoryId: 'cat-mine' }, ...current.rules];
    const b = parseBackup(JSON.stringify(createBackup(withData())));
    const { state, added } = restoreBackup(current, b, 'merge');
    expect(added).toEqual({ accounts: 1, transactions: 1, imports: 0, categories: 0, rules: 1 });
    expect(state.categories.filter((c) => c.name.toLowerCase() === 'childcare')).toHaveLength(1);
    expect(state.rules[0].id).toBe('r-0');
    expect(state.rules[state.rules.length - 1]).toMatchObject({ pattern: 'daycare', categoryId: 'cat-mine' });
    // Merging the same file again adds nothing.
    expect(restoreBackup(state, b, 'merge').added).toEqual({ accounts: 0, transactions: 0, imports: 0, categories: 0, rules: 0 });
  });
});

describe('backup with nested categories and overrides', () => {
  it('keeps parents and per-transaction categories, remapping them on merge', () => {
    const src = emptyState();
    src.accounts = [{ id: 'a1', name: 'Card' }];
    src.categories = [...src.categories, { id: 'kids', name: 'Kids', parentId: 'expenses' }, { id: 'camp', name: 'Camp', parentId: 'kids' }];
    src.transactions = [{ id: 't1', accountId: 'a1', date: '2026-03-01', description: 'Camp', amount: -200, override: 'camp' }];
    const b = parseBackup(JSON.stringify(createBackup(src)));
    expect(restoreBackup(emptyState(), b, 'replace').state.categories).toEqual(src.categories);

    const current = emptyState();
    current.categories.push({ id: 'my-kids', name: 'kids' });
    const { state } = restoreBackup(current, b, 'merge');
    expect(state.categories.find((c) => c.id === 'camp')?.parentId).toBe('my-kids');
    expect(state.transactions[0].override).toBe('camp');
  });

  it('groups expenses under a parent when importing a backup from before nesting', () => {
    const old = { version: 1, accounts: [], transactions: [], categories: LEGACY_V1_CATEGORIES };
    const b = parseBackup(JSON.stringify(old));
    expect(b.categories.find((c) => c.id === 'groceries')?.parentId).toBe('expenses');
    expect(b.categories.find((c) => c.id === 'transfer')?.parentId).toBe('excluded');
  });

  it('replaces kinds with the Excluded parent when importing a version 2 backup', () => {
    const v2 = {
      version: 2,
      accounts: [],
      transactions: [],
      categories: [
        { id: 'pay', name: 'Pay', kind: 'income' },
        { id: 'moves', name: 'Moves', kind: 'transfer' },
        { id: 'cc', name: 'Card payments', kind: 'transfer', parentId: 'moves' },
        { id: 'odd', name: 'Odd', kind: 'expense', parentId: 'pay' },
      ],
    };
    const b = parseBackup(JSON.stringify(v2));
    const byId = new Map(b.categories.map((c) => [c.id, c]));
    expect(byId.get('moves')?.parentId).toBe('excluded');
    expect(byId.get('cc')?.parentId).toBe('moves');
    // A parent of another kind used to be ignored, so it's dropped rather than suddenly applied.
    expect(byId.get('odd')?.parentId).toBeUndefined();
    expect(byId.get('pay')).toEqual({ id: 'pay', name: 'Pay' });
  });
});

describe('findMatchedTransfers', () => {
  const tx = (id: string, date: string, amount: number, accountId = 'a'): Transaction => ({ id, accountId, date, description: id, amount });

  it('pairs equal and opposite amounts on the same date', () => {
    const m = findMatchedTransfers([tx('out', '2025-01-05', -500, 'chk'), tx('in', '2025-01-05', 500, 'card'), tx('other', '2025-01-05', -20)]);
    expect([...m].sort()).toEqual(['in', 'out']);
  });

  it('ignores dates more than 4 days apart, same sign, or different amounts', () => {
    expect(
      findMatchedTransfers([
        tx('a', '2025-01-05', -500),
        tx('b', '2025-01-10', 500),
        tx('c', '2025-01-07', 100),
        tx('d', '2025-01-07', 100),
        tx('e', '2025-01-08', -10),
        tx('f', '2025-01-08', 10.01),
      ]).size,
    ).toBe(0);
  });

  it('uses each transaction in at most one pair, preferring other accounts', () => {
    const m = findMatchedTransfers([tx('n1', '2025-01-05', -50, 'chk'), tx('p1', '2025-01-05', 50, 'chk'), tx('p2', '2025-01-05', 50, 'card')]);
    expect([...m].sort()).toEqual(['n1', 'p2']);
  });

  it('pairs up to 4 days apart, preferring the closest date', () => {
    expect([...findMatchedTransfers([tx('out', '2025-01-30', -75, 'chk'), tx('in', '2025-02-03', 75, 'card')])].sort()).toEqual(['in', 'out']);
    const m = findMatchedTransfers([tx('n', '2025-01-05', -75, 'chk'), tx('far', '2025-01-08', 75, 'card'), tx('near', '2025-01-06', 75, 'card')]);
    expect([...m].sort()).toEqual(['n', 'near']);
  });
});

import { adoptUntracked, assignImport, renameAccount, suggestAccountName } from './accounts';

describe('accounts of imports', () => {
  const row = (description: string, amount = -5) => ({ date: '2026-01-02', description, amount });
  /** Imports "a" and "b" in Visa and "c" in Checking. */
  const base = () => {
    let s: AppState = { ...emptyState(), accounts: [{ id: 'v', name: 'Visa' }, { id: 'c', name: 'Checking' }] };
    const ids: Record<string, string> = {};
    for (const [file, accountId] of [['a', 'v'], ['b', 'v'], ['c', 'c']]) {
      const res = applyImport(s, { fileName: `${file}.csv`, source: 'file', accountId, rows: [row(file), row('shared', file === 'b' ? -6 : -7)], skipped: 0 });
      s = res.state;
      ids[file] = res.record.id;
    }
    return { s, ids };
  };
  const accountOf = (s: AppState, importId: string) => s.accounts.find((a) => a.id === s.imports.find((r) => r.id === importId)!.accountId)?.name;

  it('gives one import a new account, leaving the others in the old one', () => {
    const { s, ids } = base();
    const { state } = assignImport(s, ids.a, '  Joint card ');
    expect(accountOf(state, ids.a)).toBe('Joint card');
    expect(accountOf(state, ids.b)).toBe('Visa');
    const acct = state.accounts.find((a) => a.name === 'Joint card')!;
    expect(state.transactions.filter((t) => t.importId === ids.a).every((t) => t.accountId === acct.id)).toBe(true);
  });

  it('renames in place when the import is all the account holds', () => {
    const { s, ids } = base();
    const { state } = assignImport(s, ids.c, 'Main checking');
    expect(state.accounts).toEqual([{ id: 'v', name: 'Visa' }, { id: 'c', name: 'Main checking' }]);
    expect(state.transactions).toBe(s.transactions);
  });

  it('joins an existing account whatever the case, drops duplicates and the emptied account', () => {
    const { s, ids } = base();
    const { state, duplicates } = assignImport(s, ids.c, 'visa');
    expect(duplicates).toBe(1);
    expect(state.accounts).toEqual([{ id: 'v', name: 'Visa' }]);
    expect(accountOf(state, ids.c)).toBe('Visa');
  });

  it('keeps manual categories and notes when moving', () => {
    const { s, ids } = base();
    const tagged = { ...s, transactions: s.transactions.map((t) => (t.description === 'a' ? { ...t, override: 'rent', note: 'hi' } : t)) };
    const { state } = assignImport(tagged, ids.a, 'Joint');
    expect(state.transactions.find((t) => t.description === 'a')).toMatchObject({ override: 'rent', note: 'hi', importId: ids.a });
  });

  it('ignores empty and unchanged names, and allows changing only the case', () => {
    const { s, ids } = base();
    expect(assignImport(s, ids.a, '  ').state).toBe(s);
    expect(assignImport(s, ids.a, 'Visa').state).toBe(s);
    expect(accountOf(assignImport(s, ids.a, 'VISA').state, ids.b)).toBe('VISA');
  });

  it('renames an account for all its imports, or merges it into another', () => {
    const { s, ids } = base();
    expect(renameAccount(s, 'v', 'Amex').state.accounts[0]).toEqual({ id: 'v', name: 'Amex' });
    const { state, duplicates } = renameAccount(s, 'v', 'Checking');
    expect(duplicates).toBe(1);
    expect(state.accounts).toEqual([{ id: 'c', name: 'Checking' }]);
    expect([ids.a, ids.b].map((i) => accountOf(state, i))).toEqual(['Checking', 'Checking']);
  });

  it('removes an account with its last import', () => {
    const { s, ids } = base();
    expect(removeImport(s, ids.c).accounts.map((a) => a.name)).toEqual(['Visa']);
    expect(removeImport(s, ids.a).accounts).toHaveLength(2);
  });

  it('suggests the account a similarly named file went to', () => {
    const { s } = base();
    const named = { ...s, imports: s.imports.map((r) => (r.accountId === 'c' ? { ...r, fileName: 'Chase_2026-01.csv' } : r)) };
    expect(suggestAccountName(named, 'chase_2026-02 (1).csv')).toBe('Checking');
    expect(suggestAccountName(named, 'Amex 2026.csv')).toBe('Amex 2026');
  });

  it('lists transactions from before import history as one import per account', () => {
    const { s, ids } = base();
    const old = { ...s, transactions: s.transactions.map(({ importId, ...t }) => (importId === ids.c ? { ...t, importId } : t)), imports: s.imports.filter((r) => r.id === ids.c) };
    const next = adoptUntracked(old);
    expect(next.imports).toHaveLength(2);
    expect(next.imports[1]).toMatchObject({ accountId: 'v', added: 4, net: -23 });
    expect(adoptUntracked(next)).toBe(next);
    expect(accountOf(assignImport(next, next.imports[1].id, 'Old card').state, next.imports[1].id)).toBe('Old card');
  });

  it('forgets the account types that older versions stored', () => {
    expect(normalizeState({ accounts: [{ id: 'a', name: 'Card' }] }).accounts).toEqual([{ id: 'a', name: 'Card' }]);
  });
});

describe('sign and column guesses', () => {
  const rows = (header: string, ...r: string[]) => parseCsvText([header, ...r].join('\n'));
  it('leaves bank deposits alone', () => {
    const data = ['01/02/2025,INTEREST,1.00', '01/03/2025,DEPOSIT,50.00'];
    expect(guessMapping(rows('Date,Description,Amount', ...data), { fileName: 'savings.csv' }).invert).toBe(false);
    expect(guessMapping(rows('Date,Description,Amount', ...data), { signed: true }).invert).toBe(false);
    expect(guessMapping(rows('Date,Description,Amount,Balance', ...data)).invert).toBe(false);
  });
  it('combines action and symbol for brokerage exports without flipping signs', () => {
    const m = guessMapping(rows('Run Date,Action,Symbol,Description,Amount', '01/02/2025,DIVIDEND,VTI,VANGUARD,10.00'));
    expect(m.description).toEqual([1, 3, 2]);
    expect(m.invert).toBe(false);
  });
});

describe('transaction notes', () => {
  const tx = (extra: object) => ({ id: 't1', accountId: 'a1', date: '2026-01-02', description: 'X', amount: -5, ...extra });

  it('keeps valid notes and drops empty or malformed ones on load', () => {
    const s = normalizeState({ transactions: [tx({ note: 'gift for mom' }), { ...tx({ note: '  ' }), id: 't2' }, { ...tx({ note: 3 }), id: 't3' }] });
    expect(s.transactions[0].note).toBe('gift for mom');
    expect('note' in s.transactions[1]).toBe(false);
    expect('note' in s.transactions[2]).toBe(false);
  });

  it('round-trips notes through a backup', () => {
    const state = { ...emptyState(), accounts: [{ id: 'a1', name: 'Card' }], transactions: [tx({ note: 'reimbursable' })] };
    const b = parseBackup(JSON.stringify(createBackup(state)));
    expect(b.transactions[0].note).toBe('reimbursable');
    expect(parseBackup(JSON.stringify(createBackup({ ...state, transactions: [tx({ note: 7 }) as unknown as Transaction] }))).transactions).toHaveLength(0);
  });
});

import { mergeCategories, mergeError } from './merge';
import { UNCAT_EXPENSE } from './defaults';

describe('mergeCategories', () => {
  const base = (): AppState => ({
    ...emptyState(),
    categories: [
      { id: 'food', name: 'Food' },
      { id: 'dining', name: 'Dining' },
      { id: 'cafes', name: 'Cafes', parentId: 'dining' },
      { id: 'bars', name: 'Bars', parentId: 'dining' },
      { id: 'salary', name: 'Salary' },
      { id: UNCAT_EXPENSE, name: 'Uncategorized' },
    ],
    rules: [
      { id: 'r1', pattern: 'CHIPOTLE', categoryId: 'food' },
      { id: 'r2', pattern: 'chipotle', categoryId: 'dining' },
      { id: 'r3', pattern: 'SWEETGREEN', categoryId: 'dining' },
      { id: 'r4', pattern: 'PAYROLL', categoryId: 'salary' },
    ],
    transactions: [
      { id: 't1', accountId: 'a', date: '2025-01-01', description: 'X', amount: -5, override: 'dining' },
      { id: 't2', accountId: 'a', date: '2025-01-02', description: 'Y', amount: -6, override: 'salary' },
      { id: 't3', accountId: 'a', date: '2025-01-03', description: 'Z', amount: -7 },
    ],
  });

  it('retargets rules, overrides and children, then deletes the source', () => {
    const { state, summary } = mergeCategories(base(), 'dining', 'food');
    expect(state.categories.map((c) => c.id)).not.toContain('dining');
    expect(state.rules.map((r) => [r.id, r.categoryId])).toEqual([
      ['r1', 'food'],
      ['r3', 'food'],
      ['r4', 'salary'],
    ]);
    expect(state.transactions.map((t) => t.override)).toEqual(['food', 'salary', undefined]);
    expect(state.categories.find((c) => c.id === 'cafes')?.parentId).toBe('food');
    expect(state.categories.find((c) => c.id === 'bars')?.parentId).toBe('food');
    expect(summary).toEqual({ rules: 2, duplicateRules: 1, overrides: 1, children: 2 });
  });

  it('keeps the earlier of two rules the merge makes identical', () => {
    const s = base();
    s.rules = [s.rules[1], s.rules[0]]; // dining rule first, then the food rule
    const { state } = mergeCategories(s, 'dining', 'food');
    expect(state.rules.map((r) => r.id)).toEqual(['r2']);
  });

  it('lets a child take its parent’s place when merged into', () => {
    const { state } = mergeCategories(base(), 'dining', 'cafes');
    expect(state.categories.find((c) => c.id === 'cafes')?.parentId).toBeUndefined();
    expect(state.categories.find((c) => c.id === 'bars')?.parentId).toBe('cafes');
    expect(resolveParents(state.categories).get('bars')).toBe('cafes');
  });

  it('moves children under any target, wherever it sits in the diagram', () => {
    const { state } = mergeCategories(base(), 'dining', 'salary');
    expect(state.categories.find((c) => c.id === 'cafes')?.parentId).toBe('salary');
    expect(state.rules.filter((r) => r.categoryId === 'salary')).toHaveLength(3);
  });

  it('refuses invalid merges and leaves state unchanged', () => {
    const s = base();
    expect(mergeError(s, 'food', 'food')).toBeTruthy();
    expect(mergeError(s, UNCAT_EXPENSE, 'food')).toBeTruthy();
    expect(mergeError(s, 'food', UNCAT_EXPENSE)).toBeNull();
    expect(mergeCategories(s, UNCAT_EXPENSE, 'food').state).toBe(s);
  });
});

describe('categories grouped with savings', () => {
  const tx = (id: string, amount: number, date = '2025-01-01'): Transaction => ({ id, accountId: 'a', date, description: '', amount });
  const categories: Category[] = [
    ...DEFAULT_CATEGORIES,
    { id: 'k401', name: '401(k)', parentId: 'savings' },
  ];
  const cats = (m: Record<string, string>) => new Map(Object.entries(m).map(([k, v]) => [k, { categoryId: v, source: 'rule' as const }]));
  const link = (f: ReturnType<typeof buildFlows>, s: string, t: string) => f.links.find((l) => l.source === s && l.target === t)?.value;

  it('counts money moved into a savings category as saved, not spent', () => {
    const f = buildFlows([tx('1', 5000), tx('2', -2000), tx('3', -1000)], cats({ 1: 'salary', 2: 'rent', 3: 'k401' }), categories);
    expect(f.expenses).toBe(2000);
    expect(f.net).toBe(3000);
    expect(f.savings).toBe(1000);
    expect(f.leftover).toBe(2000);
    expect(link(f, '__hub', '__saved')).toBe(3000);
    expect(link(f, '__saved', 'out:k401')).toBe(1000);
    expect(link(f, '__saved', '__saved_rest')).toBe(2000);
    expect(f.nodes.find((n) => n.id === 'out:k401')).toMatchObject({ group: 'saved', column: 2 });
    expect(f.nodes.some((n) => n.id === 'out:savings')).toBe(false);
  });

  it('draws the rest from savings when savings categories exceed what was left over', () => {
    const f = buildFlows([tx('1', 3000), tx('2', -2500), tx('3', -1000)], cats({ 1: 'salary', 2: 'rent', 3: 'k401' }), categories);
    expect(f.net).toBe(500);
    expect(f.leftover).toBe(-500);
    expect(link(f, '__shortfall', '__hub')).toBe(500);
    expect(link(f, '__hub', '__saved')).toBe(1000);
    expect(f.nodes.some((n) => n.id === '__saved_rest')).toBe(false);
  });

  it('shows net withdrawals from savings on the income side without counting them as income', () => {
    const f = buildFlows([tx('1', 3000), tx('2', -3500), tx('3', 500)], cats({ 1: 'salary', 2: 'rent', 3: 'k401' }), categories);
    expect(f.income).toBe(3000);
    expect(f.net).toBe(-500);
    expect(f.leftover).toBe(0);
    expect(link(f, 'in:k401', '__shortfall')).toBe(500);
    expect(link(f, '__shortfall', '__hub')).toBe(500);
    expect(f.nodes.find((n) => n.id === 'in:k401')).toMatchObject({ group: 'shortfall', column: -2 });
    expect(f.nodes.some((n) => n.id === 'in:savings' || n.id === '__shortfall_rest')).toBe(false);
  });

  it('puts each savings category on its own side instead of netting them', () => {
    const cs: Category[] = [...categories, { id: 'brok', name: 'Brokerage', parentId: 'savings' }, { id: 'emerg', name: 'Emergency', parentId: 'savings' }];
    const txs = [tx('1', 10000), tx('2', -5000), tx('3', -3500), tx('4', -1000), tx('5', 1300)];
    const c = cats({ 1: 'salary', 2: 'rent', 3: 'k401', 4: 'brok', 5: 'emerg' });
    const f = buildFlows(txs, c, cs);
    expect(f.savings).toBe(3200);
    expect(f.fromSavings).toBe(1300);
    expect(f.leftover).toBe(1800);
    expect(link(f, 'in:emerg', '__shortfall')).toBe(1300);
    expect(link(f, '__shortfall', '__hub')).toBe(1300);
    expect(link(f, '__hub', '__saved')).toBe(6300);
    expect(link(f, '__saved', 'out:k401')).toBe(3500);
    expect(link(f, '__saved', 'out:brok')).toBe(1000);
    expect(link(f, '__saved', '__saved_rest')).toBe(1800);
    expect(f.totals.find((t) => t.category.id === 'savings')).toMatchObject({ side: 'out', total: 3200 });
    // Withdrawals outweighing deposits overall still leave the deposits in place.
    const g = buildFlows([...txs.slice(0, 4), tx('5', 9500)], c, cs);
    expect(g.fromSavings).toBe(9500);
    expect(link(g, '__saved', 'out:k401')).toBe(3500);
    expect(link(g, '__hub', '__saved')).toBe(4500 + 10000 + 9500 - 5000 - 4500);
    expect(monthlySeries([...txs.slice(0, 4), tx('5', 9500)], c, cs, { kind: 'hub' })[0].value).toBe(19500);
  });

  it('adds spending beyond income under From savings next to savings withdrawals', () => {
    const cs: Category[] = [...categories, { id: 'emerg', name: 'Emergency', parentId: 'savings' }];
    const f = buildFlows([tx('1', 3000), tx('2', -4000), tx('3', 500)], cats({ 1: 'salary', 2: 'rent', 3: 'emerg' }), cs);
    expect(f.leftover).toBe(-500);
    expect(link(f, '__shortfall', '__hub')).toBe(1000);
    expect(link(f, 'in:emerg', '__shortfall')).toBe(500);
    expect(link(f, '__shortfall_rest', '__shortfall')).toBe(500);
  });

  it('keeps Savings at the top level and adds it to older data before Excluded', () => {
    const parents = resolveParents([...categories, { id: 'savings', name: 'Savings', parentId: 'expenses' }].slice(1));
    expect(parents.get('savings')).toBeUndefined();
    expect(parentOptions(categories, 'savings')).toEqual([]);
    const s = normalizeState({ version: 3, categories: DEFAULT_CATEGORIES.filter((c) => c.id !== 'savings') });
    const ids = s.categories.map((c) => c.id);
    expect(ids.indexOf('savings')).toBe(ids.indexOf('excluded') - 1);
  });

  it('charts the hub and shortfall including savings categories', () => {
    const txs = [tx('1', 3000), tx('2', -2500), tx('3', -1000)];
    const c = cats({ 1: 'salary', 2: 'rent', 3: 'k401' });
    expect(monthlySeries(txs, c, categories, { kind: 'hub' })[0].value).toBe(3500);
    expect(monthlySeries(txs, c, categories, { kind: 'shortfall' })[0].value).toBe(500);
    expect(monthlySeries(txs, c, categories, { kind: 'saved' })[0].value).toBe(500);
  });

  it('charts Other savings on either side', () => {
    const cs: Category[] = [...categories, { id: 'emerg', name: 'Emergency', parentId: 'savings' }];
    const c = cats({ 1: 'salary', 2: 'rent', 3: 'k401', 4: 'salary', 5: 'rent', 6: 'emerg' });
    const txs = [tx('1', 5000), tx('2', -2000), tx('3', -1000), tx('4', 3000, '2025-02-01'), tx('5', -4000, '2025-02-01'), tx('6', 500, '2025-02-01')];
    expect(seriesTargetFor('__saved_rest')).toEqual({ kind: 'savedRest' });
    expect(seriesTargetFor('__shortfall_rest')).toEqual({ kind: 'shortfallRest' });
    expect(monthlySeries(txs, c, cs, { kind: 'savedRest' }).map((p) => p.value)).toEqual([2000, -500]);
    expect(monthlySeries(txs, c, cs, { kind: 'shortfallRest' }).map((p) => p.value)).toEqual([-2000, 500]);
  });
});
