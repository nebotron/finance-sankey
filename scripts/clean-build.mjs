// Removes the previous build output at the repo root so stale hashed files don't pile up.
import { rmSync } from 'node:fs';
for (const p of ['assets', 'samples', 'index.html']) rmSync(new URL(`../${p}`, import.meta.url), { recursive: true, force: true });
