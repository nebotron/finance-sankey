import type { AccountType, AppState } from '../types';
import { applyMapping, guessMapping, parseCsvText, toTransactions } from './csv';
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
    const accounts = [...state.accounts];
    const have = new Set(state.transactions.map((t) => t.id));
    const transactions = [...state.transactions];
    for (const f of files) {
      let acct = accounts.find((a) => a.name === f.name);
      if (!acct) {
        acct = { id: uid('acct'), name: f.name, type: f.type };
        accounts.push(acct);
      }
      const { rows } = applyMapping(f.rows, guessMapping(f.rows, f.type));
      for (const t of toTransactions(rows, acct.id)) if (!have.has(t.id)) transactions.push(t);
    }
    return { ...state, accounts, transactions };
  };
}
