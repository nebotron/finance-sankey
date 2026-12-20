import type { Transaction } from '../types';
import { fmtMoneyExact } from './format';

/**
 * Text a transaction can be found by in the Transactions search: date, description, note,
 * account, category and amount. The amount appears as shown in the table ("-$1,234.50") and as
 * plain numbers ("1234.50", "-1234.50", "1,234.50") so any common way of typing it matches.
 */
export function searchText(t: Transaction, accountName = '', categoryName = ''): string {
  const abs = Math.abs(t.amount);
  const plain = abs.toFixed(2);
  const grouped = abs.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const sign = t.amount < 0 ? '-' : '';
  return [
    t.date,
    t.description,
    t.note ?? '',
    accountName,
    categoryName,
    fmtMoneyExact(t.amount),
    `${sign}${plain}`,
    `${sign}${grouped}`,
    `${sign}$${grouped}`,
  ]
    .join('\n')
    .toLowerCase();
}

/** Case-insensitive substring match of an already lower-cased, trimmed needle against every field. */
export function matchesSearch(t: Transaction, needle: string, accountName = '', categoryName = ''): boolean {
  return !needle || searchText(t, accountName, categoryName).includes(needle);
}
