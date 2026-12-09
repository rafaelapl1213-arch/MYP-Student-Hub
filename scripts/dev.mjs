// Development: Vite dev server (hot reload for the UI) + Electron main process.
// Usage: npm run dev
import { spawn } from 'node:child_process';
import { createServer } from 'vite';
import { build } from 'esbuild';
import fs from 'node:fs';

const server = await createServer({ configFile: 'vite.config.ts' });
await server.listen();
const url = server.resolvedUrls.local[0];
console.log('Vite dev server:', url);

fs.mkdirSync('dist-electron/assets', { recursive: true });
const common = { bundle: true, platform: 'node', target: 'node20', format: 'cjs', external: ['electron'], sourcemap: 'inline' };
await build({ ...common, entryPoints: ['electron/main.ts'], outfile: 'dist-electron/main.cjs' });
await build({ ...common, entryPoints: ['electron/preload.ts'], outfile: 'dist-electron/preload.cjs' });
fs.copyFileSync('node_modules/sql.js/dist/sql-wasm.wasm', 'dist-electron/sql-wasm.wasm');
for (const f of ['trayTemplate.png', 'trayTemplate@2x.png', 'tray.png']) if (fs.existsSync('build/' + f)) fs.copyFileSync('build/' + f, 'dist-electron/assets/' + f);

const electronBin = (await import('electron')).default;
const args = process.platform === 'linux' && process.getuid?.() === 0 ? ['--no-sandbox', '.'] : ['.']; // root in Linux containers only
const child = spawn(electronBin, args, { stdio: 'inherit', env: { ...process.env, VITE_DEV_SERVER_URL: url } });
child.on('exit', async (code) => {
  await server.close();
  process.exit(code ?? 0);
});
process.on('SIGINT', () => child.kill());
