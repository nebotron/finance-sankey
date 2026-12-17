import { useMemo, useState } from 'react';
import type { Account, AccountType, AppState, CategoryKind } from '../types';
import type { Updater } from '../App';
import type { Categorized } from '../lib/categorize';
import { BUILTIN_CATEGORY_IDS, emptyState, uid } from '../lib/defaults';
import { normalizeState } from '../lib/storage';
import { accountNameError, renameAccount } from '../lib/accounts';

/** Edits a draft locally and saves the rename on Enter or when focus leaves; Escape cancels. */
function AccountNameInput({ account, state, update }: { account: Account; state: AppState; update: Updater }) {
  const [draft, setDraft] = useState(account.name);
  const [editing, setEditing] = useState(false);
  const value = editing ? draft : account.name;
  const error = editing ? accountNameError(state, draft, account.id) : null;
  const errorId = `acct-name-err-${account.id}`;

  const commit = () => {
    setEditing(false);
    if (!error && draft.trim() !== account.name) update((s) => renameAccount(s, account.id, draft));
  };

  return (
    <div className="name-edit">
      <input
        value={value}
        aria-label={`Rename account ${account.name}`}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        title="Click to rename"
        onFocus={() => {
          setDraft(account.name);
          setEditing(true);
        }}
        onChange={(e) => {
          setDraft(e.target.value);
          setEditing(true);
        }}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !error) e.currentTarget.blur();
          if (e.key === 'Escape') {
            setDraft(account.name);
            setEditing(false);
            e.currentTarget.blur();
          }
        }}
      />
      {error && (
        <div id={errorId} className="small danger" role="alert">
          {error} Leaving the field keeps the old name.
        </div>
      )}
    </div>
  );
}

interface Props {
  state: AppState;
  categorized: Map<string, Categorized>;
  update: Updater;
  replaceState: (s: AppState) => void;
}

export function SettingsView({ state, categorized, update, replaceState }: Props) {
  const [newCat, setNewCat] = useState('');
  const [newKind, setNewKind] = useState<CategoryKind>('expense');
  const [msg, setMsg] = useState<string | null>(null);

  const txCount = useMemo(() => {
    const m = new Map<string, number>();
    for (const t of state.transactions) m.set(t.accountId, (m.get(t.accountId) ?? 0) + 1);
    return m;
  }, [state.transactions]);
  const catCount = useMemo(() => {
    const m = new Map<string, number>();
    for (const c of categorized.values()) m.set(c.categoryId, (m.get(c.categoryId) ?? 0) + 1);
    return m;
  }, [categorized]);

  const exportBackup = () => {
    const blob = new Blob([JSON.stringify(state, null, 1)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `finance-sankey-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  const importBackup = async (file: File) => {
    try {
      const data = JSON.parse(await file.text());
      if (!data || !Array.isArray(data.transactions)) throw new Error('Not a Finance Sankey backup file.');
      if (!confirm(`Replace all current data with this backup (${data.transactions.length} transactions)?`)) return;
      replaceState(normalizeState(data));
      setMsg('Backup restored.');
    } catch (e) {
      setMsg(`Couldn't restore: ${(e as Error).message}`);
    }
  };

  const deleteCategory = (id: string) => {
    update((s) => ({
      ...s,
      categories: s.categories.filter((c) => c.id !== id),
      rules: s.rules.filter((r) => r.categoryId !== id),
    }));
  };

  return (
    <div className="settings">
      <section className="card">
        <h2>Accounts</h2>
        {state.accounts.length === 0 ? (
          <p className="muted">No accounts yet. They're created when you import a CSV.</p>
        ) : (
          <p className="muted">Click a name to rename the account. Its transactions, rules and import history stay linked to it.</p>
        )}
        <table className="table">
          <tbody>
            {state.accounts.map((a) => (
              <tr key={a.id}>
                <td>
                  <AccountNameInput account={a} state={state} update={update} />
                </td>
                <td>
                  <select
                    value={a.type}
                    aria-label="Account type"
                    onChange={(e) =>
                      update((s) => ({ ...s, accounts: s.accounts.map((x) => (x.id === a.id ? { ...x, type: e.target.value as AccountType } : x)) }))
                    }
                  >
                    <option value="credit">Credit card</option>
                    <option value="bank">Checking / savings</option>
                    <option value="investment">Investment / brokerage</option>
                  </select>
                </td>
                <td className="num muted">{txCount.get(a.id) ?? 0} transactions</td>
                <td className="num">
                  <button
                    className="secondary danger"
                    onClick={() => {
                      if (confirm(`Delete "${a.name}" and its ${txCount.get(a.id) ?? 0} transactions?`)) {
                        update((s) => ({
                          ...s,
                          accounts: s.accounts.filter((x) => x.id !== a.id),
                          transactions: s.transactions.filter((t) => t.accountId !== a.id),
                          rules: s.rules.filter((r) => r.scope !== `acct:${a.id}`),
                        }));
                      }
                    }}
                  >
                    Delete
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="card">
        <h2>Categories</h2>
        <p className="muted">
          <strong>Income</strong> categories feed the left side of the diagram, <strong>expense</strong> categories the right. Categories
          marked <strong>excluded</strong> (card payments, moves between your own accounts, buying/selling investments) are left out so money
          isn't counted twice.
        </p>
        <div className="filters">
          <label className="field grow">
            <span>New category</span>
            <input value={newCat} placeholder="e.g. Childcare" onChange={(e) => setNewCat(e.target.value)} />
          </label>
          <label className="field">
            <span>Type</span>
            <select value={newKind} onChange={(e) => setNewKind(e.target.value as CategoryKind)}>
              <option value="income">Income</option>
              <option value="expense">Expense</option>
              <option value="transfer">Excluded</option>
            </select>
          </label>
          <button
            className="primary"
            disabled={!newCat.trim()}
            onClick={() => {
              update((s) => ({ ...s, categories: [...s.categories, { id: uid('cat'), name: newCat.trim(), kind: newKind }] }));
              setNewCat('');
            }}
          >
            Add
          </button>
        </div>
        <table className="table">
          <tbody>
            {state.categories.map((c) => (
              <tr key={c.id}>
                <td>
                  <input
                    value={c.name}
                    aria-label="Category name"
                    onChange={(e) => update((s) => ({ ...s, categories: s.categories.map((x) => (x.id === c.id ? { ...x, name: e.target.value } : x)) }))}
                  />
                </td>
                <td>
                  <select
                    value={c.kind}
                    aria-label="Category type"
                    disabled={BUILTIN_CATEGORY_IDS.has(c.id)}
                    onChange={(e) =>
                      update((s) => ({ ...s, categories: s.categories.map((x) => (x.id === c.id ? { ...x, kind: e.target.value as CategoryKind } : x)) }))
                    }
                  >
                    <option value="income">Income</option>
                    <option value="expense">Expense</option>
                    <option value="transfer">Excluded</option>
                  </select>
                </td>
                <td className="num muted">{catCount.get(c.id) ?? 0} transactions</td>
                <td className="num">
                  {BUILTIN_CATEGORY_IDS.has(c.id) ? (
                    <span className="small muted">built-in fallback</span>
                  ) : (
                    <button
                      className="secondary danger"
                      onClick={() => {
                        const n = state.rules.filter((r) => r.categoryId === c.id).length;
                        if (confirm(`Delete "${c.name}"? ${n} rule${n === 1 ? '' : 's'} using it will be removed too.`)) deleteCategory(c.id);
                      }}
                    >
                      Delete
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="card">
        <h2>Your data</h2>
        <p className="muted">
          All data lives in this browser's IndexedDB storage on this device — it is never sent to a server. Clearing site data in your
          browser deletes it, so export a backup occasionally. Backups also let you move your data to another browser or computer.
        </p>
        <div className="actions-row">
          <button className="primary" onClick={exportBackup}>
            Export backup (JSON)
          </button>
          <label className="secondary file-btn">
            Restore backup…
            <input type="file" accept="application/json,.json" onChange={(e) => e.target.files?.[0] && importBackup(e.target.files[0])} />
          </label>
          <button
            className="secondary danger"
            onClick={() => {
              if (confirm('Delete ALL accounts, transactions, rules and categories from this browser? This cannot be undone.')) {
                replaceState(emptyState());
                setMsg('All data deleted.');
              }
            }}
          >
            Delete all data
          </button>
        </div>
        {msg && <div className="banner info">{msg}</div>}
        <p className="small muted">
          {state.transactions.length} transactions · {state.rules.length} rules · {state.categories.length} categories
        </p>
      </section>
    </div>
  );
}
