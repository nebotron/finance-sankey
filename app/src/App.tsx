import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AppState } from './types';
import { loadState, requestPersistence, saveState } from './lib/storage';
import { categorizeAll } from './lib/categorize';
import { averageMonthlyExpenses } from './lib/flows';
import { Dashboard } from './components/Dashboard';
import { ImportView } from './components/ImportView';
import { TransactionsView, UNCAT_FILTER, type TxFilter } from './components/TransactionsView';
import { usePersistentState } from './lib/persist';
import { RulesView } from './components/RulesView';
import { SettingsView } from './components/SettingsView';
import { RetirementView } from './components/RetirementView';

export type Tab = 'dashboard' | 'transactions' | 'rules' | 'import' | 'retirement' | 'settings';
export type Updater = (fn: (s: AppState) => AppState) => void;

const TABS: { id: Tab; label: string }[] = [
  { id: 'dashboard', label: 'Overview' },
  { id: 'transactions', label: 'Transactions' },
  { id: 'rules', label: 'Rules' },
  { id: 'import', label: 'Import' },
  { id: 'retirement', label: 'Retirement' },
  { id: 'settings', label: 'Data & categories' },
];

const EMPTY_FILTER: TxFilter = { search: '', categoryId: '', accountId: '' };

const optStr = (v: unknown) => v === undefined || typeof v === 'string';
function isTxFilter(v: unknown): v is TxFilter {
  if (!v || typeof v !== 'object') return false;
  const f = v as Record<string, unknown>;
  return (
    typeof f.search === 'string' &&
    typeof f.categoryId === 'string' &&
    typeof f.accountId === 'string' &&
    optStr(f.from) &&
    optStr(f.to) &&
    optStr(f.importId)
  );
}

function initialTab(): Tab {
  const h = window.location.hash.slice(1) as Tab;
  return TABS.some((t) => t.id === h) ? h : 'dashboard';
}

export default function App() {
  const [state, setState] = useState<AppState | null>(null);
  const [tab, setTabState] = useState<Tab>(initialTab);
  const [txFilter, setTxFilter] = usePersistentState<TxFilter>('tx-filter', EMPTY_FILTER, isTxFilter);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  /** The state as last loaded or saved; used to skip redundant writes. */
  const persisted = useRef<AppState | null>(null);
  const saving = useRef(false);
  const pending = useRef<AppState | null>(null);

  useEffect(() => {
    loadState()
      .then((s) => {
        persisted.current = s;
        setState(s);
        if (!s.transactions.length) setTabState((t) => (t === 'dashboard' ? 'import' : t));
      })
      .catch((e) => {
        // Never fall back to empty data here: saving it would overwrite what's stored.
        setLoadError(String(e?.message ?? e));
      });
    requestPersistence();
  }, []);

  // Persist every change right away (not debounced), so closing the tab just after
  // an import or a rule change doesn't lose it. Writes are serialized; if changes
  // arrive while a write is in flight, only the newest state is written next.
  useEffect(() => {
    if (!state || state === persisted.current) return;
    pending.current = state;
    if (saving.current) return;
    const flush = async () => {
      saving.current = true;
      while (pending.current) {
        const next = pending.current;
        pending.current = null;
        try {
          await saveState(next);
          persisted.current = next;
          setSaveError(null);
        } catch (e) {
          setSaveError(String((e as Error)?.message ?? e));
        }
      }
      saving.current = false;
    };
    flush();
  }, [state]);

  // A restored filter can point at an account, category or import that has since been
  // deleted; drop those parts rather than showing an inexplicably empty list.
  useEffect(() => {
    if (!state) return;
    const f = txFilter;
    const badAccount = f.accountId && !state.accounts.some((a) => a.id === f.accountId);
    const badCategory = f.categoryId && f.categoryId !== UNCAT_FILTER && !state.categories.some((c) => c.id === f.categoryId);
    const badImport = f.importId && !state.imports.some((r) => r.id === f.importId);
    if (badAccount || badCategory || badImport) {
      setTxFilter({
        ...f,
        accountId: badAccount ? '' : f.accountId,
        categoryId: badCategory ? '' : f.categoryId,
        importId: badImport ? undefined : f.importId,
      });
    }
  }, [state?.accounts, state?.categories, state?.imports, txFilter]);

  useEffect(() => {
    const onHash = () => setTabState(initialTab());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const setTab = useCallback((t: Tab) => {
    setTabState(t);
    history.replaceState(null, '', `#${t}`);
    window.scrollTo(0, 0);
  }, []);

  const update: Updater = useCallback((fn) => setState((s) => (s ? fn(s) : s)), []);

  const validCategories = useMemo(() => new Set(state?.categories.map((c) => c.id)), [state?.categories]);
  const categorized = useMemo(
    () => (state ? categorizeAll(state.transactions, state.rules, state.accounts, validCategories) : new Map()),
    [state?.transactions, state?.rules, state?.accounts, validCategories],
  );

  const expenses = useMemo(
    () => (state ? averageMonthlyExpenses(state.transactions, categorized, state.categories) : null),
    [state?.transactions, state?.categories, categorized],
  );

  const showTransactions = useCallback(
    (f: Partial<TxFilter>) => {
      setTxFilter({ ...EMPTY_FILTER, ...f });
      setTab('transactions');
    },
    [setTab],
  );

  if (loadError) {
    return (
      <div className="loading">
        Couldn't read your saved data from this browser ({loadError}). Nothing was changed. Try reloading the page.
      </div>
    );
  }
  if (!state) {
    return <div className="loading">Loading your local data…</div>;
  }

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark" aria-hidden>
            ⇶
          </span>
          Finance Sankey
        </div>
        <nav className="tabs" aria-label="Sections">
          {TABS.map((t) => (
            <button
              key={t.id}
              className={t.id === tab ? 'tab active' : 'tab'}
              aria-current={t.id === tab ? 'page' : undefined}
              onClick={() => setTab(t.id)}
            >
              {t.label}
            </button>
          ))}
        </nav>
        <div className="privacy" title="Nothing is uploaded. Data is stored in this browser's IndexedDB.">
          🔒 Stored only in this browser
        </div>
      </header>
      {saveError && <div className="banner error">Couldn't save to browser storage: {saveError}</div>}
      <main className="content">
        {tab === 'dashboard' && (
          <Dashboard state={state} categorized={categorized} onShowTransactions={showTransactions} onGoImport={() => setTab('import')} />
        )}
        {tab === 'transactions' && (
          <TransactionsView state={state} categorized={categorized} update={update} filter={txFilter} setFilter={setTxFilter} />
        )}
        {tab === 'rules' && <RulesView state={state} categorized={categorized} update={update} onShowTransactions={showTransactions} />}
        {tab === 'import' && <ImportView state={state} update={update} onDone={() => setTab('dashboard')} onShowTransactions={showTransactions} />}
        {tab === 'retirement' && <RetirementView expenses={expenses} />}
        {tab === 'settings' && <SettingsView state={state} categorized={categorized} update={update} replaceState={setState} />}
      </main>
    </div>
  );
}
