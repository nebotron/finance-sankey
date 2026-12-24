# Finance Sankey

A private, in-browser budgeting app. Import CSV transaction exports from your credit cards, bank accounts and brokerage, tag them with simple substring rules, and see your cash flow as a Sankey diagram: income sources (salary, stock compensation, investment income…) flowing into taxes, rent, utilities, restaurants and the rest, plus what you saved.

**Your data never leaves your browser.** CSVs are parsed locally and everything is stored in the browser's IndexedDB, so it survives refreshes. There is no server or analytics. Use *Categories & data → Export everything* to keep a copy or move to another browser.

## Features

- **Import** CSVs from any bank, several files, whole folders or zip archives at once: header row, date, description, and amount (or separate debit/credit columns) are auto-detected, with a preview and manual overrides. Mappings are remembered per file format. Re-importing overlapping date ranges skips duplicates.
- **Sankey diagram** of income → spending categories → saved (or "from savings" in a deficit month), with date-range and account filters, hover details. Tap any node or flow to chart its value month by month, then jump to the underlying transactions.
- **Substring rules**: search the Transactions tab for text like `trader joe`, pick a category, and click *Create rule*: every match is re-tagged at once. Rules are case-insensitive substring matches, shown in lowercase, and ordered (first match wins). You can also set the category on a single transaction by hand, which overrides rules (click *manual ✕* to hand it back to the rules). On any transaction, click *no rule · add* (or the rule it matched) to start a rule pre-filled from its description.
- **Nested categories**: give any category a parent and the diagram shows the parent as one flow that splits into its children. By default an *Expenses* category holds all spending except taxes, so money flows Income → Taxes / Expenses (→ Rent, Groceries…) / Saved. Categories that bring money in can be grouped the same way on the left. Filtering transactions by a parent includes everything under it.
- **Accounts** are just names your imports are filed under. In the import history, click an import's account to type any name or pick an existing account. Only that import changes, with a one-click option to do the same for the rest of its old account, and an undo. Accounts appear when first used and disappear with their last import.
- **Categories** are editable and have no income/expense type: a top-level category goes on the income side of the diagram when its net is positive and on the spending side when it's negative. Categories under the built-in *Excluded* category (card payments, transfers between your own accounts, buying/selling investments) are left out of the diagram so money isn't counted twice. Categories under the built-in *Savings* category (e.g. 401(k) contributions, brokerage deposits) count as saved rather than spent: the diagram's *Saved* flow splits into them plus *Other savings* (whatever income is left over), and a savings category that had more taken out than put in feeds the diagram from the income side under *From savings*.
- **Google search**: click the magnifying glass next to a transaction to search Google for its full description in a new tab. Only the description you click on is sent to Google.
- **Matched transfers**: two transactions up to 4 days apart with equal and opposite amounts (e.g. a card payment leaving checking and arriving on the card a day or two later) are treated as a matched pair and excluded from the diagram and totals. They're hidden on the Transactions tab too; tick *Matched transfers → Show* to see them, tagged *matched transfer*.
- **Import history**: when each file was imported, into which account, the dates it covered, and how many rows were added, skipped as duplicates, or ignored. View any single import, change its account, or remove it. Use *Clear all imported data* (also under *Categories & data*) to wipe all transactions while keeping your rules and categories.
- **Remembered view options**: filters, search text, sort order and the Overview date range and accounts are kept in the browser's localStorage, so they survive a refresh.
- **Openable export**: *Accounts & categories → Export openable file* saves an HTML file that, opened on a computer or phone, goes to the site and loads all your data; *Copy link with data* does the same as a link. An unused browser loads it right away; one with other data asks whether to merge or replace. The data travels after the `#` in the link, which is never sent to a server, but it may stay in the browser's history, so treat the file and link like the data itself.
- **Export / import** the full app state (accounts, transactions, import history, categories, rules and remembered CSV layouts) as JSON, only the accounts you pick (their transactions and import history, plus all categories and rules), or just your rules and categories. Importing shows what the file contains first, then either **merges** it (duplicates skipped, your existing rules keep priority, categories matched by name) or **replaces** current data. Malformed entries are skipped and reported; backups from earlier versions still load.
- **Sample data** to try it out without your own files.
- **Retirement planner**: enter a starting portfolio, how many years it must last, your fund fees and a risk setting that slides between optimizing median monthly income and 5th-percentile (bad-market) monthly income. It picks the straight-line glide path, bond/T-bill mix and withdrawal planning rate that maximize that blend, and withdraws a share of the balance each year. It tests that plan against every historical start year since 1928 (annual S&P 500, 10-year Treasury, T-bill and CPI data from A. Damodaran, NYU Stern), then shows the distribution of monthly withdrawals in today's dollars, a comparison with the Vanguard Target Retirement glide path and common fixed allocations, and every historical retirement.

## Tips

- Credit card exports differ on sign. After import, purchases should be negative. Use *Flip signs* in the import screen if they aren't (it's guessed automatically).
- Paychecks arrive net of withholding. To count what was withheld, drop your ADP pay statement PDFs (or a zip of them) on the Import page: they go straight into a *Payroll* account (which you can rename), where the taxes and medical/dental/vision premiums withheld from each paycheck appear twice, as income (*Salary*, or *Stock compensation* for RSU vests) and as *Taxes* or *Health* spending. Each transaction's note lists the breakdown (Federal, Medicare…). Change where premiums go with a rule on `health premiums`.
- Brokerage exports work best with the *Action* and *Description* columns combined (the default), so rules like `dividend`, `you bought` and `rsu` can match.

## Project layout

- `app/`: all source code (`app/src`), the HTML template (`app/index.html`) and static files (`app/public`).
- `index.html`, `assets/`, `samples/` at the repo root: the **built site**, generated by `npm run build` and committed so GitHub Pages can serve it directly. Don't edit these by hand.

## Development

```bash
npm install
npm run dev      # local dev server
npm test         # unit tests (CSV parsing, rules, flow math)
npm run build    # rebuilds the site into the repo root
```

Stack: Vite, React and TypeScript, with `d3-sankey` for layout, `papaparse` for CSV and `idb-keyval` for IndexedDB.

`node scripts/make-samples.mjs` regenerates the fictional sample CSVs in `app/public/samples/`.

## Deploying to GitHub Pages

The built site is committed at the root of `main`, so no GitHub Action is needed:

1. In **Settings → Pages**, use **Deploy from a branch**, branch **main**, folder **/ (root)**.
2. After changing anything in `app/`, run `npm run build` and commit the regenerated `index.html`, `assets/` and `samples/` along with your source changes.

The site is at `https://<user>.github.io/finance-sankey/`. The build uses relative paths, so it works under any repository name. `.nojekyll` tells GitHub Pages to serve the files as-is.
