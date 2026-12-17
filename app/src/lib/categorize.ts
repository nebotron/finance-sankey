import type { Account, Rule, Transaction } from '../types';
import { UNCAT_EXPENSE, UNCAT_INCOME } from './defaults';

export interface Categorized {
  categoryId: string;
  /** How the category was chosen. */
  source: 'override' | 'rule' | 'default';
  ruleId?: string;
}

export function ruleMatches(rule: Rule, tx: Transaction, account: Account | undefined): boolean {
  const pattern = rule.pattern.trim().toLowerCase();
  if (!pattern) return false;
  if (rule.direction === 'in' && tx.amount <= 0) return false;
  if (rule.direction === 'out' && tx.amount >= 0) return false;
  if (rule.scope !== 'any') {
    if (rule.scope.startsWith('acct:')) {
      if (tx.accountId !== rule.scope.slice(5)) return false;
    } else if (account?.type !== rule.scope) {
      return false;
    }
  }
  return tx.description.toLowerCase().includes(pattern);
}

export function categorize(
  tx: Transaction,
  rules: Rule[],
  accounts: Map<string, Account>,
  validCategories?: Set<string>,
): Categorized {
  if (tx.override && (!validCategories || validCategories.has(tx.override))) {
    return { categoryId: tx.override, source: 'override' };
  }
  const account = accounts.get(tx.accountId);
  for (const rule of rules) {
    if (validCategories && !validCategories.has(rule.categoryId)) continue;
    if (ruleMatches(rule, tx, account)) {
      return { categoryId: rule.categoryId, source: 'rule', ruleId: rule.id };
    }
  }
  return { categoryId: tx.amount >= 0 ? UNCAT_INCOME : UNCAT_EXPENSE, source: 'default' };
}

export function categorizeAll(
  txs: Transaction[],
  rules: Rule[],
  accounts: Account[],
  validCategories?: Set<string>,
): Map<string, Categorized> {
  const accountMap = new Map(accounts.map((a) => [a.id, a]));
  const out = new Map<string, Categorized>();
  for (const tx of txs) out.set(tx.id, categorize(tx, rules, accountMap, validCategories));
  return out;
}
