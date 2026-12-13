import { useState } from 'react';
import type { Category, CategoryKind } from '../types';
<<<<<<< HEAD
import { categoryTree } from '../lib/hierarchy';
=======
import type { Updater } from '../App';
import { uid } from '../lib/defaults';
>>>>>>> origin/main

const KIND_LABEL: Record<CategoryKind, string> = { income: 'Income', expense: 'Expenses', transfer: 'Excluded (transfers)' };
const NEW_CATEGORY = '__new_category__';

interface Props {
  categories: Category[];
  value: string;
  onChange: (v: string) => void;
  extra?: { value: string; label: string }[];
  ariaLabel?: string;
  /** When given, the dropdown offers "+ New category…"; returns the id of the created (or existing) category. */
  onCreate?: (name: string, kind: CategoryKind) => string;
  className?: string;
}

<<<<<<< HEAD
export function CategorySelect({ categories, value, onChange, extra = [], ariaLabel }: Props) {
  const tree = categoryTree(categories);
=======
/** Builds an `onCreate` handler that adds a category to state, reusing one with the same name and type if it exists. */
export function categoryCreator(categories: Category[], update: Updater) {
  return (name: string, kind: CategoryKind): string => {
    const existing = categories.find((c) => c.kind === kind && c.name.trim().toLowerCase() === name.toLowerCase());
    if (existing) return existing.id;
    const id = uid('cat');
    update((s) => ({ ...s, categories: [...s.categories, { id, name, kind }] }));
    return id;
  };
}

export function CategorySelect({ categories, value, onChange, extra = [], ariaLabel, onCreate, className }: Props) {
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [kind, setKind] = useState<CategoryKind>('expense');

  if (creating && onCreate) {
    const submit = () => {
      const trimmed = name.trim();
      if (!trimmed) return;
      onChange(onCreate(trimmed, kind));
      setCreating(false);
      setName('');
    };
    const cancel = () => {
      setCreating(false);
      setName('');
    };
    return (
      <span className="new-category">
        <input
          value={name}
          placeholder="New category name"
          aria-label="New category name"
          autoFocus
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              submit();
            } else if (e.key === 'Escape') {
              e.preventDefault();
              cancel();
            }
          }}
        />
        <select value={kind} onChange={(e) => setKind(e.target.value as CategoryKind)} aria-label="New category type">
          <option value="income">Income</option>
          <option value="expense">Expense</option>
          <option value="transfer">Excluded</option>
        </select>
        <button type="button" className="primary" disabled={!name.trim()} onClick={submit}>
          Add
        </button>
        <button type="button" className="secondary" onClick={cancel}>
          Cancel
        </button>
      </span>
    );
  }

>>>>>>> origin/main
  return (
    <select
      value={value}
      onChange={(e) => {
        if (e.target.value === NEW_CATEGORY) setCreating(true);
        else onChange(e.target.value);
      }}
      aria-label={ariaLabel}
      className={className}
    >
      {extra.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
      {(['income', 'expense', 'transfer'] as const).map((kind) => (
        <optgroup key={kind} label={KIND_LABEL[kind]}>
          {tree
            .filter((e) => e.category.kind === kind)
            .map(({ category: c, depth }) => (
              <option key={c.id} value={c.id}>
                {'\u00a0\u00a0\u00a0'.repeat(depth) + c.name}
              </option>
            ))}
        </optgroup>
      ))}
      {onCreate && <option value={NEW_CATEGORY}>+ New category…</option>}
    </select>
  );
}
