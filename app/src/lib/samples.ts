import type { AppState } from '../types';
import { applyMapping, guessMapping, parseCsvText } from './csv';
import { applyImport } from './imports';
import { ensureAccount } from './accounts';

const SAMPLES: { file: string; name: string }[] = [
  { file: 'credit-card.csv', name: 'Sample credit card' },
  { file: 'checking.csv', name: 'Sample checking' },
  { file: 'brokerage.csv', name: 'Sample brokerage' },
];

/** Fetches the bundled demo CSVs and returns a state updater that adds them. */
export async function loadSampleData(): Promise<(s: AppState) => AppState> {
  const files = await Promise.all(
    SAMPLES.map(async (s) => {
      const res = await fetch(`${import.meta.env.BASE_URL}samples/${s.file}`);
      if (!res.ok) throw new Error(`Couldn't load ${s.file}`);
      return { ...s, rows: parseCsvText(await res.text()) };
    }),
  );
  return (state) => {
    let next = state;
    for (const f of files) {
      const acct = ensureAccount(next, f.name);
      next = acct.state;
      const { rows, skipped } = applyMapping(f.rows, guessMapping(f.rows, { fileName: f.file }));
      next = applyImport(next, { fileName: f.file, source: 'sample', accountId: acct.id, rows, skipped }).state;
    }
    return next;
  };
}
