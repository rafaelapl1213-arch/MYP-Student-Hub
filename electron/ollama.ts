import os from 'node:os';

/** Optional local AI via Ollama (free, runs on the Mac). Only loopback hosts are allowed by the settings schema. */

export const MODEL_OPTIONS = [
  { name: 'llama3.2:3b', label: 'Llama 3.2 3B', sizeGB: 2.0, minRamGB: 8, note: 'Fast on any Apple Silicon Mac; good for summaries and flashcards.' },
  { name: 'qwen2.5:7b', label: 'Qwen 2.5 7B', sizeGB: 4.7, minRamGB: 16, note: 'Better explanations; needs 16 GB memory to stay responsive.' },
  { name: 'gemma3:12b', label: 'Gemma 3 12B', sizeGB: 8.1, minRamGB: 32, note: 'Highest quality here; slow without 32 GB+ memory.' },
];

export function recommendModel() {
  const ramGB = Math.round(os.totalmem() / 1024 ** 3);
  const appleSilicon = process.platform === 'darwin' && process.arch === 'arm64';
  const fit = [...MODEL_OPTIONS].reverse().find((m) => ramGB >= m.minRamGB) ?? MODEL_OPTIONS[0];
  return { ramGB, arch: process.arch, platform: process.platform, appleSilicon, recommended: fit.name, options: MODEL_OPTIONS };
}

async function fetchJson(url: string, init: RequestInit = {}, timeoutMs = 2500) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { ...init, signal: ctrl.signal });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.json();
  } finally {
    clearTimeout(t);
  }
}

export async function status(host: string) {
  try {
    const v = await fetchJson(`${host}/api/version`);
    const tags = await fetchJson(`${host}/api/tags`);
    return { running: true, version: String(v.version ?? ''), models: (tags.models ?? []).map((m: any) => ({ name: String(m.name), sizeGB: Math.round((Number(m.size) / 1e9) * 10) / 10 })) };
  } catch {
    return { running: false, version: '', models: [] as { name: string; sizeGB: number }[] };
  }
}

const controllers = new Map<string, AbortController>();

async function streamNdjson(url: string, body: unknown, id: string, onLine: (obj: any) => void) {
  const ctrl = new AbortController();
  controllers.set(id, ctrl);
  try {
    const r = await fetch(url, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' }, signal: ctrl.signal });
    if (!r.ok || !r.body) throw new Error(`Ollama returned HTTP ${r.status}`);
    const reader = r.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (line) onLine(JSON.parse(line));
      }
    }
    if (buf.trim()) onLine(JSON.parse(buf));
  } finally {
    controllers.delete(id);
  }
}

export function chat(host: string, model: string, messages: { role: string; content: string }[], id: string, onChunk: (text: string, done: boolean) => void) {
  return streamNdjson(`${host}/api/chat`, { model, messages, stream: true, options: { temperature: 0.4 } }, id, (o) => {
    if (o.error) throw new Error(o.error);
    onChunk(o.message?.content ?? '', !!o.done);
  });
}

export function pull(host: string, model: string, id: string, onProgress: (p: { status: string; completed?: number; total?: number }) => void) {
  return streamNdjson(`${host}/api/pull`, { name: model, stream: true }, id, (o) => {
    if (o.error) throw new Error(o.error);
    onProgress({ status: String(o.status ?? ''), completed: o.completed, total: o.total });
  });
}

export function abort(id: string) {
  controllers.get(id)?.abort();
}
