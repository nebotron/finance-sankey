import { useEffect, useMemo, useRef, useState } from 'react';
import type { AccountType, AppState, ColumnMapping } from '../types';
import type { Updater } from '../App';
import { applyMapping, guessMapping, headerSignature, parseCsvText, toTransactions } from '../lib/csv';
import { applyImport } from '../lib/imports';
import { uid } from '../lib/defaults';
import { loadSampleData } from '../lib/samples';
import { accountNameError } from '../lib/accounts';
import { ImportHistory } from './ImportHistory';
import type { TxFilter } from './TransactionsView';
import { fmtMoneyExact } from '../lib/format';

interface Props {
  state: AppState;
  update: Updater;
  onDone: () => void;
  onShowTransactions: (f: Partial<TxFilter>) => void;
}

interface PendingFile {
  name: string;
  rows: string[][];
}

const TYPE_LABEL: Record<AccountType, string> = {
  credit: 'Credit card',
  bank: 'Checking / savings',
  investment: 'Investment / brokerage',
};

function guessType(name: string): AccountType {
  const n = name.toLowerCase();
  if (/brokerage|invest|fidelity|schwab|vanguard|etrade|robinhood|401k|ira|stock/.test(n)) return 'investment';
  if (/checking|savings|bank|debit/.test(n)) return 'bank';
  return 'credit';
}

export function ImportView({ state, update, onDone, onShowTransactions }: Props) {
  const [queue, setQueue] = useState<PendingFile[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [log, setLog] = useState<string[]>([]);
  const [dragging, setDragging] = useState(false);

  const addFiles = async (files: FileList | File[]) => {
    setError(null);
    const out: PendingFile[] = [];
    for (const f of Array.from(files)) {
      if (!/\.(csv|txt|tsv)$/i.test(f.name) && f.type && !/csv|text/.test(f.type)) {
        setError(`${f.name}: only CSV files are supported. Most banks offer a CSV export under "Download transactions".`);
        continue;
      }
      const rows = parseCsvText(await f.text());
      if (rows.length < 2) {
        setError(`${f.name}: no rows found.`);
        continue;
      }
      out.push({ name: f.name, rows });
    }
    setQueue((q) => [...q, ...out]);
  };

  const current = queue[0];

  return (
    <div className="import">
      <section className="card">
        <h2>Import transactions</h2>
        <p className="muted">
          Download a CSV of transactions from each account (credit cards, checking/savings, brokerage) and drop it here. Files are read
          locally by your browser and never leave this device. Re-importing an overlapping date range is safe — duplicates are skipped.
        </p>
        <label
          className={`dropzone${dragging ? ' dragging' : ''}`}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            addFiles(e.dataTransfer.files);
          }}
        >
          <input type="file" accept=".csv,.tsv,.txt,text/csv" multiple onChange={(e) => e.target.files && addFiles(e.target.files)} />
          <strong>Choose CSV files</strong> or drag them here
        </label>
        <p className="small muted">
          Just exploring?{' '}
          <button
            className="link-btn"
            onClick={async () => {
              try {
                update(await loadSampleData());
                onDone();
              } catch (e) {
                setError((e as Error).message);
              }
            }}
          >
            Load sample data
          </button>{' '}
          (a fictional year of credit card, checking and brokerage activity; delete it any time under Data &amp; categories).
        </p>
        {error && <div className="banner error">{error}</div>}
        {log.length > 0 && (
          <ul className="import-log">
            {log.map((l, i) => (
              <li key={i}>✓ {l}</li>
            ))}
          </ul>
        )}
        {log.length > 0 && !current && (
          <button className="primary" onClick={onDone}>
            View overview →
          </button>
        )}
      </section>

      {current && (
        <FileMapper
          key={current.name + queue.length}
          file={current}
          remaining={queue.length - 1}
          state={state}
          onSkip={() => setQueue((q) => q.slice(1))}
          onImport={(msg, fn) => {
            update(fn);
            setLog((l) => [...l, msg]);
            setQueue((q) => q.slice(1));
          }}
        />
      )}

      <ImportHistory state={state} update={update} onShowTransactions={onShowTransactions} />
    </div>
  );
}

interface MapperProps {
  file: PendingFile;
  remaining: number;
  state: AppState;
  onSkip: () => void;
  onImport: (message: string, fn: (s: AppState) => AppState) => void;
}

function FileMapper({ file, remaining, state, onSkip, onImport }: MapperProps) {
  const baseName = file.name.replace(/\.[^.]+$/, '');
  const [accountId, setAccountId] = useState<string>(state.accounts.length ? state.accounts[0].id : '__new');
  const [newName, setNewName] = useState(baseName);
  const [newType, setNewType] = useState<AccountType>(guessType(baseName));
  const accountType = accountId === '__new' ? newType : state.accounts.find((a) => a.id === accountId)?.type ?? 'credit';

  const [mapping, setMapping] = useState<ColumnMapping>(() => {
    const guess = guessMapping(file.rows, accountType);
    const remembered = state.mappings[headerSignature(file.rows[guess.headerRow] ?? [])];
    return remembered ?? guess;
  });

  // Sign convention guess depends on account type (credit card exports often show purchases as positive).
  const firstType = useRef(true);
  useEffect(() => {
    if (firstType.current) {
      firstType.current = false;
      return;
    }
    setMapping((m) => ({ ...m, invert: guessMapping(file.rows, accountType).invert }));
  }, [accountType, file.rows]);

  const header = file.rows[mapping.headerRow] ?? [];
  const colOptions = header.map((h, i) => ({ i, label: h || `Column ${i + 1}` }));
  const parsed = useMemo(() => applyMapping(file.rows, mapping), [file.rows, mapping]);
  const targetAccountId = accountId === '__new' ? '__new' : accountId;
  const txs = useMemo(() => toTransactions(parsed.rows, targetAccountId), [parsed.rows, targetAccountId]);
  const existing = useMemo(() => new Set(state.transactions.map((t) => t.id)), [state.transactions]);
  const dupes = accountId === '__new' ? 0 : txs.filter((t) => existing.has(t.id)).length;
  const inflow = parsed.rows.filter((r) => r.amount > 0).reduce((a, r) => a + r.amount, 0);
  const outflow = parsed.rows.filter((r) => r.amount < 0).reduce((a, r) => a + r.amount, 0);
  const newNameError = accountId === '__new' ? accountNameError(state, newName) : null;
  const valid = !newNameError && mapping.date !== -1 && mapping.description.length > 0 && (mapping.amount !== -1 || mapping.debit !== -1 || mapping.credit !== -1);

  const set = (patch: Partial<ColumnMapping>) => setMapping((m) => ({ ...m, ...patch }));

  const doImport = () => {
    const sig = headerSignature(header);
    onImport(`${file.name}: ${txs.length - dupes} new transactions${dupes ? `, ${dupes} duplicates skipped` : ''}`, (s) => {
      let next = s;
      let id = accountId;
      if (accountId === '__new') {
        id = uid('acct');
        next = { ...next, accounts: [...next.accounts, { id, name: newName.trim(), type: newType }] };
      }
      next = applyImport(next, { fileName: file.name, source: 'file', accountId: id, rows: parsed.rows, skipped: parsed.skipped }).state;
      return { ...next, mappings: { ...next.mappings, [sig]: mapping } };
    });
  };

  return (
    <section className="card mapper">
      <div className="card-head">
        <h2>
          {file.name}
          {remaining > 0 && <span className="muted small"> · {remaining} more queued</span>}
        </h2>
      </div>

      <div className="mapper-grid">
        <fieldset>
          <legend>Account</legend>
          <label className="field">
            <span>Import into</span>
            <select value={accountId} onChange={(e) => setAccountId(e.target.value)}>
              {state.accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} ({TYPE_LABEL[a.type]})
                </option>
              ))}
              <option value="__new">+ New account…</option>
            </select>
          </label>
          {accountId === '__new' && (
            <>
              <label className="field">
                <span>Account name</span>
                <input value={newName} aria-invalid={newNameError ? true : undefined} onChange={(e) => setNewName(e.target.value)} />
              </label>
              {newNameError && <div className="small danger">{newNameError}</div>}
              <label className="field">
                <span>Type</span>
                <select value={newType} onChange={(e) => setNewType(e.target.value as AccountType)}>
                  {(Object.keys(TYPE_LABEL) as AccountType[]).map((t) => (
                    <option key={t} value={t}>
                      {TYPE_LABEL[t]}
                    </option>
                  ))}
                </select>
              </label>
            </>
          )}
        </fieldset>

        <fieldset>
          <legend>Columns</legend>
          <label className="field">
            <span>Header row</span>
            <select value={mapping.headerRow} onChange={(e) => set({ headerRow: Number(e.target.value) })}>
              {file.rows.slice(0, 25).map((r, i) => (
                <option key={i} value={i}>
                  Row {i + 1}: {r.filter(Boolean).slice(0, 4).join(', ').slice(0, 60)}
                </option>
              ))}
            </select>
          </label>
          <ColSelect label="Date" value={mapping.date} options={colOptions} onChange={(v) => set({ date: v })} />
          <div className="field">
            <span>Description (combine one or more)</span>
            <div className="checks">
              {colOptions.map((o) => (
                <label key={o.i} className="chip">
                  <input
                    type="checkbox"
                    checked={mapping.description.includes(o.i)}
                    onChange={(e) =>
                      set({
                        description: e.target.checked
                          ? [...mapping.description, o.i].sort((a, b) => a - b)
                          : mapping.description.filter((x) => x !== o.i),
                      })
                    }
                  />
                  {o.label}
                </label>
              ))}
            </div>
          </div>
        </fieldset>

        <fieldset>
          <legend>Amounts</legend>
          <label className="field">
            <span>Format</span>
            <select
              value={mapping.amount !== -1 ? 'single' : 'split'}
              onChange={(e) =>
                e.target.value === 'single'
                  ? set({ amount: Math.max(0, mapping.debit, mapping.credit), debit: -1, credit: -1 })
                  : set({ amount: -1, debit: 0, credit: Math.min(1, header.length - 1) })
              }
            >
              <option value="single">One signed amount column</option>
              <option value="split">Separate debit & credit columns</option>
            </select>
          </label>
          {mapping.amount !== -1 ? (
            <ColSelect label="Amount" value={mapping.amount} options={colOptions} onChange={(v) => set({ amount: v })} />
          ) : (
            <>
              <ColSelect label="Debit (money out)" value={mapping.debit} options={colOptions} onChange={(v) => set({ debit: v })} allowNone />
              <ColSelect label="Credit (money in)" value={mapping.credit} options={colOptions} onChange={(v) => set({ credit: v })} allowNone />
            </>
          )}
          <label className="inline-check">
            <input type="checkbox" checked={mapping.invert} onChange={(e) => set({ invert: e.target.checked })} />
            Flip signs (use if purchases show as positive)
          </label>
          <p className="small muted">
            After import, money in should be positive and purchases negative. This file: <span className="pos">{fmtMoneyExact(inflow)}</span> in,{' '}
            {fmtMoneyExact(outflow)} out.
          </p>
        </fieldset>
      </div>

      <h3>Preview</h3>
      <div className="table-scroll">
        <table className="table">
          <thead>
            <tr>
              <th>Date</th>
              <th>Description</th>
              <th className="num">Amount</th>
            </tr>
          </thead>
          <tbody>
            {parsed.rows.slice(0, 8).map((r, i) => (
              <tr key={i}>
                <td className="nowrap">{r.date}</td>
                <td className="desc">{r.description}</td>
                <td className={`num nowrap ${r.amount >= 0 ? 'pos' : ''}`}>{fmtMoneyExact(r.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="small muted">
        {parsed.rows.length} transactions parsed
        {parsed.skipped ? `, ${parsed.skipped} rows skipped (no valid date or amount)` : ''}
        {dupes ? `, ${dupes} already imported` : ''}.
      </p>
      <div className="actions-row">
        <button className="primary" disabled={!valid || !parsed.rows.length || txs.length === dupes} onClick={doImport}>
          Import {txs.length - dupes} transactions
        </button>
        <button className="secondary" onClick={onSkip}>
          Skip file
        </button>
      </div>
    </section>
  );
}

function ColSelect({
  label,
  value,
  options,
  onChange,
  allowNone,
}: {
  label: string;
  value: number;
  options: { i: number; label: string }[];
  onChange: (v: number) => void;
  allowNone?: boolean;
}) {
  return (
    <label className="field">
      <span>{label}</span>
      <select value={value} onChange={(e) => onChange(Number(e.target.value))}>
        {(allowNone || value === -1) && <option value={-1}>— none —</option>}
        {options.map((o) => (
          <option key={o.i} value={o.i}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}
