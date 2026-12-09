// Renders build/icon.svg → build/icon.png (1024²) and tray icons, using the Chromium bundled with Playwright.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
// Uses CHROMIUM_PATH if set (e.g. a cloud container's preinstalled Chromium), otherwise Playwright's default browser.
const exe = process.env.CHROMIUM_PATH || (fs.existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : undefined);
const browser = await chromium.launch(exe ? { executablePath: exe } : {});
const page = await browser.newPage();
async function render(svgFile, out, size) {
  const svg = fs.readFileSync(svgFile, 'utf8');
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<html><body style="margin:0;background:transparent">${svg.replace(/width="\d+" height="\d+"/, `width="${size}" height="${size}"`)}</body></html>`);
  await page.screenshot({ path: out, omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } });
}
await render('build/icon.svg', 'build/icon.png', 1024);
await render('build/tray.svg', 'build/trayTemplate.png', 22);
await render('build/tray.svg', 'build/trayTemplate@2x.png', 44);
await render('build/tray.svg', 'build/tray.png', 32);
// PWA / iPhone Home Screen icons (full-bleed square: iOS applies its own rounded mask).
const fullBleed = fs.readFileSync('build/icon.svg', 'utf8').replace('<rect x="100" y="100" width="824" height="824" rx="185" fill="url(#bg)"/>', '<rect width="1024" height="1024" fill="url(#bg)"/>').replace('<rect x="100" y="100" width="824" height="824" rx="185" fill="url(#shine)"/>', '');
fs.writeFileSync('build/icon-square.svg', fullBleed);
await render('build/icon-square.svg', 'public/icon-512-maskable.png', 512);
await render('build/icon-square.svg', 'public/apple-touch-icon.png', 180);
await render('build/icon.svg', 'public/icon-512.png', 512);
await render('build/icon.svg', 'public/icon-192.png', 192);
await browser.close();
console.log('icons written to build/');
