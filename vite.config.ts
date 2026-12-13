import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

const repoRoot = fileURLToPath(new URL('.', import.meta.url));

// All source lives in app/. `npm run build` writes the built site (index.html,
// assets/, samples/) to the repository root, so GitHub Pages can serve `main`
// directly with "Deploy from a branch → main → / (root)" and no build step on
// GitHub. Rebuild and commit the output after changing anything in app/.
export default defineConfig({
  root: 'app',
  base: './',
  plugins: [react()],
  build: {
    outDir: repoRoot,
    emptyOutDir: false,
  },
  test: {
    include: ['src/**/*.test.ts'],
  },
});
