const money0 = new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
const money2 = new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const fmtMoney = (n: number) => money0.format(n);
export const fmtMoneyExact = (n: number) => money2.format(n);
export const fmtPct = (n: number) => `${(n * 100).toFixed(n !== 0 && Math.abs(n) < 0.1 ? 1 : 0)}%`;

export type RangePreset = 'all' | 'ytd' | 'last-year' | 'last-12' | 'last-3' | 'custom';

export const RANGE_LABELS: Record<RangePreset, string> = {
  all: 'All time',
  ytd: 'Year to date',
  'last-12': 'Last 12 months',
  'last-3': 'Last 3 months',
  'last-year': 'Last calendar year',
  custom: 'Custom',
};

const isoDay = (d: Date) => d.toISOString().slice(0, 10);

/** Resolves a preset into an inclusive [from, to] ISO date range ('' = open-ended). */
export function resolveRange(preset: RangePreset, custom: { from: string; to: string }, today = new Date()): { from: string; to: string } {
  const y = today.getFullYear();
  const m = today.getMonth();
  const d = today.getDate();
  switch (preset) {
    case 'all':
      return { from: '', to: '' };
    case 'ytd':
      return { from: `${y}-01-01`, to: isoDay(new Date(Date.UTC(y, m, d))) };
    case 'last-year':
      return { from: `${y - 1}-01-01`, to: `${y - 1}-12-31` };
    case 'last-12':
      return { from: isoDay(new Date(Date.UTC(y, m - 12, d + 1))), to: isoDay(new Date(Date.UTC(y, m, d))) };
    case 'last-3':
      return { from: isoDay(new Date(Date.UTC(y, m - 3, d + 1))), to: isoDay(new Date(Date.UTC(y, m, d))) };
    case 'custom':
      return custom;
  }
}

export function inRange(date: string, r: { from: string; to: string }): boolean {
  return (!r.from || date >= r.from) && (!r.to || date <= r.to);
}

export function monthsSpanned(dates: string[]): number {
  if (!dates.length) return 0;
  let min = dates[0];
  let max = dates[0];
  for (const d of dates) {
    if (d < min) min = d;
    if (d > max) max = d;
  }
  const [y1, m1] = min.split('-').map(Number);
  const [y2, m2] = max.split('-').map(Number);
  return (y2 - y1) * 12 + (m2 - m1) + 1;
}
