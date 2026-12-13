// Generates deterministic demo CSVs in public/samples/. Run: node scripts/make-samples.mjs
import { writeFileSync } from 'node:fs';

let seed = 42;
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
const pick = (a) => a[Math.floor(rand() * a.length)];
const money = (min, max) => Math.round((min + rand() * (max - min)) * 100) / 100;
const us = (y, m, d) => `${String(m).padStart(2, '0')}/${String(d).padStart(2, '0')}/${y}`;
const isoD = (y, m, d) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const q = (s) => (/[",]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

const months = [];
for (let i = 0; i < 12; i++) months.push({ y: 2026, m: i + 1 });

// Credit card: purchases negative (Chase-style)
const cc = [['Transaction Date', 'Post Date', 'Description', 'Category', 'Type', 'Amount']];
const merchants = [
  ['TRADER JOE S #552', 'Groceries', 40, 120, 4], ['WHOLE FOODS MKT', 'Groceries', 30, 150, 3],
  ['UBER EATS', 'Food & Drink', 20, 60, 3], ['DOORDASH*THAI PALACE', 'Food & Drink', 25, 70, 2],
  ['TST* BLUE BOTTLE COFFEE', 'Food & Drink', 5, 14, 6], ['SWEETGREEN', 'Food & Drink', 13, 19, 3],
  ['UBER TRIP', 'Travel', 12, 45, 3], ['CHEVRON 0091', 'Gas', 45, 75, 2],
  ['AMAZON MKTPL*2K4', 'Shopping', 15, 140, 4], ['TARGET 00012', 'Shopping', 20, 110, 1],
  ['CVS/PHARMACY #0921', 'Health & Wellness', 8, 40, 1],
];
const subs = [['NETFLIX.COM', 15.49], ['SPOTIFY USA', 11.99], ['APPLE.COM/BILL', 2.99]];
let ccTotal = {};
for (const { y, m } of months) {
  ccTotal[m] = 0;
  for (const [name, cat, lo, hi, n] of merchants) {
    for (let k = 0; k < n; k++) {
      const d = 1 + Math.floor(rand() * 27);
      const amt = money(lo, hi);
      ccTotal[m] += amt;
      cc.push([us(y, m, d), us(y, m, Math.min(28, d + 1)), name, cat, 'Sale', (-amt).toFixed(2)]);
    }
  }
  for (const [name, amt] of subs) {
    ccTotal[m] += amt;
    cc.push([us(y, m, 5), us(y, m, 6), name, 'Entertainment', 'Sale', (-amt).toFixed(2)]);
  }
  if (m === 3 || m === 8) {
    const amt = money(400, 900);
    ccTotal[m] += amt;
    cc.push([us(y, m, 12), us(y, m, 13), pick(['UNITED AIRLINES', 'AIRBNB * HMQ2']), 'Travel', 'Sale', (-amt).toFixed(2)]);
    cc.push([us(y, m, 14), us(y, m, 15), 'MARRIOTT HOTELS', 'Travel', 'Sale', (-money(300, 600)).toFixed(2)]);
  }
  if (m === 6) cc.push([us(y, m, 20), us(y, m, 21), 'AMAZON MKTPL*RETURN', 'Shopping', 'Return', '64.20']);
  cc.push([us(y, m, 25), us(y, m, 25), 'AUTOMATIC PAYMENT - THANK YOU', '', 'Payment', ccTotal[m - 1] ? ccTotal[m - 1].toFixed(2) : '1500.00']);
}

// Checking: separate debit/credit columns, preamble lines
const chk = [['Bank Statement Export'], ['Account: Checking ...4821'], ['Date', 'Description', 'Debit', 'Credit', 'Balance']];
for (const { y, m } of months) {
  chk.push([isoD(y, m, 1), 'ACME CORP PAYROLL DIRECT DEP', '', '6250.00', '']);
  chk.push([isoD(y, m, 15), 'ACME CORP PAYROLL DIRECT DEP', '', '6250.00', '']);
  chk.push([isoD(y, m, 2), 'RENT PAYMENT - OAK APARTMENTS', '3200.00', '', '']);
  chk.push([isoD(y, m, 8), 'PG&E WEB ONLINE', money(80, 190).toFixed(2), '', '']);
  chk.push([isoD(y, m, 10), 'COMCAST XFINITY', '79.99', '', '']);
  chk.push([isoD(y, m, 11), 'VERIZON WIRELESS', '85.00', '', '']);
  chk.push([isoD(y, m, 18), 'GEICO AUTO INSURANCE', '142.50', '', '']);
  chk.push([isoD(y, m, 25), 'CHASE CREDIT CRD AUTOPAY', (ccTotal[m - 1] ?? 1500).toFixed(2), '', '']);
  chk.push([isoD(y, m, 27), 'ONLINE TRANSFER TO BROKERAGE', '1500.00', '', '']);
  chk.push([isoD(y, m, 28), 'INTEREST EARNED', '', money(3, 9).toFixed(2), '']);
  if (m === 4) chk.push([isoD(y, m, 14), 'IRS USATAXPYMT', '4200.00', '', '']);
  if (m === 4) chk.push([isoD(y, m, 14), 'FRANCHISE TAX BD PAYMENT', '1350.00', '', '']);
  if (m % 3 === 1) chk.push([isoD(y, m, 15), 'IRS USATAXPYMT EST TAX', '2500.00', '', '']);
  if (m === 9) chk.push([isoD(y, m, 9), 'VENMO PAYMENT DINNER SPLIT', '', '84.00', '']);
}

// Brokerage: Fidelity-style
const brk = [['Run Date', 'Action', 'Symbol', 'Description', 'Quantity', 'Price', 'Amount']];
for (const { y, m } of months) {
  brk.push([us(y, m, 28), 'ELECTRONIC FUNDS TRANSFER RECEIVED', '', 'Cash', '', '', '1500.00']);
  brk.push([us(y, m, 27), 'YOU BOUGHT', 'VTI', 'VANGUARD TOTAL STOCK MKT ETF', '5', '290', '-1450.00']);
  if (m % 3 === 0) {
    brk.push([us(y, m, 26), 'DIVIDEND RECEIVED', 'VTI', 'VANGUARD TOTAL STOCK MKT ETF', '', '', money(180, 260).toFixed(2)]);
    brk.push([us(y, m, 20), 'STOCK PLAN SALE RSU', 'ACME', 'ACME CORP RSU VEST SALE', '-40', '210', money(7800, 9200).toFixed(2)]);
    brk.push([us(y, m, 21), 'TRANSFER OF ASSETS', '', 'TRANSFER TO CHECKING', '', '', '-5000.00']);
  }
}
for (const { m } of months) if (m % 3 === 0) chk.push([isoD(2026, m, 22), 'ONLINE TRANSFER FROM BROKERAGE', '', '5000.00', '']);

const toCsv = (rows) => rows.map((r) => r.map((c) => q(String(c))).join(',')).join('\n') + '\n';
writeFileSync('app/public/samples/credit-card.csv', toCsv(cc));
writeFileSync('app/public/samples/checking.csv', toCsv(chk));
writeFileSync('app/public/samples/brokerage.csv', toCsv(brk));
console.log('wrote', cc.length, chk.length, brk.length);
