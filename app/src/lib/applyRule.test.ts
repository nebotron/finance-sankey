import { describe, expect, it } from 'vitest';
import { applyRule, previewRule } from './applyRule';
import { categorizeAll } from './categorize';
import { emptyState } from './defaults';
import { suggestPattern } from './suggest';

const tx = (id: string, description: string, override?: string) => ({
  id, accountId: 'a', date: '2026-01-01', description, amount: -5, ...(override ? { override } : {}),
});

describe('suggestPattern', () => {
  it.each([
    ['TRADER JOE S #552', 'trader joe s'],
    ['TRADER  JOE S #552', 'trader  joe s'],
    ['ACME CORP 12345 PAYROLL', 'acme corp'],
    ['AMAZON MKTPL*2K4', 'amazon'],
    ['SQ *BLUE BOTTLE COFFEE', 'sq *blue bottle'],
    ['12/03 CHECK 1043', 'check'],
    ['Payment · Rent · Alice', 'payment · rent · alice'],
    ['1234 5678', '1234 5678'],
  ])('%s → %s', (desc, expected) => {
    expect(suggestPattern(desc)).toBe(expected);
    expect(desc.toLowerCase()).toContain(suggestPattern(desc));
  });
});

describe('applyRule', () => {
  const state = {
    ...emptyState(),
    rules: [
      { id: 'old', pattern: 'trader joe', categoryId: 'dining' },
      { id: 'other', pattern: 'joe', categoryId: 'travel' },
    ],
    transactions: [tx('1', 'TRADER JOE 1', 'groceries'), tx('2', 'Trader Joe 2'), tx('3', 'TRADER JOE 3', 'gifts'), tx('4', 'SHELL', 'groceries')],
  };
  const rule = { pattern: ' Trader Joe ', categoryId: 'groceries' };

  it('previews matches and conflicting hand labels', () => {
    const { matches, conflicts } = previewRule(state.transactions, rule);
    expect(matches.map((t) => t.id)).toEqual(['1', '2', '3']);
    expect(conflicts.map((t) => t.id)).toEqual(['3']);
    expect(previewRule(state.transactions, { ...rule, pattern: ' ' }).matches).toEqual([]);
  });

  it('puts the rule on top, replaces its twin, and clears only redundant hand labels', () => {
    const s = applyRule(state, { ...rule, relabel: false });
    expect(s.rules.map((r) => r.pattern)).toEqual(['trader joe', 'joe']);
    expect(s.transactions.map((t) => t.override)).toEqual([undefined, undefined, 'gifts', 'groceries']);
    const c = categorizeAll(s.transactions, s.rules);
    expect(['1', '2', '3'].map((id) => c.get(id)!.categoryId)).toEqual(['groceries', 'groceries', 'gifts']);
  });

  it('hands over conflicting labels when asked', () => {
    expect(applyRule(state, { ...rule, relabel: true }).transactions[2].override).toBeUndefined();
  });
});
