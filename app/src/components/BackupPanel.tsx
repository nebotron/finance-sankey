import { Input } from './Findable';
import { useMemo, useRef, useState } from 'react';
import type { AppState } from '../types';
import { tidyAccounts } from '../lib/accounts';
import {
  backupFileName,
  createExport,
  parseBackup,
  restoreBackup,
  type ParsedBackup,
  type RestoreMode,
} from '../lib/backup';
import { backupTextFromFile, createDataLink, openableHtml } from '../lib/openable';

interface Props {
  state: AppState;
  replaceState: (s: AppState) => void;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

function download(text: string, type: string, name: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

interface PreviewProps {
  state: AppState;
  backup: ParsedBackup;
  /** What the backup came from, e.g. the file's name. */
  fileName: string;
  onApply: (next: AppState, message: string) => void;
  onCancel: () => void;
}

/** Shows what a backup contains and asks whether to merge it or replace current data. */
export function RestorePreview({ state, backup: b, fileName, onApply, onCancel }: PreviewProps) {
  const [mode, setMode] = useState<RestoreMode>(state.transactions.length || b.contents === 'rules' || b.partial ? 'merge' : 'replace');
  const invalidTotal = Object.values(b.invalid).reduce((a, n) => a + (n ?? 0), 0);

  const apply = () => {
    if (mode === 'replace') {
      const what = b.contents === 'rules' ? 'all current rules and categories' : b.contents === 'transactions' ? 'ALL current transactions' : 'ALL current data';
      if (!confirm(`Replace ${what} with the contents of ${fileName}? This cannot be undone.`)) return;
    }
    const { state: restored, added } = restoreBackup(state, b, mode);
    const next = tidyAccounts(restored);
    if (mode === 'replace') {
      onApply(
        next,
        b.contents === 'rules'
          ? `Rules restored: ${plural(added.rules, 'rule')}, ${plural(added.categories, 'category', 'categories')}.`
          : `Backup restored: ${plural(added.transactions, 'transaction')}${b.contents === 'all' ? `, ${plural(added.rules, 'rule')}` : ''}.`,
      );
    } else {
      const parts = [
        added.accounts && plural(added.accounts, 'account'),
        added.transactions && plural(added.transactions, 'transaction'),
        added.categories && plural(added.categories, 'category', 'categories'),
        added.rules && plural(added.rules, 'rule'),
        added.imports && plural(added.imports, 'import history entry', 'import history entries'),
      ].filter(Boolean);
      onApply(next, parts.length ? `Merged: added ${parts.join(', ')}.` : 'Nothing new to add — everything in the file is already here.');
    }
  };

  return (
    <div className="restore-preview card-inset" role="region" aria-label="Backup to import">
      <h3>Import {fileName}</h3>
      <p className="small muted">
        {b.contents === 'rules' ? 'Rules & categories backup' : b.partial ? 'Backup of selected accounts' : b.contents === 'transactions' ? 'Transactions backup' : 'Full backup'}
        {b.exportedAt ? `, exported ${new Date(b.exportedAt).toLocaleString()}` : ', from an earlier version of this app'}
      </p>
      <ul className="restore-counts">
        {b.contents !== 'rules' && (
          <>
            <li>
              {plural(b.accounts.length, 'account')}
              {b.partial && b.accounts.length > 0 && ` (${b.accounts.map((a) => a.name).join(', ')})`}
            </li>
            <li>{plural(b.transactions.length, 'transaction')}</li>
            <li>{plural(b.imports.length, 'import history entry', 'import history entries')}</li>
          </>
        )}
        {b.contents !== 'transactions' && (
          <>
            <li>{plural(b.categories.length, 'category', 'categories')}</li>
            <li>{plural(b.rules.length, 'rule')}</li>
          </>
        )}
      </ul>

      <fieldset className="restore-mode">
        <legend>How to import</legend>
        <label>
          <Input type="radio" name="restore-mode" checked={mode === 'merge'} onChange={() => setMode('merge')} />
          <span>
            <strong>Merge</strong> — add what's missing and keep everything already here. Duplicate transactions and identical rules
            are skipped; imported rules go after your current ones.
          </span>
        </label>
        <label>
          <Input type="radio" name="restore-mode" checked={mode === 'replace'} onChange={() => setMode('replace')} />
          <span>
            <strong>Replace</strong> —{' '}
            {b.contents === 'rules'
              ? 'swap your current rules and categories for these. Your imported transactions are kept.'
              : b.contents === 'transactions'
                ? 'delete all current accounts and transactions and use these instead. Your rules and categories are kept.'
                : b.partial
                ? 'delete all current data, including accounts not in this file, and use this file instead.'
                : 'delete all current data and use this backup instead.'}
          </span>
        </label>
      </fieldset>

      {invalidTotal > 0 && (
        <div className="banner">
          {plural(invalidTotal, 'entry', 'entries')} in the file{' '}
          {invalidTotal === 1 ? 'was' : 'were'} malformed and will be skipped (
          {Object.entries(b.invalid)
            .map(([k, n]) => `${n} ${k}`)
            .join(', ')}
          ).
        </div>
      )}

      <div className="actions-row">
        <button className={mode === 'replace' ? 'primary danger-fill' : 'primary'} onClick={apply}>
          {mode === 'merge' ? 'Merge into current data' : 'Replace current data'}
        </button>
        <button className="secondary" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}

/** Exports what's ticked (everything, at first) and imports files exported earlier. */
export function BackupPanel({ state, replaceState }: Props) {
  const [pending, setPending] = useState<{ id: number; fileName: string; backup: ParsedBackup } | null>(null);
  // Tracks what's left out, so accounts imported while this is open start out ticked.
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(new Set());
  const [withRules, setWithRules] = useState(true);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const t of state.transactions) m.set(t.accountId, (m.get(t.accountId) ?? 0) + 1);
    return m;
  }, [state.transactions]);
  const accountIds = new Set(state.accounts.filter((a) => !skipped.has(a.id)).map((a) => a.id));
  const nothing = !accountIds.size && !withRules;

  const start = () => {
    setMsg(null);
    setError(null);
  };

  const toggleAccount = (id: string, on: boolean) => {
    const next = new Set(skipped);
    if (on) next.delete(id);
    else next.add(id);
    setSkipped(next);
  };

  const pickFile = async (file: File) => {
    start();
    try {
      const backup = parseBackup(await backupTextFromFile(await file.text()));
      setPending({ id: Date.now(), fileName: file.name, backup });
    } catch (e) {
      setPending(null);
      setError(`Couldn't read ${file.name}: ${(e as Error).message}`);
    } finally {
      if (fileInput.current) fileInput.current.value = '';
    }
  };

  const exportFile = async () => {
    start();
    const now = new Date();
    const file = createExport(state, { accountIds, rules: withRules }, now);
    const name = backupFileName(file, now);
    let html: string;
    try {
      html = openableHtml(await createDataLink(file, window.location.href), now);
    } catch {
      // Too much data for a link, or a browser that can't make one.
      download(JSON.stringify(file, null, 1), 'application/json', name);
      setMsg("Saved as a JSON file, which can't be opened directly. To load it, use Import exported file… here.");
      return;
    }
    download(html, 'text/html', name.replace(/\.json$/, '.html'));
  };

  const copyLink = async () => {
    start();
    const link = createDataLink(createExport(state, { accountIds, rules: withRules }), window.location.href);
    try {
      // Safari only allows copying during the tap itself, so it gets a promise rather than the finished link.
      const blob = link.then((l) => new Blob([l], { type: 'text/plain' }));
      await navigator.clipboard.write([new ClipboardItem({ 'text/plain': blob })]);
      setMsg('Link copied. It contains the exported data itself, so only share it with people who should see it.');
    } catch (e) {
      // Prefer the reason the link couldn't be made over the clipboard's own error.
      const reason = await link.then(() => e as Error, (err: Error) => err);
      setError(`Couldn't copy the link: ${reason.message}`);
    }
  };

  return (
    <section className="card backup">
      <h2>Export data</h2>
      <p className="muted">Keep a backup, or open the file or link on another device to load your data there.</p>
      <fieldset className="export-picks">
        <legend>Include</legend>
        <label>
          <Input type="checkbox" checked={withRules} onChange={(e) => setWithRules(e.target.checked)} />
          <span>Rules &amp; categories</span>
        </label>
        {state.accounts.map((a) => (
          <label key={a.id}>
            <Input type="checkbox" checked={accountIds.has(a.id)} onChange={(e) => toggleAccount(a.id, e.target.checked)} />
            <span>
              {a.name} <span className="small muted">{plural(counts.get(a.id) ?? 0, 'transaction')}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <div className="actions-row">
        <button className="primary" disabled={nothing} onClick={exportFile}>
          Download file
        </button>
        <button className="secondary" disabled={nothing} onClick={copyLink}>
          Copy link
        </button>
        <label className="secondary file-btn">
          Import exported file…
          <Input ref={fileInput} type="file" accept="application/json,.json,text/html,.html" onChange={(e) => e.target.files?.[0] && pickFile(e.target.files[0])} />
        </label>
      </div>

      {error && <div className="banner error">{error}</div>}
      {msg && <div className="banner info" role="status">{msg}</div>}

      {pending && (
        <RestorePreview
          key={pending.id}
          state={state}
          backup={pending.backup}
          fileName={pending.fileName}
          onApply={(next, message) => {
            replaceState(next);
            setPending(null);
            setMsg(message);
          }}
          onCancel={() => setPending(null)}
        />
      )}
    </section>
  );
}
