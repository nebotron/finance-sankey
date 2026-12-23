import type { AppState, Category, Rule } from '../types';

export const UNCAT_INCOME = 'uncat-income';
export const UNCAT_EXPENSE = 'uncat-expense';
/** The category shown in its own color as taxes. */
export const TAX_CATEGORY_ID = 'taxes';
/** Default parent for all spending except taxes. */
export const EXPENSES_GROUP_ID = 'expenses';
/** Everything nested under this category is left out of the diagram and totals. */
export const EXCLUDED_ID = 'excluded';
/** Money into categories nested under this one counts as saved, not spent: the diagram groups it under "Saved". */
export const SAVINGS_ID = 'savings';

export const DEFAULT_CATEGORIES: Category[] = [
  { id: 'salary', name: 'Salary' },
  { id: 'stock', name: 'Stock compensation' },
  { id: 'invest-income', name: 'Investment income' },
  { id: UNCAT_INCOME, name: 'Other income' },

  { id: 'taxes', name: 'Taxes' },
  { id: EXPENSES_GROUP_ID, name: 'Expenses' },
  { id: 'rent', name: 'Rent & mortgage', parentId: EXPENSES_GROUP_ID },
  { id: 'utilities', name: 'Utilities', parentId: EXPENSES_GROUP_ID },
  { id: 'groceries', name: 'Groceries', parentId: EXPENSES_GROUP_ID },
  { id: 'restaurants', name: 'Restaurants', parentId: EXPENSES_GROUP_ID },
  { id: 'transport', name: 'Transportation', parentId: EXPENSES_GROUP_ID },
  { id: 'shopping', name: 'Shopping', parentId: EXPENSES_GROUP_ID },
  { id: 'travel', name: 'Travel', parentId: EXPENSES_GROUP_ID },
  { id: 'entertainment', name: 'Entertainment', parentId: EXPENSES_GROUP_ID },
  { id: 'subscriptions', name: 'Subscriptions', parentId: EXPENSES_GROUP_ID },
  { id: 'health', name: 'Health', parentId: EXPENSES_GROUP_ID },
  { id: 'insurance', name: 'Insurance', parentId: EXPENSES_GROUP_ID },
  { id: 'fees', name: 'Fees & interest', parentId: EXPENSES_GROUP_ID },
  { id: UNCAT_EXPENSE, name: 'Uncategorized', parentId: EXPENSES_GROUP_ID },

  { id: SAVINGS_ID, name: 'Savings' },

  { id: EXCLUDED_ID, name: 'Excluded' },
  { id: 'transfer', name: 'Transfers & card payments', parentId: EXCLUDED_ID },
  { id: 'investments', name: 'Investment buys/sells', parentId: EXCLUDED_ID },
];

/** Categories that must always exist (fallbacks for unmatched transactions). */
export const BUILTIN_CATEGORY_IDS = new Set([UNCAT_INCOME, UNCAT_EXPENSE, SAVINGS_ID, EXCLUDED_ID]);

type Seed = [categoryId: string, patterns: string[]];

// Order matters: the first matching rule wins, so specific patterns come first
// (e.g. "uber eats" before "uber").
const SEED: Seed[] = [
  // Transactions generated from pay statements; see PAYROLL_RULES in payStatement.ts.
  ['stock', ['stock vest withheld']],
  ['salary', ['pay withheld']],
  ['taxes', ['taxes withheld']],
  ['health', ['health premiums']],
  ['transfer', ['payment thank you', 'payment - thank', 'autopay', 'online transfer', 'transfer to', 'transfer from', 'card payment', 'mobile payment', 'funds transfer', 'transfer of assets', 'wire transfer']],
  ['stock', ['rsu', 'espp', 'stock plan', 'restricted stock']],
  ['salary', ['payroll', 'direct dep', 'salary']],
  ['invest-income', ['dividend', 'interest paid', 'interest earned', 'int income', 'capital gain', 'interest payment']],
  ['taxes', ['irs treas', 'irs usataxpymt', 'us treasury tax', 'franchise tax', 'dept of revenue', 'state tax', 'property tax', 'tax pymt']],
  ['fees', ['annual fee', 'late fee', 'foreign transaction fee', 'service fee', 'interest charge', 'overdraft']],
  ['rent', ['rent payment', 'apartments', 'property mgmt', 'mortgage', 'landlord']],
  ['utilities', ['pg&e', 'con ed', 'comcast', 'xfinity', 'verizon', 'at&t', 't-mobile', 'spectrum', 'electric', 'water bill', 'utility', 'sonic.net']],
  ['groceries', ['whole foods', 'trader joe', 'safeway', 'kroger', 'costco', 'grocery', 'instacart', 'sprouts', 'aldi', 'wegmans', 'publix']],
  ['restaurants', ['uber eats', 'doordash', 'grubhub', 'restaurant', 'cafe', 'coffee', 'starbucks', 'pizza', 'sushi', 'taqueria', 'grill', 'chipotle', 'sweetgreen', 'mcdonald', 'bakery', 'bistro', 'kitchen', 'tst*']],
  ['transport', ['uber', 'lyft', 'shell oil', 'chevron', 'exxon', 'parking', 'transit', 'clipper', 'bart', 'metro', 'toll']],
  ['subscriptions', ['netflix', 'spotify', 'hulu', 'apple.com/bill', 'youtube', 'disney plus', 'disney+', 'audible', 'patreon', 'icloud', 'openai', 'github']],
  ['travel', ['airline', 'airbnb', 'hotel', 'marriott', 'hilton', 'expedia', 'delta air', 'united air', 'southwest', 'american air', 'alaska air', 'jetblue']],
  ['entertainment', ['ticketmaster', 'amc theat', 'steam', 'eventbrite', 'stubhub']],
  ['health', ['pharmacy', 'cvs', 'walgreens', 'dental', 'medical', 'clinic', 'optometr', 'hospital']],
  ['insurance', ['geico', 'state farm', 'progressive', 'allstate', 'insurance']],
  ['shopping', ['amazon', 'amzn', 'target', 'best buy', 'etsy', 'ebay', 'walmart', 'ikea', 'home depot']],
  ['investments', ['you bought', 'you sold', 'reinvest']],
];

let seq = 0;
export function uid(prefix = 'id'): string {
  seq += 1;
  return `${prefix}-${Date.now().toString(36)}-${seq.toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function defaultRules(): Rule[] {
  const rules: Rule[] = [];
  for (const [categoryId, patterns] of SEED) {
    for (const pattern of patterns) {
      rules.push({ id: uid('rule'), pattern, categoryId });
    }
  }
  return rules;
}

export function emptyState(): AppState {
  return {
    version: 3,
    accounts: [],
    transactions: [],
    categories: DEFAULT_CATEGORIES.map((c) => ({ ...c })),
    rules: defaultRules(),
    mappings: {},
    imports: [],
  };
}
