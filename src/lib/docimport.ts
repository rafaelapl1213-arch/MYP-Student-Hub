import { createTesseract, ocrTableImage, type OcrEngine } from '../../shared/import/ocr';
import { gridFromTextItems, type TextItem } from '../../shared/import/grid';
import { buildTimetable, gridFromRows, parseCsv, parseReportText, type GridText, type TimetableDraft, type ReportDraft } from '../../shared/import/parse';
import type { Subject } from '../../shared/schema';

/**
 * Document import pipeline (runs locally on the device — nothing is uploaded):
 *   image → table-grid detection + per-cell OCR (Tesseract)      pdf → text layer, or render + OCR for scans
 *   xlsx/csv → cells directly                                     docx → tables via mammoth
 */
export interface LoadedDoc {
  name: string;
  mime: string;
  bytes: Uint8Array<ArrayBuffer>;
  /** Preview images (data URLs) for the "original" view. */
  pages: string[];
}

export const b64ToBytes = (b64: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
const kindOf = (name: string, mime: string) => {
  const ext = name.toLowerCase().split('.').pop() ?? '';
  if (mime.startsWith('image/') || ['png', 'jpg', 'jpeg', 'webp', 'heic', 'gif'].includes(ext)) return 'image';
  if (mime === 'application/pdf' || ext === 'pdf') return 'pdf';
  if (ext === 'xlsx' || mime.includes('spreadsheetml')) return 'xlsx';
  if (ext === 'docx' || mime.includes('wordprocessingml')) return 'docx';
  if (ext === 'csv' || mime === 'text/csv') return 'csv';
  if (ext === 'txt' || mime.startsWith('text/')) return 'txt';
  return 'unknown';
};

let ocrPromise: Promise<OcrEngine> | null = null;
export function getOcr(): Promise<OcrEngine> {
  if (!ocrPromise)
    ocrPromise = import('tesseract.js').then((T) =>
      createTesseract(T, { langs: 'eng+spa', workerPath: new URL('./ocr/worker.min.js', location.href).href, corePath: new URL('./ocr/', location.href).href, langPath: new URL('./ocr/lang', location.href).href }),
    );
  return ocrPromise;
}

async function imageToRaw(blob: Blob) {
  let bmp: ImageBitmap;
  try {
    bmp = await createImageBitmap(blob);
  } catch {
    throw new Error('This image format can’t be read here. On a Mac, open it in Preview and export as PNG or JPEG; on iPhone, take a screenshot of it instead.');
  }
  // Very large photos are scaled so OCR stays fast on an 8 GB Mac.
  const scale = Math.min(1, 2600 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * scale);
  c.height = Math.round(bmp.height * scale);
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(bmp, 0, 0, c.width, c.height);
  const raw = ctx.getImageData(0, 0, c.width, c.height);
  const png: Blob = await new Promise((r) => c.toBlob((b) => r(b!), 'image/png'));
  return { raw: { data: raw.data, width: c.width, height: c.height }, png, dataUrl: c.toDataURL('image/jpeg', 0.85) };
}

async function pdfDoc(bytes: Uint8Array) {
  const pdfjs = await import('pdfjs-dist');
  const workerUrl = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  return pdfjs.getDocument({ data: bytes.slice(), isEvalSupported: false, disableFontFace: true }).promise;
}
async function renderPdfPage(doc: any, n: number) {
  const page = await doc.getPage(n);
  const vp = page.getViewport({ scale: 2 });
  const c = document.createElement('canvas');
  c.width = vp.width;
  c.height = vp.height;
  await page.render({ canvasContext: c.getContext('2d')!, viewport: vp }).promise;
  const blob: Blob = await new Promise((r) => c.toBlob((b) => r(b!), 'image/png'));
  return { blob, page, vp };
}

export type Progress = (msg: string, pct?: number) => void;

/** Timetable: returns a draft plus preview pages; never saves anything. */
export async function importTimetable(doc: LoadedDoc, subjects: Pick<Subject, 'id' | 'name'>[], progress: Progress): Promise<{ draft: TimetableDraft | null; pages: string[]; notes: string[]; rawText?: string }> {
  const k = kindOf(doc.name, doc.mime);
  const notes: string[] = [];
  const fromCells = (cells: GridText[]) => buildTimetable(cells, subjects);
  if (k === 'csv' || k === 'txt') return { draft: fromCells(gridFromRows(parseCsv(new TextDecoder().decode(doc.bytes)))), pages: [], notes };
  if (k === 'xlsx') {
    const readXlsx = (await import('read-excel-file')).default;
    const rows = (await readXlsx(new Blob([doc.bytes]))).map((r: any[]) => r.map((c) => (c === null || c === undefined ? '' : String(c))));
    return { draft: fromCells(gridFromRows(rows)), pages: [], notes };
  }
  if (k === 'docx') {
    const mammoth = await import('mammoth');
    const { value } = await mammoth.convertToHtml({ arrayBuffer: doc.bytes.slice().buffer });
    const table = new DOMParser().parseFromString(value, 'text/html').querySelector('table');
    if (!table) return { draft: null, pages: [], notes: ['No table was found in this Word document. Paste the timetable into a spreadsheet or upload a screenshot instead.'] };
    const rows = [...table.querySelectorAll('tr')].map((tr) => [...tr.querySelectorAll('td,th')].map((td) => [...td.querySelectorAll('p')].map((p) => p.textContent?.trim()).filter(Boolean).join('\n') || td.textContent?.trim() || ''));
    return { draft: fromCells(gridFromRows(rows)), pages: [], notes };
  }
  let images: { raw: any; png: Blob; dataUrl: string }[] = [];
  if (k === 'pdf') {
    progress('Reading PDF…', 5);
    const pdf = await pdfDoc(doc.bytes);
    const first = await renderPdfPage(pdf, 1);
    const text = await first.page.getTextContent();
    const items: TextItem[] = text.items.filter((i: any) => i.str?.trim()).map((i: any) => ({ text: i.str, x: i.transform[4], y: first.vp.viewBox[3] - i.transform[5], w: i.width, h: Math.abs(i.transform[3]) || 10 }));
    const img = await imageToRaw(first.blob);
    images = [img];
    if (pdf.numPages > 1) notes.push(`Only page 1 of ${pdf.numPages} was read as the timetable.`);
    if (items.length >= 20) {
      // Text-based PDF: try the ruled grid with the PDF's own text first (exact), fall back to positions.
      const ocr = await getOcr();
      progress('Finding the table structure…', 30);
      const res = await ocrTableImage(img.raw, img.png, ocr, (d, t) => progress(`Reading cells ${d}/${t}…`, 30 + (60 * d) / t));
      if (res) return { draft: fromCells(res.cells), pages: [img.dataUrl], notes: res.truncated ? [...notes, 'Part of the table may be cut off at the bottom of the page.'] : notes };
      const g = gridFromTextItems(items);
      return { draft: fromCells(g.cells.flatMap((r, ri) => r.map((text, ci) => ({ row: ri, col: ci, rowspan: 1, colspan: 1, text, confidence: 1 })))), pages: [img.dataUrl], notes: [...notes, 'No ruled table lines were found; cells were grouped by position. Check the layout carefully.'] };
    }
  } else if (k === 'image') {
    progress('Loading image…', 5);
    images = [await imageToRaw(new Blob([doc.bytes], { type: doc.mime }))];
  } else return { draft: null, pages: [], notes: ['This file type isn’t supported. Use a PDF, image, Excel, CSV or Word file.'] };

  const ocr = await getOcr();
  progress('Finding the table structure…', 15);
  const img = images[0];
  const res = await ocrTableImage(img.raw, img.png, ocr, (d, t) => progress(`Reading cells ${d}/${t}…`, 15 + (80 * d) / t));
  if (res) return { draft: fromCells(res.cells), pages: [img.dataUrl], notes: res.truncated ? [...notes, 'Part of the timetable seems to be cut off at the bottom of the image — upload a full screenshot if rows are missing.'] : notes };
  progress('No grid lines found — reading the whole page…', 60);
  const whole = await ocr.recognize(img.png);
  return { draft: null, pages: [img.dataUrl], notes: [...notes, 'The table structure could not be detected. Use the editable table to enter it, with the original shown alongside.'], rawText: whole.text };
}

/** Text of a document: PDF text layer (OCR for scanned pages), image OCR, spreadsheet or Word text. All on-device. */
export async function extractText(doc: LoadedDoc, progress: Progress): Promise<{ pages: string[]; text: string }> {
  const k = kindOf(doc.name, doc.mime);
  let text = '';
  const pages: string[] = [];
  if (k === 'csv' || k === 'txt') text = new TextDecoder().decode(doc.bytes).replace(/[,;\t]/g, ' ');
  else if (k === 'xlsx') {
    const readXlsx = (await import('read-excel-file')).default;
    text = (await readXlsx(new Blob([doc.bytes]))).map((r: any[]) => r.filter((c) => c !== null).join(' ')).join('\n');
  } else if (k === 'docx') {
    const mammoth = await import('mammoth');
    text = (await mammoth.extractRawText({ arrayBuffer: doc.bytes.slice().buffer })).value;
  } else if (k === 'pdf') {
    const pdf = await pdfDoc(doc.bytes);
    for (let n = 1; n <= Math.min(pdf.numPages, 6); n++) {
      progress(`Reading page ${n}/${pdf.numPages}…`, (n / pdf.numPages) * 60);
      const r = await renderPdfPage(pdf, n);
      const tc = await r.page.getTextContent();
      const lines = new Map<number, string[]>();
      for (const it of tc.items as any[]) {
        if (!it.str?.trim()) continue;
        const y = Math.round(it.transform[5] / 4);
        lines.set(y, [...(lines.get(y) ?? []), it.str]);
      }
      const pageText = [...lines.entries()].sort((a, b) => b[0] - a[0]).map(([, v]) => v.join(' ')).join('\n');
      const img = await imageToRaw(r.blob);
      pages.push(img.dataUrl);
      if (pageText.replace(/\s/g, '').length > 40) text += pageText + '\n';
      else {
        const ocr = await getOcr();
        progress(`Scanned page ${n}: running OCR…`, 70);
        text += (await ocr.recognize(img.png)).text + '\n';
      }
    }
  } else if (k === 'image') {
    const img = await imageToRaw(new Blob([doc.bytes], { type: doc.mime }));
    pages.push(img.dataUrl);
    const ocr = await getOcr();
    progress('Reading the report (OCR)…', 40);
    text = (await ocr.recognize(img.png)).text;
  } else throw new Error('This file type isn’t supported. Use a PDF, image, Excel, CSV or Word file.');
  return { pages, text };
}

/** Report card: text extraction (PDF text layer or OCR), then deterministic parsing. */
export async function importReport(doc: LoadedDoc, subjects: Pick<Subject, 'id' | 'name'>[], programme: string, progress: Progress): Promise<{ draft: ReportDraft; pages: string[]; text: string }> {
  const { pages, text } = await extractText(doc, progress);
  progress('Matching subjects…', 95);
  return { draft: parseReportText(text, subjects, programme), pages, text };
}
