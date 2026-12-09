import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { loadCloudConfig } from './cloud-config.mjs';

const out = 'dist-electron';
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
const common = { bundle: true, platform: 'node', target: 'node20', format: 'cjs', external: ['electron'], sourcemap: false, minify: false, logLevel: 'warning', define: { __MYP_CLOUD__: JSON.stringify(loadCloudConfig()) } };
await build({ ...common, entryPoints: ['electron/main.ts'], outfile: `${out}/main.cjs` });
await build({ ...common, entryPoints: ['electron/preload.ts'], outfile: `${out}/preload.cjs` });
fs.copyFileSync('node_modules/sql.js/dist/sql-wasm.wasm', `${out}/sql-wasm.wasm`);
fs.mkdirSync(`${out}/assets`, { recursive: true });
for (const f of ['trayTemplate.png', 'trayTemplate@2x.png', 'tray.png']) if (fs.existsSync(path.join('build', f))) fs.copyFileSync(path.join('build', f), `${out}/assets/${f}`);
console.log('electron main/preload built →', out);
