import { Select, Input } from './Findable';
import { useMemo, useRef, useState } from 'react';
import type { AppState, Transaction } from '../types';
import type { Updater } from '../App';
import type { Categorized } from '../lib/categorize';
import { normalizePattern } from '../lib/categorize';
import { applyRule, type NewRule } from '../lib/applyRule';
import { UNCAT_EXPENSE, UNCAT_INCOME } from '../lib/defaults';
import { fmtMoneyExact, inRange } from '../lib/format';
import { CategorySelect, categoryCreator } from './CategorySelect';
import { ExtendLabel } from './ExtendLabel';
import { descendantIds } from '../lib/hierarchy';
import { usePersistentState } from '../lib/persist';
import { matchesSearch } from '../lib/search';

export interface TxFilter {
  search: string;
  /** '' = all, '__uncat' = uncategorized income + expense, or a category id */
  categoryId: string;
  accountId: string;
  from?: string;
  to?: string;
  /** Only transactions added by this import. */
  importId?: string;
  /** Show matched transfer pairs (hidden by default). */
  showMatched?: boolean;
}

export const UNCAT_FILTER = '__uncat';

interface Props {
  state: AppState;
  categorized: Map<string, Categorized>;
  /** Ids of matched transfer pairs (equal and opposite amounts up to 4 days apart). */
  matchedTransfers: Set<string>;
  update: Updater;
  filter: TxFilter;
  setFilter: (f: TxFilter) => void;
}

const PAGE = 300;

type SortKey = 'date' | 'amount';
type SortDir = 'asc' | 'desc';
const isSort = (v: unknown): v is { key: SortKey; dir: SortDir } =>
  !!v &&
  typeof v === 'object' &&
  ['date', 'amount'].includes((v as { key: string }).key) &&
  ['asc', 'desc'].includes((v as { dir: string }).dir);

export function TransactionsView({ state, categorized, matchedTransfers, update, filter, setFilter }: Props) {
  const [limit, setLimit] = useState(PAGE);
  const [ruleCategory, setRuleCategory] = useState('');
  const [clearOverrides, setClearOverrides] = useState(true);
  const [flash, setFlash] = useState<string | null>(null);
  const [sort, setSort] = usePersistentState<{ key: SortKey; dir: SortDir }>('tx-sort', { key: 'date', dir: 'desc' }, isSort);
  /** The transaction last labeled by hand, while offering to extend its label to similar ones. */
  const [extendId, setExtendId] = useState<string | null>(null);

  const accounts = useMemo(() => new Map(state.accounts.map((a) => [a.id, a])), [state.accounts]);
  const categories = useMemo(() => new Map(state.categories.map((c) => [c.id, c])), [state.categories]);
  const rules = useMemo(() => new Map(state.rules.map((r) => [r.id, r])), [state.rules]);

  const needle = filter.search.trim().toLowerCase();
  const range = { from: filter.from ?? '', to: filter.to ?? '' };

  // Search matches any field (date, description, note, account, category, amount), ignoring the category filter.
  const searchMatches = useMemo(
    () =>
      state.transactions.filter((t) => {
        if (filter.accountId && t.accountId !== filter.accountId) return false;
        if (!needle) return true;
        const cat = categorized.get(t.id)?.categoryId;
        return matchesSearch(t, needle, accounts.get(t.accountId)?.name, cat ? categories.get(cat)?.name : undefined);
      }),
    [state.transactions, needle, filter.accountId, categorized, accounts, categories],
  );


  // Filtering by a parent category includes everything nested under it.
  const filterIds = useMemo(
    () => (filter.categoryId && filter.categoryId !== UNCAT_FILTER ? descendantIds(state.categories, filter.categoryId) : null),
    [state.categories, filter.categoryId],
  );

  const rows = useMemo(() => {
    const out = searchMatches.filter((t) => {
      if (!inRange(t.date, range)) return false;
      if (!filter.showMatched && matchedTransfers.has(t.id)) return false;
      if (filter.importId && t.importId !== filter.importId) return false;
      if (!filter.categoryId) return true;
      const c = categorized.get(t.id)?.categoryId;
      if (filter.categoryId === UNCAT_FILTER) return c === UNCAT_EXPENSE || c === UNCAT_INCOME;
      return !!c && !!filterIds?.has(c);
    });
    const byDate = (a: Transaction, b: Transaction) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0);
    const sign = sort.dir === 'asc' ? 1 : -1;
    // Amount sorts by signed value; ties fall back to newest first.
    out.sort(sort.key === 'date' ? (a, b) => sign * byDate(a, b) : (a, b) => sign * (a.amount - b.amount) || -byDate(a, b));
    return out;
  }, [searchMatches, categorized, matchedTransfers, filter.showMatched, filter.categoryId, filterIds, filter.importId, range.from, range.to, sort]);

  /** Clicking the active column flips its direction; a new column starts descending (newest / largest first). */
  const toggleSort = (key: SortKey) => {
    setSort((s) => (s.key === key ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: 'desc' }));
    setLimit(PAGE);
  };
  const sortHeader = (key: SortKey, label: string, className?: string) => {
    const active = sort.key === key;
    return (
      <th className={className} aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
        <button className={`sort-btn${active ? ' active' : ''}`} onClick={() => toggleSort(key)} title={`Sort by ${label.toLowerCase()}`}>
          {label}
          <span className="sort-arrow" aria-hidden="true">
            {active ? (sort.dir === 'asc' ? '▲' : '▼') : '↕'}
          </span>
        </button>
      </th>
    );
  };

  // A rule is a plain substring match over every transaction, whatever account is filtered.
  const ruleMatches = useMemo(
    () => (needle ? state.transactions.filter((t) => t.description.toLowerCase().includes(needle)) : []),
    [state.transactions, needle],
  );
  const overriddenMatches = ruleMatches.filter((t) => t.override).length;
  const total = rows.reduce((a, t) => a + t.amount, 0);

  /** Set (or with undefined, clear) the hand-picked category of one transaction. */
  const setOverride = (tx: Transaction, categoryId: string | undefined) => {
    setExtendId(categoryId ? tx.id : null);
    update((s) => ({
      ...s,
      transactions: s.transactions.map((t) => {
        if (t.id !== tx.id) return t;
        if (categoryId) return { ...t, override: categoryId };
        const { override: _removed, ...rest } = t;
        return rest;
      }),
    }));
  };

  /** Set (or with an empty string, clear) the note on one transaction. */
  const setNote = (tx: Transaction, note: string) =>
    update((s) => ({
      ...s,
      transactions: s.transactions.map((t) => {
        if (t.id !== tx.id) return t;
        const trimmed = note.trim();
        if (trimmed) return { ...t, note: trimmed };
        const { note: _removed, ...rest } = t;
        return rest;
      }),
    }));

  // Looked up fresh so the offer disappears if the label or transaction does.
  const extendTx = extendId ? state.transactions.find((t) => t.id === extendId && t.override) : undefined;

  const addRule = (rule: NewRule) => {
    update((s) => applyRule(s, rule));
    setExtendId(null);
    setFlash(`Rule added: “${normalizePattern(rule.pattern.trim())}” → ${categories.get(rule.categoryId)?.name}. It takes priority over existing rules.`);
    setTimeout(() => setFlash(null), 5000);
  };

  const createRule = () => {
    if (!needle || !ruleCategory) return;
    addRule({ pattern: needle, categoryId: ruleCategory, relabel: clearOverrides });
    // Clear the search so the list shows what's left (e.g. the remaining uncategorized transactions).
    setFilter({ ...filter, search: '' });
    setRuleCategory('');
  };

  return (
    <div className="transactions">
      <div className="filters">
        <label className="field grow">
          <span>Search</span>
          <Input
            type="search"
            placeholder="description, note, date, amount…"
            value={filter.search}
            onChange={(e) => {
              setFilter({ ...filter, search: e.target.value });
              setLimit(PAGE);
            }}
            autoFocus
          />
        </label>
        <label className="field">
          <span>Category</span>
          <CategorySelect
            categories={state.categories}
            value={filter.categoryId}
            onChange={(v) => setFilter({ ...filter, categoryId: v })}
            extra={[
              { value: '', label: 'All categories' },
              { value: UNCAT_FILTER, label: 'Uncategorized (all)' },
            ]}
          />
        </label>
        <label className="field">
          <span>Account</span>
          <Select value={filter.accountId} onChange={(e) => setFilter({ ...filter, accountId: e.target.value })}>
            <option value="">All accounts</option>
            {state.accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </Select>
        </label>
        <label className="field checkbox-field" title="Two transactions up to 4 days apart with equal and opposite amounts, e.g. a card payment and its receipt">
          <span>Matched transfers</span>
          <span className="checkbox-row">
            <Input
              type="checkbox"
              checked={!!filter.showMatched}
              onChange={(e) => setFilter({ ...filter, showMatched: e.target.checked })}
            />
            Show ({matchedTransfers.size})
          </span>
        </label>
        {filter.importId && (
          <div className="field">
            <span>Import</span>
            <button className="chip-btn" onClick={() => setFilter({ ...filter, importId: undefined })} title="Show all imports">
              {state.imports.find((r) => r.id === filter.importId)?.fileName ?? 'Selected import'} ✕
            </button>
          </div>
        )}
        {(filter.from || filter.to) && (
          <div className="field">
            <span>Dates</span>
            <button className="chip-btn" onClick={() => setFilter({ ...filter, from: '', to: '' })} title="Clear date filter">
              {filter.from || '…'} → {filter.to || '…'} ✕
            </button>
          </div>
        )}
      </div>

      {needle && ruleMatches.length > 0 && (
        <div className="retag card">
          <div className="retag-text">
            <strong>{ruleMatches.length}</strong> transaction{ruleMatches.length === 1 ? '' : 's'} with “{needle}” in the description
            {filter.accountId ? ' (in any account)' : ''}. Tag them all as
          </div>
          <CategorySelect
            categories={state.categories}
            value={ruleCategory}
            onChange={setRuleCategory}
            extra={[{ value: '', label: 'Choose category…' }]}
            onCreate={categoryCreator(state.categories, update)}
          />
          <button className="primary" disabled={!ruleCategory || !ruleMatches.length} onClick={createRule}>
            Create rule
          </button>
          {overriddenMatches > 0 && (
            <label className="inline-check">
              <Input type="checkbox" checked={clearOverrides} onChange={(e) => setClearOverrides(e.target.checked)} />
              also clear {overriddenMatches} category{overriddenMatches === 1 ? '' : ' choices'} set by hand
            </label>
          )}
          <div className="small muted retag-hint">Edit the search text above to widen or narrow the match.</div>
        </div>
      )}

      <div className="table-meta">
        {rows.length} transactions · net {fmtMoneyExact(total)}
      </div>
      <div className="table-scroll">
        <table className="table tx-table">
          <thead>
            <tr>
              {sortHeader('date', 'Date')}
              <th>Description</th>
              <th>Account</th>
              {sortHeader('amount', 'Amount', 'num')}
              <th>Category</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={5} className="muted empty-row">
                  {filter.categoryId === UNCAT_FILTER && !needle
                    ? 'Nothing is uncategorized here: every transaction matches a rule.'
                    : 'No transactions match these filters.'}
                </td>
              </tr>
            )}
            {rows.slice(0, limit).map((t) => {
              const c = categorized.get(t.id);
              const rule = c?.ruleId ? rules.get(c.ruleId) : undefined;
              return (
                <tr key={t.id}>
                  <td className="nowrap">{t.date}</td>
                  <td className="desc">
                    {t.description}
                    <a
                      className="search-link"
                      href={`https://www.google.com/search?q=${encodeURIComponent(t.description)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      title="Search Google for this transaction (opens a new tab)"
                      aria-label={`Search Google for ${t.description}`}
                    >
                      <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">
                        <circle cx="6.5" cy="6.5" r="4.5" />
                        <path d="M10 10l4 4" />
                      </svg>
                    </a>
                    {matchedTransfers.has(t.id) && (
                      <span className="tag matched-tag" title="Paired with an equal and opposite transaction up to 4 days apart; excluded from totals">
                        matched transfer
                      </span>
                    )}
                    <NoteEditor note={t.note} onSave={(n) => setNote(t, n)} label={t.description} />
                  </td>
                  <td className="nowrap muted">{accounts.get(t.accountId)?.name ?? '—'}</td>
                  <td className={`num nowrap ${t.amount >= 0 ? 'pos' : ''}`}>{fmtMoneyExact(t.amount)}</td>
                  <td>
                    <div className="cat-cell">
                      <CategorySelect
                        categories={state.categories}
                        value={c?.categoryId ?? ''}
                        onChange={(v) => setOverride(t, v)}
                        onCreate={categoryCreator(state.categories, update)}
                        ariaLabel={`Category for ${t.description}`}
                        className={c?.source === 'default' ? 'uncat' : undefined}
                      />
                      {c?.source === 'override' ? (
                        <span className="tag manual">
                          <button title="Category set by hand. Click to apply it to similar transactions too." onClick={() => setExtendId(t.id)}>
                            manual
                          </button>
                          <button
                            title="Hand it back to the rules"
                            aria-label={`Clear the category set by hand on ${t.description}`}
                            onClick={() => setOverride(t, undefined)}
                          >
                            ✕
                          </button>
                        </span>
                      ) : rule ? (
                        <button
                          className="tag rule-tag"
                          title={`Matched rule “${rule.pattern}”. Click to search for its text.`}
                          onClick={() => {
                            setFilter({ ...filter, search: rule.pattern });
                            setLimit(PAGE);
                          }}
                        >
                          “{rule.pattern}”
                        </button>
                      ) : (
                        <span className="tag none">no rule</span>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {rows.length > limit && (
        <button className="secondary more" onClick={() => setLimit(limit + PAGE)}>
          Show more ({rows.length - limit} remaining)
        </button>
      )}
      {extendTx?.override ? (
        <ExtendLabel
          key={extendTx.id}
          tx={extendTx}
          categoryId={extendTx.override}
          categoryName={categories.get(extendTx.override)?.name ?? 'this category'}
          transactions={state.transactions}
          onApply={addRule}
          onClose={() => setExtendId(null)}
        />
      ) : (
        flash && (
          <div className="banner success toast" role="status">
            {flash}
          </div>
        )
      )}
    </div>
  );
}

/** A transaction's note: shown under the description, click to edit; "+ note" appears on row hover when empty. */
function NoteEditor({ note, onSave, label }: { note?: string; onSave: (note: string) => void; label: string }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const cancelled = useRef(false);

  if (editing) {
    const commit = () => {
      setEditing(false);
      if (cancelled.current) return;
      if (draft.trim() !== (note ?? '')) onSave(draft);
    };
    return (
      <textarea
        className="note-input"
        value={draft}
        rows={Math.min(5, Math.max(1, draft.split('\n').length))}
        placeholder="Add a note…"
        aria-label={`Note for ${label}`}
        autoFocus
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            e.currentTarget.blur();
          } else if (e.key === 'Escape') {
            cancelled.current = true;
            e.currentTarget.blur();
          }
        }}
      />
    );
  }
  const start = () => {
    cancelled.current = false;
    setDraft(note ?? '');
    setEditing(true);
  };
  return note ? (
    <button className="note-text" onClick={start} title="Edit note (clear the text to remove it)">
      {note}
    </button>
  ) : (
    <button className="note-add" onClick={start} aria-label={`Add a note to ${label}`}>
      + note
    </button>
  );
}
