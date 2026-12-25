import type { AppState, Transaction } from '../types';
import { normalizePattern, ruleMatches } from './categorize';
import { uid } from './defaults';

export interface NewRule {
  pattern: string;
  categoryId: string;
  /** Also hand matching transactions labeled differently by hand over to the rule. */
  relabel: boolean;
}

/** What a new top-priority rule would cover. */
export function previewRule(transactions: Transaction[], { pattern, categoryId }: Omit<NewRule, 'relabel'>) {
  const rule = { id: '', pattern: normalizePattern(pattern.trim()), categoryId };
  const matches = transactions.filter((t) => ruleMatches(rule, t));
  /** Matches labeled by hand with some other category. */
  const conflicts = matches.filter((t) => t.override && t.override !== categoryId);
  return { matches, conflicts };
}

/**
 * Adds a rule above all others, replacing any rule with the same pattern. Hand labels
 * the rule makes redundant are cleared; differing ones are kept unless `relabel` is set.
 */
export function applyRule(s: AppState, { pattern, categoryId, relabel }: NewRule): AppState {
  const rule = { id: uid('rule'), pattern: normalizePattern(pattern.trim()), categoryId };
  if (!rule.pattern) return s;
  return {
    ...s,
    rules: [rule, ...s.rules.filter((r) => normalizePattern(r.pattern.trim()) !== rule.pattern)],
    transactions: s.transactions.map((t) => {
      if (!t.override || !ruleMatches(rule, t) || (t.override !== categoryId && !relabel)) return t;
      const { override: _removed, ...rest } = t;
      return rest;
    }),
  };
}
