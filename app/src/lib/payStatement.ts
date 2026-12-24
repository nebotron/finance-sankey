/**
 * Reads ADP earnings statements (pay stubs) from PDF text and turns the money withheld
 * from each paycheck into transactions, so taxes and health premiums count both as
 * income (they were part of gross pay) and as spending.
 *
 * Two ADP layouts are understood: the current one ("Period Beg/End", plain decimals
 * such as 2232.25, sections headed "Taxes" and "Deductions" with totals) and the older
 * one ("Period Beginning", "Statutory" section, amounts printed as "4 293 08").
 */
import type { AppState, Category, Rule, Transaction } from '../types';
import type { ParsedRow } from './csv';
import { applyImport } from './imports';
import { DEFAULT_CATEGORIES, EXPENSES_GROUP_ID, uid } from './defaults';

export interface PayLine {
  label: string;
  amount: number;
}

export interface PayStatement {
  employer: string;
  /** YYYY-MM-DD */
  payDate: string;
  gross: number;
  net: number;
  /** Tax withheld this period, by line (Federal, Medicare…). */
  taxes: PayLine[];
  taxTotal: number;
  /** Medical, dental and vision premiums deducted this period (pre- and post-tax). */
  health: PayLine[];
  healthTotal: number;
  /** No cash pay, only withholding on vesting stock (RSU): the withholding is stock compensation. */
  stockVest: boolean;
}

export type PayStatementResult = { ok: true; statement: PayStatement } | { ok: false; error: string };

interface Segment {
  label: string;
  nums: number[];
  /** The first number was written with an explicit "+" (a current-period credit on the older layout). */
  plus?: boolean;
}

const round = (n: number) => Math.round(n * 100) / 100;
const close = (a: number, b: number) => Math.abs(a - b) < 0.005;

/** "2232.25", "$5798.32", "15256.62-", "-1,501.11", "+54.00*" (a trailing * marks pre-tax items) */
const DECIMAL = /^([-+]?)\$?(-?)(\d[\d,]*\.\d{2}|\.\d{2})(-?)\*?$/;

/**
 * Parses a number starting at tokens[i]. The older ADP layout prints amounts as
 * space-separated groups ("-4 293 08" is -4,293.08): a 1–3 digit group, any number of
 * 3-digit groups, then 2 digits of cents.
 */
function readNumber(tokens: string[], i: number): { value: number; next: number; plus: boolean } | null {
  const t = tokens[i];
  const d = DECIMAL.exec(t);
  if (d) {
    const negative = d[1] === '-' || !!d[2] || !!d[4];
    const v = Number(d[3].replace(/,/g, ''));
    return { value: negative ? -v : v, next: i + 1, plus: d[1] === '+' };
  }
  const first = /^([-+]?)\$?(\d{1,3})$/.exec(t);
  if (!first) return null;
  let digits = first[2];
  let j = i + 1;
  while (j < tokens.length && /^\d{3}$/.test(tokens[j])) digits += tokens[j++];
  if (j >= tokens.length || !/^\d{2}\*?$/.test(tokens[j])) return null;
  const v = Number(`${digits}.${tokens[j].replace('*', '')}`);
  return { value: first[1] === '-' ? -v : v, next: j + 1, plus: first[1] === '+' };
}

/** Splits a line into label/number runs, e.g. "Medicare 245.27 17975.71 PTO Accrued" → [Medicare: 245.27, 17975.71], [PTO Accrued: ]. */
export function segments(line: string): Segment[] {
  const tokens = line.trim().split(/\s+/).filter(Boolean);
  const out: Segment[] = [];
  let label: string[] = [];
  let nums: number[] = [];
  let plus = false;
  const flush = () => {
    if (label.length || nums.length) out.push(plus ? { label: label.join(' '), nums, plus } : { label: label.join(' '), nums });
    label = [];
    nums = [];
    plus = false;
  };
  let i = 0;
  while (i < tokens.length) {
    const n = readNumber(tokens, i);
    if (n) {
      if (!nums.length) plus = n.plus;
      nums.push(n.value);
      i = n.next;
    } else {
      if (nums.length) flush();
      label.push(tokens[i]);
      i++;
    }
  }
  flush();
  return out;
}

/** A row's current-period amount: rows list this period then year to date, so a lone number is year to date only. */
const thisPeriod = (s: Segment | undefined) => (s && s.nums.length >= 2 ? s.nums[0] : 0);

const HEALTH = /\b(medical|dental|vision)\b/i;
const NOT_HEALTH = /leave/i;
const NOT_TAX = /401|pre-?tax|post-?tax|after.?tax|\bespp\b/i;
const TAX = /\b(tax|medicare|oasdi|social security|withholding|ltcare|wacrf|wa cares|pfl|pml|sdi|family leave|medical leave|surtax)\b/i;

const SHORT_TAX: [RegExp, string][] = [
  [/federal/i, 'Federal'],
  [/surtax/i, 'Medicare surtax'],
  [/medicare/i, 'Medicare'],
  [/oasdi|social security/i, 'Social Security'],
  [/wacrf|ltcare|wa cares/i, 'WA Cares'],
  [/pfl|family leave/i, 'Paid family leave'],
  [/pml|medical leave/i, 'Paid medical leave'],
];

function tidy(label: string): string {
  return label.replace(/^\*/, '').replace(/\s+/g, ' ').trim();
}

function shortTax(label: string): string {
  for (const [re, name] of SHORT_TAX) if (re.test(label)) return name;
  return tidy(label);
}

/** Merges lines with the same label and drops zero amounts. */
function combine(lines: PayLine[]): PayLine[] {
  const m = new Map<string, number>();
  for (const l of lines) if (l.amount) m.set(l.label, round((m.get(l.label) ?? 0) + l.amount));
  return [...m]
    .filter(([, v]) => v !== 0)
    .map(([label, amount]) => ({ label, amount }))
    .sort((a, b) => b.amount - a.amount);
}

function titleCase(s: string): string {
  return s === s.toUpperCase() ? s.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase()) : s;
}

function employerOf(lines: string[]): string {
  for (let i = lines.length - 1; i >= 0; i--) {
    const m = /^(.*?)\s*\b(?:advice|check)\s+number:/i.exec(lines[i]);
    if (!m) continue;
    const name = m[1].trim() || (lines[i - 1] ?? '').trim();
    return titleCase(name.replace(/\s+/g, ' ').replace(/[.,]$/, '')) || 'Employer';
  }
  return 'Employer';
}

function payDateOf(text: string): string | null {
  const m = /\b(?:advice|check|pay)\s+date:\s+(\d{2})\/(\d{2})\/(\d{4})/i.exec(text);
  return m ? `${m[3]}-${m[1]}-${m[2]}` : null;
}

function findSeg(segs: Segment[], re: RegExp): Segment | undefined {
  return segs.find((s) => re.test(s.label));
}

/** Current ADP layout: "Taxes" and "Deductions" sections, each closed by a total. */
function parseCurrent(lines: string[]): PayStatementResult {
  const rows = (start: RegExp, end: RegExp) => {
    const a = lines.findIndex((l) => start.test(l.trim()));
    const b = lines.findIndex((l, i) => i > a && end.test(l.trim()));
    if (a === -1 || b === -1) return null;
    // Only the first run on each line: the left column. Section headers share a line with the right column, so skip them.
    const body = lines.slice(a + 1, b).map((l) => segments(l)[0]).filter((s): s is Segment => !!s);
    return { body, total: thisPeriod(segments(lines[b])[0]) };
  };
  const taxes = rows(/^taxes\b/i, /^total\s+taxes\b/i);
  const deductions = rows(/^deductions\b/i, /^total\s+deductions\b/i);
  if (!taxes || !deductions) return { ok: false, error: "couldn't find the Taxes and Deductions sections." };
  const all = lines.flatMap(segments);
  const gross = thisPeriod(findSeg(all, /^gross pay$/i));
  const net = findSeg(all, /^net pay$/i)?.nums[0];
  if (net === undefined) return { ok: false, error: "couldn't find the net pay." };

  const taxLines = taxes.body.map((s) => ({ label: shortTax(s.label), amount: thisPeriod(s) }));
  const dedLines = deductions.body.map((s) => ({ label: tidy(s.label), amount: thisPeriod(s) }));
  const sum = (ls: PayLine[]) => round(ls.reduce((a, l) => a + l.amount, 0));
  if (!close(sum(dedLines), deductions.total)) return { ok: false, error: "the deductions read don't add up to the statement's total." };
  if (!close(gross - taxes.total - deductions.total, net)) return { ok: false, error: mismatch(gross, taxes.total, deductions.total, net) };
  const taxTotal = round(taxes.total);
  // The total is authoritative; the per-line breakdown is only shown when it adds up.
  const breakdown = close(sum(taxLines), taxTotal) ? combine(taxLines) : [];
  const health = combine(dedLines.filter((l) => HEALTH.test(l.label) && !NOT_HEALTH.test(l.label)));
  return { ok: true, statement: finish(lines, gross, net, breakdown, taxTotal, health) };
}

/**
 * Older ADP layout: taxes and deductions under "Statutory" and in the right-hand column
 * beside the earnings. Which column a row sits in can't be told from the text alone
 * (early in the year, with few earnings rows, a deduction can start a line), but the
 * sign can: current-period taxes and deductions are printed negative, earnings positive,
 * and a current-period credit (such as an ESPP refund) with an explicit "+".
 *
 * A lone negative amount is ambiguous: "LTD Premium -10 37" is this period's deduction,
 * "ESPP REFUND -2 627 01" a year-to-date total. So the reading that makes the statement
 * balance is chosen, starting from rows with two amounts counted and lone ones not, and
 * changing as few rows as possible.
 */
function parseOlder(lines: string[]): PayStatementResult {
  const start = lines.findIndex((l) => /^statutory\b/i.test(l.trim()));
  if (start === -1) return { ok: false, error: "couldn't find the Statutory section." };
  const endRel = lines.slice(start + 1).findIndex((l) => /\bADP,?\s+Inc\b|^Deposited\b/i.test(l.trim()));
  const end = endRel === -1 ? lines.length : start + 1 + endRel;
  const all = lines.slice(0, end).flatMap(segments);
  const gross = Math.abs(findSeg(all, /^gross pay$/i)?.nums[0] ?? 0);
  const net = findSeg(all, /^net pay$/i)?.nums[0];
  if (net === undefined) return { ok: false, error: "couldn't find the net pay." };

  interface Row extends PayLine {
    tax: boolean;
    counted: boolean;
  }
  const rows: Row[] = [];
  for (const s of all) {
    if (!s.nums.length || /^(gross pay|net pay|net check|checking)\b/i.test(s.label)) continue;
    const tax = TAX.test(s.label) && !NOT_TAX.test(s.label);
    const label = tax ? shortTax(s.label) : tidy(s.label);
    // A "+" amount is a credit, which lowers deductions; it's always this period's.
    if (s.plus) rows.push({ label, amount: -s.nums[0], tax, counted: true });
    else if (s.nums[0] < 0) rows.push({ label, amount: -s.nums[0], tax, counted: s.nums.length >= 2 });
  }

  const balances = (flip: Set<number>) => {
    let t = 0;
    let d = 0;
    rows.forEach((r, i) => {
      if (r.counted === flip.has(i)) return;
      if (r.tax) t += r.amount;
      else d += r.amount;
    });
    return close(gross - t - d, net);
  };
  const solutions = flipsThatBalance(rows.length, balances);
  if (!solutions.length) {
    const t = rows.filter((r) => r.counted && r.tax).reduce((a, r) => a + r.amount, 0);
    const d = rows.filter((r) => r.counted && !r.tax).reduce((a, r) => a + r.amount, 0);
    return { ok: false, error: mismatch(gross, t, d, net) };
  }
  const readings = solutions.map((flip) => {
    const used = rows.filter((r, i) => r.counted !== flip.has(i));
    const taxLines = used.filter((r) => r.tax).map(({ label, amount }) => ({ label, amount }));
    const health = combine(used.filter((r) => !r.tax && HEALTH.test(r.label) && !NOT_HEALTH.test(r.label)).map(({ label, amount }) => ({ label, amount })));
    return { taxLines, taxTotal: round(taxLines.reduce((a, l) => a + l.amount, 0)), health };
  });
  const healthSum = (h: PayLine[]) => round(h.reduce((a, l) => a + l.amount, 0));
  if (readings.some((r) => r.taxTotal !== readings[0].taxTotal || healthSum(r.health) !== healthSum(readings[0].health))) {
    return { ok: false, error: 'the amounts can be read more than one way, giving different taxes or health premiums.' };
  }
  const { taxLines, taxTotal, health } = readings[0];
  // Gross pay here includes vesting stock (paid in shares, not cash); a statement that is all stock is a vest.
  const stock = all
    .filter((s) => STOCK_EARNING.test(s.label) && s.nums.length >= 2 && s.nums[0] > 0)
    .reduce((a, s) => a + s.nums[0], 0);
  const statement = finish(lines, gross, net, combine(taxLines), taxTotal, health);
  if (stock > 0 && close(gross, stock)) statement.stockVest = taxTotal > 0;
  return { ok: true, statement };
}

/**
 * Smallest sets of row indexes (up to 4) whose reading must be flipped for `balances`
 * to hold; all sets of that smallest size are returned so ambiguity can be detected.
 */
function flipsThatBalance(n: number, balances: (flip: Set<number>) => boolean, maxFlips = 4): Set<number>[] {
  for (let k = 0; k <= Math.min(maxFlips, n); k++) {
    const found: Set<number>[] = [];
    const pick = (from: number, chosen: number[]) => {
      if (chosen.length === k) {
        const set = new Set(chosen);
        if (balances(set)) found.push(set);
        return;
      }
      for (let i = from; i < n; i++) pick(i + 1, [...chosen, i]);
    };
    pick(0, []);
    if (found.length) return found;
  }
  return [];
}

const STOCK_EARNING = /\b(rest(ricted)? stock unit|rsu)\b/i;

const fmt2 = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const mismatch = (gross: number, tax: number, ded: number, net: number) =>
  `gross pay minus taxes and deductions doesn't equal net pay (read gross ${fmt2(gross)}, taxes ${fmt2(tax)}, deductions ${fmt2(ded)}, net ${fmt2(net)}).`;

function finish(lines: string[], gross: number, net: number, taxes: PayLine[], taxTotal: number, health: PayLine[]): PayStatement {
  const healthTotal = round(health.reduce((a, l) => a + l.amount, 0));
  return {
    employer: employerOf(lines),
    payDate: payDateOf(lines.join('\n'))!,
    gross: round(gross),
    net: round(net),
    taxes,
    taxTotal,
    health,
    healthTotal,
    stockVest: gross === 0 && taxTotal > 0,
  };
}

/** Returns null if the lines aren't from an ADP earnings statement; otherwise the statement or why it couldn't be read. */
export function parsePayStatement(lines: string[]): PayStatementResult | null {
  const text = lines.join('\n');
  if (!/earnings\s+statement/i.test(text)) return null;
  if (!payDateOf(text)) return { ok: false, error: "couldn't find the pay date." };
  if (/period\s+beg\/end/i.test(text)) return parseCurrent(lines);
  if (/period\s+beginning/i.test(text)) return parseOlder(lines);
  return null;
}

const fmt = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const describe = (lines: PayLine[]) => lines.map((l) => `${l.label} ${fmt(l.amount)}`).join(' · ');

/**
 * Descriptions the generated transactions use, paired with the categories the default
 * rules give them. Listed first-match-first: "pay withheld for health premiums" must
 * reach Salary before the "health premiums" rule claims it.
 */
export const PAYROLL_RULES: [categoryId: string, pattern: string][] = [
  ['stock', 'stock vest withheld'],
  ['salary', 'pay withheld'],
  ['taxes', 'taxes withheld'],
  ['health', 'health premiums'],
];

/**
 * Two transactions per kind of withholding: the withheld amount as income (it was part
 * of gross pay) and the same amount spent on taxes or health premiums. The paycheck's
 * bank deposit stays as it is, so income adds up to gross pay.
 */
export function payStatementRows(s: PayStatement): ParsedRow[] {
  const rows: ParsedRow[] = [];
  const who = s.employer;
  if (s.taxTotal > 0) {
    const note = describe(s.taxes) || undefined;
    rows.push({ date: s.payDate, description: `${s.stockVest ? 'Stock vest' : 'Pay'} withheld for taxes · ${who}`, amount: s.taxTotal, note });
    rows.push({ date: s.payDate, description: `Taxes withheld · ${who}`, amount: -s.taxTotal, note });
  }
  if (s.healthTotal > 0) {
    const note = describe(s.health);
    rows.push({ date: s.payDate, description: `Pay withheld for health premiums · ${who}`, amount: s.healthTotal, note });
    rows.push({ date: s.payDate, description: `Health premiums · ${who}`, amount: -s.healthTotal, note });
  }
  return rows;
}

/** Drops statements read twice (the same PDF dropped again, or inside a zip and outside it). */
export function uniqueStatements(list: PayStatement[]): PayStatement[] {
  const seen = new Map<string, PayStatement>();
  for (const s of list) seen.set([s.employer, s.payDate, s.gross, s.net, s.taxTotal, s.healthTotal].join('|'), s);
  return [...seen.values()].sort((a, b) => a.payDate.localeCompare(b.payDate));
}

/**
 * Whether a transaction was generated from a pay statement. These come in equal and
 * opposite pairs by design, so they're left out of transfer matching.
 */
export function isPayStatementRow(t: Pick<Transaction, 'description'>): boolean {
  return /^((pay|stock vest) withheld for (taxes|health premiums)|taxes withheld|health premiums) · /i.test(t.description);
}

/** Id of the account created for pay statements. */
export const PAYROLL_ACCOUNT_ID = 'payroll';

/** Where pay statements go: the account made for them or, once they've been moved out of it, wherever the last ones are. */
function payStatementAccountId(state: AppState): string {
  if (state.accounts.some((a) => a.id === PAYROLL_ACCOUNT_ID)) return PAYROLL_ACCOUNT_ID;
  const last = state.transactions.filter(isPayStatementRow).at(-1);
  return last && state.accounts.some((a) => a.id === last.accountId) ? last.accountId : PAYROLL_ACCOUNT_ID;
}

/**
 * Makes sure the payroll rules and their categories exist, so generated transactions
 * are categorized with no setup. Missing rules go first, ahead of broader ones such as
 * "payroll"; a category the user deleted is recreated.
 */
export function ensurePayrollSetup(state: AppState): AppState {
  let categories = state.categories;
  const missingCats: Category[] = [];
  for (const [id] of PAYROLL_RULES) {
    if (categories.some((c) => c.id === id) || missingCats.some((c) => c.id === id)) continue;
    const def = DEFAULT_CATEGORIES.find((c) => c.id === id)!;
    const parentOk = def.parentId && categories.some((c) => c.id === def.parentId);
    missingCats.push({ id, name: def.name, ...(parentOk ? { parentId: EXPENSES_GROUP_ID } : {}) });
  }
  if (missingCats.length) categories = [...categories, ...missingCats];
  const have = new Set(state.rules.map((r) => r.pattern));
  const newRules: Rule[] = PAYROLL_RULES.filter(([, p]) => !have.has(p)).map(([categoryId, pattern]) => ({ id: uid('rule'), pattern, categoryId }));
  let accounts = state.accounts;
  if (!accounts.some((a) => a.id === payStatementAccountId(state))) accounts = [...accounts, { id: PAYROLL_ACCOUNT_ID, name: 'Payroll' }];
  if (!missingCats.length && !newRules.length && accounts === state.accounts) return state;
  return { ...state, categories, accounts, rules: [...newRules, ...state.rules] };
}

/** Imports pay statements into their account (Payroll unless renamed) as one entry in the import history. */
export function applyPayStatements(state: AppState, statements: PayStatement[], fileName: string, now = new Date()) {
  const rows = uniqueStatements(statements).flatMap(payStatementRows);
  const ready = ensurePayrollSetup(state);
  return applyImport(ready, { fileName, source: 'file', accountId: payStatementAccountId(ready), rows, skipped: 0 }, now);
}
