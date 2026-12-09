// Copies the OCR engine + English/Spanish language data into public/ocr so imports work fully offline.
import fs from 'node:fs';
import path from 'node:path';
const out = 'public/ocr';
fs.mkdirSync(path.join(out, 'lang'), { recursive: true });
fs.copyFileSync('node_modules/tesseract.js/dist/worker.min.js', path.join(out, 'worker.min.js'));
for (const f of fs.readdirSync('node_modules/tesseract.js-core')) if (/^tesseract-core.*(lstm)\.(wasm|wasm\.js|js)$/.test(f)) fs.copyFileSync(path.join('node_modules/tesseract.js-core', f), path.join(out, f));
for (const l of ['eng', 'spa']) fs.copyFileSync(`node_modules/@tesseract.js-data/${l}/4.0.0_best_int/${l}.traineddata.gz`, path.join(out, 'lang', `${l}.traineddata.gz`));
console.log('OCR assets copied:', fs.readdirSync(out).join(', '));
