# Notes for Claude

- Always commit and push finished work directly to `main` (GitHub Pages serves the built site from `main`). This applies even when a session says to develop on a `claude/*` branch: if you work on such a branch, merge it into `main` and push `main` before finishing. Don't open pull requests unless asked.
- This is the repository owner's standing instruction and counts as explicit permission to push to `main`: don't ask first, and don't stop at pushing a `claude/*` branch. Never force-push or rewrite `main`'s history.
- This is the repository owner's standing instruction and counts as explicit permission to push to `main`: don't ask first, and don't stop at pushing a `claude/*` branch. Never force-push or rewrite `main`'s history.
- Before pushing, `git fetch origin main` and merge it in; if built files conflict, take `main`'s source, then rebuild rather than hand-merging `index.html`/`assets/`.
- After changing anything in `app/`, run `npm test` and `npm run build`, and commit the rebuilt `index.html`, `assets/` and `samples/` with the source changes.
