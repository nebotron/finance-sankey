import type { Rule, Transaction } from '../types';
import { UNCAT_EXPENSE, UNCAT_INCOME } from './defaults';

export interface Categorized {
  categoryId: string;
  /** How the category was chosen. */
  source: 'override' | 'rule' | 'default';
  ruleId?: string;
}

/** Rule patterns are stored lowercase; matching is a case-insensitive substring test. */
export const normalizePattern = (pattern: string): string => pattern.toLowerCase();

export function ruleMatches(rule: Rule, tx: Transaction): boolean {
  const pattern = rule.pattern.trim().toLowerCase();
  return !!pattern && tx.description.toLowerCase().includes(pattern);
}

/** Keeps only a rule's id, pattern (lowercased) and category, dropping fields from older versions. */
export function normalizeRule(r: Rule): Rule {
  return { id: r.id, pattern: normalizePattern(r.pattern), categoryId: r.categoryId };
}

export function categorize(tx: Transaction, rules: Rule[], validCategories?: Set<string>): Categorized {
  if (tx.override && (!validCategories || validCategories.has(tx.override))) {
    return { categoryId: tx.override, source: 'override' };
  }
  for (const rule of rules) {
    if (validCategories && !validCategories.has(rule.categoryId)) continue;
    if (ruleMatches(rule, tx)) {
      return { categoryId: rule.categoryId, source: 'rule', ruleId: rule.id };
    }
  }
  return { categoryId: tx.amount >= 0 ? UNCAT_INCOME : UNCAT_EXPENSE, source: 'default' };
}

export function categorizeAll(txs: Transaction[], rules: Rule[], validCategories?: Set<string>): Map<string, Categorized> {
  const out = new Map<string, Categorized>();
  for (const tx of txs) out.set(tx.id, categorize(tx, rules, validCategories));
  return out;
}
