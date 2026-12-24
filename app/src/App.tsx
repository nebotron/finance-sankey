import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AppState } from './types';
import { loadState, requestPersistence, saveState } from './lib/storage';
import { categorizeAll } from './lib/categorize';
import { averageMonthlyExpenses } from './lib/flows';
import { findMatchedTransfers } from './lib/transfers';
import { isPayStatementRow } from './lib/payStatement';
import { Dashboard } from './components/Dashboard';
import { ImportView } from './components/ImportView';
import { TransactionsView, UNCAT_FILTER, type TxFilter } from './components/TransactionsView';
import { usePersistentState } from './lib/persist';
import { RulesView } from './components/RulesView';
import { SettingsView } from './components/SettingsView';
import { RestorePreview } from './components/BackupPanel';
import { dataFromHash, openDataLink } from './lib/openable';
import type { ParsedBackup } from './lib/backup';
import { RetirementView } from './components/RetirementView';

export type Tab = 'dashboard' | 'transactions' | 'rules' | 'import' | 'retirement' | 'settings';
export type Updater = (fn: (s: AppState) => AppState) => void;

/** `short` and `icon` are used by the bottom tab bar on phones. Icons are 24×24 stroke paths. */
const TABS: { id: Tab; label: string; short?: string; icon: string }[] = [
  { id: 'dashboard', label: 'Overview', icon: 'M4 5v14M20 4v7M20 15v5M4 7c8 0 8 0 16 0M4 16c8 0 8 1.5 16 1.5' },
  { id: 'transactions', label: 'Transactions', icon: 'M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01' },
  { id: 'rules', label: 'Rules', icon: 'M4 4h8l8 8-8 8-8-8zM8.5 8.5h.01' },
  { id: 'import', label: 'Import', icon: 'M12 4v11M7 10l5 5 5-5M4 20h16' },
  { id: 'retirement', label: 'Retirement', icon: 'M4 4v16h16M7 15l4-5 3 3 5-7' },
  { id: 'settings', label: 'Categories', icon: 'M3 6h6l2 3h10v10H3z' },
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
    optStr(f.importId) &&
    (f.showMatched === undefined || typeof f.showMatched === 'boolean')
  );
}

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
  return e && typeof e === 'object' && TABS.some((t) => t.id === e.tab) && isTxFilter(e.txFilter) ? (e as HistoryEntry) : null;
}

function writeEntry(entry: HistoryEntry, mode: 'push' | 'replace') {
  const url = `#${entry.tab}`;
  if (mode === 'push') history.pushState(entry, '', url);
  else history.replaceState(entry, '', url);
}

function initialTab(): Tab {
  return readEntry()?.tab ?? tabFromHash();
}

/** Takes the data out of an opened data link, and out of the address bar so it isn't bookmarked or shared by accident. */
function takeLinkData(): string | null {
  const data = dataFromHash(window.location.hash);
  if (data !== null) history.replaceState(null, '', '#dashboard');
  return data;
}

// Read once, before the app rewrites the URL for the current tab.
const initialLinkData = takeLinkData();

export default function App() {
  const [state, setState] = useState<AppState | null>(null);
  const [tab, setTabState] = useState<Tab>(initialTab);
  const [txFilter, setTxFilterState] = usePersistentState<TxFilter>('tx-filter', EMPTY_FILTER, isTxFilter);
  const tabRef = useRef(tab);
  tabRef.current = tab;
  const txFilterRef = useRef(txFilter);
  txFilterRef.current = txFilter;
  const stateRef = useRef(state);
  stateRef.current = state;
  /** Packed data from an opened link, waiting for saved data to load. */
  const [linkData, setLinkData] = useState(initialLinkData);
  const [linkBackup, setLinkBackup] = useState<{ id: number; backup: ParsedBackup } | null>(null);
  const [linkMsg, setLinkMsg] = useState<{ text: string; error?: boolean } | null>(null);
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
          tabRef.current = 'import';
          writeEntry({ tab: 'import', txFilter: txFilterRef.current }, 'replace');
        }
      })
      .catch((e) => {
        // Never fall back to empty data here: saving it would overwrite what's stored.
        setLoadError(String(e?.message ?? e));
      });
    requestPersistence();
  }, []);

  const showOverview = () => {
    setTabState('dashboard');
    tabRef.current = 'dashboard';
    writeEntry({ tab: 'dashboard', txFilter: txFilterRef.current }, 'replace');
  };

  // An opened data link loads by itself into an unused browser; if there is other data here, ask first.
  useEffect(() => {
    if (!state || linkData === null) return;
    setLinkData(null);
    setLinkBackup(null);
    setLinkMsg(null);
    openDataLink(linkData, () => stateRef.current!)
      .then((opened) => {
        if (opened.kind === 'ask') {
          setLinkBackup({ id: Date.now(), backup: opened.backup });
          return;
        }
        if (opened.kind === 'load') {
          setState(opened.state);
          const n = opened.state.transactions.length;
          const what = n ? `${n.toLocaleString()} transaction${n === 1 ? '' : 's'}` : 'rules and categories';
          setLinkMsg({ text: `Loaded ${what} from your export, now saved in this browser.` });
        }
        if ((opened.kind === 'load' ? opened.state : stateRef.current!).transactions.length) showOverview();
      })
      .catch((e) => setLinkMsg({ text: `Couldn't load the data from this link: ${(e as Error).message}`, error: true }));
  }, [state, linkData]);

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

  // On load, a history entry from earlier in this tab (e.g. after a reload) wins over the
  // saved filter; otherwise record the current view on the entry the page was opened on.
  useEffect(() => {
    const entry = readEntry();
    if (entry) setTxFilterState(entry.txFilter);
    else writeEntry({ tab: tabRef.current, txFilter: txFilterRef.current }, 'replace');
  }, []);

  // Back/Forward (and hand-edited #hashes) restore the tab and transaction filter.
  useEffect(() => {
    const onPop = () => {
      // A data link opened in a tab already on this site only changes the hash, without a reload.
      const data = takeLinkData();
      if (data !== null) setLinkData(data);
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
  const navigate = useCallback(
    (t: Tab, f: TxFilter = txFilterRef.current) => {
      if (t === tabRef.current && f === txFilterRef.current) return;
      setTabState(t);
      setTxFilterState(f);
      tabRef.current = t;
      txFilterRef.current = f;
      writeEntry({ tab: t, txFilter: f }, 'push');
      window.scrollTo(0, 0);
    },
    [setTxFilterState],
  );

  const setTab = useCallback((t: Tab) => navigate(t), [navigate]);

  /** Filter edits inside the Transactions tab update the current entry instead of adding one per keystroke. */
  const setTxFilter = useCallback(
    (f: TxFilter) => {
      setTxFilterState(f);
      txFilterRef.current = f;
      writeEntry({ tab: tabRef.current, txFilter: f }, 'replace');
    },
    [setTxFilterState],
  );

  const update: Updater = useCallback((fn) => setState((s) => (s ? fn(s) : s)), []);

  const validCategories = useMemo(() => new Set(state?.categories.map((c) => c.id)), [state?.categories]);
  const categorized = useMemo(
    () => (state ? categorizeAll(state.transactions, state.rules, validCategories) : new Map()),
    [state?.transactions, state?.rules, validCategories],
  );

  // Pairs with equal and opposite amounts up to 4 days apart: left out of every total.
  const matchedTransfers = useMemo(() => findMatchedTransfers((state?.transactions ?? []).filter((t) => !isPayStatementRow(t))), [state?.transactions]);

  const expenses = useMemo(
    () =>
      state
        ? averageMonthlyExpenses(
            state.transactions.filter((t) => !matchedTransfers.has(t.id)),
            categorized,
            state.categories,
          )
        : null,
    [state?.transactions, state?.categories, categorized, matchedTransfers],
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
              <svg className="tab-icon" viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
                <path d={t.icon} />
              </svg>
              <span className={t.short ? 'tab-long' : undefined}>{t.label}</span>
              {t.short && <span className="tab-short">{t.short}</span>}
            </button>
          ))}
        </nav>
        <div className="privacy" title="Nothing is uploaded. Data is stored in this browser's IndexedDB.">
          🔒 Stored only in this browser
        </div>
      </header>
      {saveError && <div className="banner error">Couldn't save to browser storage: {saveError}</div>}
      <main className="content">
        {linkMsg && (
          <div className={linkMsg.error ? 'banner error' : 'banner success'} role="status">
            {linkMsg.text}{' '}
            <button className="link-btn" onClick={() => setLinkMsg(null)}>
              Dismiss
            </button>
          </div>
        )}
        {linkBackup && (
          <section className="card">
            <p>This browser already has Finance Sankey data. Choose what to do with the data you just opened.</p>
            <RestorePreview
              key={linkBackup.id}
              state={state}
              backup={linkBackup.backup}
              fileName="opened data"
              onApply={(next, text) => {
                setState(next);
                setLinkBackup(null);
                setLinkMsg({ text });
                showOverview();
              }}
              onCancel={() => setLinkBackup(null)}
            />
          </section>
        )}
        {tab === 'dashboard' && (
          <Dashboard state={state} categorized={categorized} matchedTransfers={matchedTransfers} onShowTransactions={showTransactions} onGoImport={() => setTab('import')} />
        )}
        {tab === 'transactions' && (
          <TransactionsView state={state} categorized={categorized} matchedTransfers={matchedTransfers} update={update} filter={txFilter} setFilter={setTxFilter} />
        )}
        {tab === 'rules' && <RulesView state={state} categorized={categorized} update={update} onShowTransactions={showTransactions} />}
        {tab === 'import' && <ImportView state={state} update={update} replaceState={setState} onDone={() => setTab('dashboard')} onShowTransactions={showTransactions} />}
        {tab === 'retirement' && <RetirementView expenses={expenses} />}
        {tab === 'settings' && <SettingsView state={state} categorized={categorized} update={update} />}
      </main>
    </div>
  );
}
