import { readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
// @ts-ignore — plain ESM helper shared with the Electron build
import { loadCloudConfig } from './scripts/cloud-config.mjs';

// Strict Content-Security-Policy for the packaged app (dev server needs inline scripts for HMR, so only on build).
const csp = (): Plugin => ({
  name: 'csp',
  apply: 'build',
  transformIndexHtml(html) {
    return html.replace(
      '<!--CSP-->',
      `<meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' data: blob:${process.env.MYP_TARGET === 'web' ? ' https://*.supabase.co wss://*.supabase.co https://generativelanguage.googleapis.com https://api.groq.com https://openrouter.ai https://api.mistral.ai' : ''}; object-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'">`,
    );
  },
});

// Web build: list every built file (except the large OCR language data, cached on first use) so the
// service worker can precache the whole app on install and start fully offline afterwards.
const precache = (): Plugin => ({
  name: 'precache-list',
  apply: 'build',
  generateBundle(_o, bundle) {
    if (process.env.MYP_TARGET !== 'web') return;
    const files = Object.keys(bundle).filter((f) => !f.endsWith('.map')).sort();
    const pub = ['manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png', ...readdirSync(new URL('./public/sounds', import.meta.url)).map((f) => `sounds/${f}`)];
    const all = [...files, ...pub];
    const build = createHash('sha256').update(pkg.version + '\n' + all.join('\n')).digest('hex').slice(0, 12);
    this.emitFile({ type: 'asset', fileName: 'precache.json', source: JSON.stringify({ version: pkg.version, build, files: all }) });
    // The worker's cache name changes whenever any built file changes, so updates replace the old cache.
    const sw = readFileSync(new URL('./web/sw.js', import.meta.url), 'utf8').replace('__BUILD_ID__', `${pkg.version}-${build}`);
    this.emitFile({ type: 'asset', fileName: 'sw.js', source: sw });
  },
});

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));
const web = process.env.MYP_TARGET === 'web';

export default defineConfig(({ mode }) => ({
  base: './',
  plugins: [react(), csp(), precache()],
  define: { __APP_VERSION__: JSON.stringify(pkg.version), __MYP_CLOUD__: JSON.stringify(loadCloudConfig('cloud.config.json', { ...loadEnv(mode, process.cwd(), 'VITE_'), ...process.env })) },
  // Desktop build → dist (loaded by Electron). iPhone/web build → dist-web (static hosting).
  build: { outDir: web ? 'dist-web' : 'dist', emptyOutDir: true, chunkSizeWarningLimit: 2000, target: web ? ['safari16', 'chrome120'] : 'chrome120' },
  server: { port: 5173, strictPort: true },
}));
