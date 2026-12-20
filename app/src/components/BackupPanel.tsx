import { Input } from './Findable';
import { useRef, useState } from 'react';
import type { AppState } from '../types';
import {
  backupFileName,
  createBackup,
  orphanedAccountRules,
  parseBackup,
  restoreBackup,
  type BackupContents,
  type ParsedBackup,
  type RestoreMode,
} from '../lib/backup';

interface Props {
  state: AppState;
  replaceState: (s: AppState) => void;
  onMessage: (msg: string) => void;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

function download(state: AppState, contents: BackupContents) {
  const now = new Date();
  const blob = new Blob([JSON.stringify(createBackup(state, contents, now), null, 1)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = backupFileName(contents, now);
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export function BackupPanel({ state, replaceState, onMessage }: Props) {
  const [pending, setPending] = useState<{ fileName: string; backup: ParsedBackup } | null>(null);
  const [mode, setMode] = useState<RestoreMode>('merge');
  const [error, setError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const pickFile = async (file: File) => {
    setError(null);
    try {
      const backup = parseBackup(await file.text());
      setPending({ fileName: file.name, backup });
      setMode(state.transactions.length || backup.contents === 'rules' ? 'merge' : 'replace');
    } catch (e) {
      setPending(null);
      setError(`Couldn't read ${file.name}: ${(e as Error).message}`);
    } finally {
      if (fileInput.current) fileInput.current.value = '';
    }
  };

  const apply = () => {
    if (!pending) return;
    const { backup } = pending;
    if (mode === 'replace') {
      const what = backup.contents === 'rules' ? 'all current rules and categories' : 'ALL current data';
      if (!confirm(`Replace ${what} with the contents of ${pending.fileName}? This cannot be undone.`)) return;
    }
    const { state: next, added } = restoreBackup(state, backup, mode);
    replaceState(next);
    setPending(null);
    if (mode === 'replace') {
      onMessage(
        backup.contents === 'rules'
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
      onMessage(parts.length ? `Merged: added ${parts.join(', ')}.` : 'Nothing new to add — everything in the file is already here.');
    }
  };

  const b = pending?.backup;
  const invalidTotal = b ? Object.values(b.invalid).reduce((a, n) => a + (n ?? 0), 0) : 0;
  const orphaned = b
    ? orphanedAccountRules(b.rules, mode === 'replace' && b.contents === 'all' ? b.accounts : [...state.accounts, ...b.accounts])
    : 0;

  return (
    <div className="backup">
      <div className="actions-row">
        <button className="primary" onClick={() => download(state, 'all')}>
          Export everything (JSON)
        </button>
        <button className="secondary" onClick={() => download(state, 'rules')}>
          Export rules &amp; categories only
        </button>
        <label className="secondary file-btn">
          Import backup…
          <Input ref={fileInput} type="file" accept="application/json,.json" onChange={(e) => e.target.files?.[0] && pickFile(e.target.files[0])} />
        </label>
      </div>
      <p className="hint">
        <em>Everything</em> includes accounts, transactions, import history, categories, rules and remembered CSV column layouts.{' '}
        <em>Rules &amp; categories</em> is handy for copying your tagging setup to another browser without moving transactions.
      </p>

      {error && <div className="banner error">{error}</div>}

      {pending && b && (
        <div className="restore-preview card-inset" role="region" aria-label="Backup to import">
          <h3>Import {pending.fileName}</h3>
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
          {orphaned > 0 && (
            <div className="banner">
              {plural(orphaned, 'rule')} {orphaned === 1 ? 'is' : 'are'} limited to an account that isn't in this browser, so{' '}
              {orphaned === 1 ? 'it' : 'they'} won't match anything until you edit {orphaned === 1 ? 'its' : 'their'} scope on the Rules tab.
            </div>
          )}

          <div className="actions-row">
            <button className={mode === 'replace' ? 'primary danger-fill' : 'primary'} onClick={apply}>
              {mode === 'merge' ? 'Merge into current data' : 'Replace current data'}
            </button>
            <button className="secondary" onClick={() => setPending(null)}>
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
