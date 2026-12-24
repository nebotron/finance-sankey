import { Select, Input } from './Findable';
import { useMemo, useState } from 'react';
import type { AppState, ColumnMapping } from '../types';
import type { Updater } from '../App';
import { applyMapping, guessMapping, headerSignature, parseCsvText, toTransactions } from '../lib/csv';
import { applyImport } from '../lib/imports';
import { loadSampleData } from '../lib/samples';
import { ensureAccount, findAccount, suggestAccountName } from '../lib/accounts';
import { AccountPicker } from './AccountPicker';
import { BackupPanel } from './BackupPanel';
import { ImportHistory } from './ImportHistory';
import type { TxFilter } from './TransactionsView';
import { fmtMoneyExact } from '../lib/format';
import { pdfToLines } from '../lib/pdf';
import { cardStatementsToRows, parseVenmoCardStatement, type CardStatement } from '../lib/venmoCard';
import { applyPayStatements, parsePayStatement, uniqueStatements, type PayStatement } from '../lib/payStatement';
import { expandFiles, filesFromDrop } from '../lib/files';

interface Props {
  state: AppState;
  update: Updater;
  replaceState: (s: AppState) => void;
  onDone: () => void;
  onShowTransactions: (f: Partial<TxFilter>) => void;
}

interface PendingFile {
  name: string;
  rows: string[][];
  /** Account to suggest when the file's source is known (e.g. Venmo Credit Card PDFs). */
  account?: string;
  /** Amounts already have money in as positive, so there's no sign to guess. */
  signed?: boolean;
  notes?: { kind: 'success' | 'error'; text: string }[];
}

const isPdf = (f: File) => /\.pdf$/i.test(f.name) || f.type === 'application/pdf';

/** Queues Venmo Credit Card statements dropped together as one file, with a check of their totals and coverage. */
function statementsToPending(statements: CardStatement[], names: string[]): PendingFile {
  const unique = [...new Map(statements.map((s) => [`${s.start}|${s.end}`, s])).values()].sort((a, b) => a.start.localeCompare(b.start));
  const notes: NonNullable<PendingFile['notes']> = [];
  const unbalanced = unique.filter((s) => s.balanced === false).map((s) => s.end);
  const unchecked = unique.filter((s) => s.balanced === null).map((s) => s.end);
  const gaps = unique.slice(1).flatMap((s, i) => (s.start > unique[i].end ? [`${unique[i].end} and ${s.start}`] : []));
  const span = `${unique.length} statement${unique.length > 1 ? 's' : ''} from ${unique[0].start} to ${unique[unique.length - 1].end}`;
  if (unbalanced.length) {
    notes.push({ kind: 'error', text: `The transactions read don't add up to the balance on the statement${unbalanced.length > 1 ? 's' : ''} ending ${unbalanced.join(', ')}. Check them against the PDF before importing.` });
  }
  if (unchecked.length) notes.push({ kind: 'error', text: `Couldn't find the balances to check the statement${unchecked.length > 1 ? 's' : ''} ending ${unchecked.join(', ')}.` });
  if (gaps.length) notes.push({ kind: 'error', text: `Missing statements between ${gaps.join('; ')}.` });
  if (!unbalanced.length && !unchecked.length) notes.unshift({ kind: 'success', text: `Read ${span}; the transactions add up to the statement balance${unique.length > 1 ? 's' : ''}.` });
  else notes.unshift({ kind: 'success', text: `Read ${span}.` });
  return {
    name: names.length === 1 ? names[0] : `Venmo Credit Card statements (${names.length} PDFs)`,
    rows: cardStatementsToRows(unique),
    account: 'Venmo Credit Card',
    signed: true,
    notes,
  };
}

export function ImportView({ state, update, replaceState, onDone, onShowTransactions }: Props) {
  const [queue, setQueue] = useState<PendingFile[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [log, setLog] = useState<string[]>([]);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);

  const addFiles = async (files: FileList | File[]) => {
    setError(null);
    const out: PendingFile[] = [];
    const errors: string[] = [];
    const statements: CardStatement[] = [];
    const statementNames: string[] = [];
    const payStatements: PayStatement[] = [];
    setBusy(true);
    try {
      const expanded = await expandFiles(Array.from(files));
      errors.push(...expanded.errors);
      for (const f of expanded.files) {
        if (isPdf(f)) {
          try {
            const lines = await pdfToLines(await f.arrayBuffer());
            const pay = parsePayStatement(lines);
            if (pay) {
              if (pay.ok) payStatements.push(pay.statement);
              else errors.push(`${f.name}: pay statement not imported: ${pay.error}`);
              continue;
            }
            const s = parseVenmoCardStatement(lines);
            if (s) {
              statements.push(s);
              statementNames.push(f.name);
            } else {
              errors.push(`${f.name}: not a recognized statement. PDF import reads ADP pay statements and Venmo Credit Card statements; for other accounts, download a CSV.`);
            }
          } catch (e) {
            errors.push(`${f.name}: couldn't read this PDF (${(e as Error).message}).`);
          }
          continue;
        }
        if (!/\.(csv|txt|tsv)$/i.test(f.name) && f.type && !/csv|text/.test(f.type)) {
          errors.push(`${f.name}: only CSV files, zip archives and PDF statements (ADP pay statements, Venmo Credit Card) are supported. Most banks offer a CSV export under "Download transactions".`);
          continue;
        }
        const rows = parseCsvText(await f.text());
        if (rows.length < 2) {
          errors.push(`${f.name}: no rows found.`);
          continue;
        }
        out.push({ name: f.name, rows });
      }
      if (statements.length) out.push(statementsToPending(statements, statementNames));
      if (payStatements.length) importPayStatements(payStatements);
    } finally {
      setBusy(false);
    }
    setError(errors.length ? errors.join(' ') : null);
    setQueue((q) => [...q, ...out]);
  };

  /** Pay statements need no column mapping or account choice, so they're imported straight away. */
  const importPayStatements = (list: PayStatement[]) => {
    const unique = uniqueStatements(list);
    const name = unique.length === 1 ? `Pay statement ${unique[0].payDate}` : `Pay statements (${unique.length})`;
    const { record } = applyPayStatements(state, unique, name);
    const range = unique.length === 1 ? unique[0].payDate : `${unique[0].payDate} to ${unique[unique.length - 1].payDate}`;
    const tax = unique.reduce((a, s) => a + s.taxTotal, 0);
    const health = unique.reduce((a, s) => a + s.healthTotal, 0);
    update((s) => applyPayStatements(s, unique, name).state);
    setLog((l) => [
      ...l,
      `${unique.length} pay statement${unique.length > 1 ? 's' : ''} (${range}): ${fmtMoneyExact(tax)} tax and ${fmtMoneyExact(health)} health premiums withheld. ` +
        `${record.added} transactions added to ${record.accountName}${record.duplicates ? `, ${record.duplicates} already imported` : ''}.`,
    ]);
  };

  const current = queue[0];

  return (
    <div className="import">
      <section className="card">
        <h2>Import transactions</h2>
        <p className="muted">
          Download a CSV of transactions from each account (credit cards, checking/savings, brokerage) and drop it here. Files are read
          locally by your browser and never leave this device. Venmo Credit Card statements can be dropped in as PDFs (all months at
          once is fine), since Venmo offers no CSV for the card. Re-importing an overlapping date range is safe — duplicates are skipped.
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
            filesFromDrop(e.dataTransfer).then(addFiles, (err) => setError(String(err?.message ?? err)));
          }}
        >
          <Input
            type="file"
            accept=".csv,.tsv,.txt,text/csv,.pdf,application/pdf,.zip,application/zip"
            multiple
            onChange={(e) => {
              if (e.target.files) addFiles(e.target.files);
              e.target.value = '';
            }}
          />
          {busy ? <strong>Reading files…</strong> : <><strong>Choose files</strong> (CSV, PDF or zip) or drag files and folders here</>}
        </label>
        <p className="small muted">
          Or{' '}
          <label className="link-btn folder-pick">
            choose a whole folder
            <input
              type="file"
              multiple
              {...{ webkitdirectory: '' }}
              onChange={(e) => {
                if (e.target.files) addFiles(e.target.files);
                e.target.value = '';
              }}
            />
          </label>
          . ADP pay statements are imported straight into a Payroll account (rename it below if you like): the taxes and health premiums withheld from each paycheck
          count as income and as Taxes and Health spending.
        </p>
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
          (a fictional year of credit card, checking and brokerage activity; delete it any time in the import history below).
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

      <BackupPanel state={state} replaceState={replaceState} />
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
  const [accountName, setAccountName] = useState(() => file.account ?? suggestAccountName(state, file.name));
  const existingAccount = findAccount(state.accounts, accountName);

  const [mapping, setMapping] = useState<ColumnMapping>(() => {
    const guess = guessMapping(file.rows, { fileName: file.name, signed: file.signed });
    const remembered = state.mappings[headerSignature(file.rows[guess.headerRow] ?? [])];
    return remembered ?? guess;
  });

  const header = file.rows[mapping.headerRow] ?? [];
  const colOptions = header.map((h, i) => ({ i, label: h || `Column ${i + 1}` }));
  const parsed = useMemo(() => applyMapping(file.rows, mapping), [file.rows, mapping]);
  const targetAccountId = existingAccount?.id ?? '__new';
  const txs = useMemo(() => toTransactions(parsed.rows, targetAccountId), [parsed.rows, targetAccountId]);
  const existing = useMemo(() => new Set(state.transactions.map((t) => t.id)), [state.transactions]);
  const dupes = !existingAccount ? 0 : txs.filter((t) => existing.has(t.id)).length;
  const inflow = parsed.rows.filter((r) => r.amount > 0).reduce((a, r) => a + r.amount, 0);
  const outflow = parsed.rows.filter((r) => r.amount < 0).reduce((a, r) => a + r.amount, 0);
  const valid = mapping.date !== -1 && mapping.description.length > 0 && (mapping.amount !== -1 || mapping.debit !== -1 || mapping.credit !== -1);

  const set = (patch: Partial<ColumnMapping>) => setMapping((m) => ({ ...m, ...patch }));

  const doImport = () => {
    const sig = headerSignature(header);
    onImport(`${file.name}: ${txs.length - dupes} new transactions${dupes ? `, ${dupes} duplicates skipped` : ''}`, (s) => {
      const account = ensureAccount(s, accountName);
      const next = applyImport(account.state, { fileName: file.name, source: 'file', accountId: account.id, rows: parsed.rows, skipped: parsed.skipped }).state;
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

      {file.notes?.map((n, i) => (
        <div key={i} className={`banner ${n.kind}`}>
          {n.text}
        </div>
      ))}

      <div className="mapper-grid">
        <fieldset>
          <legend>Account</legend>
          <label className="field">
            <span>Import into</span>
            <AccountPicker value={accountName} names={state.accounts.map((a) => a.name)} onCommit={setAccountName} />
          </label>
          <p className="small muted">
            {existingAccount ? 'Adds to this existing account.' : 'Creates this account.'} Pick another or type any name; you can change it
            later in the import history.
          </p>
        </fieldset>

        <fieldset>
          <legend>Columns</legend>
          <label className="field">
            <span>Header row</span>
            <Select value={mapping.headerRow} onChange={(e) => set({ headerRow: Number(e.target.value) })}>
              {file.rows.slice(0, 25).map((r, i) => (
                <option key={i} value={i}>
                  Row {i + 1}: {r.filter(Boolean).slice(0, 4).join(', ').slice(0, 60)}
                </option>
              ))}
            </Select>
          </label>
          <ColSelect label="Date" value={mapping.date} options={colOptions} onChange={(v) => set({ date: v })} />
          <div className="field">
            <span>Description (combine one or more)</span>
            <div className="checks">
              {colOptions.map((o) => (
                <label key={o.i} className="chip">
                  <Input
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
            <Select
              value={mapping.amount !== -1 ? 'single' : 'split'}
              onChange={(e) =>
                e.target.value === 'single'
                  ? set({ amount: Math.max(0, mapping.debit, mapping.credit), debit: -1, credit: -1 })
                  : set({ amount: -1, debit: 0, credit: Math.min(1, header.length - 1) })
              }
            >
              <option value="single">One signed amount column</option>
              <option value="split">Separate debit & credit columns</option>
            </Select>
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
            <Input type="checkbox" checked={mapping.invert} onChange={(e) => set({ invert: e.target.checked })} />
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
      <Select value={value} onChange={(e) => onChange(Number(e.target.value))}>
        {(allowNone || value === -1) && <option value={-1}>— none —</option>}
        {options.map((o) => (
          <option key={o.i} value={o.i}>
            {o.label}
          </option>
        ))}
      </Select>
    </label>
  );
}
