import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AppState } from './types';
import { loadState, requestPersistence, saveState } from './lib/storage';
import { categorizeAll } from './lib/categorize';
import { Dashboard } from './components/Dashboard';
import { ImportView } from './components/ImportView';
import { TransactionsView, type TxFilter } from './components/TransactionsView';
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

function initialTab(): Tab {
  const h = window.location.hash.slice(1) as Tab;
  return TABS.some((t) => t.id === h) ? h : 'dashboard';
}

export default function App() {
  const [state, setState] = useState<AppState | null>(null);
  const [tab, setTabState] = useState<Tab>(initialTab);
  const [txFilter, setTxFilter] = useState<TxFilter>({ search: '', categoryId: '', accountId: '' });
  const [saveError, setSaveError] = useState<string | null>(null);
  const loaded = useRef(false);

  useEffect(() => {
    loadState().then((s) => {
      setState(s);
      loaded.current = true;
      if (!s.transactions.length) setTabState((t) => (t === 'dashboard' ? 'import' : t));
    });
    requestPersistence();
  }, []);

  // Persist (debounced) whenever state changes after the initial load.
  useEffect(() => {
    if (!state || !loaded.current) return;
    const t = setTimeout(() => {
      saveState(state)
        .then(() => setSaveError(null))
        .catch((e) => setSaveError(String(e?.message ?? e)));
    }, 250);
    return () => clearTimeout(t);
  }, [state]);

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

  const showTransactions = useCallback(
    (f: Partial<TxFilter>) => {
      setTxFilter({ search: '', categoryId: '', accountId: '', ...f });
      setTab('transactions');
    },
    [setTab],
  );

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
        {tab === 'import' && <ImportView state={state} update={update} onDone={() => setTab('dashboard')} />}
        {tab === 'retirement' && <RetirementView />}
        {tab === 'settings' && <SettingsView state={state} categorized={categorized} update={update} replaceState={setState} />}
      </main>
    </div>
  );
}
