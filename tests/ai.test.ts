import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { buildContext, composeMessages, cloudChat, cloudChatReady, PROVIDER_PRESETS, PRESET_HOSTS, SYSTEM_PROMPT } from '../shared/ai';
import { subjectSchema, assignmentSchema, assessmentSchema, aiConversationSchema, defaultSettings } from '../shared/schema';

const base = { created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' };
const phys = subjectSchema.parse({ id: 's1', ...base, name: 'Physics', target_grade: 7 });
const chem = subjectSchema.parse({ id: 's2', ...base, name: 'Chemistry' });
const data = {
  subjects: [phys, chem],
  assignments: [assignmentSchema.parse({ id: 'a1', ...base, title: 'Lab report', subject_id: 's1', due_date: '2026-03-12' }), assignmentSchema.parse({ id: 'a2', ...base, title: 'Old essay', subject_id: 's2', due_date: '2026-03-01' })],
  assessments: [assessmentSchema.parse({ id: 'g1', ...base, subject_id: 's1', title: 'Test', date: '2026-02-01', levels: { A: 6, B: 6, C: 7, D: 6 } })],
  exams: [], sessions: [], events: [], focus: [],
} as any;
const X = { data, nowWall: '2026-03-10T09:00', today: '2026-03-10', lessonsToday: [{ start: '08:30', end: '09:20', label: 'Physics' }], subjectId: 's1', verify: [{ subject: 'Physics', text: 'decimal criterion average' }] };

describe('AI context: only what the student ticks is sent', () => {
  it('nothing is included by default', () => {
    expect(buildContext([], X)).toEqual([]);
    const m = composeMessages([], 'Explain momentum', []);
    expect(m.at(-1)!.content).toBe('Explain momentum');
    expect(JSON.stringify(m)).not.toMatch(/Lab report|Physics: indicative/);
  });
  it('each part adds only its own section; preview text is exactly what is sent', () => {
    const c = buildContext(['deadlines'], X);
    expect(c.map((x) => x.part)).toEqual(['deadlines']);
    expect(c[0].text).toMatch(/Old essay/);
    expect(c[0].text).toMatch(/Lab report/);
    expect(c[0].text).not.toMatch(/indicative/);
    const sent = composeMessages([], 'Plan my week', c).at(-1)!.content;
    expect(sent).toContain(c[0].text);
    expect(sent).toMatch(/<student_records>[\s\S]*<\/student_records>/);
  });
  it('grades are always labelled as estimates; subject part needs a subject; timetable and verify parts', () => {
    expect(buildContext(['grades'], X)[0].text).toMatch(/Physics: indicative \d \(an estimate, not an official grade\), target 7/);
    expect(buildContext(['subject'], { ...X, subjectId: null })).toEqual([]);
    expect(buildContext(['subject'], X)[0].text).toMatch(/Subject: Physics[\s\S]*Lab report/);
    expect(buildContext(['timetable'], X)[0].text).toMatch(/08:30–09:20 Physics/);
    expect(buildContext(['verify', 'verify'], X)).toHaveLength(1);
  });
  it('the system prompt forbids writing graded work and implying grade entitlement; history is capped', () => {
    expect(SYSTEM_PROMPT).toMatch(/Never write graded work/);
    expect(SYSTEM_PROMPT).toMatch(/never suggest a student is entitled/);
    const h = Array.from({ length: 50 }, (_, i) => ({ role: (i % 2 ? 'assistant' : 'user') as 'user' | 'assistant', text: 'm' + i }));
    expect(composeMessages(h, 'q', [])).toHaveLength(22);
  });
});

describe('cloud AI: own key, explicit consent, honest errors', () => {
  const s = defaultSettings().ai_cloud;
  it('is off by default and needs consent, a provider and a key', () => {
    expect(s.enabled).toBe(false);
    expect(s.consent_chat).toBe(false);
    expect(cloudChatReady(s, true)).toMatch(/off/);
    expect(cloudChatReady({ ...s, consent_chat: true, enabled: true }, true)).toMatch(/provider/);
    expect(cloudChatReady({ ...s, consent_chat: true, enabled: true, base_url: 'https://x/v1', model: 'm' }, false)).toMatch(/your own API key/);
    expect(cloudChatReady({ ...s, consent_chat: true, enabled: true, base_url: 'https://x/v1', model: 'm' }, true)).toBeNull();
  });
  it('sends one OpenAI-compatible request with the student’s key', async () => {
    let req: any;
    const f: any = async (url: string, init: any) => ((req = { url, init }), { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: 'Hi' } }] }) });
    expect(await cloudChat(f, 'https://api.groq.com/openai/v1/', 'llama', 'KEY', [{ role: 'user', content: 'q' }])).toBe('Hi');
    expect(req.url).toBe('https://api.groq.com/openai/v1/chat/completions');
    expect(req.init.headers.authorization).toBe('Bearer KEY');
    expect(JSON.parse(req.init.body)).toMatchObject({ model: 'llama', messages: [{ role: 'user', content: 'q' }] });
  });
  it('explains rate limits and bad keys', async () => {
    const f = (status: number): any => async () => ({ ok: false, status, json: async () => ({}) });
    await expect(cloudChat(f(429), 'https://x', 'm', 'k', [])).rejects.toThrow(/free limit/);
    await expect(cloudChat(f(401), 'https://x', 'm', 'k', [])).rejects.toThrow(/rejected the API key/);
  });
  it('presets are free-tier, https, contain no keys, and the iPhone build allows exactly their hosts', () => {
    for (const p of PROVIDER_PRESETS) {
      expect(p.base_url).toMatch(/^https:\/\//);
      expect(Object.keys(p).sort()).toEqual(['base_url', 'id', 'keys', 'label', 'model', 'note']);
    }
    const vite = fs.readFileSync(path.join(__dirname, '../vite.config.ts'), 'utf8');
    for (const h of PRESET_HOSTS) expect(vite).toContain(`https://${h}`);
  });
  it('no API key or secret is bundled anywhere in the source', () => {
    const roots = ['src', 'shared', 'electron', 'web', 'scripts', 'public'].map((d) => path.join(__dirname, '..', d));
    const bad = /AIza[0-9A-Za-z_-]{35}|\bsk-[A-Za-z0-9]{24,}|\bgsk_[A-Za-z0-9]{24,}|sb_secret_[A-Za-z0-9]{16,}|sk-or-v1-[a-f0-9]{20,}/;
    const hits: string[] = [];
    const walk = (d: string) => {
      if (!fs.existsSync(d)) return;
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) walk(p);
        else if (/\.(ts|tsx|js|mjs|json|html)$/.test(e.name)) {
          // Deliberately fake keys used to test refusal (alphabet sequences) are allowed.
          const found = (fs.readFileSync(p, 'utf8').match(new RegExp(bad.source, 'g')) ?? []).filter((k) => !/abcdefghij/.test(k));
          if (found.length) hits.push(p);
        }
      }
    };
    roots.forEach(walk);
    expect(hits).toEqual([]);
  });
});

describe('saved conversations', () => {
  it('parse with defaults and never touch grades', () => {
    const c = aiConversationSchema.parse({ id: 'c', ...base, messages: [{ role: 'user', text: 'hi', mode: 'cloud', context: ['grades'] }] });
    expect(c.provider).toBe('offline');
    expect(c.messages[0].context).toEqual(['grades']);
    expect(() => aiConversationSchema.parse({ id: 'c', ...base, messages: Array.from({ length: 201 }, () => ({ role: 'user', text: 'x' })) })).toThrow();
  });
});
