# Agent instructions

## Git workflow

- **Always commit and push directly to `main`.** Do not use feature branches or open pull requests unless explicitly asked.
- Before committing, `git fetch origin main` and make sure you're building on the latest `main`.
- GitHub Pages serves the built site from the root of `main`, so after changing anything in `app/`, run `npm run build` and commit the regenerated `index.html`, `assets/` and `samples/` together with the source changes.
- Run `npm test` and `npm run build` before pushing.

## Project

See `README.md` for features, layout and development commands. Source lives in `app/`; the repo-root `index.html`, `assets/` and `samples/` are build output: don't edit them by hand.
