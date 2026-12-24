import { Input } from './Findable';
import { useRef, useState } from 'react';
import type { AppState } from '../types';
import {
  backupFileName,
  createBackup,
  parseBackup,
  restoreBackup,
  type BackupContents,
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

function downloadJson(state: AppState, contents: BackupContents) {
  const now = new Date();
  download(JSON.stringify(createBackup(state, contents, now), null, 1), 'application/json', backupFileName(contents, now));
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
  const [mode, setMode] = useState<RestoreMode>(state.transactions.length || b.contents === 'rules' ? 'merge' : 'replace');
  const invalidTotal = Object.values(b.invalid).reduce((a, n) => a + (n ?? 0), 0);

  const apply = () => {
    if (mode === 'replace') {
      const what = b.contents === 'rules' ? 'all current rules and categories' : 'ALL current data';
      if (!confirm(`Replace ${what} with the contents of ${fileName}? This cannot be undone.`)) return;
    }
    const { state: next, added } = restoreBackup(state, b, mode);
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
        {b.contents === 'rules' ? 'Rules & categories backup' : 'Full backup'}
        {b.exportedAt ? `, exported ${new Date(b.exportedAt).toLocaleString()}` : ', from an earlier version of this app'}
      </p>
      <ul className="restore-counts">
        {b.contents === 'all' && (
          <>
            <li>{plural(b.accounts.length, 'account')}</li>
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
              ? 'swap your current rules and categories for these. Accounts and transactions are kept.'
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
        <button className="secondary" onClick={() => onCancel()}>
          Cancel
        </button>
      </div>
    </div>
  );
}

export function BackupPanel({ state, replaceState, onMessage }: Props) {
  const [pending, setPending] = useState<{ id: number; fileName: string; backup: ParsedBackup } | null>(null);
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
      download(html, 'text/html', backupFileName('all', now).replace(/\.json$/, '.html'));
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
        <button className="secondary" onClick={() => downloadJson(state, 'all')}>
          Export everything (JSON)
        </button>
        <button className="secondary" onClick={() => downloadJson(state, 'rules')}>
          Export rules &amp; categories only
        </button>
        <label className="secondary file-btn">
          Import backup…
          <Input ref={fileInput} type="file" accept="application/json,.json,text/html,.html" onChange={(e) => e.target.files?.[0] && pickFile(e.target.files[0])} />
        </label>
      </div>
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
