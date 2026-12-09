import { detectGrid, cellColour, type ImageData as RawImage } from './grid';
import type { GridText } from './parse';

/** Minimal OCR interface so the same pipeline runs in Electron, the iPhone web app and Node tests. */
export interface OcrEngine {
  recognize(image: unknown, rect?: { left: number; top: number; width: number; height: number }): Promise<{ text: string; confidence: number }>;
  terminate(): Promise<void>;
}

export async function createTesseract(tesseract: any, opts: { langs?: string; langPath?: string; corePath?: string; workerPath?: string } = {}): Promise<OcrEngine> {
  const worker = await tesseract.createWorker(opts.langs ?? 'eng+spa', 1, {
    ...(opts.langPath ? { langPath: opts.langPath } : {}),
    ...(opts.corePath ? { corePath: opts.corePath } : {}),
    ...(opts.workerPath ? { workerPath: opts.workerPath } : {}),
    gzip: true,
    // Language data ships with the app; don't keep a second copy (Node would write it into the working directory).
    cacheMethod: 'none',
    logger: () => {},
  });
  await worker.setParameters({ preserve_interword_spaces: '1' });
  return {
    async recognize(image, rect) {
      const r = await worker.recognize(image, rect ? { rectangle: rect } : {});
      return { text: String(r.data.text ?? '').trim(), confidence: Math.max(0, Math.min(1, (r.data.confidence ?? 0) / 100)) };
    },
    terminate: () => worker.terminate(),
  };
}

/**
 * Image → grid of OCR'd cells. Cells are OCR'd one by one (more accurate than whole-page OCR for tables).
 * Returns null if no ruled grid was found; callers then fall back to whole-page OCR + manual table editing.
 */
export async function ocrTableImage(raw: RawImage, encoded: unknown, ocr: OcrEngine, onProgress?: (done: number, total: number) => void): Promise<{ cells: GridText[]; rows: number; cols: number; truncated: boolean } | null> {
  const grid = detectGrid(raw);
  if (!grid || grid.cells.length < 4) return null;
  const out: GridText[] = [];
  let done = 0;
  for (const c of grid.cells) {
    const pad = 2;
    const rect = { left: c.x + pad, top: c.y + pad, width: Math.max(1, c.w - 2 * pad), height: Math.max(1, c.h - 2 * pad) };
    const r = await ocr.recognize(encoded, rect);
    // Empty cells are certain; text cells keep the engine's confidence.
    out.push({ row: c.row, col: c.col, rowspan: c.rowspan, colspan: c.colspan, text: r.text, confidence: r.text ? r.confidence : 1, colour: cellColour(raw, c) });
    onProgress?.(++done, grid.cells.length);
  }
  // Content below the last ruled line usually means the screenshot cut off part of the table.
  const lastY = grid.ys[grid.ys.length - 1];
  let darkBelow = 0;
  for (let y = lastY + 6; y < raw.height; y += 2)
    for (let x = grid.xs[0]; x < grid.xs[grid.xs.length - 1]; x += 3) {
      const p = (y * raw.width + x) * 4;
      if ((raw.data[p] + raw.data[p + 1] + raw.data[p + 2]) / 3 < 120) darkBelow++;
    }
  return { cells: out, rows: grid.ys.length - 1, cols: grid.xs.length - 1, truncated: darkBelow > 40 };
}
