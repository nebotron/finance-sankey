import { useMemo, useState } from 'react';
import type { AppState, RuleDirection, Transaction } from '../types';
import type { Updater } from '../App';
import type { Categorized } from '../lib/categorize';
import { UNCAT_EXPENSE, UNCAT_INCOME, uid } from '../lib/defaults';
import { fmtMoneyExact, inRange } from '../lib/format';
import { CategorySelect } from './CategorySelect';

export interface TxFilter {
  search: string;
  /** '' = all, '__uncat' = uncategorized income + expense, or a category id */
  categoryId: string;
  accountId: string;
  from?: string;
  to?: string;
}

export const UNCAT_FILTER = '__uncat';

interface Props {
  state: AppState;
  categorized: Map<string, Categorized>;
  update: Updater;
  filter: TxFilter;
  setFilter: (f: TxFilter) => void;
}

const PAGE = 300;

export function TransactionsView({ state, categorized, update, filter, setFilter }: Props) {
  const [limit, setLimit] = useState(PAGE);
  const [ruleCategory, setRuleCategory] = useState('');
  const [ruleDirection, setRuleDirection] = useState<RuleDirection>('any');
  const [clearOverrides, setClearOverrides] = useState(true);
  const [flash, setFlash] = useState<string | null>(null);

  const accounts = useMemo(() => new Map(state.accounts.map((a) => [a.id, a])), [state.accounts]);
  const categories = useMemo(() => new Map(state.categories.map((c) => [c.id, c])), [state.categories]);
  const rules = useMemo(() => new Map(state.rules.map((r) => [r.id, r])), [state.rules]);

  const needle = filter.search.trim().toLowerCase();
  const range = { from: filter.from ?? '', to: filter.to ?? '' };

  // Substring matches ignoring the category filter: this is what a new rule would capture.
  const searchMatches = useMemo(
    () =>
      state.transactions.filter(
        (t) => (!needle || t.description.toLowerCase().includes(needle)) && (!filter.accountId || t.accountId === filter.accountId),
      ),
    [state.transactions, needle, filter.accountId],
  );

  const rows = useMemo(() => {
    const out = searchMatches.filter((t) => {
      if (!inRange(t.date, range)) return false;
      if (!filter.categoryId) return true;
      const c = categorized.get(t.id)?.categoryId;
      if (filter.categoryId === UNCAT_FILTER) return c === UNCAT_EXPENSE || c === UNCAT_INCOME;
      return c === filter.categoryId;
    });
    out.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
    return out;
  }, [searchMatches, categorized, filter.categoryId, range.from, range.to]);

  const ruleMatches = useMemo(
    () => (ruleDirection === 'any' ? searchMatches : searchMatches.filter((t) => (ruleDirection === 'in' ? t.amount > 0 : t.amount < 0))),
    [searchMatches, ruleDirection],
  );
  const overriddenMatches = ruleMatches.filter((t) => t.override).length;
  const total = rows.reduce((a, t) => a + t.amount, 0);

  const setOverride = (tx: Transaction, categoryId: string | undefined) =>
    update((s) => ({
      ...s,
      transactions: s.transactions.map((t) => (t.id === tx.id ? { ...t, override: categoryId } : t)),
    }));

  const createRule = () => {
    if (!needle || !ruleCategory) return;
    const ids = new Set(ruleMatches.map((t) => t.id));
    update((s) => ({
      ...s,
      rules: [
        {
          id: uid('rule'),
          pattern: filter.search.trim(),
          categoryId: ruleCategory,
          scope: filter.accountId ? `acct:${filter.accountId}` : 'any',
          direction: ruleDirection,
        },
        ...s.rules,
      ],
      transactions:
        clearOverrides && overriddenMatches
          ? s.transactions.map((t) => (ids.has(t.id) && t.override ? { ...t, override: undefined } : t))
          : s.transactions,
    }));
    setFlash(`Rule added: “${filter.search.trim()}” → ${categories.get(ruleCategory)?.name}. It takes priority over existing rules.`);
    setTimeout(() => setFlash(null), 5000);
  };

  return (
    <div className="transactions">
      <div className="filters">
        <label className="field grow">
          <span>Description contains</span>
          <input
            type="search"
            placeholder="e.g. trader joe"
            value={filter.search}
            onChange={(e) => {
              setFilter({ ...filter, search: e.target.value });
              setLimit(PAGE);
            }}
            autoFocus
          />
        </label>
        <label className="field">
          <span>Category</span>
          <CategorySelect
            categories={state.categories}
            value={filter.categoryId}
            onChange={(v) => setFilter({ ...filter, categoryId: v })}
            extra={[
              { value: '', label: 'All categories' },
              { value: UNCAT_FILTER, label: 'Uncategorized (all)' },
            ]}
          />
        </label>
        <label className="field">
          <span>Account</span>
          <select value={filter.accountId} onChange={(e) => setFilter({ ...filter, accountId: e.target.value })}>
            <option value="">All accounts</option>
            {state.accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </label>
        {(filter.from || filter.to) && (
          <div className="field">
            <span>Dates</span>
            <button className="chip-btn" onClick={() => setFilter({ ...filter, from: '', to: '' })} title="Clear date filter">
              {filter.from || '…'} → {filter.to || '…'} ✕
            </button>
          </div>
        )}
      </div>

      {needle && (
        <div className="retag card">
          <div className="retag-text">
            <strong>{ruleMatches.length}</strong> transaction{ruleMatches.length === 1 ? '' : 's'} contain “{filter.search.trim()}”
            {filter.accountId ? ` in ${accounts.get(filter.accountId)?.name}` : ''}. Tag them all as
          </div>
          <CategorySelect categories={state.categories} value={ruleCategory} onChange={setRuleCategory} extra={[{ value: '', label: 'Choose category…' }]} />
          <select value={ruleDirection} onChange={(e) => setRuleDirection(e.target.value as RuleDirection)} aria-label="Direction">
            <option value="any">money in or out</option>
            <option value="out">money out only</option>
            <option value="in">money in only</option>
          </select>
          <button className="primary" disabled={!ruleCategory || !ruleMatches.length} onClick={createRule}>
            Create rule
          </button>
          {overriddenMatches > 0 && (
            <label className="inline-check">
              <input type="checkbox" checked={clearOverrides} onChange={(e) => setClearOverrides(e.target.checked)} />
              also clear {overriddenMatches} manual override{overriddenMatches === 1 ? '' : 's'}
            </label>
          )}
        </div>
      )}
      {flash && <div className="banner success">{flash}</div>}

      <div className="table-meta">
        {rows.length} transactions · net {fmtMoneyExact(total)}
      </div>
      <div className="table-scroll">
        <table className="table tx-table">
          <thead>
            <tr>
              <th>Date</th>
              <th>Description</th>
              <th>Account</th>
              <th className="num">Amount</th>
              <th>Category</th>
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, limit).map((t) => {
              const c = categorized.get(t.id);
              const rule = c?.ruleId ? rules.get(c.ruleId) : undefined;
              return (
                <tr key={t.id}>
                  <td className="nowrap">{t.date}</td>
                  <td className="desc">{t.description}</td>
                  <td className="nowrap muted">{accounts.get(t.accountId)?.name ?? '—'}</td>
                  <td className={`num nowrap ${t.amount >= 0 ? 'pos' : ''}`}>{fmtMoneyExact(t.amount)}</td>
                  <td>
                    <div className="cat-cell">
                      <CategorySelect
                        categories={state.categories}
                        value={c?.categoryId ?? ''}
                        onChange={(v) => setOverride(t, v)}
                        ariaLabel={`Category for ${t.description}`}
                      />
                      {c?.source === 'override' ? (
                        <button className="tag manual" title="Manually set. Click to revert to rules." onClick={() => setOverride(t, undefined)}>
                          manual ✕
                        </button>
                      ) : rule ? (
                        <span className="tag" title="Matched by rule">
                          “{rule.pattern}”
                        </span>
                      ) : (
                        <span className="tag none">no rule</span>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {rows.length > limit && (
        <button className="secondary more" onClick={() => setLimit(limit + PAGE)}>
          Show more ({rows.length - limit} remaining)
        </button>
      )}
    </div>
  );
}
