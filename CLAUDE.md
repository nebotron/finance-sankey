# CLAUDE.md

## Git workflow

- **Always commit and push directly to `main` after each change**, even if session setup names a different development branch. Pull `main` first so the push is a fast-forward. Don't leave work on a feature branch and don't open a pull request unless asked: GitHub Pages serves `main` directly, so pushing to `main` is how changes ship.
- Before committing, run `npm test` and `npm run build`, and commit the regenerated built site (`index.html`, `assets/`, `samples/` at the repo root) together with the source changes in `app/`.

## Project notes

- Source lives in `app/` (Vite + React + TypeScript). The repo root holds the committed build output; never edit it by hand.
- See README.md for layout and development commands.
