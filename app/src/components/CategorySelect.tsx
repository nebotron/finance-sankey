import { Select, Input } from './Findable';
import { useState } from 'react';
import type { Category } from '../types';
import { categoryTree } from '../lib/hierarchy';
import type { Updater } from '../App';
import { uid } from '../lib/defaults';

const NEW_CATEGORY = '__new_category__';

interface Props {
  categories: Category[];
  value: string;
  onChange: (v: string) => void;
  extra?: { value: string; label: string }[];
  ariaLabel?: string;
  /** When given, the dropdown offers "+ New category…"; returns the id of the created (or existing) category. */
  onCreate?: (name: string, parentId: string | undefined) => string;
  className?: string;
}

/** Builds an `onCreate` handler that adds a category to state, reusing one with the same name if it exists. */
export function categoryCreator(categories: Category[], update: Updater) {
  return (name: string, parentId: string | undefined): string => {
    const existing = categories.find((c) => c.name.trim().toLowerCase() === name.toLowerCase());
    if (existing) return existing.id;
    const id = uid('cat');
    update((s) => ({ ...s, categories: [...s.categories, { id, name, ...(parentId ? { parentId } : {}) }] }));
    return id;
  };
}

/** Options for every category in tree order, indented by depth. */
export function CategoryOptions({ categories }: { categories: Category[] }) {
  return (
    <>
      {categoryTree(categories).map(({ category: c, depth }) => (
        <option key={c.id} value={c.id}>
          {'\u00a0\u00a0\u00a0'.repeat(depth) + c.name}
        </option>
      ))}
    </>
  );
}

export function CategorySelect({ categories, value, onChange, extra = [], ariaLabel, onCreate, className }: Props) {
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [parent, setParent] = useState('');

  if (creating && onCreate) {
    const submit = () => {
      const trimmed = name.trim();
      if (!trimmed) return;
      onChange(onCreate(trimmed, parent || undefined));
      setCreating(false);
      setName('');
      setParent('');
    };
    const cancel = () => {
      setCreating(false);
      setName('');
      setParent('');
    };
    return (
      <span className="new-category">
        <Input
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
        <Select value={parent} onChange={(e) => setParent(e.target.value)} aria-label="Parent of the new category">
          <option value="">Top level</option>
          <CategoryOptions categories={categories} />
        </Select>
        <button type="button" className="primary" disabled={!name.trim()} onClick={submit}>
          Add
        </button>
        <button type="button" className="secondary" onClick={cancel}>
          Cancel
        </button>
      </span>
    );
  }

  return (
    <Select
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
      <CategoryOptions categories={categories} />
      {onCreate && <option value={NEW_CATEGORY}>+ New category…</option>}
    </Select>
  );
}
