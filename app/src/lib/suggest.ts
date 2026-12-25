/**
 * Suggests a short rule pattern for a transaction: the first run of words in its
 * description before anything that looks like a store number, date or reference
 * (words containing digits), at most three words, lowercased. The result is always
 * a substring of the lowercased description, so the rule matches the transaction.
 *
 * Multi-part descriptions ("Payment · Rent · Alice") are kept whole, since their
 * first part alone is usually far too broad.
 */
export function suggestPattern(description: string): string {
  const full = description.toLowerCase().trim();
  if (full.includes(' · ')) return full;
  const run = full.match(/(?<!\S)[^\s\d]*[a-z&'][^\s\d]*(?!\S)(?:\s+[^\s\d]*[a-z&'][^\s\d]*(?!\S)){0,2}/);
  // Trim dangling punctuation like "sq *" at the end.
  const pattern = run?.[0].replace(/[^a-z0-9)]+$/, '') ?? '';
  return pattern.length >= 3 ? pattern : full;
}
