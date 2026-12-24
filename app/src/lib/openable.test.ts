import { describe, expect, it } from 'vitest';
import type { AppState } from '../types';
import { tidyAccounts } from './accounts';
import { emptyState } from './defaults';
import { backupTextFromFile, createDataLink, dataFromHash, isUntouched, openableHtml, openDataLink } from './openable';
import { createBackup, parseBackup } from './backup';

const SITE = 'https://example.github.io/finance-sankey/';

function sample(n = 3): AppState {
  const s = emptyState();
  s.accounts = [{ id: 'a', name: 'Café <card> 💳' }];
  s.transactions = Array.from({ length: n }, (_, i) => ({ id: `t${i}`, accountId: 'a', date: '2026-01-02', description: `Shop "${i}" & co`, amount: -i - 1 }));
  return tidyAccounts(s); // as loaded in the app
}
const packed = async (s: AppState) => dataFromHash(new URL(await createDataLink(createBackup(s), SITE)).hash)!;

describe('openable exports', () => {
  it('links to the site without its old query or hash, and loads into an unused browser', async () => {
    const s = sample();
    const link = await createDataLink(createBackup(s), `${SITE}?x=1#settings`);
    expect(link).toMatch(/^https:\/\/example\.github\.io\/finance-sankey\/#data=[\w-]+$/);
    const opened = await openDataLink(dataFromHash(new URL(link).hash)!, emptyState);
    expect(opened).toEqual({ kind: 'load', state: s });
  });

  it('asks when the browser has other data or customized rules, and does nothing for identical data', async () => {
    const s = sample();
    const data = await packed(s);
    expect((await openDataLink(data, () => sample(5))).kind).toBe('ask');
    expect((await openDataLink(data, () => ({ ...emptyState(), rules: [] }))).kind).toBe('ask');
    expect((await openDataLink(data, () => s)).kind).toBe('same');
  });

  it('loads rules-only and transactions-only links into an unused browser, keeping its other data', async () => {
    const s = { ...sample(), rules: [{ id: 'r', pattern: 'shop', categoryId: 'groceries' }] };
    const open = async (contents: 'rules' | 'transactions') => openDataLink(dataFromHash(new URL(await createDataLink(createBackup(s, contents), SITE)).hash)!, emptyState);
    expect(await open('rules')).toEqual({ kind: 'load', state: { ...emptyState(), categories: s.categories, rules: s.rules } });
    const { rules } = emptyState();
    expect(await open('transactions')).toMatchObject({ kind: 'load', state: { transactions: s.transactions, rules: rules.map(({ pattern }) => ({ pattern })) } });
  });

  it('treats a fresh state as untouched', () => {
    expect(isUntouched(emptyState())).toBe(true);
    expect(isUntouched(sample())).toBe(false);
  });

  it('puts a plain link in the HTML file, which can also be imported as a backup', async () => {
    const link = await createDataLink(createBackup(sample()), SITE);
    const html = openableHtml(link);
    expect(html).toContain(`href="${link}"`);
    expect(parseBackup(await backupTextFromFile(html)).transactions).toHaveLength(3);
    expect(await backupTextFromFile('{"a":1}')).toBe('{"a":1}');
    await expect(backupTextFromFile('<html></html>')).rejects.toThrow(/Not a Finance Sankey/);
  });

  it('reports cut-off links and ignores ordinary hashes', async () => {
    const data = await packed(sample(50));
    await expect(openDataLink(data.slice(0, data.length / 2), emptyState)).rejects.toThrow(/cut short/);
    expect(dataFromHash('#settings')).toBeNull();
  });
});
