import type { Category, CategoryKind } from '../types';

const KIND_LABEL: Record<CategoryKind, string> = { income: 'Income', expense: 'Expenses', transfer: 'Excluded (transfers)' };

interface Props {
  categories: Category[];
  value: string;
  onChange: (v: string) => void;
  extra?: { value: string; label: string }[];
  ariaLabel?: string;
  className?: string;
}

export function CategorySelect({ categories, value, onChange, extra = [], ariaLabel, className }: Props) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={ariaLabel} className={className}>
      {extra.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
      {(['income', 'expense', 'transfer'] as const).map((kind) => (
        <optgroup key={kind} label={KIND_LABEL[kind]}>
          {categories
            .filter((c) => c.kind === kind)
            .map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
        </optgroup>
      ))}
    </select>
  );
}
