import fs from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';

export type RenderedImage = { buf: Buffer; raw: { data: Buffer; width: number; height: number } };

/** Render HTML to a PNG with the Chromium available on this machine (Playwright-managed or CHROMIUM_PATH). */
export async function renderHtml(html: string, width: number, height: number): Promise<RenderedImage> {
  const { chromium } = await import('playwright-core');
  const exe = process.env.CHROMIUM_PATH || (fs.existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : undefined);
  const browser = await chromium.launch(exe ? { executablePath: exe } : {});
  try {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
    await page.setContent(html);
    const buf = await page.screenshot({ fullPage: false });
    const png = PNG.sync.read(buf);
    return { buf, raw: { data: png.data, width: png.width, height: png.height } };
  } finally {
    await browser.close();
  }
}

/** Synthetic timetable in the same visual style as a typical school export (no real student data). */
export const SYNTHETIC_TIMETABLE = `<html><body style="margin:20px;font-family:Arial;font-size:15px;background:#fff">
<table style="border-collapse:collapse;text-align:center" cellpadding="8">
<tr>${['P', 'Monday A', 'Tuesday A', 'Wednesday A', 'Thursday A', 'Friday A'].map((h) => `<th style="border:2px solid #999;width:${h === 'P' ? 70 : 190}px;height:40px">${h}</th>`).join('')}</tr>
<tr><td style="border:2px solid #999;height:90px">Reg<br>07:00</td>${[1, 2, 3, 4, 5].map(() => `<td style="border:2px solid #999">Registration<br>10Z<br>Mr Lopez<br>H8</td>`).join('')}</tr>
<tr><td style="border:2px solid #999;height:90px">P1<br>07:10</td>
 <td style="border:2px solid #999" rowspan="2">Chemistry<br>10/Sci B Chem/ABC<br>Ms Rivera<br>64</td>
 <td style="border:2px solid #999">Geography<br>10Op1/Geo/DEF<br>Ms Santos<br>H1</td>
 <td style="border:2px solid #999">English<br>10/English/GHI<br>Ms Cruz<br>40</td>
 <td style="border:2px solid #999;background:#dbe7f3">Physics<br>10/Sci A Phys/JKL<br>Mr Ortiz<br>56A</td>
 <td style="border:2px solid #999">Spanish<br>10D/Spanish<br>Ms Diaz<br>45</td></tr>
<tr><td style="border:2px solid #999;height:90px">P2<br>08:00</td>
 <td style="border:2px solid #999">Geography<br>10Op1/Geo/DEF<br>Ms Santos<br>H1</td>
 <td style="border:2px solid #999">Physics<br>10/Sci A Phys/JKL<br>Mr Ortiz<br>56A</td>
 <td style="border:2px solid #999;background:#dbe7f3">Physics<br>10/Sci A Phys/JKL<br>Mr Ortiz<br>56A</td>
 <td style="border:2px solid #999">Mathematics<br>10/Maths/MNO<br>Mrs Reyes<br>T1</td></tr>
<tr><td style="border:2px solid #999;height:60px">Break<br>08:50</td><td colspan="5" style="border:2px solid #999"></td></tr>
<tr><td style="border:2px solid #999;height:90px">P3<br>09:10</td>
 <td style="border:2px solid #999">Study Period</td>
 <td style="border:2px solid #999">Mathematics<br>10/Maths/MNO<br>Mrs Reyes<br>T1</td>
 <td style="border:2px solid #999">Spanish<br>10D/Spanish<br>Ms Diaz<br>45</td>
 <td style="border:2px solid #999;background:#dbe7f3">History<br>10/History1/PQR<br>Mr Flores<br>H5</td>
 <td style="border:2px solid #999">Free</td></tr>
</table></body></html>`;

/**
 * The synthetic timetable as a committed PNG, so the OCR tests need no browser and give the same result on
 * Linux and macOS (fonts differ between systems). Regenerate with: MYP_REGEN_FIXTURES=1 npx vitest run tests/timetable-import.test.ts
 */
export async function syntheticTimetableImage(): Promise<RenderedImage> {
  const file = path.join(__dirname, '..', 'fixtures', 'synthetic-timetable.png');
  if (process.env.MYP_REGEN_FIXTURES === '1' || !fs.existsSync(file)) fs.writeFileSync(file, (await renderHtml(SYNTHETIC_TIMETABLE, 1300, 720)).buf);
  const buf = fs.readFileSync(file);
  const png = PNG.sync.read(buf);
  return { buf, raw: { data: png.data, width: png.width, height: png.height } };
}
