import Papa from 'papaparse';
import { normalizeVenmo } from './venmo';
import type { ColumnMapping, Transaction } from '../types';

export function parseCsvText(text: string): string[][] {
  const venmo = normalizeVenmo(text.replace(/^\uFEFF/, ''));
  if (venmo) return venmo;
  const result = Papa.parse<string[]>(text.replace(/^﻿/, ''), { skipEmptyLines: 'greedy' });
  return result.data.map((row) => row.map((c) => (c ?? '').trim()));
}

/** Banks often prepend title/summary lines; find the row that looks like the header. */
export function findHeaderRow(rows: string[][]): number {
  const limit = Math.min(rows.length, 25);
  for (let i = 0; i < limit; i++) {
    const row = rows[i];
    const nonEmpty = row.filter(Boolean).length;
    if (nonEmpty >= 3 && row.some((c) => /date/i.test(c)) && !row.some((c) => parseDate(c))) return i;
  }
  return 0;
}

export function headerSignature(header: string[]): string {
  return header.map((h) => h.toLowerCase().replace(/\s+/g, ' ').trim()).join('|');
}

function findCol(header: string[], patterns: RegExp[], exclude: number[] = []): number {
  for (const p of patterns) {
    const idx = header.findIndex((h, i) => !exclude.includes(i) && p.test(h));
    if (idx !== -1) return idx;
  }
  return -1;
}

export interface MappingHints {
  /** Used to spot bank exports, whose signs are left alone. */
  fileName?: string;
  /** The rows already have money in as positive and money out as negative. */
  signed?: boolean;
}

export function guessMapping(rows: string[][], hints: MappingHints = {}): ColumnMapping {
  const headerRow = findHeaderRow(rows);
  const header = rows[headerRow] ?? [];
  const date = findCol(header, [/^(transaction|trans\.?|trade|run) date/i, /^date$/i, /date/i]);
  const amount = findCol(header, [/^amount$/i, /^amount \(\$\)$/i, /^net amount/i, /^amount/i, /amount/i]);
  const debit = findCol(header, [/debit/i, /withdrawal/i, /money out/i]);
  const credit = findCol(header, [/credit(?! card)/i, /deposit/i, /money in/i], [debit]);
  const descPrimary = findCol(header, [/^description$/i, /description/i, /payee/i, /merchant/i, /^name$/i, /details/i, /memo/i]);
  const description: number[] = [];
  // Brokerage exports say what happened in an action column, next to the security traded.
  const brokerage = findCol(header, [/^action$/i, /^symbol$/i, /^ticker$/i, /^quantity$/i, /^shares$/i]) !== -1;
  const action = findCol(header, [/^action$/i, /^type$/i, /transaction type/i]);
  if (action !== -1 && brokerage) description.push(action);
  if (descPrimary !== -1 && !description.includes(descPrimary)) description.push(descPrimary);
  const symbol = findCol(header, [/^symbol$/i]);
  if (symbol !== -1 && brokerage) description.push(symbol);

  const mapping: ColumnMapping = {
    headerRow,
    date,
    description,
    amount,
    debit: amount === -1 ? debit : -1,
    credit: amount === -1 ? credit : -1,
    invert: false,
  };
  mapping.invert = !hints.signed && !brokerage && guessInvert(rows, mapping, hints.fileName ?? '');
  return mapping;
}

/**
 * Credit card exports disagree on sign: some show purchases as positive.
 * If most rows are positive, assume it's a card and purchases are positive, unless the
 * file looks like a bank account's (a savings account may well have mostly deposits).
 */
function guessInvert(rows: string[][], m: ColumnMapping, fileName: string): boolean {
  if (m.amount === -1) return false;
  if (/checking|savings|bank|debit|venmo/i.test(fileName)) return false;
  if ((rows[m.headerRow] ?? []).some((h) => /balance/i.test(h))) return false;
  let pos = 0;
  let neg = 0;
  for (const row of rows.slice(m.headerRow + 1)) {
    const v = parseAmount(row[m.amount] ?? '');
    if (v === null || v === 0) continue;
    if (v > 0) pos++;
    else neg++;
  }
  return pos > neg;
}

export function parseAmount(raw: string): number | null {
  if (!raw) return null;
  let s = raw.trim();
  if (!s || s === '--' || s === '-') return null;
  let negative = false;
  if (/^\(.*\)$/.test(s)) {
    negative = true;
    s = s.slice(1, -1);
  }
  s = s.replace(/[$€£\s,]/g, '').replace(/^USD/i, '');
  if (/^-/.test(s)) {
    negative = !negative;
    s = s.slice(1);
  } else if (/^\+/.test(s)) {
    s = s.slice(1);
  }
  if (/-$/.test(s)) {
    negative = !negative;
    s = s.slice(0, -1);
  }
  if (!/^\d*\.?\d+$/.test(s)) return null;
  const n = Number(s);
  if (!Number.isFinite(n)) return null;
  return negative ? -n : n;
}

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
};

function iso(y: number, m: number, d: number): string | null {
  if (y < 100) y += y < 70 ? 2000 : 1900;
  if (m < 1 || m > 12 || d < 1 || d > 31 || y < 1900 || y > 2200) return null;
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCMonth() !== m - 1) return null;
  return `${y.toString().padStart(4, '0')}-${m.toString().padStart(2, '0')}-${d.toString().padStart(2, '0')}`;
}

/** Returns YYYY-MM-DD or null. US-style M/D/Y is assumed for slash dates. */
export function parseDate(raw: string): string | null {
  if (!raw) return null;
  const s = raw.trim().replace(/\s+as of .*$/i, '');
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s].*)?$/.exec(s);
  if (m) return iso(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})(?:\s.*)?$/.exec(s);
  if (m) return iso(+m[3], +m[1], +m[2]);
  m = /^(\d{1,2})[\s-]([a-z]{3,4})[a-z]*[\s-,]+(\d{2,4})$/i.exec(s);
  if (m && MONTHS[m[2].toLowerCase()]) return iso(+m[3], MONTHS[m[2].toLowerCase()], +m[1]);
  m = /^([a-z]{3,4})[a-z]*\.?\s+(\d{1,2}),?\s+(\d{2,4})$/i.exec(s);
  if (m && MONTHS[m[1].toLowerCase()]) return iso(+m[3], MONTHS[m[1].toLowerCase()], +m[2]);
  return null;
}

export interface ParsedRow {
  date: string;
  description: string;
  amount: number;
  /** Detail kept alongside the transaction, e.g. a pay statement's tax breakdown. */
  note?: string;
}

export interface ApplyResult {
  rows: ParsedRow[];
  skipped: number;
}

export function applyMapping(rows: string[][], m: ColumnMapping): ApplyResult {
  const out: ParsedRow[] = [];
  let skipped = 0;
  for (const row of rows.slice(m.headerRow + 1)) {
    const date = parseDate(row[m.date] ?? '');
    let amount: number | null = null;
    if (m.amount !== -1) {
      amount = parseAmount(row[m.amount] ?? '');
    } else if (m.debit !== -1 || m.credit !== -1) {
      const debit = m.debit !== -1 ? parseAmount(row[m.debit] ?? '') : null;
      const credit = m.credit !== -1 ? parseAmount(row[m.credit] ?? '') : null;
      if (debit !== null || credit !== null) amount = (credit ? Math.abs(credit) : 0) - (debit ? Math.abs(debit) : 0);
    }
    if (!date || amount === null) {
      skipped++;
      continue;
    }
    if (m.invert) amount = -amount;
    const description = m.description
      .map((i) => row[i] ?? '')
      .filter(Boolean)
      .join(' · ')
      .replace(/\s+/g, ' ')
      .trim();
    out.push({ date, description: description || '(no description)', amount: Math.round(amount * 100) / 100 });
  }
  return { rows: out, skipped };
}

/** Deterministic FNV-1a hash; used so re-importing the same file doesn't duplicate rows. */
function hash(s: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ c, 0x5bd1e995);
  }
  return (h1 >>> 0).toString(36) + (h2 >>> 0).toString(36);
}

export function toTransactions(rows: ParsedRow[], accountId: string): Transaction[] {
  const seen = new Map<string, number>();
  return rows.map((r) => {
    const key = `${accountId}|${r.date}|${r.description}|${r.amount.toFixed(2)}`;
    const n = seen.get(key) ?? 0;
    seen.set(key, n + 1);
    const tx: Transaction = { id: `tx-${hash(`${key}|${n}`)}`, accountId, date: r.date, description: r.description, amount: r.amount };
    if (r.note) tx.note = r.note;
    return tx;
  });
}
