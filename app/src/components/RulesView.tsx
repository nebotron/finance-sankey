import { useEffect, useMemo, useRef, useState } from 'react';
import type { AppState, Rule, RuleDirection } from '../types';
import type { RuleDraft, Updater } from '../App';
import type { Categorized } from '../lib/categorize';
import { ruleMatches } from '../lib/categorize';
import { defaultRules, uid } from '../lib/defaults';
import { CategorySelect } from './CategorySelect';
import type { TxFilter } from './TransactionsView';

interface Props {
  state: AppState;
  categorized: Map<string, Categorized>;
  update: Updater;
  onShowTransactions: (f: Partial<TxFilter>) => void;
  /** A pre-filled, not-yet-saved rule (e.g. from a transaction's "no rule · add"). */
  draft: RuleDraft | null;
  setDraft: (d: RuleDraft | null) => void;
  /** Close the draft and return to where it was started. */
  onFinishDraft: () => void;
}

export function RulesView({ state, categorized, update, onShowTransactions, draft, setDraft, onFinishDraft }: Props) {
  const [query, setQuery] = useState('');
  const accounts = useMemo(() => new Map(state.accounts.map((a) => [a.id, a])), [state.accounts]);

  // "Applied" = transactions where this rule is the winning (first) match.
  const applied = useMemo(() => {
    const m = new Map<string, number>();
    for (const c of categorized.values()) if (c.ruleId) m.set(c.ruleId, (m.get(c.ruleId) ?? 0) + 1);
    return m;
  }, [categorized]);
  // "Matches" = every transaction the rule would match, ignoring earlier rules.
  const matches = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of state.rules) {
      let n = 0;
      for (const t of state.transactions) if (ruleMatches(r, t, accounts.get(t.accountId))) n++;
      m.set(r.id, n);
    }
    return m;
  }, [state.rules, state.transactions, accounts]);

  const draftRef = useRef<HTMLDivElement>(null);
  const draftMatches = useMemo(() => {
    if (!draft || !draft.pattern.trim()) return 0;
    const r = { ...draft, id: '' };
    return state.transactions.filter((t) => ruleMatches(r, t, accounts.get(t.accountId))).length;
  }, [draft, state.transactions, accounts]);
  const hasDraft = !!draft;
  useEffect(() => {
    if (!hasDraft) return;
    draftRef.current?.querySelector<HTMLSelectElement>('select')?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onFinishDraft();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [hasDraft, onFinishDraft]);
  const saveDraft = () => {
    if (!draft || !draft.pattern.trim() || !draft.categoryId) return;
    const { sample: _sample, ...rule } = draft;
    update((s) => ({ ...s, rules: [{ ...rule, id: uid('rule'), pattern: rule.pattern.trim() }, ...s.rules] }));
    onFinishDraft();
  };

  const setRule = (id: string, patch: Partial<Rule>) =>
    update((s) => ({ ...s, rules: s.rules.map((r) => (r.id === id ? { ...r, ...patch } : r)) }));
  const move = (idx: number, delta: number) =>
    update((s) => {
      const rules = [...s.rules];
      const j = idx + delta;
      if (j < 0 || j >= rules.length) return s;
      [rules[idx], rules[j]] = [rules[j], rules[idx]];
      return { ...s, rules };
    });
  const remove = (id: string) => update((s) => ({ ...s, rules: s.rules.filter((r) => r.id !== id) }));
  const add = () =>
    update((s) => ({
      ...s,
      rules: [{ id: uid('rule'), pattern: query.trim(), categoryId: s.categories[0]?.id ?? '', scope: 'any', direction: 'any' }, ...s.rules],
    }));

  const q = query.trim().toLowerCase();
  const catNames = new Map(state.categories.map((c) => [c.id, c.name.toLowerCase()]));
  const visible = state.rules
    .map((r, idx) => ({ r, idx }))
    .filter(({ r }) => !q || r.pattern.toLowerCase().includes(q) || catNames.get(r.categoryId)?.includes(q));

  return (
    <div className="rules">
      {draft && (
        <section className="card draft-rule" ref={draftRef} aria-label="New rule">
          <div className="card-head">
            <h2>New rule</h2>
            <button className="link-btn" onClick={onFinishDraft}>
              ← Back to transactions
            </button>
          </div>
          {draft.sample && (
            <p className="muted small">
              From “{draft.sample}”. Edit the text to widen or narrow the match. New rules go to the top, so they take priority.
            </p>
          )}
          <div className="filters">
            <label className="field grow">
              <span>Description contains</span>
              <input value={draft.pattern} placeholder="text to match" onChange={(e) => setDraft({ ...draft, pattern: e.target.value })} />
            </label>
            <label className="field">
              <span>Category</span>
              <CategorySelect
                categories={state.categories}
                value={draft.categoryId}
                onChange={(v) => setDraft({ ...draft, categoryId: v })}
                extra={[{ value: '', label: 'Choose category…' }]}
              />
            </label>
            <label className="field">
              <span>Accounts</span>
              <select value={draft.scope} onChange={(e) => setDraft({ ...draft, scope: e.target.value })}>
                <option value="any">Any account</option>
                <optgroup label="Account type">
                  <option value="credit">Credit cards</option>
                  <option value="bank">Bank accounts</option>
                  <option value="investment">Investment accounts</option>
                </optgroup>
                {state.accounts.length > 0 && (
                  <optgroup label="Specific account">
                    {state.accounts.map((acc) => (
                      <option key={acc.id} value={`acct:${acc.id}`}>
                        {acc.name}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
            </label>
            <label className="field">
              <span>Direction</span>
              <select value={draft.direction} onChange={(e) => setDraft({ ...draft, direction: e.target.value as RuleDirection })}>
                <option value="any">In or out</option>
                <option value="out">Money out</option>
                <option value="in">Money in</option>
              </select>
            </label>
            <button className="primary" disabled={!draft.pattern.trim() || !draft.categoryId} onClick={saveDraft}>
              Add rule
            </button>
            <button className="secondary" onClick={onFinishDraft}>
              Cancel
            </button>
          </div>
          <div className="small muted draft-meta">
            Matches {draftMatches} transaction{draftMatches === 1 ? '' : 's'}.
          </div>
        </section>
      )}
      <section className="card">
        <h2>Tagging rules</h2>
        <p className="muted">
          Each rule tags transactions whose description <em>contains</em> the text (case-insensitive). Rules are checked top to bottom and
          the <strong>first match wins</strong>, so put specific patterns (“uber eats”) above general ones (“uber”). Every transaction's category
          comes from these rules; anything unmatched is “Uncategorized” or “Other income”. The quickest way to add a rule is from the
          Transactions tab: search for text, or click “add rule” on a transaction.
        </p>
        <div className="filters">
          <label className="field grow">
            <span>Filter rules</span>
            <input type="search" placeholder="pattern or category" value={query} onChange={(e) => setQuery(e.target.value)} />
          </label>
          <button className="primary" onClick={add}>
            + Add rule{query.trim() ? ` “${query.trim()}”` : ''}
          </button>
          <button
            className="secondary"
            onClick={() => {
              if (confirm('Replace all your rules with the built-in defaults? Your custom rules will be lost.')) {
                update((s) => ({ ...s, rules: defaultRules() }));
              }
            }}
          >
            Reset to defaults
          </button>
        </div>
        <div className="table-scroll">
          <table className="table rules-table">
            <thead>
              <tr>
                <th>#</th>
                <th>Description contains</th>
                <th>Category</th>
                <th>Accounts</th>
                <th>Direction</th>
                <th className="num" title="Transactions this rule decides (first match) / all transactions it matches">
                  Applied / matches
                </th>
                <th />
              </tr>
            </thead>
            <tbody>
              {visible.map(({ r, idx }) => {
                const a = applied.get(r.id) ?? 0;
                const m = matches.get(r.id) ?? 0;
                return (
                  <tr key={r.id} className={!r.pattern.trim() ? 'warn-row' : ''}>
                    <td className="muted">{idx + 1}</td>
                    <td>
                      <input
                        className="pattern"
                        value={r.pattern}
                        placeholder="text to match"
                        onChange={(e) => setRule(r.id, { pattern: e.target.value })}
                        aria-label="Pattern"
                      />
                    </td>
                    <td>
                      <CategorySelect categories={state.categories} value={r.categoryId} onChange={(v) => setRule(r.id, { categoryId: v })} ariaLabel="Category" />
                    </td>
                    <td>
                      <select value={r.scope} onChange={(e) => setRule(r.id, { scope: e.target.value })} aria-label="Account scope">
                        <option value="any">Any account</option>
                        <optgroup label="Account type">
                          <option value="credit">Credit cards</option>
                          <option value="bank">Bank accounts</option>
                          <option value="investment">Investment accounts</option>
                        </optgroup>
                        {state.accounts.length > 0 && (
                          <optgroup label="Specific account">
                            {state.accounts.map((acc) => (
                              <option key={acc.id} value={`acct:${acc.id}`}>
                                {acc.name}
                              </option>
                            ))}
                          </optgroup>
                        )}
                      </select>
                    </td>
                    <td>
                      <select value={r.direction} onChange={(e) => setRule(r.id, { direction: e.target.value as RuleDirection })} aria-label="Direction">
                        <option value="any">In or out</option>
                        <option value="out">Money out</option>
                        <option value="in">Money in</option>
                      </select>
                    </td>
                    <td className="num">
                      <button
                        className="link-btn"
                        disabled={!m}
                        onClick={() => onShowTransactions({ search: r.pattern })}
                        title={m > a ? `${m - a} matching transactions are decided by an earlier rule` : 'Show matching transactions'}
                      >
                        {a} / {m}
                      </button>
                    </td>
                    <td className="nowrap actions">
                      <button className="icon-btn" onClick={() => move(idx, -1)} disabled={idx === 0} aria-label="Move up" title="Move up">
                        ↑
                      </button>
                      <button
                        className="icon-btn"
                        onClick={() => move(idx, 1)}
                        disabled={idx === state.rules.length - 1}
                        aria-label="Move down"
                        title="Move down"
                      >
                        ↓
                      </button>
                      <button className="icon-btn danger" onClick={() => remove(r.id)} aria-label="Delete rule" title="Delete">
                        ✕
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
