import { useEffect, useMemo, useRef, useState } from 'react';
import { Send, Sparkles, Cpu, Cloud, Info, Square, Trash2, Plus, MessageSquare, Eye } from 'lucide-react';
import { Button, PageHeader, Segmented, cx, Badge, useDialogs } from '../components/ui';
import { useNav } from '../lib/nav';
import { useNow, useSettings, useSubjects, useTable, useSchedule, useYear, useDayEvents } from '../lib/store';
import { answer, type AssistantAnswer } from '../../shared/insights';
import { useAppData } from '../lib/appdata';
import { useAiStatus, streamAi } from '../lib/ai';
import { Markdown } from '../components/Markdown';
import { api, db } from '../lib/api';
import { lessonsForDate } from '../../shared/timetable';
import { verifySubject, verificationApplies } from '../../shared/verify';
import { useGradeOptions } from './GradesHome';
import { buildContext, composeMessages, cloudChatReady, CONTEXT_LABEL, type ContextPart } from '../../shared/ai';
import type { AiConversation } from '../../shared/schema';

type Mode = 'offline' | 'local' | 'cloud';
type Msg = AiConversation['messages'][number] & { bullets?: string[] };
const SUGGESTIONS = ['What should I work on today?', 'Which assignments are overdue?', 'What deadlines are approaching?', 'Which subject needs more attention?', 'How much work do I have this week?', 'When should I study Chemistry?', 'Which MYP criterion has my lowest recorded performance?'];
const AI_SUGGESTIONS = ['Explain photosynthesis simply', 'Give me 5 practice questions on quadratic equations', 'How do I structure a Criterion D reflection?', 'Make me a revision plan for my next deadlines'];
const MODE_LABEL: Record<Mode, string> = { offline: 'Rule-based', local: 'Local AI', cloud: 'Cloud AI' };

export function Assistant() {
  const d = useAppData();
  const dayEvents = useDayEvents();
  const settings = useSettings();
  const { wall, today } = useNow();
  const { navigate, route } = useNav();
  const params = route.params;
  const { get, active } = useSubjects();
  const { year } = useYear();
  const { confirm } = useDialogs();
  const ai = useAiStatus(true);
  const web = api.platform === 'web';
  const convs = useTable('ai_conversations');
  const tts = useTable('timetables');
  const schedule = useSchedule();
  const { table, opts } = useGradeOptions();
  const [hasKey, setHasKey] = useState(false);
  useEffect(() => {
    api.secret.has('ai_cloud_key').then(setHasKey).catch(() => {});
  }, [settings.ai_cloud]);

  const [convId, setConvId] = useState<string | null>(null);
  const conv = convs.find((c) => c.id === convId) ?? null;
  const [mode, setMode] = useState<Mode>(settings.ai_cloud.consent_chat ? 'cloud' : !web && settings.ai.enabled ? 'local' : 'offline');
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [input, setInput] = useState('');
  const [parts, setParts] = useState<ContextPart[]>([]);
  const [subjectId, setSubjectId] = useState<string | null>(null);
  const [showPreview, setShowPreview] = useState(false);
  const [busy, setBusy] = useState<{ abort: () => void } | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [msgs]);

  // Entry points elsewhere ("Ask AI" in Grades, Subjects, Timetable…) prefill the question and tick the matching
  // context. Nothing is sent until the student presses Send.
  useEffect(() => {
    if (params.prompt) setInput(params.prompt);
    if (params.ctx) setParts(params.ctx.split(',').filter((p: string): p is ContextPart => p in CONTEXT_LABEL));
    if (params.subject) setSubjectId(params.subject);
    if (params.prompt || params.ctx) {
      setConvId(null);
      setMsgs([]);
      // An "Ask AI" entry point needs a real AI: use the one set up, or show its setup card (Offline stays one tap away).
      setMode(settings.ai_cloud.consent_chat ? 'cloud' : !web && settings.ai.enabled ? 'local' : 'cloud');
    }
  }, [route]);

  const lessonsToday = useMemo(
    () => lessonsForDate(tts, today, dayEvents, schedule).filter((l) => l.kind === 'lesson' && l.start).map((l) => ({ start: l.start!, end: l.end ?? '', label: get(l.subject_id)?.name ?? l.label })),
    [tts, today, dayEvents, schedule],
  );
  const verify = useMemo(() => {
    if (!verificationApplies(year?.programme)) return [];
    return active.flatMap((s) => {
      const v = verifySubject(d.assessments, s, opts, table);
      if (!v) return [];
      const t = [v.decimals.length ? 'decimal criterion average' : '', v.boundary ? 'one criterion point below the next grade boundary' : ''].filter(Boolean).join('; ');
      return [{ subject: s.name, text: t }];
    });
  }, [active, d.assessments, opts, table, year?.programme]);
  const ctx = useMemo(() => buildContext(parts, { data: d, nowWall: wall, today, lessonsToday, subjectId, verify }), [parts, d, wall, today, lessonsToday, subjectId, verify]);

  const why = mode === 'cloud' ? cloudChatReady(settings.ai_cloud, hasKey) : mode === 'local' ? (web ? 'Local AI (Ollama) runs in the Mac app.' : ai.ready ? null : !settings.ai.enabled ? 'Local AI is off. It is optional and free: install Ollama, then turn it on in Settings → AI.' : !ai.status?.running ? 'Ollama is not running on this Mac. Open the Ollama app, then come back.' : !settings.ai.model ? 'Choose a model in Settings → AI.' : `The model “${settings.ai.model}” is not downloaded yet.`) : null;

  const open = (c: AiConversation | null) => {
    setConvId(c?.id ?? null);
    setMsgs(c ? (c.messages as Msg[]) : []);
    if (c) setMode(c.provider as Mode);
  };
  const persist = async (all: Msg[]) => {
    const messages = all.map(({ bullets, ...m }) => ({ ...m, text: (m.text + (bullets?.length ? '\n' + bullets.map((b) => '• ' + b).join('\n') : '')).slice(0, 40000) })).slice(-200);
    if (convId) await db.update('ai_conversations', convId, { messages, provider: mode });
    else {
      const c = await db.create('ai_conversations', { title: all[0]?.text.slice(0, 80) || 'Conversation', provider: mode, messages });
      setConvId(c.id);
    }
  };

  const send = async (text: string) => {
    const q = text.trim();
    if (!q || busy || why) return;
    setInput('');
    const at = new Date().toISOString();
    const sent = mode === 'offline' ? [] : ctx;
    const userMsg: Msg = { role: 'user', text: q, mode, context: sent.map((c) => c.part), at };
    if (mode === 'offline') {
      const a: AssistantAnswer = answer(q, d, wall, settings);
      const all = [...msgs, userMsg, { role: 'assistant' as const, text: a.text, bullets: a.bullets, mode, context: [], at }];
      setMsgs(all);
      return void persist(all);
    }
    const history = msgs.filter((m) => m.mode !== 'offline').map((m) => ({ role: m.role, text: m.text }));
    const messages = composeMessages(history, q, sent);
    const base = [...msgs, userMsg];
    setMsgs([...base, { role: 'assistant', text: '', mode, context: [], at }]);
    setParts([]); // context is per message: the next question sends nothing extra unless ticked again
    setShowPreview(false);
    let reply = '';
    try {
      if (mode === 'local') {
        const s = streamAi(messages, (full) => setMsgs([...base, { role: 'assistant', text: full, mode, context: [], at }]));
        setBusy(s);
        reply = await s.promise;
      } else {
        let cancelled = false;
        setBusy({ abort: () => (cancelled = true) });
        reply = await api.aiCloud.chat(messages);
        if (cancelled) reply = '(stopped)';
      }
    } catch (e: any) {
      reply = `⚠️ ${e.message}`;
    } finally {
      setBusy(null);
    }
    const all = [...base, { role: 'assistant' as const, text: reply, mode, context: [], at: new Date().toISOString() }];
    setMsgs(all);
    void persist(all);
  };

  const togglePart = (p: ContextPart) => setParts((x) => (x.includes(p) ? x.filter((y) => y !== p) : [...x, p]));
  const modeOptions = [{ value: 'offline' as Mode, label: 'Offline', icon: Cpu }, ...(web ? [] : [{ value: 'local' as Mode, label: 'Local AI', icon: Sparkles }]), { value: 'cloud' as Mode, label: 'Cloud AI', icon: Cloud }];
  const subtitle = mode === 'offline' ? 'Answers from your own records with fixed rules — not an AI model. Nothing leaves this device.' : mode === 'local' ? `Local AI via Ollama (${settings.ai.model || 'no model chosen'}). Runs entirely on this Mac.` : `Your own ${settings.ai_cloud.model || 'cloud'} key. Only your question, this conversation and what you tick below are sent.`;
  const sorted = [...convs].sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)));

  return (
    <div className="flex gap-4" style={{ height: 'calc(100vh - 70px)' }} data-testid="assistant">
      <aside className="hidden lg:flex w-56 shrink-0 flex-col card p-2" aria-label="Conversations">
        <Button size="sm" icon={Plus} onClick={() => open(null)} className="mb-2">New conversation</Button>
        <div className="flex-1 overflow-y-auto space-y-0.5">
          {sorted.map((c) => (
            <div key={c.id} className={cx('group flex items-center gap-1 rounded-md px-2 py-1.5 text-[12.5px] cursor-pointer', c.id === convId ? 'bg-accent-soft text-accent' : 'hover:bg-hover')} onClick={() => open(c)}>
              <MessageSquare size={13} className="shrink-0 opacity-60" />
              <span className="flex-1 truncate">{c.title}</span>
              <button aria-label={`Delete ${c.title}`} className="opacity-0 group-hover:opacity-100 text-subtle hover:text-danger" onClick={async (e) => { e.stopPropagation(); if (await confirm({ title: 'Delete this conversation?', message: 'Only the conversation is deleted.', danger: true, confirmLabel: 'Delete' })) { await db.remove('ai_conversations', c.id); if (c.id === convId) open(null); } }}><Trash2 size={12} /></button>
            </div>
          ))}
          {!sorted.length && <div className="text-[12px] text-subtle px-2">Conversations are saved here, on your devices.</div>}
        </div>
      </aside>
      <div className="flex-1 min-w-0 flex flex-col">
        <PageHeader
          title="AI Assistant"
          subtitle={subtitle}
          actions={
            <>
              <select aria-label="Conversation" className="input !h-8 lg:hidden max-w-[150px]" value={convId ?? ''} onChange={(e) => open(convs.find((c) => c.id === e.target.value) ?? null)}>
                <option value="">New conversation</option>
                {sorted.map((c) => <option key={c.id} value={c.id}>{c.title.slice(0, 40)}</option>)}
              </select>
              <Segmented value={mode} onChange={(m) => { setMode(m); if (msgs.length) open(null); }} options={modeOptions} />
            </>
          }
        />
        {why && (
          <div className="card p-4 mb-3 flex items-start gap-3" data-testid="ai-setup">
            <Info size={17} className="text-accent shrink-0 mt-0.5" />
            <div className="text-[13px] text-muted flex-1">
              {why}
              {mode === 'cloud' && <div className="mt-1 text-[12px]">Free options: Google Gemini, Groq, OpenRouter or Mistral free tiers — you create your own key. The Offline assistant always works without any key.</div>}
              <div className="mt-2 flex gap-2"><Button size="sm" onClick={() => navigate('settings', { tab: 'ai' })}>Open AI settings</Button><Button size="sm" variant="ghost" onClick={() => setMode('offline')}>Use Offline</Button></div>
            </div>
          </div>
        )}

        <div className="flex-1 overflow-y-auto card p-5 space-y-4">
          {!msgs.length && (
            <div className="h-full flex flex-col items-center justify-center text-center">
              <div className="h-12 w-12 rounded-2xl bg-accent-soft text-accent flex items-center justify-center mb-3">{mode === 'offline' ? <Cpu size={22} /> : <Sparkles size={22} />}</div>
              <div className="font-semibold">{mode === 'offline' ? 'Ask about your workload, deadlines or grades' : 'Ask about a concept, practise, or plan your work'}</div>
              <div className="flex flex-wrap gap-2 justify-center mt-4 max-w-2xl">
                {(mode === 'offline' ? SUGGESTIONS : AI_SUGGESTIONS).map((s) => <button key={s} onClick={() => (mode === 'offline' ? send(s) : setInput(s))} className="chip border border-line hover:bg-hover text-muted !h-8 !px-3">{s}</button>)}
              </div>
            </div>
          )}
          {msgs.map((m, i) => (
            <div key={i} className={cx('flex', m.role === 'user' ? 'justify-end' : 'justify-start')}>
              <div className={cx('max-w-[85%] rounded-2xl px-4 py-2.5 text-[13.5px]', m.role === 'user' ? 'bg-accent text-accent-ink' : 'bg-elev border border-line')}>
                {m.role === 'assistant' && <div className="mb-1"><Badge tone={m.mode === 'offline' ? 'muted' : 'accent'}>{MODE_LABEL[m.mode as Mode]}</Badge></div>}
                {m.role === 'user' && m.context.length > 0 && <div className="text-[11px] opacity-80 mb-1">Shared: {m.context.map((c) => CONTEXT_LABEL[c as ContextPart] ?? c).join(', ')}</div>}
                {m.mode !== 'offline' && m.role === 'assistant' ? <Markdown text={m.text || '…'} /> : <div className="whitespace-pre-wrap">{m.text}</div>}
                {m.bullets && (
                  <ul className="mt-1.5 space-y-1 list-disc pl-4">
                    {m.bullets.map((b, k) => <li key={k} className={SUGGESTIONS.includes(b) ? 'cursor-pointer text-accent hover:underline' : ''} onClick={() => SUGGESTIONS.includes(b) && send(b)}>{b}</li>)}
                  </ul>
                )}
              </div>
            </div>
          ))}
          <div ref={endRef} />
        </div>

        {mode !== 'offline' && (
          <div className="mt-2 text-[12px]" data-testid="ai-context">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-subtle">Include with this message:</span>
              {(Object.keys(CONTEXT_LABEL) as ContextPart[]).filter((p) => p !== 'subject' || subjectId).filter((p) => p !== 'verify' || verify.length).map((p) => (
                <button key={p} type="button" aria-pressed={parts.includes(p)} onClick={() => togglePart(p)} className={cx('chip border !h-7 !px-2.5', parts.includes(p) ? 'border-accent bg-accent-soft text-accent' : 'border-line text-muted hover:bg-hover')}>
                  {p === 'subject' ? `${get(subjectId)?.name ?? 'Subject'} details` : CONTEXT_LABEL[p]}
                </button>
              ))}
              <button type="button" className="ml-auto inline-flex items-center gap-1 text-accent" onClick={() => setShowPreview((x) => !x)}><Eye size={13} /> {showPreview ? 'Hide' : 'Preview'} what is sent</button>
            </div>
            {showPreview && (
              <pre className="mt-2 max-h-48 overflow-auto rounded-lg bg-hover p-2.5 text-[11.5px] whitespace-pre-wrap" data-testid="ai-preview">
                {`Your question${msgs.some((m) => m.mode !== 'offline') ? ' + earlier messages in this conversation' : ''}${ctx.length ? '\n\n' + ctx.map((c) => `## ${c.label}\n${c.text}`).join('\n\n') : '\n\nNo records — only what you type.'}`}
              </pre>
            )}
          </div>
        )}
        <form className="mt-2 flex gap-2" onSubmit={(e) => (e.preventDefault(), send(input))}>
          <input value={input} onChange={(e) => setInput(e.target.value)} disabled={!!why} className="input !h-11 flex-1" placeholder={mode === 'offline' ? 'e.g. What should I work on today?' : 'Ask anything about your studies…'} aria-label="Message" />
          {busy ? <Button size="lg" icon={Square} onClick={() => busy.abort()}>Stop</Button> : <Button size="lg" variant="primary" icon={Send} type="submit" disabled={!input.trim() || !!why}>Send</Button>}
        </form>
      </div>
    </div>
  );
}
