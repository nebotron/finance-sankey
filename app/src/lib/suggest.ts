/**
 * Suggests a rule pattern from a transaction description: the first run of
 * words before anything that looks like a store number, date or reference
 * (tokens containing digits), at most three words. The result is always a
 * substring of the lowercased description, so the rule matches it.
 */
export function suggestPattern(description: string): string {
  const lower = description.toLowerCase().replace(/\s+/g, ' ').trim();
  // Multi-column descriptions (e.g. brokerage "Action · Symbol · Name"): use the first part.
  const first = lower.split(' · ')[0];
  const runs: string[][] = [[]];
  for (const word of first.split(' ')) {
    if (/\d/.test(word) || /^[^a-z&']+$/.test(word)) {
      if (runs[runs.length - 1].length) runs.push([]);
    } else {
      runs[runs.length - 1].push(word);
    }
  }
  const run = runs.find((r) => r.length) ?? [];
  let pattern = run.slice(0, 3).join(' ');
  // Trim dangling punctuation like "amazon mktpl*" → "amazon mktpl".
  pattern = pattern.replace(/[^a-z0-9)]+$/i, '');
  return pattern.length >= 3 ? pattern : first.slice(0, 40).trim();
}
