import { describe, expect, it } from 'vitest';
import { applyMapping, guessMapping, parseAmount, parseCsvText, parseDate, toTransactions } from './csv';
import { categorize } from './categorize';
import { buildFlows } from './flows';
import { DEFAULT_CATEGORIES, defaultRules, UNCAT_EXPENSE } from './defaults';
import type { Account, AppState, Rule, Transaction } from '../types';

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
    const m = guessMapping(rows, 'credit');
    expect(m.invert).toBe(true);
    const { rows: parsed } = applyMapping(rows, m);
    expect(parsed.map((r) => r.amount)).toEqual([-45.1, 500, -15.49]);
  });

  it('finds the header after preamble lines and handles debit/credit columns', () => {
    const rows = parseCsvText(
      'Account Summary,,,\n"Checking ...1234",,,\n\nPosting Date,Details,Debit,Credit\n2025-01-15,ACME CORP PAYROLL,,3000.00\n2025-01-16,RENT PAYMENT,2200.00,\nTotal,,2200.00,3000.00\n',
    );
    const m = guessMapping(rows, 'bank');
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
  const accounts = new Map<string, Account>([
    ['cc', { id: 'cc', name: 'Card', type: 'credit' }],
    ['brk', { id: 'brk', name: 'Brokerage', type: 'investment' }],
  ]);
  const tx = (description: string, amount: number, accountId = 'cc'): Transaction => ({ id: description, accountId, date: '2025-01-01', description, amount });
  const rules = defaultRules();

  it('uses first matching rule (specific before general)', () => {
    expect(categorize(tx('UBER EATS 123', -20), rules, accounts).categoryId).toBe('restaurants');
    expect(categorize(tx('UBER TRIP', -20), rules, accounts).categoryId).toBe('transport');
  });
  it('respects account-type scope', () => {
    expect(categorize(tx('YOU BOUGHT VTI', -1000, 'brk'), rules, accounts).categoryId).toBe('investments');
    expect(categorize(tx('SOLD OUT CONCERT', -80, 'cc'), rules, accounts).categoryId).toBe(UNCAT_EXPENSE);
  });
  it('respects direction', () => {
    const r: Rule[] = [{ id: 'r', pattern: 'venmo', categoryId: 'rent', scope: 'any', direction: 'out' }];
    expect(categorize(tx('VENMO', -100), r, accounts).categoryId).toBe('rent');
    expect(categorize(tx('VENMO', 100), r, accounts).source).toBe('default');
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

import { suggestPattern } from './suggest';

describe('suggestPattern', () => {
  it.each([
    ['TRADER JOE S #552', 'trader joe s'],
    ['ACME CORP 12345 PAYROLL', 'acme corp'],
    ['AMAZON MKTPL*2K4', 'amazon'],
    ['SQ *BLUE BOTTLE COFFEE', 'sq *blue bottle'],
    ['YOU BOUGHT · VTI · VANGUARD TOTAL STOCK MKT ETF', 'you bought'],
    ['VENMO PAYMENT 1029384 DINNER', 'venmo payment'],
    ['12/03 CHECK 1043', 'check'],
  ])('%s → %s', (desc, expected) => {
    const p = suggestPattern(desc);
    expect(p).toBe(expected);
    expect(desc.toLowerCase()).toContain(p);
  });
});

import { applyImport, undoImport } from './imports';
import { emptyState } from './defaults';

describe('import history', () => {
  it('records counts, dedupes on re-import, and undo removes only that import', () => {
    let s: AppState = { ...emptyState(), accounts: [{ id: 'a', name: 'Card', type: 'credit' }] };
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

    s = undoImport(s, first.record.id);
    expect(s.transactions.map((t) => t.description)).toEqual(['Z']);
    expect(s.imports.find((r) => r.id === first.record.id)?.removedAt).toBeTruthy();
  });
});

import { normalizeState } from './storage';

describe('normalizeState', () => {
  it('drops manual category overrides saved by older versions', () => {
    const s = normalizeState({ transactions: [{ id: '1', accountId: 'a', date: '2026-01-01', description: 'X', amount: -1, override: 'travel' }] });
    expect(s.transactions[0]).not.toHaveProperty('override');
    expect(s.imports).toEqual([]);
  });
});

import { accountNameError, renameAccount } from './accounts';

describe('renameAccount', () => {
  const base = (): AppState => ({
    ...emptyState(),
    accounts: [
      { id: 'a1', name: 'Visa', type: 'credit' },
      { id: 'a2', name: 'Checking', type: 'bank' },
    ],
    transactions: [{ id: 't1', accountId: 'a1', date: '2025-01-02', description: 'x', amount: -5 }],
  });

  it('renames and trims, keeping transactions linked by id', () => {
    const s = renameAccount(base(), 'a1', '  Chase Sapphire ');
    expect(s.accounts[0]).toEqual({ id: 'a1', name: 'Chase Sapphire', type: 'credit' });
    expect(s.transactions[0].accountId).toBe('a1');
  });

  it('rejects empty and duplicate names (case-insensitive)', () => {
    const s = base();
    expect(accountNameError(s, '   ')).toMatch(/empty/);
    expect(accountNameError(s, 'checking', 'a1')).toMatch(/already/);
    expect(renameAccount(s, 'a1', 'CHECKING')).toBe(s);
    expect(renameAccount(s, 'a1', '')).toBe(s);
  });

  it('allows changing only the case of its own name', () => {
    expect(accountNameError(base(), 'VISA', 'a1')).toBeNull();
    expect(renameAccount(base(), 'a1', 'VISA').accounts[0].name).toBe('VISA');
  });
});
