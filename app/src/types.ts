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
  /** Category set by hand for this one transaction; beats every rule. */
  override?: string;
  /** Free-text note added by the user. */
  note?: string;
  /** The import that added this transaction (absent for data imported before history existed). */
  importId?: string;
}

export interface ImportRecord {
  id: string;
  /** ISO timestamp of when the import happened. */
  at: string;
  fileName: string;
  source: 'file' | 'sample';
  accountId: string;
  /** Account name at import time, kept in case the account is later renamed or deleted. */
  accountName: string;
  /** Valid transaction rows found in the file. */
  rows: number;
  /** Transactions actually added (rows minus duplicates). */
  added: number;
  /** Rows already present from an earlier import. */
  duplicates: number;
  /** Lines skipped because they had no valid date or amount (headers, totals…). */
  skipped: number;
  /** Earliest and latest transaction dates in the file (YYYY-MM-DD). */
  dateFrom: string;
  dateTo: string;
  /** Net of the added transactions (money in minus money out). */
  net: number;
  /** Set when the user undoes this import. */
  removedAt?: string;
}

export type CategoryKind = 'income' | 'expense' | 'transfer';

export interface Category {
  id: string;
  name: string;
  kind: CategoryKind;
  /**
   * Optional parent category of the same kind. Parents roll up their children in
   * the diagram, e.g. an "Expenses" category holding everything but taxes.
   */
  parentId?: string;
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
  /** 2 added category hierarchy (Category.parentId). */
  version: 2;
  accounts: Account[];
  transactions: Transaction[];
  categories: Category[];
  rules: Rule[];
  /** Remembered column mappings, keyed by header signature. */
  mappings: Record<string, ColumnMapping>;
  /** Import history, newest first. */
  imports: ImportRecord[];
}
