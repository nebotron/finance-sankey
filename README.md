# Finance Sankey

A private, in-browser budgeting app. Import CSV transaction exports from your credit cards, bank accounts and brokerage, tag them with simple substring rules, and see your cash flow as a Sankey diagram: income sources (salary, stock compensation, investment income…) flowing into taxes, rent, utilities, restaurants and the rest, plus what you saved.

**Your data never leaves your browser.** CSVs are parsed locally and everything is stored in the browser's IndexedDB, so it survives refreshes. There is no server or analytics. Use *Data & categories → Export backup* to keep a copy or move to another browser.

## Features

- **Import** CSVs from any bank: header row, date, description, and amount (or separate debit/credit columns) are auto-detected, with a preview and manual overrides. Mappings are remembered per file format. Re-importing overlapping date ranges skips duplicates.
- **Sankey diagram** of income → spending categories → saved (or "from savings" in a deficit month), with date-range and account filters, hover details, and click-through to the underlying transactions.
- **Substring rules**: search the Transactions tab for text like `trader joe`, pick a category, and click *Create rule*: every match is re-tagged at once. Rules are ordered (first match wins) and can be limited to an account, an account type, or money in/out. You can also set the category on one transaction by hand, which overrides rules.
- **Categories** are editable. Excluded categories (card payments, transfers between your own accounts, buying/selling investments) are left out of the diagram so money isn't counted twice.
- **Sample data** to try it out without your own files.

## Tips

- Credit card exports differ on sign. After import, purchases should be negative. Use *Flip signs* in the import screen if they aren't (it's guessed automatically for credit cards).
- Paychecks usually arrive net of withholding, so *Taxes* only shows taxes paid from your accounts (estimated payments, balances due). To include withholding, add the gross-up manually or accept the net view.
- Brokerage exports work best with the *Action* and *Description* columns combined (the default), so rules like `dividend`, `you bought` and `rsu` can match.

## Development

```bash
npm install
npm run dev      # local dev server
npm test         # unit tests (CSV parsing, rules, flow math)
npm run build    # production build in dist/
```

Stack: Vite, React and TypeScript, with `d3-sankey` for layout, `papaparse` for CSV and `idb-keyval` for IndexedDB.

`node scripts/make-samples.mjs` regenerates the fictional sample CSVs in `public/samples/`.

## Deploying to GitHub Pages

`.github/workflows/deploy.yml` builds, tests and deploys on every push to `main`.

1. In the repository on GitHub, open **Settings → Pages** and set **Source** to **GitHub Actions** (once).
2. Merge to `main`. The site will be at `https://<user>.github.io/finance-sankey/`.

The build uses a relative base path, so it works under any repository name.
