import { Select } from './Findable';
import { useMemo } from 'react';
import type { AppState } from '../types';
import type { Updater } from '../App';
import { describeRange, forgetImport, moveImport, undoImport } from '../lib/imports';
import { fmtMoneyExact } from '../lib/format';
import type { TxFilter } from './TransactionsView';

interface Props {
  state: AppState;
  update: Updater;
  onShowTransactions: (f: Partial<TxFilter>) => void;
}

const fmtDay = (iso: string) => new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
const fmtClock = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
const fmtTime = (iso: string) => `${fmtDay(iso)}, ${fmtClock(iso)}`;

export function ImportHistory({ state, update, onShowTransactions }: Props) {
  const remaining = useMemo(() => {
    const m = new Map<string, number>();
    for (const t of state.transactions) if (t.importId) m.set(t.importId, (m.get(t.importId) ?? 0) + 1);
    return m;
  }, [state.transactions]);
  const accountIds = useMemo(() => new Set(state.accounts.map((a) => a.id)), [state.accounts]);
  const accountNames = useMemo(() => new Map(state.accounts.map((a) => [a.id, a.name])), [state.accounts]);
  const untracked = useMemo(() => state.transactions.filter((t) => !t.importId).length, [state.transactions]);

  if (!state.imports.length && !untracked) return null;

  return (
    <section className="card">
      <div className="history-head">
        <h2>Import history</h2>
        {state.transactions.length > 0 && (
          <button
            className="secondary danger"
            onClick={() => {
              const n = state.transactions.length;
              if (
                confirm(
                  `Delete all ${n} imported transaction${n === 1 ? '' : 's'} and the import history? Your rules, categories, accounts and remembered CSV column mappings are kept. This cannot be undone.`,
                )
              ) {
                update((s) => ({ ...s, transactions: [], imports: [] }));
              }
            }}
          >
            Clear all imported data
          </button>
        )}
      </div>
      {state.imports.length > 0 && (
        <div className="table-scroll">
          <table className="table history-table">
            <thead>
              <tr>
                <th>Imported</th>
                <th>File</th>
                <th>Account</th>
                <th title="Earliest to latest transaction date in the file">Time range</th>
                <th className="num" title="Valid transaction rows in the file">Rows</th>
                <th className="num" title="New transactions added">Added</th>
                <th className="num" title="Already imported earlier, so skipped">Duplicates</th>
                <th className="num" title="Lines without a valid date or amount, such as headers and totals">Ignored lines</th>
                <th className="num" title="Money in minus money out for the added transactions">Net</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {state.imports.map((r) => {
                const left = remaining.get(r.id) ?? 0;
                const accountGone = !accountIds.has(r.accountId);
                const range = describeRange(r.dateFrom, r.dateTo);
                return (
                  <tr key={r.id} className={r.removedAt ? 'removed-row' : ''}>
                    <td className="nowrap">
                      {fmtDay(r.at)}
                      <div className="small muted">{fmtClock(r.at)}</div>
                    </td>
                    <td className="desc">
                      {r.fileName}
                      {r.source === 'sample' && <span className="tag"> sample</span>}
                    </td>
                    <td className="nowrap">
                      {!r.removedAt && left > 0 && state.accounts.length > 1 ? (
                        <Select
                          className="account-select"
                          aria-label={`Account for ${r.fileName}`}
                          value={accountGone ? '' : r.accountId}
                          onChange={(e) => {
                            const to = state.accounts.find((a) => a.id === e.target.value);
                            if (!to || to.id === r.accountId) return;
                            const preview = moveImport(state, r.id, to.id);
                            const dupNote = preview.duplicates
                              ? ` ${preview.duplicates} of them are already in ${to.name} and will be dropped as duplicates.`
                              : '';
                            if (confirm(`Move the ${left} transactions from "${r.fileName}" to ${to.name}?${dupNote}`)) {
                              update((s) => moveImport(s, r.id, to.id).state);
                            }
                          }}
                        >
                          {accountGone && <option value="">{r.accountName} (deleted)</option>}
                          {state.accounts.map((a) => (
                            <option key={a.id} value={a.id}>
                              {a.name}
                            </option>
                          ))}
                        </Select>
                      ) : (
                        <>
                          {accountNames.get(r.accountId) ?? r.accountName}
                          {accountGone && <span className="small muted"> (deleted)</span>}
                        </>
                      )}
                    </td>
                    <td className="nowrap">
                      {range.range}
                      {range.span && <div className="small muted">{range.span}</div>}
                    </td>
                    <td className="num">{r.rows}</td>
                    <td className="num">
                      {r.added}
                      {!r.removedAt && !accountGone && left !== r.added && <div className="small muted">{left} remain</div>}
                    </td>
                    <td className="num">{r.duplicates}</td>
                    <td className="num">{r.skipped}</td>
                    <td className={`num nowrap ${r.net >= 0 ? 'pos' : ''}`}>{fmtMoneyExact(r.net)}</td>
                    <td className="nowrap actions">
                      {r.removedAt || left === 0 ? (
                        <>
                          {r.removedAt && (
                            <span className="small muted" title={fmtTime(r.removedAt)}>
                              Removed {fmtDay(r.removedAt)}
                            </span>
                          )}
                          <button
                            className="link-btn danger undo-btn"
                            title="Delete this entry from the import history"
                            onClick={() => update((s) => forgetImport(s, r.id))}
                          >
                            Clear
                          </button>
                        </>
                      ) : (
                        <>
                          <button className="link-btn" onClick={() => onShowTransactions({ importId: r.id })}>
                            View
                          </button>
                          <button
                            className="link-btn danger undo-btn"
                            onClick={() => {
                              if (confirm(`Remove the import of "${r.fileName}"? This deletes the ${left} transactions it added.`)) {
                                update((s) => undoImport(s, r.id));
                              }
                            }}
                          >
                            Remove
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {untracked > 0 && (
        <p className="small muted">
          {untracked} transaction{untracked === 1 ? ' was' : 's were'} imported before import history was added, so {untracked === 1 ? "it isn't" : "they aren't"} listed above.{' '}
          <button
            className="link-btn danger"
            onClick={() => {
              if (confirm(`Delete the ${untracked} transaction${untracked === 1 ? '' : 's'} imported before import history was added? Rules and categories are kept.`)) {
                update((s) => ({ ...s, transactions: s.transactions.filter((t) => t.importId) }));
              }
            }}
          >
            Remove {untracked === 1 ? 'it' : 'them'}
          </button>
        </p>
      )}
    </section>
  );
}
