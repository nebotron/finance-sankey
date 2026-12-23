import Papa from 'papaparse';

/**
 * Venmo statement exports need reshaping before the generic importer can use them:
 *  - The statement API returns JSON (`{"jsonData": "<csv>"}`), so a scripted bulk
 *    download is one JSON object per line, each holding a month's CSV.
 *  - Each statement has title lines, balance rows and a multi-line disclaimer.
 *  - There is no description column: the useful text is spread across Type, Note,
 *    From, To and Destination.
 *  - Payments funded by a bank or card (and card payments with no funding source,
 *    which are bank autopay) also appear on that bank's or card's statement. A matching "transfer from" row is added so the Venmo account nets
 *    to zero for them and the spending is not counted twice.
 *
 * Returns rows with a simple `Date, Description, Amount` header, or null if the
 * text is not a Venmo statement.
 */
export function normalizeVenmo(text: string): string[][] | null {
  const statements = unwrapJson(text) ?? [text];
  const txns: Record<string, string>[] = [];
  let handle = '';
  let found = false;
  for (const csv of statements) {
    const rows = Papa.parse<string[]>(csv, { skipEmptyLines: 'greedy' }).data.map((r) => r.map((c) => (c ?? '').trim()));
    const h = rows.findIndex((r) => r.includes('Datetime') && r.includes('Amount (total)'));
    if (h === -1) continue;
    found = true;
    handle ||= /\(@([^)]+)\)/.exec(rows.slice(0, h).flat().join(' '))?.[1] ?? '';
    const header = rows[h];
    for (const r of rows.slice(h + 1)) {
      const o: Record<string, string> = {};
      header.forEach((k, i) => k && (o[k] = r[i] ?? ''));
      if (o.Datetime && o['Amount (total)']) txns.push(o);
    }
  }
  if (!found) return null;

  const owner = findOwner(txns, handle);
  const out: string[][] = [['Date', 'Description', 'Amount']];
  const seen = new Set<string>();
  for (const t of txns) {
    if (t.ID && seen.has(t.ID)) continue;
    if (t.ID) seen.add(t.ID);
    if (/cancel|fail|declin|reject/i.test(t.Status ?? '')) continue;
    const amount = t['Amount (total)'];
    const outgoing = amount.trim().startsWith('-');
    const type = t.Type ?? '';
    let desc: string;
    if (/^(payment|charge)$/i.test(type)) {
      const other = [t.From, t.To].find((n) => n && n !== owner) ?? (outgoing ? t.To : t.From) ?? '';
      desc = `Venmo ${outgoing ? 'to' : 'from'} ${other || 'unknown'}${t.Note ? ` · ${t.Note}` : ''}`;
    } else if (/transfer/i.test(type)) {
      desc = `Venmo ${type.toLowerCase()} to ${t.Destination || 'bank'}`;
    } else if (/credit card payment/i.test(type)) {
      desc = 'Venmo Credit Card payment';
    } else if (/credit card reward/i.test(type)) {
      desc = 'Venmo Credit Card reward';
    } else {
      desc = ['Venmo', type, t.Note, t.From, t.To].filter(Boolean).join(' · ');
    }
    out.push([t.Datetime, desc.replace(/\s+/g, ' ').trim(), amount]);

    // Card payments with no funding source listed come from a bank (autopay), not the Venmo balance.
    const source = t['Funding Source'] || (/credit card payment/i.test(type) ? 'bank account' : '');
    if (outgoing && source && !/venmo balance/i.test(source)) {
      out.push([t.Datetime, `Venmo transfer from ${source}`, amount.replace('-', '').trim()]);
    }
  }
  return out;
}

/** Returns the CSV strings inside `{"jsonData": ...}` objects (one per line, or a single object), or null. */
function unwrapJson(text: string): string[] | null {
  const trimmed = text.trim();
  if (!trimmed.startsWith('{')) return null;
  const out: string[] = [];
  const pieces = (() => {
    try {
      return [JSON.parse(trimmed)];
    } catch {
      return trimmed.split(/\r?\n/).filter((l) => l.trim()).map((l) => {
        try {
          return JSON.parse(l);
        } catch {
          return null;
        }
      });
    }
  })();
  for (const p of pieces) if (p && typeof p.jsonData === 'string') out.push(p.jsonData);
  return out.length ? out : null;
}

/**
 * The account holder: the name matching the statement's @handle if there is one,
 * otherwise the name that shows up most often as a payment's sender or recipient.
 */
function findOwner(txns: Record<string, string>[], handle: string): string {
  const letters = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  const counts = new Map<string, number>();
  for (const t of txns) for (const n of [t.From, t.To]) if (n) counts.set(n, (counts.get(n) ?? 0) + 1);
  const byHandle = handle && [...counts.keys()].find((n) => letters(n) === letters(handle));
  if (byHandle) return byHandle;
  let best = '';
  let max = 0;
  for (const [n, c] of counts) if (c > max) [best, max] = [n, c];
  return best;
}
