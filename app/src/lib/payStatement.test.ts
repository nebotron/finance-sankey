import { describe, expect, it } from 'vitest';
import { zipSync, strToU8 } from 'fflate';
import { assignImport, ensureAccount } from './accounts';
import { applyPayStatements, isPayStatementRow, parsePayStatement, payStatementRows, segments, PAYROLL_ACCOUNT_ID, type PayStatement } from './payStatement';
import { categorizeAll } from './categorize';
import { emptyState } from './defaults';
import { expandFiles, isJunk } from './files';

// Lines as itemsToLines produces them from ADP statements (fictional employer and amounts).
const regular = [
  'Earnings  Statement',
  'Example  Corp.',
  'Period Beg/End:  11/01/2026  -  11/14/2026',
  '1 Main  St ,',
  'Advice Date:  11/20/2026',
  'Advice Number:  0000000001',
  'Earnings  ____  Rate  Units  Period  Year-to-Date  Deductions  ____  Period  Year-to-Date',
  'USA  Salary  P50.0000  80.00  4000.00  40000.00  Other Taxable Earnings',
  'Gross  Pay  4000.00  40000.00  Group  Term  Life  10.00  100.00',
  'Taxes  RSU  9000.00',
  'Federal  Withholding  600.00  6000.00',
  'Medicare  58.00  580.00  PTO  Accrued  Taken Balance',
  'OASDI  0.00  2480.00  0.00  0.00  0.00',
  'WACRF  -  WACF  23.20  232.00',
  'WA  PFL  (S)  -  WSPFL  110.00  USA  Sick  (Exempt)  Time  Off  Plan',
  'Total  Taxes  681.20  9402.00',
  'Deductions  Direct Deposits',
  '*Medical  Pretax  50.00  500.00  Checking  XXXX1234  2918.80',
  '*Dental  Pretax  5.00  50.00',
  'Medical  Post-tax  25.00  250.00',
  '*401(k)  Pretax  200.00  2000.00',
  'ESPP  120.00  1200.00',
  'Net  -  Offset  0.00  900.00-',
  'Total  Deductions  400.00  4000.00',
  'Net  Pay  2918.80  29188.00',
  'Example  Corp.',
  'Advice  Number:  0000000001',
  'Advice  Date:  11/20/2026',
];

const vest = [
  'Earnings  Statement',
  'Period Beg/End:  11/15/2026  -  11/28/2026',
  'Check Date:  12/02/2026',
  'Sick  0.00  100.00  RSU  3000.00  12000.00',
  'Gross  Pay  0.00  40000.00',
  'Taxes  Group  Term  Life  100.00',
  'Federal  Withholding  660.00  6660.00',
  'Medicare  70.50  650.50',
  'WA  PFL  (S)  -  WSPFL  110.00',
  'Total  Taxes  730.50  10132.50',
  'Deductions',
  '*Medical  Pretax  0.00  500.00',
  'Net  -  Offset  730.50-  1630.50-',
  'Total  Deductions  730.50-  3269.50',
  'Net  Pay  0.00  29188.00',
  'EXAMPLE  CORP',
  'Check  Number:  0000000002',
];

const older = [
  'Earnings Statement',
  'EXAMPLE  CORP.  Period Beginning:  09/01/2026',
  'Pay Date:  09/12/2026',
  'rate  salary/hours  this  period  year  to  date  this  period  year  to  date',
  'Bonus  5  000  00  5  000  00  Medical Premium  -40  00  400  00',
  'Regular  30  000  00  Trdl 401K  2  000  00',
  'Gross Pay  $5  000  00  45  000  00',
  'Net Pay  $3  414  00',
  'Statutory  Your  federal taxable wages this period are',
  'Federal Income Tax  -1  100  00  9  000  00  $5  000  00',
  'Medicare Tax  -72  50  652  50',
  'WA LTCare  -29  00  261  00',
  'Social Security Tax  2  480  00',
  'WA Paid Medical Leave Ins  -10  00  90  00  Esp 31326-91426  4  428  21',
  'ESPP  -334  50  1  334  50',
  'Dp-Dental  -  0  00',
  'After Tax 401k  4  000  00',
  'ESPP  REFUND  -2  627  01',
  '2000  ADP,  Inc.',
  'EXAMPLE CORP  Advice number:  00000000003',
];

const ok = (lines: string[]): PayStatement => {
  const r = parsePayStatement(lines);
  if (!r?.ok) throw new Error(r ? r.error : 'not a pay statement');
  return r.statement;
};

describe('pay statements', () => {
  it('splits lines into labelled amounts in both number styles', () => {
    expect(segments('Medicare  245.27  17975.71  PTO  Accrued')).toEqual([
      { label: 'Medicare', nums: [245.27, 17975.71] },
      { label: 'PTO Accrued', nums: [] },
    ]);
    expect(segments('Federal Income Tax  -4  293  08  144  950  81')).toEqual([{ label: 'Federal Income Tax', nums: [-4293.08, 144950.81] }]);
    expect(segments('Checking 1  -11  722  07')).toEqual([{ label: 'Checking 1', nums: [-11722.07] }]);
    expect(segments('Net  -  Offset  15256.62-')).toEqual([{ label: 'Net - Offset', nums: [-15256.62] }]);
  });

  it('reads a regular paycheck: taxes withheld this period and health premiums', () => {
    const s = ok(regular);
    expect(s).toMatchObject({ employer: 'Example Corp', payDate: '2026-11-20', gross: 4000, net: 2918.8, taxTotal: 681.2, healthTotal: 80, stockVest: false });
    // OASDI is 0 this period and WA PFL has only a year-to-date amount, so neither appears.
    expect(s.taxes).toEqual([
      { label: 'Federal', amount: 600 },
      { label: 'Medicare', amount: 58 },
      { label: 'WA Cares', amount: 23.2 },
    ]);
    expect(s.health.map((h) => h.label)).toEqual(['Medical Pretax', 'Medical Post-tax', 'Dental Pretax']);
  });

  it('treats withholding on a stock vest with no cash pay as stock compensation', () => {
    const s = ok(vest);
    expect(s).toMatchObject({ employer: 'Example Corp', payDate: '2026-12-02', gross: 0, net: 0, taxTotal: 730.5, healthTotal: 0, stockVest: true });
    expect(payStatementRows(s).map((r) => [r.description, r.amount])).toEqual([
      ['Stock vest withheld for taxes · Example Corp', 730.5],
      ['Taxes withheld · Example Corp', -730.5],
    ]);
  });

  it('reads the older ADP layout', () => {
    const s = ok(older);
    expect(s).toMatchObject({ employer: 'Example Corp', payDate: '2026-09-12', gross: 5000, net: 3414, taxTotal: 1211.5, healthTotal: 40 });
    expect(s.taxes.map((t) => t.label)).toEqual(['Federal', 'Medicare', 'WA Cares', 'Paid medical leave']);
  });

  it('reads an early-year statement in the older layout, where deductions can start a line', () => {
    const january = [
      'Earnings Statement',
      'EXAMPLE  CORP.  Period Beginning:  12/21/2025',
      'Pay Date:  01/02/2026',
      'rate  salary/hours  this  period  year  to  date  this  period  year  to  date',
      'Regular  4  000  00  4  000  00  Medical Premium  -54  00  54  00',
      'Dp-Medical  -106  00  106  00',
      'LTD Premium  10  37  10  37',
      'Trdl 401K  -1  000  00*  1  000  00',
      'Gross Pay  $4  010  37  4  010  37',
      'Net Pay  $1  891  52',
      'Checking 1  -1  891  52',
      'Statutory',
      'Federal Income Tax  -600  00  600  00',
      'Social Security Tax  -248  00  248  00',
      'Medicare Tax  -58  00  58  00',
      'WA Paid Family Leave Ins  -42  00  42  00',
      // An imputed premium shows only this period's amount; the refund only a year-to-date total.
      'LTD Premium  -10  37',
      'Vision Premium  -0  48*  0  48',
      'ESPP  REFUND  -500  00',
      '2000  ADP,  Inc.',
      'EXAMPLE CORP  Advice number:  00000000004',
    ];
    const s = ok(january);
    expect(s).toMatchObject({ gross: 4010.37, net: 1891.52, taxTotal: 948, healthTotal: 160.48, stockVest: false });
    expect(s.health.map((h) => h.label)).toEqual(['Dp-Medical', 'Medical Premium', 'Vision Premium']);
    expect(s.taxes.map((t) => t.label)).toEqual(['Federal', 'Social Security', 'Medicare', 'Paid family leave']);
  });

  it('treats an older-layout statement paid entirely in vesting stock as a vest', () => {
    const vestOld = [
      'Earnings Statement',
      'EXAMPLE  CORP.  Period Beginning:  03/08/2026',
      'Pay Date:  03/23/2026',
      'rate  salary/hours  this  period  year  to  date  this  period  year  to  date',
      'Rest Stock Unit  10  000  00  10  000  00  Rest Stock Unit  -7  550  00  7  550  00',
      'Gross Pay  $10  000  00  60  000  00',
      'Net Pay  $0  00',
      'Statutory',
      'Federal Income Tax  -2  200  00  9  000  00',
      'Medicare Tax  -250  00  900  00',
      '2000  ADP,  Inc.',
      'EXAMPLE CORP  Advice number:  00000000005',
    ];
    const s = ok(vestOld);
    expect(s).toMatchObject({ gross: 10000, net: 0, taxTotal: 2450, stockVest: true });
    expect(payStatementRows(s)[0].description).toBe('Stock vest withheld for taxes · Example Corp');
  });

  it('reads an older-layout refund marked with a plus sign', () => {
    const refund = [
      'Earnings Statement',
      'EXAMPLE  CORP.  Period Beginning:  03/08/2026',
      'Pay Date:  03/23/2026',
      'rate  salary/hours  this  period  year  to  date',
      'Net Pay  $500  00',
      'Checking 1  -500  00',
      'Gross Pay  $0  00  60  000  00',
      'Statutory',
      'Federal Income Tax  9  000  00',
      'ESPP  REFUND  -500  00',
      'ESPP  REFUND  +500  00',
      '2000  ADP,  Inc.',
      'EXAMPLE CORP  Advice number:  00000000006',
    ];
    expect(ok(refund)).toMatchObject({ gross: 0, net: 500, taxTotal: 0, healthTotal: 0 });
    expect(payStatementRows(ok(refund))).toEqual([]);
  });

  it('refuses a statement whose numbers do not add up', () => {
    const broken = regular.map((l) => (l.startsWith('Net  Pay') ? 'Net  Pay  2900.00  29188.00' : l));
    expect(parsePayStatement(broken)).toEqual({
      ok: false,
      error: "gross pay minus taxes and deductions doesn't equal net pay (read gross 4,000.00, taxes 681.20, deductions 400.00, net 2,900.00).",
    });
    expect(parsePayStatement(['Some other PDF', 'Statement date: 01/01/2026'])).toBeNull();
  });

  it('imports into a Payroll account where taxes and premiums count as income and as spending', () => {
    const state = { ...emptyState(), rules: emptyState().rules.filter((r) => !/withheld|premiums/.test(r.pattern)) };
    const statements = [ok(regular), ok(vest), ok(regular)];
    const { state: next, record } = applyPayStatements(state, statements, 'Pay statements (3)');
    expect(next.accounts).toContainEqual({ id: PAYROLL_ACCOUNT_ID, name: 'Payroll' });
    expect(record).toMatchObject({ accountId: PAYROLL_ACCOUNT_ID, added: 6, duplicates: 0 });

    const cats = categorizeAll(next.transactions, next.rules);
    const byCat = (id: string) => next.transactions.filter((t) => cats.get(t.id)?.categoryId === id).reduce((a, t) => a + t.amount, 0);
    expect(byCat('salary')).toBeCloseTo(761.2);
    expect(byCat('stock')).toBeCloseTo(730.5);
    expect(byCat('taxes')).toBeCloseTo(-1411.7);
    expect(byCat('health')).toBeCloseTo(-80);
    expect(next.transactions.find((t) => t.description.startsWith('Taxes withheld'))?.note).toBe('Federal 600.00 · Medicare 58.00 · WA Cares 23.20');

    // Re-importing the same statements adds nothing and doesn't duplicate the rules.
    const again = applyPayStatements(next, statements, 'again');
    expect(again.record).toMatchObject({ added: 0, duplicates: 6 });
    expect(again.state.rules.length).toBe(next.rules.length);
  });

  it('follows pay statements to the account they were moved to, and still recognizes them there', () => {
    const first = applyPayStatements(emptyState(), [ok(regular)], 'x');
    const withOther = ensureAccount(first.state, 'Checking').state;
    const moved = assignImport(withOther, first.record.id, 'Checking').state;
    expect(moved.accounts.map((a) => a.name)).toEqual(['Checking']);
    expect(moved.transactions.every(isPayStatementRow)).toBe(true);
    const again = applyPayStatements(moved, [ok(regular)], 'again');
    expect(again.record).toMatchObject({ accountName: 'Checking', added: 0 });
    expect(again.state.accounts).toHaveLength(1);
  });

  it('puts back a deleted category the rules need', () => {
    const state = { ...emptyState(), categories: emptyState().categories.filter((c) => c.id !== 'health') };
    const { state: next } = applyPayStatements(state, [ok(regular)], 'x');
    expect(next.categories.find((c) => c.id === 'health')).toEqual({ id: 'health', name: 'Health', parentId: 'expenses' });
  });
});

describe('bulk files', () => {
  it('expands zip archives, including zips inside zips, and skips OS clutter', async () => {
    const inner = zipSync({ 'c.csv': strToU8('Date,Description,Amount') });
    const outer = zipSync({
      'statements/a.pdf': strToU8('%PDF'),
      'statements/b.csv': strToU8('x'),
      '__MACOSX/statements/._a.pdf': strToU8('junk'),
      'statements/.DS_Store': strToU8('junk'),
      'more.zip': inner,
    });
    const { files, errors } = await expandFiles([new File([outer], 'pay.zip'), new File(['y'], 'loose.csv')]);
    expect(files.map((f) => f.name)).toEqual(['c.csv', 'a.pdf', 'b.csv', 'loose.csv']);
    expect(errors).toEqual([]);
    expect(await files[0].text()).toBe('Date,Description,Amount');
  });

  it('reports a damaged zip instead of failing the whole drop', async () => {
    const { files, errors } = await expandFiles([new File(['not a zip'], 'bad.zip'), new File(['y'], 'ok.csv')]);
    expect(files.map((f) => f.name)).toEqual(['ok.csv']);
    expect(errors[0]).toMatch(/^bad\.zip: couldn't open this zip archive/);
  });

  it('recognizes folder clutter', () => {
    expect(isJunk('__MACOSX/x.pdf')).toBe(true);
    expect(isJunk('a/.hidden.csv')).toBe(true);
    expect(isJunk('a/Thumbs.db')).toBe(true);
    expect(isJunk('a/b.pdf')).toBe(false);
  });
});
