import { Input } from './Findable';
import { useMemo, useState } from 'react';
import type { Transaction } from '../types';
import { previewRule, type NewRule } from '../lib/applyRule';
import { normalizePattern } from '../lib/categorize';
import { suggestPattern } from '../lib/suggest';

interface Props {
  /** The transaction just labeled by hand. */
  tx: Transaction;
  categoryId: string;
  categoryName: string;
  transactions: Transaction[];
  onApply: (rule: NewRule) => void;
  onClose: () => void;
}

/**
 * Shown after picking a category for one transaction: keep it to that transaction,
 * or turn it into a rule for everything with similar text. Pinned to the bottom of
 * the window because the transaction may have just left the (filtered) list.
 */
export function ExtendLabel({ tx, categoryId, categoryName, transactions, onApply, onClose }: Props) {
  const full = normalizePattern(tx.description.trim());
  const [pattern, setPattern] = useState(() => suggestPattern(tx.description));
  const [relabel, setRelabel] = useState(false);
  const { matches, conflicts } = useMemo(() => previewRule(transactions, { pattern, categoryId }), [transactions, pattern, categoryId]);

  const count = matches.length - (relabel ? 0 : conflicts.length);
  const coversTx = matches.some((t) => t.id === tx.id);
  const apply = () => coversTx && onApply({ pattern, categoryId, relabel });

  return (
    <div
      className="extend-label card"
      role="region"
      aria-label="Apply this category to similar transactions"
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose();
      }}
    >
      <div className="extend-text" role="status">
        “{tx.description}” is now <strong>{categoryName}</strong>. Do the same for every transaction containing
      </div>
      <div className="extend-row">
        <Input
          value={pattern}
          aria-label="Text to match"
          onChange={(e) => setPattern(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') apply();
          }}
        />
        {normalizePattern(pattern.trim()) !== full && (
          <button className="link-btn" onClick={() => setPattern(full)}>
            Use full description
          </button>
        )}
      </div>
      {conflicts.length > 0 && (
        <label className="inline-check">
          <Input type="checkbox" checked={relabel} onChange={(e) => setRelabel(e.target.checked)} />
          also change {conflicts.length} set to another category by hand
        </label>
      )}
      <div className="extend-row">
        <button className="secondary" onClick={onClose}>
          Just this one
        </button>
        <button className="primary" disabled={!coversTx} onClick={apply} title="Creates a rule, which also covers future imports">
          {count > 1 ? `All ${count} matching` : 'This and future matches'}
        </button>
        {!coversTx && <span className="small muted">The text must appear in this transaction’s description.</span>}
      </div>
    </div>
  );
}
