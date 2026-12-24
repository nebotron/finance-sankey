import { useMemo, useState } from 'react';
import type { AppState, ImportRecord } from '../types';
import type { Updater } from '../App';
import { clearImports, describeRange, removeImport } from '../lib/imports';
import { assignImport, findAccount, renameAccount } from '../lib/accounts';
import { AccountPicker } from './AccountPicker';
import { fmtMoneyExact } from '../lib/format';
import type { TxFilter } from './TransactionsView';

interface Props {
  state: AppState;
  update: Updater;
  onShowTransactions: (f: Partial<TxFilter>) => void;
}

interface AccountChange {
  before: AppState;
  /** The notice only applies while this is still the current state. */
  after: AppState;
  text: string;
  /** Set when other imports remain in the old account and could follow. */
  all?: { accountId: string; from: string; to: string; others: number };
}

const fmtDay = (iso: string) => new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
const fmtClock = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

export function ImportHistory({ state, update, onShowTransactions }: Props) {
  const remaining = useMemo(() => {
    const m = new Map<string, number>();
    for (const t of state.transactions) if (t.importId) m.set(t.importId, (m.get(t.importId) ?? 0) + 1);
    return m;
  }, [state.transactions]);
  const accountNames = useMemo(() => new Map(state.accounts.map((a) => [a.id, a.name])), [state.accounts]);
  const names = useMemo(() => state.accounts.map((a) => a.name).sort((a, b) => a.localeCompare(b)), [state.accounts]);
  const [change, setChange] = useState<AccountChange | null>(null);

  const dropped = (n: number) => (n ? ` ${n} transaction${n === 1 ? ' was' : 's were'} already there, so the duplicate${n === 1 ? ' was' : 's were'} dropped.` : '');

  /** Files one import under another account name, leaving the rest of its old account alone. */
  const assign = (r: ImportRecord, name: string) => {
    const { state: after, duplicates } = assignImport(state, r.id, name);
    if (after === state) return;
    const isNew = !findAccount(state.accounts, name);
    const others = state.imports.filter((x) => x.id !== r.id && x.accountId === r.accountId).length;
    const from = accountNames.get(r.accountId);
    update(() => after);
    setChange({
      before: state,
      after,
      text: `“${r.fileName}” is now in ${isNew && others ? 'a new account, ' : ''}${name}.${dropped(duplicates)}`,
      all: others && from && findAccount(after.accounts, from)?.id !== after.imports.find((x) => x.id === r.id)?.accountId ? { accountId: r.accountId, from, to: name, others } : undefined,
    });
  };

  /** Redoes the last change for every import of the old account. */
  const applyToAll = ({ before, all }: AccountChange) => {
    if (!all) return;
    const { state: after, duplicates } = renameAccount(before, all.accountId, all.to);
    update(() => after);
    setChange({ before, after, text: `All ${all.others + 1} imports from ${all.from} are now in ${all.to}.${dropped(duplicates)}` });
  };

  if (!state.imports.length) return null;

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
                  `Delete all ${n} imported transaction${n === 1 ? '' : 's'} and the import history? Your rules, categories and remembered CSV column mappings are kept. This cannot be undone.`,
                )
              ) {
                update(clearImports);
              }
            }}
          >
            Clear all imported data
          </button>
        )}
      </div>
      <p className="small muted">Click an account name to type a new one or pick another account.</p>
      {change && change.after === state && (
        <div className="banner info account-change" role="status">
          <span>{change.text}</span>
          {change.all && (
            <button className="link-btn" onClick={() => applyToAll(change)}>
              Do the same for the other {change.all.others === 1 ? 'import' : `${change.all.others} imports`} in {change.all.from}
            </button>
          )}
          <button
            className="link-btn"
            onClick={() => {
              update(() => change.before);
              setChange(null);
            }}
          >
            Undo
          </button>
        </div>
      )}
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
              const range = describeRange(r.dateFrom, r.dateTo);
              return (
                <tr key={r.id}>
                  <td className="nowrap" data-label="Imported">
                    {r.at ? fmtDay(r.at) : <span className="muted" title="Imported before import history was kept">—</span>}
                    {r.at && <div className="small muted">{fmtClock(r.at)}</div>}
                  </td>
                  <td className="desc">
                    {r.fileName}
                    {r.source === 'sample' && <span className="tag"> sample</span>}
                  </td>
                  <td className="nowrap history-account">
                    <AccountPicker
                      className="account-input"
                      aria-label={`Account for ${r.fileName}`}
                      value={accountNames.get(r.accountId) ?? r.accountName}
                      names={names}
                      onCommit={(name) => assign(r, name)}
                    />
                  </td>
                  <td className="nowrap" data-label="Time range">
                    {range.range}
                    {range.span && <div className="small muted">{range.span}</div>}
                  </td>
                  <td className="num" data-label="Rows">{r.rows}</td>
                  <td className="num" data-label="Added">
                    {r.added}
                    {left !== r.added && <div className="small muted">{left} remain</div>}
                  </td>
                  <td className="num" data-label="Duplicates">{r.duplicates}</td>
                  <td className="num" data-label="Ignored lines">{r.skipped}</td>
                  <td className={`num nowrap ${r.net >= 0 ? 'pos' : ''}`} data-label="Net">{fmtMoneyExact(r.net)}</td>
                  <td className="nowrap actions">
                    {left > 0 && (
                      <button className="link-btn" onClick={() => onShowTransactions({ importId: r.id })}>
                        View
                      </button>
                    )}
                    <button
                      className="link-btn danger undo-btn"
                      onClick={() => {
                        // Nothing to lose when none of its transactions are left, so don't ask.
                        if (
                          left === 0 ||
                          confirm(`Remove the import of "${r.fileName}"? This deletes the ${left} transaction${left === 1 ? '' : 's'} it added.`)
                        ) {
                          update((s) => removeImport(s, r.id));
                        }
                      }}
                    >
                      Remove
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
