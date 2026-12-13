import { useMemo, useState } from 'react';
import type { AppState } from '../types';
import type { Categorized } from '../lib/categorize';
import { buildFlows } from '../lib/flows';
import { UNCAT_EXPENSE, UNCAT_INCOME } from '../lib/defaults';
import { RANGE_LABELS, inRange, resolveRange, type RangePreset } from '../lib/format';
import { SankeyChart } from './SankeyChart';
import { UNCAT_FILTER, type TxFilter } from './TransactionsView';

interface Props {
  state: AppState;
  categorized: Map<string, Categorized>;
  onShowTransactions: (f: Partial<TxFilter>) => void;
  onGoImport: () => void;
}

export function Dashboard({ state, categorized, onShowTransactions, onGoImport }: Props) {
  const [preset, setPreset] = useState<RangePreset>('all');
  const [custom, setCustom] = useState({ from: '', to: '' });
  const [hiddenAccounts, setHiddenAccounts] = useState<Set<string>>(new Set());

  const range = resolveRange(preset, custom);
  const txs = useMemo(
    () => state.transactions.filter((t) => !hiddenAccounts.has(t.accountId) && inRange(t.date, range)),
    [state.transactions, hiddenAccounts, range.from, range.to],
  );
  const flows = useMemo(() => buildFlows(txs, categorized, state.categories), [txs, categorized, state.categories]);

  if (!state.transactions.length) {
    return (
      <section className="empty">
        <h1>See where your money goes</h1>
        <p>
          Import CSV exports from your credit card, bank, and brokerage accounts. Everything is processed and stored in this browser —
          nothing is uploaded anywhere.
        </p>
        <button className="primary" onClick={onGoImport}>
          Import transactions
        </button>
      </section>
    );
  }

  const uncategorized = flows.totals.filter((t) => t.category.id === UNCAT_EXPENSE || t.category.id === UNCAT_INCOME);
  const uncatCount = uncategorized.reduce((a, t) => a + t.count, 0);

  const drill = (categoryId: string) => onShowTransactions({ categoryId, from: range.from, to: range.to });

  return (
    <div className="dashboard">
      <div className="filters" role="group" aria-label="Filters">
        <label className="field">
          <span>Date range</span>
          <select value={preset} onChange={(e) => setPreset(e.target.value as RangePreset)}>
            {(Object.keys(RANGE_LABELS) as RangePreset[]).map((p) => (
              <option key={p} value={p}>
                {RANGE_LABELS[p]}
              </option>
            ))}
          </select>
        </label>
        {preset === 'custom' && (
          <>
            <label className="field">
              <span>From</span>
              <input type="date" value={custom.from} onChange={(e) => setCustom({ ...custom, from: e.target.value })} />
            </label>
            <label className="field">
              <span>To</span>
              <input type="date" value={custom.to} onChange={(e) => setCustom({ ...custom, to: e.target.value })} />
            </label>
          </>
        )}
        {state.accounts.length > 1 && (
          <fieldset className="field chips">
            <legend>Accounts</legend>
            {state.accounts.map((a) => (
              <label key={a.id} className="chip">
                <input
                  type="checkbox"
                  checked={!hiddenAccounts.has(a.id)}
                  onChange={(e) => {
                    const next = new Set(hiddenAccounts);
                    if (e.target.checked) next.delete(a.id);
                    else next.add(a.id);
                    setHiddenAccounts(next);
                  }}
                />
                {a.name}
              </label>
            ))}
          </fieldset>
        )}
      </div>

      {uncatCount > 0 && (
        <div className="banner info">
          {uncatCount} transaction{uncatCount === 1 ? ' is' : 's are'} uncategorized in this range.{' '}
          <button className="link-btn" onClick={() => onShowTransactions({ categoryId: UNCAT_FILTER, from: range.from, to: range.to })}>
            Review and tag them
          </button>
        </div>
      )}

      <section className="card">
        <div className="card-head">
          <h2>Cash flow</h2>
          <ul className="legend" aria-label="Legend">
            <li><span className="swatch g-income" />Income</li>
            <li><span className="swatch g-tax" />Taxes</li>
            <li><span className="swatch g-spend" />Spending</li>
            <li><span className="swatch g-saved" />{flows.net >= 0 ? 'Saved' : 'From savings'}</li>
          </ul>
        </div>
        {flows.nodes.length ? (
          <SankeyChart nodes={flows.nodes} links={flows.links} income={flows.income} onNodeClick={drill} />
        ) : (
          <p className="muted">No income or spending in this range{flows.transferCount ? ` (only ${flows.transferCount} transfers)` : ''}.</p>
        )}
        <p className="hint">Click a category to see its transactions. Transfers and card payments are excluded.</p>
      </section>
    </div>
  );
}
