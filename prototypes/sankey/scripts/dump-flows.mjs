import { createServer } from 'vite';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
// Run from anywhere: work relative to the repository root.
process.chdir(fileURLToPath(new URL('../../..', import.meta.url)));
const server = await createServer({ root: 'app', configFile: false, server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });
const csv = await server.ssrLoadModule('/src/lib/csv.ts');
const imp = await server.ssrLoadModule('/src/lib/imports.ts');
const def = await server.ssrLoadModule('/src/lib/defaults.ts');
const cat = await server.ssrLoadModule('/src/lib/categorize.ts');
const flows = await server.ssrLoadModule('/src/lib/flows.ts');
let s = def.emptyState();
for (const [file, name, type] of [['credit-card.csv','Sample credit card','credit'],['checking.csv','Sample checking','bank'],['brokerage.csv','Sample brokerage','investment']]) {
  const rows = csv.parseCsvText(fs.readFileSync('samples/' + file, 'utf8'));
  const acct = { id: def.uid('acct'), name, type };
  s = { ...s, accounts: [...s.accounts, acct] };
  const { rows: r, skipped } = csv.applyMapping(rows, csv.guessMapping(rows, type));
  s = imp.applyImport(s, { fileName: file, source: 'sample', accountId: acct.id, rows: r, skipped }).state;
}
const c = cat.categorizeAll(s.transactions, s.rules, s.accounts);
const f = flows.buildFlows(s.transactions, c, s.categories);
fs.writeFileSync('prototypes/sankey/sample-flows.json', JSON.stringify({ income: f.income, nodes: f.nodes, links: f.links }, null, 1));
console.log(f.nodes.length, f.links.length, f.income, f.net);
await server.close();
