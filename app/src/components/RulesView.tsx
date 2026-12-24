import { Input } from './Findable';
import { useMemo } from 'react';
import type { AppState, Rule } from '../types';
import type { Updater } from '../App';
import type { Categorized } from '../lib/categorize';
import { normalizePattern, ruleMatches } from '../lib/categorize';
import { defaultRules, uid } from '../lib/defaults';
import { CategorySelect, categoryCreator } from './CategorySelect';
import type { TxFilter } from './TransactionsView';
import { usePersistentState } from '../lib/persist';

interface Props {
  state: AppState;
  categorized: Map<string, Categorized>;
  update: Updater;
  onShowTransactions: (f: Partial<TxFilter>) => void;
}

export function RulesView({ state, categorized, update, onShowTransactions }: Props) {
  const [query, setQuery] = usePersistentState('rules-search', '');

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
      for (const t of state.transactions) if (ruleMatches(r, t)) n++;
      m.set(r.id, n);
    }
    return m;
  }, [state.rules, state.transactions]);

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
      rules: [{ id: uid('rule'), pattern: normalizePattern(query.trim()), categoryId: s.categories[0]?.id ?? '' }, ...s.rules],
    }));

  const q = query.trim().toLowerCase();
  const catNames = new Map(state.categories.map((c) => [c.id, c.name.toLowerCase()]));
  const visible = state.rules
    .map((r, idx) => ({ r, idx }))
    .filter(({ r }) => !q || r.pattern.toLowerCase().includes(q) || catNames.get(r.categoryId)?.includes(q));

  return (
    <div className="rules">
      <section className="card">
        <h2>Tagging rules</h2>
        <p className="muted">
          Each rule tags transactions whose description <em>contains</em> the text (case-insensitive). Rules are checked top to bottom and
          the <strong>first match wins</strong>, so put specific patterns (“uber eats”) above general ones (“uber”). A category set by hand on a
          single transaction overrides all rules; anything else unmatched is “Uncategorized” or “Other income”. The quickest way to add a
          rule is from the Transactions tab: search for text, or click “add rule” on a transaction.
        </p>
        <div className="filters">
          <label className="field grow">
            <span>Filter rules</span>
            <Input type="search" placeholder="pattern or category" value={query} onChange={(e) => setQuery(e.target.value)} />
          </label>
          <button className="primary" onClick={add}>
            + Add rule{query.trim() ? ` “${normalizePattern(query.trim())}”` : ''}
          </button>
          <button
            className="secondary"
            onClick={() => {
              if (confirm('Replace all your rules with the built-in defaults? Your custom rules will be lost. Categories set by hand on transactions are kept.')) {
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
                    <td className="muted rule-idx">{idx + 1}</td>
                    <td className="rule-pattern">
                      <Input
                        className="pattern"
                        value={r.pattern}
                        placeholder="text to match"
                        onChange={(e) => setRule(r.id, { pattern: normalizePattern(e.target.value) })}
                        aria-label="Pattern"
                      />
                    </td>
                    <td className="rule-category">
                      <CategorySelect categories={state.categories} value={r.categoryId} onChange={(v) => setRule(r.id, { categoryId: v })}
                        ariaLabel="Category"
                        onCreate={categoryCreator(state.categories, update)}
                      />
                    </td>
                    <td className="num rule-count">
                      <button
                        className="link-btn"
                        disabled={!m}
                        onClick={() => onShowTransactions({ search: r.pattern })}
                        title={m > a ? `${m - a} matching transactions are decided by an earlier rule or a category set by hand` : 'Show matching transactions'}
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
