export type AccountType = 'credit' | 'bank' | 'investment';

export interface Account {
  id: string;
  name: string;
  type: AccountType;
}

/** Amount convention: positive = money in, negative = money out. */
export interface Transaction {
  id: string;
  accountId: string;
  /** ISO date, YYYY-MM-DD */
  date: string;
  description: string;
  amount: number;
  /** Manual category override; beats every rule. */
  override?: string;
}

export type CategoryKind = 'income' | 'expense' | 'transfer';

export interface Category {
  id: string;
  name: string;
  kind: CategoryKind;
}

/** 'any' | an AccountType | `acct:<accountId>` */
export type RuleScope = string;
export type RuleDirection = 'any' | 'in' | 'out';

export interface Rule {
  id: string;
  /** Case-insensitive substring matched against the description. */
  pattern: string;
  categoryId: string;
  scope: RuleScope;
  direction: RuleDirection;
}

export interface ColumnMapping {
  headerRow: number;
  date: number;
  description: number[];
  /** Single signed amount column, or -1 when using debit/credit columns. */
  amount: number;
  debit: number;
  credit: number;
  invert: boolean;
}

export interface AppState {
  version: 1;
  accounts: Account[];
  transactions: Transaction[];
  categories: Category[];
  rules: Rule[];
  /** Remembered column mappings, keyed by header signature. */
  mappings: Record<string, ColumnMapping>;
}
