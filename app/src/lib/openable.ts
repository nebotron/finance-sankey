import type { AppState } from '../types';
import { tidyAccounts } from './accounts';
import { createBackup, parseBackup, restoreBackup, type ParsedBackup } from './backup';
import { emptyState } from './defaults';

/**
 * Openable exports: a full backup packed into a link to this site, and an HTML file
 * that opens that link.
 *
 *   https://…/finance-sankey/#data=<base64url(deflate-raw(backup JSON))>
 *
 * The data sits after the "#", which browsers never send to the server, so opening the
 * file still keeps everything on the device. The HTML file works without scripts too
 * (phone file previews often block them): it then shows a plain link to tap.
 */
const LINK_KEY = '#data=';

/** Browsers cap URL length (Firefox at 1 MB, Chrome at 2 MB), so larger links would silently fail to open. */
export const MAX_LINK_LENGTH = 1_000_000;

async function pipe(bytes: Uint8Array<ArrayBuffer>, through: CompressionStream | DecompressionStream): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(through)).arrayBuffer());
}

function requireCompression() {
  if (typeof CompressionStream === 'undefined') {
    throw new Error('This browser is too old for openable files. Update it, or use the JSON backup instead.');
  }
}

/** Packs text into URL-safe characters. */
export async function packText(text: string): Promise<string> {
  requireCompression();
  const bytes = await pipe(new TextEncoder().encode(text), new CompressionStream('deflate-raw'));
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function unpackText(packed: string): Promise<string> {
  requireCompression();
  try {
    const bin = atob(packed.replace(/-/g, '+').replace(/_/g, '/'));
    return new TextDecoder().decode(await pipe(Uint8Array.from(bin, (c) => c.charCodeAt(0)), new DecompressionStream('deflate-raw')));
  } catch {
    throw new Error('The data is incomplete or damaged. The link may have been cut short.');
  }
}

/** A link that opens the site at `siteUrl` and loads all of `state`. */
export async function createDataLink(state: AppState, siteUrl: string, now = new Date()): Promise<string> {
  const link = siteUrl.replace(/[?#].*$/, '') + LINK_KEY + (await packText(JSON.stringify(createBackup(state, 'all', now))));
  if (link.length > MAX_LINK_LENGTH) {
    throw new Error('There is too much data to fit in an openable file. Use the JSON backup instead.');
  }
  return link;
}

/** The packed data in a URL hash, or null if the hash isn't a data link. */
export function dataFromHash(hash: string): string | null {
  return hash.startsWith(LINK_KEY) ? hash.slice(LINK_KEY.length) : null;
}

/** Text of a backup file, given either a JSON backup or an openable HTML file. */
export async function backupTextFromFile(text: string): Promise<string> {
  if (!text.trimStart().startsWith('<')) return text;
  const packed = /#data=([\w-]+)/.exec(text)?.[1];
  if (!packed) throw new Error('Not a Finance Sankey backup file.');
  return unpackText(packed);
}

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

/** An HTML file that goes straight to `link`, or shows it as a button where scripts are blocked. */
export function openableHtml(link: string, now = new Date()): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>Finance Sankey data</title>
<style>
body { font: 17px/1.5 system-ui, sans-serif; max-width: 26rem; margin: 15vh auto 0; padding: 0 24px; text-align: center; color: #1c1c1a; background: #fff; }
a { display: block; margin: 24px 0; padding: 14px; border-radius: 10px; background: #2a5fc9; color: #fff; font-weight: 600; text-decoration: none; }
p { color: #5c5c58; font-size: 15px; }
</style>
</head>
<body>
<h1>Finance Sankey</h1>
<p>Data exported ${now.toISOString().slice(0, 10)}</p>
<a id="open" rel="noreferrer" href="${escapeHtml(link)}">Open my data</a>
<p>This file contains your transactions. Only share it with people who should see them.</p>
<script>location.replace(document.getElementById('open').href);</script>
</body>
</html>
`;
}

const ruleKeys = (s: AppState) => JSON.stringify(s.rules.map((r) => [r.pattern, r.categoryId]));

/** True if nothing has been imported or customized, so loading a backup can't lose anything. */
export function isUntouched(state: AppState): boolean {
  const fresh = emptyState();
  return (
    !state.accounts.length &&
    !state.transactions.length &&
    !state.imports.length &&
    !Object.keys(state.mappings).length &&
    JSON.stringify(state.categories) === JSON.stringify(fresh.categories) &&
    ruleKeys(state) === ruleKeys(fresh)
  );
}

export type OpenedLink =
  | { kind: 'load'; state: AppState; transactions: number }
  | { kind: 'same' }
  | { kind: 'ask'; backup: ParsedBackup };

/** Decides what opening a data link does: load it, nothing, or ask because this browser has other data. */
export async function openDataLink(packed: string, getCurrent: () => AppState): Promise<OpenedLink> {
  const backup = parseBackup(await unpackText(packed));
  const current = getCurrent();
  if (backup.contents === 'all' && !Object.keys(backup.invalid).length) {
    const state = tidyAccounts(restoreBackup(current, backup, 'replace').state);
    if (JSON.stringify(state) === JSON.stringify(current)) return { kind: 'same' };
    if (isUntouched(current)) return { kind: 'load', state, transactions: state.transactions.length };
  }
  return { kind: 'ask', backup };
}
