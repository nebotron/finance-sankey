import type { Category, CategoryKind } from '../types';
import { categoryTree } from '../lib/hierarchy';

const KIND_LABEL: Record<CategoryKind, string> = { income: 'Income', expense: 'Expenses', transfer: 'Excluded (transfers)' };

interface Props {
  categories: Category[];
  value: string;
  onChange: (v: string) => void;
  extra?: { value: string; label: string }[];
  ariaLabel?: string;
}

export function CategorySelect({ categories, value, onChange, extra = [], ariaLabel }: Props) {
  const tree = categoryTree(categories);
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={ariaLabel}>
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
    </select>
  );
}
