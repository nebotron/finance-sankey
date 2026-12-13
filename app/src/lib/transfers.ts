import type { Transaction } from '../types';

/**
 * Finds matched transfer pairs: two transactions on the same date whose amounts
 * are equal in size and opposite in sign (e.g. a card payment leaving checking and
 * arriving on the card). Returns the ids of every transaction in such a pair.
 *
 * Each transaction belongs to at most one pair. When several candidates share a
 * date and amount, pairs across different accounts are preferred.
 */
export function findMatchedTransfers(txs: Transaction[]): Set<string> {
  const buckets = new Map<string, { pos: Transaction[]; neg: Transaction[] }>();
  for (const t of txs) {
    const cents = Math.round(t.amount * 100);
    if (cents === 0) continue;
    const key = `${t.date}|${Math.abs(cents)}`;
    let b = buckets.get(key);
    if (!b) buckets.set(key, (b = { pos: [], neg: [] }));
    (cents > 0 ? b.pos : b.neg).push(t);
  }

  const matched = new Set<string>();
  for (const { pos, neg } of buckets.values()) {
    if (!pos.length || !neg.length) continue;
    const available = [...pos];
    // First pass pairs across accounts; second pass pairs whatever is left.
    for (const crossOnly of [true, false]) {
      for (const n of neg) {
        if (matched.has(n.id)) continue;
        const i = available.findIndex((p) => !crossOnly || p.accountId !== n.accountId);
        if (i < 0) continue;
        matched.add(n.id);
        matched.add(available[i].id);
        available.splice(i, 1);
      }
    }
  }
  return matched;
}
