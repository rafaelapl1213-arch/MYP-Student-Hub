// Generates the built-in alarm sounds (original, synthesized here — no third-party audio, free to redistribute).
import fs from 'node:fs';
const RATE = 22050;
function wav(samples) {
  const data = Buffer.alloc(samples.length * 2);
  samples.forEach((s, i) => data.writeInt16LE(Math.max(-1, Math.min(1, s)) * 32767 * 0.8, i * 2));
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + data.length, 4); h.write('WAVE', 8); h.write('fmt ', 12); h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(RATE, 24); h.writeUInt32LE(RATE * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write('data', 36); h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}
function tone(freqs, dur, { decay = 4, start = 0, harmonics = [1] } = {}, out) {
  const n = Math.floor(dur * RATE);
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    const env = Math.min(1, t * 200) * Math.exp(-decay * t);
    let v = 0;
    for (const f of freqs) for (const [k, h] of harmonics.entries()) v += Math.sin(2 * Math.PI * f * (k + 1) * t) * h;
    out[start + i] = (out[start + i] ?? 0) + (v / (freqs.length * harmonics.reduce((a, b) => a + b, 0))) * env;
  }
  return out;
}
const S = {
  chime: () => { const o = new Array(Math.floor(2.2 * RATE)).fill(0); tone([880], 1.4, { decay: 3, harmonics: [1, 0.3] }, o); tone([1318.5], 1.4, { decay: 3, start: Math.floor(0.25 * RATE), harmonics: [1, 0.3] }, o); tone([1760], 1.6, { decay: 2.5, start: Math.floor(0.5 * RATE), harmonics: [1, 0.2] }, o); return o; },
  bell: () => tone([523.25], 2.5, { decay: 1.6, harmonics: [1, 0.6, 0.25, 0.4] }, new Array(Math.floor(2.5 * RATE)).fill(0)),
  digital: () => { const o = new Array(Math.floor(1.6 * RATE)).fill(0); for (let k = 0; k < 4; k++) tone([1046.5], 0.16, { decay: 1, start: Math.floor(k * 0.38 * RATE), harmonics: [1, 0.5, 0.3] }, o); return o; },
  soft: () => tone([392, 493.88, 587.33], 2.4, { decay: 1.8 }, new Array(Math.floor(2.4 * RATE)).fill(0)),
  marimba: () => { const o = new Array(Math.floor(1.8 * RATE)).fill(0); [659.25, 783.99, 987.77, 1318.5].forEach((f, k) => tone([f], 0.9, { decay: 6, start: Math.floor(k * 0.18 * RATE), harmonics: [1, 0.1, 0.4] }, o)); return o; },
};
for (const [name, gen] of Object.entries(S)) fs.writeFileSync(`public/sounds/${name}.wav`, wav(gen()));
console.log('sounds written:', Object.keys(S).join(', '));
