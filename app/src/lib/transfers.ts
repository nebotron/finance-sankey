import type { Transaction } from '../types';

/** How many days apart the two sides of a matched transfer may be. */
export const MATCH_WINDOW_DAYS = 4;

const dayNumber = (iso: string) => Math.round(Date.parse(`${iso}T00:00:00Z`) / 86_400_000);

/**
 * Finds matched transfer pairs: two transactions at most MATCH_WINDOW_DAYS apart
 * whose amounts are equal in size and opposite in sign (e.g. a card payment leaving
 * checking and arriving on the card a couple of days later). Returns the ids of
 * every transaction in such a pair.
 *
 * Each transaction belongs to at most one pair. When there's a choice, pairs across
 * different accounts win over pairs within one account, then closer dates win.
 */
export function findMatchedTransfers(txs: Transaction[], windowDays = MATCH_WINDOW_DAYS): Set<string> {
  // Group by amount size in cents; only opposite signs within a group can pair.
  const buckets = new Map<number, { pos: Transaction[]; neg: Transaction[] }>();
  for (const t of txs) {
    const cents = Math.round(t.amount * 100);
    if (cents === 0) continue;
    let b = buckets.get(Math.abs(cents));
    if (!b) buckets.set(Math.abs(cents), (b = { pos: [], neg: [] }));
    (cents > 0 ? b.pos : b.neg).push(t);
  }

  const matched = new Set<string>();
  for (const { pos, neg } of buckets.values()) {
    if (!pos.length || !neg.length) continue;
    const candidates: { n: Transaction; p: Transaction; sameAccount: boolean; gap: number }[] = [];
    for (const n of neg) {
      const nd = dayNumber(n.date);
      for (const p of pos) {
        const gap = Math.abs(dayNumber(p.date) - nd);
        if (gap <= windowDays) candidates.push({ n, p, sameAccount: n.accountId === p.accountId, gap });
      }
    }
    candidates.sort((a, b) => Number(a.sameAccount) - Number(b.sameAccount) || a.gap - b.gap);
    for (const { n, p } of candidates) {
      if (matched.has(n.id) || matched.has(p.id)) continue;
      matched.add(n.id);
      matched.add(p.id);
    }
  }
  return matched;
}
