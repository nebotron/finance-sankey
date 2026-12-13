import type { AccountType, AppState } from '../types';
import { applyMapping, guessMapping, parseCsvText } from './csv';
import { applyImport } from './imports';
import { uid } from './defaults';

const SAMPLES: { file: string; name: string; type: AccountType }[] = [
  { file: 'credit-card.csv', name: 'Sample credit card', type: 'credit' },
  { file: 'checking.csv', name: 'Sample checking', type: 'bank' },
  { file: 'brokerage.csv', name: 'Sample brokerage', type: 'investment' },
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
      let acct = next.accounts.find((a) => a.name === f.name);
      if (!acct) {
        acct = { id: uid('acct'), name: f.name, type: f.type };
        next = { ...next, accounts: [...next.accounts, acct] };
      }
      const { rows, skipped } = applyMapping(f.rows, guessMapping(f.rows, f.type));
      next = applyImport(next, { fileName: f.file, source: 'sample', accountId: acct.id, rows, skipped }).state;
    }
    return next;
  };
}
