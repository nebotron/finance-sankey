import { describe, expect, it } from 'vitest';
import { applyMapping, guessMapping, parseCsvText } from './csv';

const statement = (rows: string) =>
  [
    'Account Statement - (@Alex-Doe) ,,,,,,,,,,,,,,,,,,,,,',
    'Account Activity,,,,,,,,,,,,,,,,,,,,,',
    ',ID,Datetime,Type,Status,Note,From,To,Amount (total),Amount (tip),Amount (tax),Amount (fee),Tax Rate,Tax Exempt,Funding Source,Destination,Beginning Balance,Ending Balance,Statement Period Venmo Fees,Terminal Location,Year to Date Venmo Fees,Disclaimer',
    ',,,,,,,,,,,,,,,,"$100.00",,,,,',
    rows,
    ',,,,,,,,,,,,,,,,,$0.00,$0.00,,$0.00,"In case of errors or questions about your\n   electronic transfers: call us"',
  ].join('\r\n');

const dec = statement(
  [
    ',1,2026-12-01T18:41:11,Payment,Complete,Half rent,Sam Lee,Alex Doe,"+ $2,450.00",,0,,0,,,Venmo balance,,,,Venmo,,',
    ',2,2026-12-02T21:26:01,Payment,Complete,Dinner,Alex Doe,Sam Lee,- $66.00,,0,,0,,Mastercard *1234,,,,,Venmo,,',
    ',3,2026-12-03T10:00:00,Charge,Complete,Tickets,Sam Lee,Alex Doe,- $40.00,,0,,0,,Venmo balance,,,,,Venmo,,',
    ',4,2026-12-04T21:26:33,Standard Transfer,Issued,,,,"- $1,000.00",,,,,,,"Some Bank *9999",,,,Venmo,,',
    ',5,2026-12-05T04:52:12,Credit Card Payment,Complete,,,,- $300.00,,,,,,"Some Bank Personal Checking *9999",,,,,Venmo,,',
    ',7,2026-12-05T09:00:00,Credit Card Payment,Complete,,,,- $50.00,,,,,,,,,,,Venmo,,',
    ',6,2026-12-06T04:52:12,Payment,Canceled,Oops,Alex Doe,Sam Lee,- $5.00,,0,,0,,Venmo balance,,,,,Venmo,,',
  ].join('\r\n'),
);

const expected = [
  { date: '2026-12-01', description: 'Venmo from Sam Lee · Half rent', amount: 2450 },
  { date: '2026-12-02', description: 'Venmo to Sam Lee · Dinner', amount: -66 },
  { date: '2026-12-02', description: 'Venmo transfer from Mastercard *1234', amount: 66 },
  { date: '2026-12-03', description: 'Venmo to Sam Lee · Tickets', amount: -40 },
  { date: '2026-12-04', description: 'Venmo standard transfer to Some Bank *9999', amount: -1000 },
  { date: '2026-12-05', description: 'Venmo Credit Card payment', amount: -300 },
  { date: '2026-12-05', description: 'Venmo transfer from Some Bank Personal Checking *9999', amount: 300 },
  { date: '2026-12-05', description: 'Venmo Credit Card payment', amount: -50 },
  { date: '2026-12-05', description: 'Venmo transfer from bank account', amount: 50 },
];

function importText(text: string) {
  const rows = parseCsvText(text);
  return applyMapping(rows, guessMapping(rows, { fileName: 'venmo.csv' })).rows;
}

describe('Venmo statements', () => {
  it('imports a statement CSV downloaded from the website', () => {
    expect(importText(dec)).toEqual(expected);
  });

  it('imports JSON responses from the statement API, one per line, without duplicates', () => {
    const lines = [JSON.stringify({ jsonData: dec }), JSON.stringify({ jsonData: statement('') }), JSON.stringify({ jsonData: dec })];
    expect(importText(lines.join('\n'))).toEqual(expected);
  });

  it('leaves other CSVs alone', () => {
    expect(parseCsvText('Date,Description,Amount\n2025-01-01,X,1\n')).toEqual([['Date', 'Description', 'Amount'], ['2025-01-01', 'X', '1']]);
  });
});
