import { Input } from './Findable';
import { useMemo, useRef, useState } from 'react';
import type { AppState } from '../types';
import { tidyAccounts } from '../lib/accounts';
import {
  backupFileName,
  createAccountsBackup,
  createBackup,
  parseBackup,
  restoreBackup,
  type BackupFile,
  type ParsedBackup,
  type RestoreMode,
} from '../lib/backup';
import { backupTextFromFile, createDataLink, openableHtml } from '../lib/openable';

interface Props {
  state: AppState;
  replaceState: (s: AppState) => void;
  onMessage: (msg: string) => void;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

function download(text: string, type: string, name: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function downloadJson(file: BackupFile) {
  download(JSON.stringify(file, null, 1), 'application/json', backupFileName(file));
}

/** Lets the user tick which accounts to export. Nothing is ticked at first. */
function AccountExport({ state, onClose }: { state: AppState; onClose: () => void }) {
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const t of state.transactions) m.set(t.accountId, (m.get(t.accountId) ?? 0) + 1);
    return m;
  }, [state.transactions]);
  // Work from the current accounts, so one deleted while the panel is open drops out.
  const chosen = state.accounts.filter((a) => picked.has(a.id));
  const allChosen = chosen.length === state.accounts.length;
  const txTotal = chosen.reduce((n, a) => n + (counts.get(a.id) ?? 0), 0);

  return (
    <div id="account-export" className="card-inset" role="region" aria-label="Export selected accounts">
      <h3>Export selected accounts</h3>
      <fieldset className="account-picks">
        <legend>Accounts to include</legend>
        {state.accounts.map((a) => (
          <label key={a.id}>
            <Input
              type="checkbox"
              checked={picked.has(a.id)}
              onChange={(e) => {
                const next = new Set(picked);
                if (e.target.checked) next.add(a.id);
                else next.delete(a.id);
                setPicked(next);
              }}
            />
            <span>
              {a.name} <span className="small muted">{plural(counts.get(a.id) ?? 0, 'transaction')}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <button className="link-btn" onClick={() => setPicked(allChosen ? new Set() : new Set(state.accounts.map((a) => a.id)))}>
        {allChosen ? 'Select none' : 'Select all'}
      </button>
      <p className="hint">
        The file has these accounts' transactions and import history, plus <strong>all</strong> your categories, rules and CSV column
        layouts.
      </p>
      <div className="actions-row">
        <button
          className="primary"
          disabled={chosen.length === 0}
          onClick={() => {
            downloadJson(createAccountsBackup(state, new Set(chosen.map((a) => a.id))));
            onClose();
          }}
        >
          {chosen.length ? `Export ${plural(chosen.length, 'account')} (${plural(txTotal, 'transaction')})` : 'Export'}
        </button>
        <button className="secondary" onClick={onClose}>
          Cancel
        </button>
      </div>
    </div>
  );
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
      const what = b.contents === 'rules' ? 'all current rules and categories' : 'ALL current data';
      if (!confirm(`Replace ${what} with the contents of ${fileName}? This cannot be undone.`)) return;
    }
    const { state: restored, added } = restoreBackup(state, b, mode);
    const next = tidyAccounts(restored);
    if (mode === 'replace') {
      onApply(
        next,
        b.contents === 'rules'
          ? `Rules restored: ${plural(added.rules, 'rule')}, ${plural(added.categories, 'category', 'categories')}.`
          : `Backup restored: ${plural(added.transactions, 'transaction')}, ${plural(added.rules, 'rule')}.`,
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
        {b.contents === 'rules' ? 'Rules & categories backup' : b.partial ? 'Backup of selected accounts' : 'Full backup'}
        {b.exportedAt ? `, exported ${new Date(b.exportedAt).toLocaleString()}` : ', from an earlier version of this app'}
      </p>
      <ul className="restore-counts">
        {b.contents === 'all' && (
          <>
            <li>
              {plural(b.accounts.length, 'account')}
              {b.partial && b.accounts.length > 0 && ` (${b.accounts.map((a) => a.name).join(', ')})`}
            </li>
            <li>{plural(b.transactions.length, 'transaction')}</li>
            <li>{plural(b.imports.length, 'import history entry', 'import history entries')}</li>
          </>
        )}
        <li>{plural(b.categories.length, 'category', 'categories')}</li>
        <li>{plural(b.rules.length, 'rule')}</li>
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

export function BackupPanel({ state, replaceState, onMessage }: Props) {
  const [pending, setPending] = useState<{ id: number; fileName: string; backup: ParsedBackup } | null>(null);
  const [pickingAccounts, setPickingAccounts] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const pickFile = async (file: File) => {
    setError(null);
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

  const exportOpenable = async () => {
    setError(null);
    try {
      const now = new Date();
      const html = openableHtml(await createDataLink(state, window.location.href, now), now);
      download(html, 'text/html', backupFileName({ contents: 'all' }, now).replace(/\.json$/, '.html'));
    } catch (e) {
      setError(`Couldn't export: ${(e as Error).message}`);
    }
  };

  const copyLink = async () => {
    setError(null);
    const link = createDataLink(state, window.location.href);
    try {
      // Safari only allows copying during the tap itself, so it gets a promise rather than the finished link.
      const blob = link.then((l) => new Blob([l], { type: 'text/plain' }));
      await navigator.clipboard.write([new ClipboardItem({ 'text/plain': blob })]);
      onMessage('Link copied. Opening it loads all your data, so treat it like the data itself.');
    } catch (e) {
      // Prefer the reason the link couldn't be made over the clipboard's own error.
      const reason = await link.then(() => e as Error, (err: Error) => err);
      setError(`Couldn't copy the link: ${reason.message}`);
    }
  };

  return (
    <div className="backup">
      <div className="actions-row">
        <button className="primary" onClick={exportOpenable}>
          Export openable file
        </button>
        <button className="secondary" onClick={copyLink}>
          Copy link with data
        </button>
        <button className="secondary" onClick={() => downloadJson(createBackup(state))}>
          Export everything (JSON)
        </button>
        <button
          className="secondary"
          disabled={state.accounts.length === 0}
          aria-expanded={pickingAccounts}
          aria-controls="account-export"
          onClick={() => setPickingAccounts((v) => !v)}
        >
          Export selected accounts…
        </button>
        <button className="secondary" onClick={() => downloadJson(createBackup(state, 'rules'))}>
          Export rules &amp; categories only
        </button>
        <label className="secondary file-btn">
          Import backup…
          <Input ref={fileInput} type="file" accept="application/json,.json,text/html,.html" onChange={(e) => e.target.files?.[0] && pickFile(e.target.files[0])} />
        </label>
      </div>
      {pickingAccounts && state.accounts.length > 0 && <AccountExport state={state} onClose={() => setPickingAccounts(false)} />}
      <p className="hint">
        Open the <em>openable file</em> on any computer or phone and it goes to this site and loads all your data. If a phone shows a
        preview instead, tap <em>Open my data</em>. The <em>link</em> does the same without a file. Both contain all your transactions,
        and a browser that opens them may keep the link in its history, so only use them on devices you trust.
      </p>
      <p className="hint">
        <em>Everything</em> includes accounts, transactions, import history, categories, rules and remembered CSV column layouts.{' '}
        <em>Rules &amp; categories</em> is handy for copying your tagging setup to another browser without moving transactions.
      </p>

      {error && <div className="banner error">{error}</div>}

      {pending && (
        <RestorePreview
          key={pending.id}
          state={state}
          backup={pending.backup}
          fileName={pending.fileName}
          onApply={(next, message) => {
            replaceState(next);
            setPending(null);
            onMessage(message);
          }}
          onCancel={() => setPending(null)}
        />
      )}
    </div>
  );
}
