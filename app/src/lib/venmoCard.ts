/**
 * Reads the text of a Venmo Credit Card statement PDF (issued by Synchrony). Venmo
 * offers no CSV export for the card, so the monthly PDF statements are the only
 * record of individual purchases.
 */
export interface CardStatement {
  /** Billing cycle as ISO dates. */
  start: string;
  end: string;
  /** Transactions in the app's convention: purchases, fees and interest negative; payments and credits positive. */
  rows: { date: string; description: string; amount: number }[];
  /** Whether previous balance minus these transactions equals the new balance; null if the balances weren't found. */
  balanced: boolean | null;
}

const PERIOD = /billing cycle from (\d{2})\/(\d{2})\/(\d{4}) to (\d{2})\/(\d{2})\/(\d{4})/i;
// "12/03  P000000A000EXAMPL  AUTOPAYMENT  -$500.00"; interest and fee lines have no reference number.
const TXN = /^(\d{2})\/(\d{2})\s+(?:[A-Z0-9]{10,}\s+)?(.+?)\s+(-?)\$([\d,]+\.\d{2})$/;
const money = (sign: string, digits: string) => (sign ? -1 : 1) * Number(digits.replace(/,/g, ''));
const balance = (lines: string[], label: string) => {
  for (const l of lines) {
    const m = new RegExp(`^${label}\\s+balance\\s+as\\s+of\\s+\\d{2}/\\d{2}/\\d{4}\\s+(-?)\\$([\\d,]+\\.\\d{2})`, 'i').exec(l.trim());
    if (m) return money(m[1], m[2]);
  }
  return null;
};

/** Returns null if the lines aren't from a Venmo Credit Card statement. */
export function parseVenmoCardStatement(lines: string[]): CardStatement | null {
  const text = lines.join('\n');
  const period = PERIOD.exec(text);
  const details = lines.findIndex((l) => /^transaction details\b/i.test(l.trim()));
  if (!period || details === -1 || !/venmo/i.test(text)) return null;
  const [, sm, sd, sy, em, ed, ey] = period;
  const endMonth = Number(em);
  const endYear = Number(ey);

  const rows: CardStatement['rows'] = [];
  for (const line of lines.slice(details + 1)) {
    const m = TXN.exec(line.trim());
    if (!m) continue;
    const [, mo, dy, desc, sign, digits] = m;
    const statementAmount = money(sign, digits);
    if (statementAmount === 0) continue; // "INTEREST CHARGE ON PURCHASES $0.00"
    // Dates have no year; a month after the cycle's end month belongs to the year before (a Dec–Jan cycle).
    const year = Number(mo) > endMonth ? endYear - 1 : endYear;
    // On the statement purchases are positive (they raise the balance); flip to money-out-is-negative.
    rows.push({ date: `${year}-${mo}-${dy}`, description: desc.replace(/\s+/g, ' ').trim(), amount: -statementAmount });
  }

  const prev = balance(lines, 'previous');
  const next = balance(lines, 'new');
  const balanced =
    prev === null || next === null ? null : Math.abs(prev - rows.reduce((a, r) => a + r.amount, 0) - next) < 0.005;
  return { start: `${sy}-${sm}-${sd}`, end: `${ey}-${em}-${ed}`, rows, balanced };
}

/** Combines statements into rows for the importer, with a simple `Date, Description, Amount` header. */
export function cardStatementsToRows(statements: CardStatement[]): string[][] {
  const sorted = [...statements].sort((a, b) => a.start.localeCompare(b.start));
  return [['Date', 'Description', 'Amount'], ...sorted.flatMap((s) => s.rows.map((r) => [r.date, r.description, r.amount.toFixed(2)]))];
}
