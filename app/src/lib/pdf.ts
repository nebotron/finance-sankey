/** A piece of text on a PDF page and where it starts (PDF units, y grows upward). */
export interface PdfTextItem {
  str: string;
  x: number;
  y: number;
}

/**
 * Rebuilds the visual lines of a page from its text items: items whose baselines are
 * within `tolerance` of each other form one line, read left to right. Separate items
 * are joined with two spaces so column boundaries stay recognizable.
 */
export function itemsToLines(items: PdfTextItem[], tolerance = 2): string[] {
  const sorted = items.filter((i) => i.str.trim()).sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: { y: number; items: PdfTextItem[] }[] = [];
  for (const item of sorted) {
    const last = lines[lines.length - 1];
    if (last && Math.abs(last.y - item.y) <= tolerance) last.items.push(item);
    else lines.push({ y: item.y, items: [item] });
  }
  return lines.map((l) =>
    l.items
      .sort((a, b) => a.x - b.x)
      .map((i) => i.str.trim())
      .join('  '),
  );
}

/**
 * Extracts the text lines of every page of a PDF, in reading order. pdf.js is loaded
 * on first use so it doesn't weigh down the app for people who only import CSVs.
 * Scanned PDFs (images with no text layer) come back empty.
 */
export async function pdfToLines(data: ArrayBuffer): Promise<string[]> {
  const pdfjs = await import('pdfjs-dist');
  if (!pdfjs.GlobalWorkerOptions.workerSrc) {
    pdfjs.GlobalWorkerOptions.workerSrc = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
  }
  const task = pdfjs.getDocument({ data: new Uint8Array(data) });
  const doc = await task.promise;
  try {
    const out: string[] = [];
    for (let p = 1; p <= doc.numPages; p++) {
      const content = await (await doc.getPage(p)).getTextContent();
      const items: PdfTextItem[] = [];
      for (const it of content.items) {
        if ('str' in it) items.push({ str: it.str, x: it.transform[4], y: it.transform[5] });
      }
      out.push(...itemsToLines(items));
    }
    return out;
  } finally {
    await task.destroy();
  }
}
