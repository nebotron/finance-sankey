import { useEffect, useMemo, useRef, useState } from 'react';
import type { AppState } from '../types';
import type { Categorized } from '../lib/categorize';
import { buildFlows, monthlySeries, seriesTargetFor } from '../lib/flows';
import { UNCAT_EXPENSE, UNCAT_INCOME } from '../lib/defaults';
import { RANGE_LABELS, fmtMoney, fmtPct, inRange, monthsSpanned, resolveRange, type RangePreset } from '../lib/format';
import { isStringArray, usePersistentState } from '../lib/persist';
import { SankeyChart, type SankeySelection } from './SankeyChart';
import { MonthlyChart } from './MonthlyChart';
import { UNCAT_FILTER, type TxFilter } from './TransactionsView';

interface Props {
  state: AppState;
  categorized: Map<string, Categorized>;
  onShowTransactions: (f: Partial<TxFilter>) => void;
  onGoImport: () => void;
}

const isPreset = (v: unknown): v is RangePreset => typeof v === 'string' && Object.hasOwn(RANGE_LABELS, v);
const isCustom = (v: unknown): v is { from: string; to: string } =>
  !!v && typeof v === 'object' && typeof (v as { from?: unknown }).from === 'string' && typeof (v as { to?: unknown }).to === 'string';

export function Dashboard({ state, categorized, onShowTransactions, onGoImport }: Props) {
  const [preset, setPreset] = usePersistentState<RangePreset>('overview-range', 'all', isPreset);
  const [custom, setCustom] = usePersistentState('overview-custom-range', { from: '', to: '' }, isCustom);
  const [hiddenList, setHiddenList] = usePersistentState<string[]>('overview-hidden-accounts', [], isStringArray);
  const hiddenAccounts = useMemo(() => new Set(hiddenList), [hiddenList]);
  const setHiddenAccounts = (next: Set<string>) => setHiddenList([...next]);

  const range = resolveRange(preset, custom);
  const txs = useMemo(
    () => state.transactions.filter((t) => !hiddenAccounts.has(t.accountId) && inRange(t.date, range)),
    [state.transactions, hiddenAccounts, range.from, range.to],
  );
  const flows = useMemo(() => buildFlows(txs, categorized, state.categories), [txs, categorized, state.categories]);
  const months = useMemo(() => monthsSpanned(txs.map((t) => t.date)), [txs]);
  const [selected, setSelected] = useState<SankeySelection | null>(null);
  const target = selected ? seriesTargetFor(selected.nodeId) : null;
  const series = useMemo(
    () => (target ? monthlySeries(txs, categorized, state.categories, target) : []),
    [txs, categorized, state.categories, selected?.nodeId],
  );
  const monthlyRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (selected) monthlyRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [selected?.key]);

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
  const uncatCount = uncategorized.reduce((a, t) => a + t.ownCount, 0);
  const savingsRate = flows.income > 0 ? flows.net / flows.income : 0;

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

      <div className="stats">
        <Stat label="Income" value={fmtMoney(flows.income)} sub={months ? `${fmtMoney(flows.income / months)} / month` : ''} />
        <Stat label="Spending" value={fmtMoney(flows.expenses)} sub={months ? `${fmtMoney(flows.expenses / months)} / month` : ''} />
        <Stat label="Taxes paid" value={fmtMoney(flows.taxes)} sub={flows.income > 0 ? `${fmtPct(flows.taxes / flows.income)} of income` : ''} />
        <Stat
          label={flows.net >= 0 ? 'Saved' : 'Shortfall'}
          value={fmtMoney(Math.abs(flows.net))}
          sub={flows.income > 0 ? `${fmtPct(savingsRate)} savings rate` : ''}
        />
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
          <SankeyChart
            nodes={flows.nodes}
            links={flows.links}
            income={flows.income}
            selectedKey={selected?.key ?? null}
            onSelect={(sel) => setSelected((cur) => (cur?.key === sel.key ? null : sel))}
          />
        ) : (
          <p className="muted">No income or spending in this range{flows.transferCount ? ` (only ${flows.transferCount} transfers)` : ''}.</p>
        )}
        <p className="hint">Tap any part of the diagram to chart it month by month. Nest categories (e.g. everything but taxes under “Expenses”) in Data &amp; categories. Transfers and card payments are excluded.</p>
      </section>

      {selected && target && (
        <div ref={monthlyRef}>
          <MonthlyChart
            title={selected.title}
            subtitle={`${RANGE_LABELS[preset]}${
              target.kind === 'saved' || target.kind === 'shortfall'
                ? target.kind === 'saved'
                  ? ' · income minus spending; below zero means drawing from savings'
                  : ' · spending minus income; below zero means money saved'
                : target.kind === 'hub'
                  ? ' · income, or spending when it was higher'
                  : ''
            }`}
            group={selected.group}
            points={series}
            onViewTransactions={target.kind === 'category' ? () => drill(target.categoryId) : undefined}
            onClose={() => setSelected(null)}
          />
        </div>
      )}

      <section className="card">
        <h2>By category</h2>
        <table className="table">
          <thead>
            <tr>
              <th>Category</th>
              <th className="num">Total</th>
              <th className="num">Per month</th>
              <th className="num">% of income</th>
              <th className="num">Transactions</th>
            </tr>
          </thead>
          {(['income', 'expense'] as const).map((kind) => (
            <tbody key={kind}>
              <tr className="group-row">
                <th colSpan={5}>{kind === 'income' ? 'Income' : 'Expenses'}</th>
              </tr>
              {flows.totals
                .filter((t) => t.category.kind === kind)
                .map((t) => (
                  <tr key={t.category.id} className={`clickable${t.hasChildren ? ' parent-row' : ''}`} onClick={() => drill(t.category.id)}>
                    <td style={{ paddingLeft: `${10 + t.depth * 20}px` }}>
                      <button className="link-btn" onClick={(e) => { e.stopPropagation(); drill(t.category.id); }}>
                        {t.category.name}
                      </button>
                    </td>
                    <td className="num">{fmtMoney(t.total)}</td>
                    <td className="num">{months ? fmtMoney(t.total / months) : '—'}</td>
                    <td className="num">{flows.income > 0 ? fmtPct(t.total / flows.income) : '—'}</td>
                    <td className="num">{t.count}</td>
                  </tr>
                ))}
            </tbody>
          ))}
        </table>
      </section>
    </div>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="stat">
      <div className="stat-label">{label}</div>
      <div className="stat-value">{value}</div>
      {sub && <div className="stat-sub">{sub}</div>}
    </div>
  );
}
