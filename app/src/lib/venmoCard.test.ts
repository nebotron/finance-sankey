import { describe, expect, it } from 'vitest';
import { itemsToLines } from './pdf';
import { cardStatementsToRows, parseVenmoCardStatement } from './venmoCard';
import { applyMapping, guessMapping } from './csv';

// Lines as itemsToLines produces them from a statement (fictional transactions).
const statement = (cycle: string, prev: string, next: string, txns: string[]) => [
  'Page 1 of 3',
  'Go to the Venmo app or call 1-855-878-6462',
  'New balance  $' + next,
  `Previous balance as of ${cycle.split(' to ')[0]}  $${prev}  Credit limit  $10,000`,
  'Payments  - 1.00',
  `New balance as of ${cycle.split(' to ')[1]}  $${next}`,
  `31 day billing cycle from ${cycle}`,
  'Page 2 of 3',
  'Transaction details',
  'Date  Reference #  Description  Amount',
  ...txns,
  'Total  $1.00',
  '2026 Year-to-date fees and interest',
];

const dec = statement('11/11/2026 to 12/11/2026', '500.00', '120.25', [
  'Payments  -$500.00',
  '12/03  P000000A000TESTAA  AUTOPAYMENT  -$500.00',
  'Purchases and other debits  $125.25',
  'Alex Doe (Card Number Ending In 1234)',
  '11/10  1000000TEST000001  SNACK* TEA SHOP  186-555 CA  $17.94',
  '11/14  1000000TEST000002  SQ *SOME CAFE Springfield ST  $1,107.31',
  'Other credits  -$5.00',
  '11/20  1000000TEST000003  RETURN SOME STORE  -$5.00',
  '12/11  INTEREST CHARGE ON PURCHASES  $0.00',
]);

describe('Venmo Credit Card statement PDFs', () => {
  it('rebuilds lines from positioned PDF text', () => {
    expect(
      itemsToLines([
        { str: '$17.94', x: 455, y: 816.5 },
        { str: '11/10', x: 36, y: 816.5 },
        { str: 'Payments', x: 36, y: 870 },
        { str: 'SNACK* TEA', x: 181, y: 816.4 },
        { str: '-$500.00', x: 439, y: 869.8 },
        { str: ' ', x: 300, y: 816.5 },
      ]),
    ).toEqual(['Payments  -$500.00', '11/10  SNACK* TEA  $17.94']);
  });

  it('reads transactions with purchases negative and checks them against the balances', () => {
    const s = parseVenmoCardStatement(dec)!;
    expect(s.start).toBe('2026-11-11');
    expect(s.end).toBe('2026-12-11');
    expect(s.rows).toEqual([
      { date: '2026-12-03', description: 'AUTOPAYMENT', amount: 500 },
      { date: '2026-11-10', description: 'SNACK* TEA SHOP 186-555 CA', amount: -17.94 },
      { date: '2026-11-14', description: 'SQ *SOME CAFE Springfield ST', amount: -1107.31 },
      { date: '2026-11-20', description: 'RETURN SOME STORE', amount: 5 },
    ]);
    // 500 - (500 - 17.94 - 1107.31 + 5) = 1120.25, not 120.25
    expect(s.balanced).toBe(false);
    expect(parseVenmoCardStatement(dec.map((l) => l.replace('$120.25', '$1,120.25')))!.balanced).toBe(true);
  });

  it('puts December dates in the previous year for a cycle ending in January', () => {
    const jan = statement('12/11/2026 to 01/11/2027', '0.00', '30.00', ['12/20  1000000TEST000003  A  $10.00', '01/05  1000000TEST000004  B  $20.00']);
    const s = parseVenmoCardStatement(jan)!;
    expect(s.rows.map((r) => r.date)).toEqual(['2026-12-20', '2027-01-05']);
    expect(s.balanced).toBe(true);
  });

  it('combines statements oldest first into rows the importer reads', () => {
    const jan = parseVenmoCardStatement(statement('12/11/2026 to 01/11/2027', '0.00', '10.00', ['12/20  1000000TEST000003  A  $10.00']))!;
    const rows = cardStatementsToRows([jan, parseVenmoCardStatement(dec)!]);
    expect(rows[0]).toEqual(['Date', 'Description', 'Amount']);
    expect(rows[1]).toEqual(['2026-12-03', 'AUTOPAYMENT', '500.00']);
    expect(rows[rows.length - 1]).toEqual(['2026-12-20', 'A', '-10.00']);
    const parsed = applyMapping(rows, guessMapping(rows, { signed: true })).rows;
    expect(parsed.map((r) => r.amount)).toEqual([500, -17.94, -1107.31, 5, -10]);
  });

  it('ignores other PDFs', () => {
    expect(parseVenmoCardStatement(['Some bank', 'Transaction details', '01/02  COFFEE  $3.00'])).toBeNull();
  });
});
