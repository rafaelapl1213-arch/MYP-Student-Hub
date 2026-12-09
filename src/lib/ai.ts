import { useEffect, useState } from 'react';
import { api } from './api';
import { useSettings } from './store';
import { uid } from '../../shared/dates';

export interface AiStatus {
  running: boolean;
  version: string;
  models: { name: string; sizeGB: number }[];
  system: { ramGB: number; arch: string; platform: string; appleSilicon: boolean; recommended: string; options: { name: string; label: string; sizeGB: number; minRamGB: number; note: string }[] };
}

export function useAiStatus(poll = false) {
  const settings = useSettings();
  const [status, setStatus] = useState<AiStatus | null>(null);
  const refresh = () => api.ai.status().then((s) => setStatus(s as AiStatus)).catch(() => setStatus(null));
  useEffect(() => {
    refresh();
    if (!poll) return;
    const iv = setInterval(refresh, 8000);
    return () => clearInterval(iv);
  }, [settings.ai.host, poll]);
  const ready = !!(settings.ai.enabled && settings.ai.model && status?.running && status.models.some((m) => m.name === settings.ai.model));
  return { status, refresh, ready, settings: settings.ai };
}

/** Run one prompt through the local model and stream the reply. */
export function streamAi(messages: { role: 'system' | 'user' | 'assistant'; content: string }[], onText: (full: string) => void) {
  const id = uid();
  let full = '';
  const off = api.on('ai:chunk', (c: { id: string; text: string }) => {
    if (c.id !== id) return;
    full += c.text;
    onText(full);
  });
  const promise = api.ai.chat(messages, id).finally(off) as Promise<string>;
  return { id, promise, abort: () => api.ai.abort(id) };
}

export async function aiOnce(prompt: string, system = 'You are a helpful study assistant for an IB MYP Year 5 student. Be accurate and concise.') {
  return streamAi([{ role: 'system', content: system }, { role: 'user', content: prompt }], () => {}).promise;
}

/** Extract the first JSON array from a model reply. */
export function parseJsonArray<T = any>(text: string): T[] {
  const m = text.match(/\[[\s\S]*\]/);
  if (!m) throw new Error('The model did not return a list. Try again.');
  const v = JSON.parse(m[0]);
  if (!Array.isArray(v)) throw new Error('Unexpected reply format');
  return v;
}
