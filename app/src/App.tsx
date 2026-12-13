import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AppState } from './types';
import { loadState, requestPersistence, saveState } from './lib/storage';
import { categorizeAll } from './lib/categorize';
import { DEFAULT_DASHBOARD_FILTER, Dashboard, type DashboardFilter } from './components/Dashboard';
import { ImportView } from './components/ImportView';
import { TransactionsView, type TxFilter } from './components/TransactionsView';
import { RulesView } from './components/RulesView';
import { SettingsView } from './components/SettingsView';

export type Tab = 'dashboard' | 'transactions' | 'rules' | 'import' | 'settings';
export type Updater = (fn: (s: AppState) => AppState) => void;

const TABS: { id: Tab; label: string }[] = [
  { id: 'dashboard', label: 'Overview' },
  { id: 'transactions', label: 'Transactions' },
  { id: 'rules', label: 'Rules' },
  { id: 'import', label: 'Import' },
  { id: 'settings', label: 'Data & categories' },
];

const EMPTY_FILTER: TxFilter = { search: '', categoryId: '', accountId: '' };

/** What each browser history entry remembers, so Back and Forward restore the view. */
interface HistoryEntry {
  tab: Tab;
  txFilter: TxFilter;
}

function tabFromHash(): Tab {
  const h = window.location.hash.slice(1) as Tab;
  return TABS.some((t) => t.id === h) ? h : 'dashboard';
}

function readEntry(): HistoryEntry | null {
  const e = history.state as Partial<HistoryEntry> | null;
  return e && typeof e === 'object' && e.tab && TABS.some((t) => t.id === e.tab) && e.txFilter ? (e as HistoryEntry) : null;
}

function writeEntry(entry: HistoryEntry, mode: 'push' | 'replace') {
  const url = `#${entry.tab}`;
  if (mode === 'push') history.pushState(entry, '', url);
  else history.replaceState(entry, '', url);
}

function initialTab(): Tab {
  return readEntry()?.tab ?? tabFromHash();
}

export default function App() {
  const [state, setState] = useState<AppState | null>(null);
  const [tab, setTabState] = useState<Tab>(initialTab);
  const [txFilter, setTxFilterState] = useState<TxFilter>(() => readEntry()?.txFilter ?? EMPTY_FILTER);
  const [dashboardFilter, setDashboardFilter] = useState<DashboardFilter>(DEFAULT_DASHBOARD_FILTER);
  const tabRef = useRef(tab);
  tabRef.current = tab;
  const txFilterRef = useRef(txFilter);
  txFilterRef.current = txFilter;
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
        if (!s.transactions.length && tabRef.current === 'dashboard') {
          // Redirect without adding a history entry, so Back doesn't land on an empty overview.
          setTabState('import');
          writeEntry({ tab: 'import', txFilter: txFilterRef.current }, 'replace');
        }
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

  // Give the entry the page was opened on a state object, so returning to it restores it.
  useEffect(() => {
    writeEntry({ tab: tabRef.current, txFilter: txFilterRef.current }, 'replace');
  }, []);

  // Back/Forward (and hand-edited #hashes) restore the tab and transaction filter.
  useEffect(() => {
    const onPop = () => {
      const entry = readEntry();
      if (entry) {
        setTabState(entry.tab);
        setTxFilterState(entry.txFilter);
      } else {
        // A new entry from editing the URL hash: adopt it and record the current filter on it.
        const t = tabFromHash();
        setTabState(t);
        writeEntry({ tab: t, txFilter: txFilterRef.current }, 'replace');
      }
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  /** Navigate: each change of tab or drill-down is its own history entry. */
  const navigate = useCallback((t: Tab, f: TxFilter = txFilterRef.current) => {
    if (t === tabRef.current && f === txFilterRef.current) return;
    setTabState(t);
    setTxFilterState(f);
    tabRef.current = t;
    txFilterRef.current = f;
    writeEntry({ tab: t, txFilter: f }, 'push');
    window.scrollTo(0, 0);
  }, []);

  const setTab = useCallback((t: Tab) => navigate(t), [navigate]);

  /** Filter edits inside the Transactions tab update the current entry instead of adding one per keystroke. */
  const setTxFilter = useCallback((f: TxFilter) => {
    setTxFilterState(f);
    txFilterRef.current = f;
    writeEntry({ tab: tabRef.current, txFilter: f }, 'replace');
  }, []);

  const update: Updater = useCallback((fn) => setState((s) => (s ? fn(s) : s)), []);

  const validCategories = useMemo(() => new Set(state?.categories.map((c) => c.id)), [state?.categories]);
  const categorized = useMemo(
    () => (state ? categorizeAll(state.transactions, state.rules, state.accounts, validCategories) : new Map()),
    [state?.transactions, state?.rules, state?.accounts, validCategories],
  );

  const showTransactions = useCallback(
    (f: Partial<TxFilter>) => navigate('transactions', { ...EMPTY_FILTER, ...f }),
    [navigate],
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
          <Dashboard state={state} categorized={categorized} onShowTransactions={showTransactions} onGoImport={() => setTab('import')}
            view={dashboardFilter}
            setView={setDashboardFilter}
          />
        )}
        {tab === 'transactions' && (
          <TransactionsView state={state} categorized={categorized} update={update} filter={txFilter} setFilter={setTxFilter} />
        )}
        {tab === 'rules' && <RulesView state={state} categorized={categorized} update={update} onShowTransactions={showTransactions} />}
        {tab === 'import' && <ImportView state={state} update={update} onDone={() => setTab('dashboard')} onShowTransactions={showTransactions} />}
        {tab === 'settings' && <SettingsView state={state} categorized={categorized} update={update} replaceState={setState} />}
      </main>
    </div>
  );
}
