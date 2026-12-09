/**
 * Table-structure detection on a raw RGBA image (no AI). Finds ruled lines, then checks every cell edge so merged
 * cells (missing border segments) become column/row spans. Works for typical school timetables and report tables.
 */
export interface ImageData {
  data: Uint8ClampedArray | Uint8Array;
  width: number;
  height: number;
}
export interface GridCell {
  row: number;
  col: number;
  rowspan: number;
  colspan: number;
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface Grid {
  xs: number[]; // vertical line positions
  ys: number[]; // horizontal line positions
  cells: GridCell[];
}

function luminance(img: ImageData) {
  const { data, width, height } = img;
  const lum = new Uint8Array(width * height);
  for (let i = 0, p = 0; i < lum.length; i++, p += 4) lum[i] = (data[p] * 299 + data[p + 1] * 587 + data[p + 2] * 114) / 1000;
  return lum;
}

function background(lum: Uint8Array) {
  const hist = new Uint32Array(256);
  for (const v of lum) hist[v]++;
  let best = 255;
  for (let v = 0; v < 256; v++) if (hist[v] > hist[best]) best = v;
  return best;
}

/** Group adjacent indices into line centres. */
function centres(flags: boolean[], minGap = 3) {
  const out: number[] = [];
  let start = -1;
  for (let i = 0; i <= flags.length; i++) {
    if (i < flags.length && flags[i]) {
      if (start < 0) start = i;
    } else if (start >= 0) {
      const c = Math.round((start + i - 1) / 2);
      if (!out.length || c - out[out.length - 1] > minGap) out.push(c);
      start = -1;
    }
  }
  return out;
}

export function detectGrid(img: ImageData, opts: { lineContrast?: number; minLineFraction?: number } = {}): Grid | null {
  const { width: W, height: H } = img;
  const lum = luminance(img);
  const bg = background(lum);
  const contrast = opts.lineContrast ?? 35;
  const dark = (x: number, y: number) => lum[y * W + x] < bg - contrast;
  const frac = opts.minLineFraction ?? 0.35;
  const rowFlags: boolean[] = [];
  for (let y = 0; y < H; y++) {
    let run = 0;
    let best = 0;
    for (let x = 0; x < W; x++) {
      if (dark(x, y)) (run++, (best = Math.max(best, run)));
      else run = 0;
    }
    rowFlags.push(best > W * frac);
  }
  const colFlags: boolean[] = [];
  for (let x = 0; x < W; x++) {
    let run = 0;
    let best = 0;
    for (let y = 0; y < H; y++) {
      if (dark(x, y)) (run++, (best = Math.max(best, run)));
      else run = 0;
    }
    colFlags.push(best > H * frac);
  }
  const ys = centres(rowFlags);
  const xs = centres(colFlags);
  if (xs.length < 2 || ys.length < 2) return null;

  // Does a border segment exist between two points? (≥ 70% dark pixels within ±2px)
  const hSeg = (y: number, x0: number, x1: number) => {
    let hit = 0;
    for (let x = x0 + 3; x < x1 - 3; x++) {
      let d = false;
      for (let dy = -2; dy <= 2 && !d; dy++) if (y + dy >= 0 && y + dy < H && dark(x, y + dy)) d = true;
      if (d) hit++;
    }
    return hit >= (x1 - x0 - 6) * 0.7;
  };
  const vSeg = (x: number, y0: number, y1: number) => {
    let hit = 0;
    for (let y = y0 + 3; y < y1 - 3; y++) {
      let d = false;
      for (let dx = -2; dx <= 2 && !d; dx++) if (x + dx >= 0 && x + dx < W && dark(x + dx, y)) d = true;
      if (d) hit++;
    }
    return hit >= (y1 - y0 - 6) * 0.7;
  };

  const R = ys.length - 1;
  const C = xs.length - 1;
  const owner: number[][] = Array.from({ length: R }, () => new Array(C).fill(-1));
  const cells: GridCell[] = [];
  for (let r = 0; r < R; r++) {
    for (let c = 0; c < C; c++) {
      if (owner[r][c] >= 0) continue;
      let cs = 1;
      while (c + cs < C && !vSeg(xs[c + cs], ys[r], ys[r + 1])) cs++;
      let rs = 1;
      while (r + rs < R && !hSeg(ys[r + rs], xs[c], xs[c + cs])) rs++;
      const idx = cells.length;
      for (let rr = r; rr < r + rs; rr++) for (let cc = c; cc < c + cs; cc++) owner[rr][cc] = idx;
      cells.push({ row: r, col: c, rowspan: rs, colspan: cs, x: xs[c], y: ys[r], w: xs[c + cs] - xs[c], h: ys[r + rs] - ys[r] });
    }
  }
  return { xs, ys, cells };
}

/** Average colour inside a cell (used to keep subject/shading colours from the original document). */
export function cellColour(img: ImageData, c: GridCell): string {
  let r = 0, g = 0, b = 0, n = 0;
  for (let y = c.y + 4; y < c.y + c.h - 4; y += 2)
    for (let x = c.x + 4; x < c.x + c.w - 4; x += 2) {
      const p = (y * img.width + x) * 4;
      const l = (img.data[p] * 299 + img.data[p + 1] * 587 + img.data[p + 2] * 114) / 1000;
      if (l < 150) continue; // skip text
      r += img.data[p]; g += img.data[p + 1]; b += img.data[p + 2]; n++;
    }
  if (!n) return '#ffffff';
  if (r / n > 244 && g / n > 244 && b / n > 244) return '#ffffff';
  const h = (v: number) => Math.round(v / n).toString(16).padStart(2, '0');
  return `#${h(r)}${h(g)}${h(b)}`;
}

/** Group positioned text (PDF text layer or OCR words) into a grid when the document has no ruled lines. */
export interface TextItem {
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
  conf?: number;
}
export function gridFromTextItems(items: TextItem[]): { cells: string[][]; conf: number[][] } {
  const sorted = [...items].filter((i) => i.text.trim()).sort((a, b) => a.y - b.y || a.x - b.x);
  if (!sorted.length) return { cells: [], conf: [] };
  const medH = sorted.map((i) => i.h).sort((a, b) => a - b)[Math.floor(sorted.length / 2)] || 10;
  const lines: TextItem[][] = [];
  for (const it of sorted) {
    const line = lines.find((l) => Math.abs(l[0].y - it.y) < medH * 0.6);
    if (line) line.push(it);
    else lines.push([it]);
  }
  // Column starts: cluster x positions of items across lines.
  const xs = sorted.map((i) => i.x).sort((a, b) => a - b);
  const colStarts: number[] = [];
  for (const x of xs) if (!colStarts.length || x - colStarts[colStarts.length - 1] > medH * 3) colStarts.push(x);
  const colOf = (x: number) => {
    let c = 0;
    for (let i = 0; i < colStarts.length; i++) if (x >= colStarts[i] - medH) c = i;
    return c;
  };
  const cells = lines.map(() => new Array(colStarts.length).fill(''));
  const conf = lines.map(() => new Array(colStarts.length).fill(1));
  lines.forEach((l, r) => {
    for (const it of l.sort((a, b) => a.x - b.x)) {
      const c = colOf(it.x);
      cells[r][c] = (cells[r][c] ? cells[r][c] + ' ' : '') + it.text.trim();
      conf[r][c] = Math.min(conf[r][c], it.conf ?? 1);
    }
  });
  return { cells, conf };
}
