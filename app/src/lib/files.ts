/**
 * Turns whatever was dropped or chosen (files, folders, zip archives, zips inside zips)
 * into a flat list of files to import. Everything happens in the browser.
 */
import { unzip, type Unzipped } from 'fflate';

const MAX_ZIP_DEPTH = 3;

export const isZip = (f: { name: string; type?: string }) => /\.zip$/i.test(f.name) || f.type === 'application/zip' || f.type === 'application/x-zip-compressed';

/** Folder clutter and OS metadata that shouldn't be offered for import. */
export const isJunk = (path: string) => path.split('/').some((p) => p === '__MACOSX' || p.startsWith('.')) || /(^|\/)(thumbs\.db|desktop\.ini)$/i.test(path);

const unzipAsync = (data: Uint8Array) =>
  new Promise<Unzipped>((resolve, reject) => unzip(data, (err, out) => (err ? reject(err) : resolve(out))));

const baseName = (path: string) => path.split('/').pop() ?? path;

/**
 * Expands zip archives (recursively) into the files they hold. Returns the files plus
 * a message for each archive that couldn't be opened.
 */
export async function expandFiles(files: File[], depth = 0): Promise<{ files: File[]; errors: string[] }> {
  const out: File[] = [];
  const errors: string[] = [];
  for (const f of files) {
    if (isJunk(f.name)) continue;
    if (!isZip(f)) {
      out.push(f);
      continue;
    }
    if (depth >= MAX_ZIP_DEPTH) {
      errors.push(`${f.name}: zip archives nested this deep aren't opened.`);
      continue;
    }
    try {
      const entries = await unzipAsync(new Uint8Array(await f.arrayBuffer()));
      const inner = Object.entries(entries)
        .filter(([path]) => !path.endsWith('/') && !isJunk(path))
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([path, data]) => new File([data as Uint8Array<ArrayBuffer>], baseName(path)));
      if (!inner.length) errors.push(`${f.name}: the zip archive is empty.`);
      const nested = await expandFiles(inner, depth + 1);
      out.push(...nested.files);
      errors.push(...nested.errors);
    } catch (e) {
      errors.push(`${f.name}: couldn't open this zip archive (${(e as Error).message}).`);
    }
  }
  return { files: out, errors };
}

/** Minimal shape of the browser's FileSystemEntry API used for dropped folders. */
interface Entry {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  file?: (ok: (f: File) => void, fail: (e: unknown) => void) => void;
  createReader?: () => { readEntries: (ok: (entries: Entry[]) => void, fail: (e: unknown) => void) => void };
}

async function walk(entry: Entry, out: File[]): Promise<void> {
  if (entry.name.startsWith('.') || entry.name === '__MACOSX') return;
  if (entry.isFile && entry.file) {
    out.push(await new Promise<File>((ok, fail) => entry.file!(ok, fail)));
  } else if (entry.isDirectory && entry.createReader) {
    const reader = entry.createReader();
    // readEntries returns results in batches; keep reading until it returns none.
    for (;;) {
      const batch = await new Promise<Entry[]>((ok, fail) => reader.readEntries(ok, fail));
      if (!batch.length) break;
      for (const child of batch) await walk(child, out);
    }
  }
}

/** Files from a drop, descending into dropped folders where the browser allows it. */
export async function filesFromDrop(dt: DataTransfer): Promise<File[]> {
  // Entries must be taken synchronously, before the first await, or the browser clears them.
  const entries = Array.from(dt.items ?? [])
    .map((item) => (item.kind === 'file' ? ((item as DataTransferItem & { webkitGetAsEntry?: () => Entry | null }).webkitGetAsEntry?.() ?? null) : null));
  if (!entries.length || entries.some((e) => !e)) return Array.from(dt.files);
  const out: File[] = [];
  for (const e of entries) await walk(e!, out);
  return out;
}
