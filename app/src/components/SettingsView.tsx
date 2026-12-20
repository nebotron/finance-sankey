import { useMemo, useState } from 'react';
import type { Account, AccountType, AppState, CategoryKind } from '../types';
import type { Updater } from '../App';
import type { Categorized } from '../lib/categorize';
import { BUILTIN_CATEGORY_IDS, emptyState, uid } from '../lib/defaults';
import { categoryTree, parentOptions, resolveParents } from '../lib/hierarchy';
import { mergeCategories, mergeError } from '../lib/merge';
import { BackupPanel } from './BackupPanel';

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
  const [newParent, setNewParent] = useState('');
  const tree = useMemo(() => categoryTree(state.categories), [state.categories]);
  const parents = useMemo(() => resolveParents(state.categories), [state.categories]);
  const [msg, setMsg] = useState<string | null>(null);
  const [mergeFrom, setMergeFrom] = useState('');
  const [mergeTo, setMergeTo] = useState('');
  const [mergeMsg, setMergeMsg] = useState<string | null>(null);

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

  const deleteCategory = (id: string) => {
    update((s) => ({
      ...s,
      // Children move up to the deleted category's parent.
      categories: s.categories
        .filter((c) => c.id !== id)
        .map((c) => (c.parentId === id ? { ...c, parentId: resolveParents(s.categories).get(id) } : c)),
      rules: s.rules.filter((r) => r.categoryId !== id),
      transactions: s.transactions.map((t) => {
        if (t.override !== id) return t;
        const { override: _removed, ...rest } = t;
        return rest;
      }),
    }));
  };

  const setKind = (id: string, kind: CategoryKind) =>
    update((s) => ({
      ...s,
      // A parent must have the same kind, so changing the kind detaches the category from its parent and children.
      categories: s.categories.map((x) =>
        x.id === id ? { ...x, kind, parentId: undefined } : x.parentId === id ? { ...x, parentId: undefined } : x,
      ),
    }));

  const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  const kindLabel = { income: 'income', expense: 'expense', transfer: 'excluded' } as const;

  const mergeProblem = mergeFrom || mergeTo ? mergeError(state, mergeFrom, mergeTo) : null;
  const runMerge = () => {
    if (mergeError(state, mergeFrom, mergeTo)) return;
    const from = state.categories.find((c) => c.id === mergeFrom)!;
    const to = state.categories.find((c) => c.id === mergeTo)!;
    const { summary } = mergeCategories(state, mergeFrom, mergeTo);
    const lines = [
      `Merge "${from.name}" into "${to.name}"?`,
      '',
      `• ${plural(summary.rules, 'rule')} will point at "${to.name}"` +
        (summary.duplicateRules ? ` (${plural(summary.duplicateRules, 'duplicate')} removed)` : ''),
      `• ${plural(summary.overrides, 'transaction')} labeled "${from.name}" by hand will be labeled "${to.name}"`,
    ];
    if (summary.children) lines.push(`• ${plural(summary.children, 'category', 'categories')} nested under "${from.name}" will move under "${to.name}"`);
    if (from.kind !== to.kind) lines.push('', `Note: "${from.name}" is ${kindLabel[from.kind]} and "${to.name}" is ${kindLabel[to.kind]}; its transactions will count as ${kindLabel[to.kind]}.`);
    lines.push('', `"${from.name}" will then be deleted.`);
    if (!confirm(lines.join('\n'))) return;
    update((s) => mergeCategories(s, mergeFrom, mergeTo).state);
    setMergeFrom('');
    setMergeTo('');
    setMergeMsg(`Merged "${from.name}" into "${to.name}".`);
  };

  const setParent = (id: string, parentId: string) =>
    update((s) => ({ ...s, categories: s.categories.map((x) => (x.id === id ? { ...x, parentId: parentId || undefined } : x)) }));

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
          isn't counted twice. Give a category a <strong>parent</strong> to nest it: the diagram shows the parent as one flow that
          splits into its children, e.g. Income → Taxes, Expenses (→ Rent, Groceries…) and Saved.
        </p>
        <div className="filters">
          <label className="field grow">
            <span>New category</span>
            <input value={newCat} placeholder="e.g. Childcare" onChange={(e) => setNewCat(e.target.value)} />
          </label>
          <label className="field">
            <span>Type</span>
            <select
              value={newKind}
              onChange={(e) => {
                setNewKind(e.target.value as CategoryKind);
                setNewParent('');
              }}
            >
              <option value="income">Income</option>
              <option value="expense">Expense</option>
              <option value="transfer">Excluded</option>
            </select>
          </label>
          <label className="field">
            <span>Parent</span>
            <select value={newParent} onChange={(e) => setNewParent(e.target.value)}>
              <option value="">None (top level)</option>
              {tree
                .filter((e) => e.category.kind === newKind)
                .map(({ category: c, depth }) => (
                  <option key={c.id} value={c.id}>
                    {'\u00a0\u00a0\u00a0'.repeat(depth) + c.name}
                  </option>
                ))}
            </select>
          </label>
          <button
            className="primary"
            disabled={!newCat.trim()}
            onClick={() => {
              const cat = { id: uid('cat'), name: newCat.trim(), kind: newKind, ...(newParent ? { parentId: newParent } : {}) };
              update((s) => ({ ...s, categories: [...s.categories, cat] }));
              setNewCat('');
            }}
          >
            Add
          </button>
        </div>
        <table className="table">
          <tbody>
            {tree.map(({ category: c, depth, hasChildren }) => (
              <tr key={c.id} className={hasChildren ? 'parent-row' : undefined}>
                <td style={{ paddingLeft: `${10 + depth * 20}px` }}>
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
                    onChange={(e) => setKind(c.id, e.target.value as CategoryKind)}
                  >
                    <option value="income">Income</option>
                    <option value="expense">Expense</option>
                    <option value="transfer">Excluded</option>
                  </select>
                </td>
                <td>
                  <select className="parent-select" value={parents.get(c.id) ?? ''} aria-label="Parent category" onChange={(e) => setParent(c.id, e.target.value)}>
                    <option value="">No parent</option>
                    {parentOptions(state.categories, c.id).map((p) => (
                      <option key={p.id} value={p.id}>
                        in {p.name}
                      </option>
                    ))}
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
                        const kidsNote = hasChildren ? ' Categories nested under it move up a level.' : '';
                        if (confirm(`Delete "${c.name}"? ${n} rule${n === 1 ? '' : 's'} using it will be removed too.${kidsNote}`)) deleteCategory(c.id);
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

        <h3>Merge categories</h3>
        <p className="muted">
          Folds one category into another: its rules, the transactions you labeled with it by hand and any categories nested under it all
          move to the category you merge into, and then it is deleted.
        </p>
        <div className="filters">
          <label className="field">
            <span>Merge</span>
            <select
              value={mergeFrom}
              onChange={(e) => {
                setMergeFrom(e.target.value);
                setMergeMsg(null);
              }}
            >
              <option value="">Choose a category…</option>
              {tree.map(({ category: c, depth }) => (
                <option key={c.id} value={c.id} disabled={BUILTIN_CATEGORY_IDS.has(c.id)}>
                  {'\u00a0\u00a0\u00a0'.repeat(depth) + c.name} ({kindLabel[c.kind]})
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Into</span>
            <select
              value={mergeTo}
              onChange={(e) => {
                setMergeTo(e.target.value);
                setMergeMsg(null);
              }}
            >
              <option value="">Choose a category…</option>
              {tree.map(({ category: c, depth }) => (
                <option key={c.id} value={c.id} disabled={c.id === mergeFrom}>
                  {'\u00a0\u00a0\u00a0'.repeat(depth) + c.name} ({kindLabel[c.kind]})
                </option>
              ))}
            </select>
          </label>
          <button className="primary" disabled={!mergeFrom || !mergeTo || !!mergeProblem} onClick={runMerge}>
            Merge…
          </button>
        </div>
        {mergeFrom && mergeTo && mergeProblem && <div className="small danger">{mergeProblem}</div>}
        {mergeMsg && <div className="banner info" role="status">{mergeMsg}</div>}
      </section>

      <section className="card">
        <h2>Your data</h2>
        <p className="muted">
          All data lives in this browser's IndexedDB storage on this device — it is never sent to a server. Clearing site data in your
          browser deletes it, so export a backup occasionally. Backups also let you move your data — or just your rules and categories — to another browser or computer.
        </p>
        <BackupPanel state={state} replaceState={replaceState} onMessage={setMsg} />
        {msg && <div className="banner info" role="status">{msg}</div>}
        <h3>Start over</h3>
        <div className="actions-row">
          <button
            className="secondary danger"
            disabled={state.transactions.length === 0 && state.imports.length === 0}
            onClick={() => {
              const n = state.transactions.length;
              if (
                confirm(
                  `Delete all ${n} imported transaction${n === 1 ? '' : 's'} and the import history? Your rules, categories, accounts and remembered CSV column mappings are kept. This cannot be undone.`,
                )
              ) {
                update((s) => ({ ...s, transactions: [], imports: [] }));
                setMsg('Imported data deleted. Rules, categories and accounts were kept.');
              }
            }}
          >
            Clear imported data (keep rules)
          </button>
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
        <p className="small muted">
          {state.transactions.length} transactions · {state.rules.length} rules · {state.categories.length} categories
        </p>
      </section>
    </div>
  );
}
