import { describe, expect, it } from 'vitest';
import { matchesSearch } from './search';
import type { Transaction } from '../types';

const tx: Transaction = { id: 't1', accountId: 'a1', date: '2026-03-14', description: 'TRADER JOES #552', amount: -1234.5, note: 'Party supplies' };
const m = (q: string) => matchesSearch(tx, q.trim().toLowerCase(), 'Chase Checking', 'Groceries');

describe('matchesSearch', () => {
  it('matches description, note, account and category', () => {
    expect(m('trader')).toBe(true);
    expect(m('party')).toBe(true);
    expect(m('chase')).toBe(true);
    expect(m('grocer')).toBe(true);
  });
  it('matches dates', () => {
    expect(m('2026-03')).toBe(true);
    expect(m('2026-03-14')).toBe(true);
    expect(m('2025')).toBe(false);
  });
  it('matches amounts typed in common forms', () => {
    for (const q of ['1234.5', '1234.50', '-1234.50', '1,234.50', '$1,234.50', '-$1,234.50', '1234']) expect(m(q)).toBe(true);
    expect(m('999')).toBe(false);
  });
  it('does not match across field boundaries', () => {
    expect(m('552 party')).toBe(false);
  });
  it('matches everything with an empty needle', () => {
    expect(m('')).toBe(true);
  });
});
