import { useEffect, useMemo, useState } from 'react';
import { Plus, Layers, BookCheck, HelpCircle, Trash2, Pencil, Sparkles, Play, RotateCcw, Check, X, CalendarClock, ArrowLeft, Star } from 'lucide-react';
import { Button, Card, Empty, Field, Input, Modal, PageHeader, Segmented, Select, Textarea, useDialogs, Progress, SubjectDot, cx, Badge, Checkbox, IconButton } from '../components/ui';
import { SubjectSelect, useEditors } from '../components/editors';
import { useNav } from '../lib/nav';
import { useNow, useSubjects, useTable } from '../lib/store';
import { db } from '../lib/api';
import { review, dueCards, deckProgress, type ReviewGrade } from '../../shared/srs';
import { uid, humanDuration, wallMinutes, relativeDay } from '../../shared/dates';
import { fmtDay, fmtTs } from '../lib/format';
import type { Exam, QuizQuestion, Quiz, Flashcard } from '../../shared/schema';
import { useAiStatus, aiOnce, parseJsonArray } from '../lib/ai';

export function Revision() {
  const { route } = useNav();
  const [tab, setTab] = useState<'exams' | 'cards' | 'quizzes'>(route.params.deck ? 'cards' : route.params.quiz ? 'quizzes' : 'exams');
  return (
    <div>
      <PageHeader
        title="Revision"
        subtitle="Exams, flashcards with spaced repetition, and practice quizzes — all offline."
        actions={<Segmented value={tab} onChange={setTab} options={[{ value: 'exams', label: 'Exams', icon: BookCheck }, { value: 'cards', label: 'Flashcards', icon: Layers }, { value: 'quizzes', label: 'Quizzes', icon: HelpCircle }]} />}
      />
      {tab === 'exams' && <Exams initial={route.params.exam} />}
      {tab === 'cards' && <Flashcards initial={route.params.deck} />}
      {tab === 'quizzes' && <Quizzes />}
    </div>
  );
}

/* ---------------- Exams ---------------- */
function Exams({ initial }: { initial?: string }) {
  const exams = useTable('exams');
  const sessions = useTable('study_sessions');
  const { get } = useSubjects();
  const { today } = useNow();
  const ed = useEditors();
  const { navigate } = useNav();
  const { confirm, toast } = useDialogs();
  const [sel, setSel] = useState<string | null>(initial ?? null);
  const [topic, setTopic] = useState('');
  const sorted = [...exams].sort((a, b) => a.date.localeCompare(b.date));
  const upcoming = sorted.filter((e) => e.date >= today);
  const past = sorted.filter((e) => e.date < today).reverse();
  const e = exams.find((x) => x.id === sel) ?? upcoming[0] ?? past[0];
  const up = (p: Partial<Exam>) => e && db.update('exams', e.id, p);

  if (!exams.length) return <div className="card"><Empty icon={BookCheck} title="No exams registered" action={<Button variant="primary" icon={Plus} onClick={() => ed.open({ kind: 'exam', initial: {} })}>Register an exam</Button>}>Add exam dates and topics to track revision progress. The planner will schedule revision before each exam.</Empty></div>;

  const revised = e ? sessions.filter((s) => s.exam_id === e.id && s.status === 'completed').reduce((t, s) => t + (s.actual_minutes || wallMinutes(s.end) - wallMinutes(s.start)), 0) : 0;
  const planned = e ? sessions.filter((s) => s.exam_id === e.id && s.status === 'planned').reduce((t, s) => t + wallMinutes(s.end) - wallMinutes(s.start), 0) : 0;
  const done = e?.topics.filter((t) => t.done).length ?? 0;

  return (
    <div className="grid grid-cols-12 gap-4">
      <div className="col-span-4 space-y-2">
        <Button className="w-full" icon={Plus} onClick={() => ed.open({ kind: 'exam', initial: {} })}>Register exam</Button>
        {[['Upcoming', upcoming], ['Past', past]].map(([label, list]: any) =>
          list.length ? (
            <div key={label}>
              <div className="section-title px-1 py-2">{label}</div>
              {list.map((x: Exam) => {
                const pct = x.topics.length ? (x.topics.filter((t) => t.done).length / x.topics.length) * 100 : 0;
                return (
                  <button key={x.id} onClick={() => setSel(x.id)} className={cx('w-full text-left card p-3 mb-2 transition-shadow', e?.id === x.id ? 'ring-2 ring-accent/40' : 'hover:shadow-pop')}>
                    <div className="flex items-center gap-2 text-[12px] text-muted"><SubjectDot color={get(x.subject_id)?.color} />{get(x.subject_id)?.name ?? 'No subject'}<span className="ml-auto">{relativeDay(x.date, today)}</span></div>
                    <div className="font-medium text-[13.5px] mt-0.5">{x.title}</div>
                    <Progress value={pct} className="mt-2" color={get(x.subject_id)?.color} height={4} />
                  </button>
                );
              })}
            </div>
          ) : null,
        )}
      </div>
      {e && (
        <div className="col-span-8 space-y-4">
          <div className="card p-5">
            <div className="flex items-start justify-between">
              <div>
                <div className="text-[12.5px] text-muted flex items-center gap-1.5"><SubjectDot color={get(e.subject_id)?.color} />{get(e.subject_id)?.name ?? 'No subject'}</div>
                <h2 className="text-[20px] font-semibold tracking-tight mt-0.5">{e.title}</h2>
                <div className="text-[13px] text-muted mt-1">{fmtDay(e.date)}{e.time ? ' · ' + e.time : ''} · {humanDuration(e.duration_minutes)}{e.location ? ' · ' + e.location : ''} · {relativeDay(e.date, today)}</div>
              </div>
              <div className="flex gap-1">
                <IconButton icon={Pencil} label="Edit exam" onClick={() => ed.open({ kind: 'exam', initial: e })} />
                <IconButton icon={Trash2} label="Delete exam" onClick={async () => { if (await confirm({ title: 'Delete exam?', message: 'Topics and progress for this exam will be removed. Linked study sessions are kept.', danger: true, confirmLabel: 'Delete' })) { await db.remove('exams', e.id); setSel(null); } }} />
              </div>
            </div>
            <div className="grid grid-cols-3 gap-4 mt-4">
              <div><div className="text-[12px] text-muted">Topics covered</div><div className="text-[20px] font-semibold tabular">{done}/{e.topics.length}</div><Progress value={e.topics.length ? (done / e.topics.length) * 100 : 0} className="mt-1" /></div>
              <div><div className="text-[12px] text-muted">Revision completed</div><div className="text-[20px] font-semibold tabular">{humanDuration(revised)}</div><Progress value={(revised / Math.max(1, e.revision_minutes_goal)) * 100} className="mt-1" color="rgb(var(--ok))" /></div>
              <div><div className="text-[12px] text-muted">Planned ahead</div><div className="text-[20px] font-semibold tabular">{humanDuration(planned)}</div><div className="text-[11.5px] text-subtle">Goal {humanDuration(e.revision_minutes_goal)}</div></div>
            </div>
            <div className="flex gap-2 mt-4">
              <Button size="sm" icon={CalendarClock} onClick={() => navigate('planner')}>Plan revision</Button>
              <Button size="sm" onClick={() => ed.open({ kind: 'session', initial: { title: 'Revise: ' + e.title, subject_id: e.subject_id, exam_id: e.id } })}>Add session</Button>
            </div>
          </div>
          <Card title="Revision checklist">
            <div className="space-y-0.5">
              {e.topics.map((t, i) => (
                <div key={t.id} className="group flex items-center gap-3 py-1.5 px-1 rounded-md hover:bg-hover">
                  <Checkbox checked={t.done} onChange={(v) => up({ topics: e.topics.map((x, j) => (j === i ? { ...x, done: v } : x)) })} strike label={t.title} />
                  <div className="ml-auto flex items-center gap-0.5" title="Confidence">
                    {[1, 2, 3, 4, 5].map((n) => (
                      <button key={n} aria-label={`Confidence ${n}`} onClick={() => up({ topics: e.topics.map((x, j) => (j === i ? { ...x, confidence: n } : x)) })}>
                        <Star size={13} className={n <= t.confidence ? 'fill-warn text-warn' : 'text-line'} />
                      </button>
                    ))}
                  </div>
                  <button className="opacity-0 group-hover:opacity-100 text-subtle hover:text-danger" aria-label="Remove topic" onClick={() => up({ topics: e.topics.filter((_, j) => j !== i) })}><Trash2 size={13} /></button>
                </div>
              ))}
            </div>
            <form className="mt-2" onSubmit={(ev) => (ev.preventDefault(), topic.trim() && up({ topics: [...e.topics, { id: uid(), title: topic.trim(), done: false, confidence: 0 }] }), setTopic(''))}>
              <Input className="!h-8" placeholder="Add a topic (e.g. “Stoichiometry”) and press Enter" value={topic} onChange={(x) => setTopic(x.target.value)} />
            </form>
            {e.topics.some((t) => t.confidence > 0 && t.confidence <= 2) && <div className="text-[12px] text-muted mt-3">Lowest confidence: {e.topics.filter((t) => t.confidence > 0 && t.confidence <= 2).map((t) => t.title).join(', ')} — prioritise these.</div>}
          </Card>
          <Card title="Exam notes">
            <Textarea rows={4} defaultValue={e.notes} key={e.id} onBlur={(x) => x.target.value !== e.notes && (up({ notes: x.target.value }), toast('Saved'))} placeholder="Format, allowed materials, command terms to practise…" />
          </Card>
        </div>
      )}
    </div>
  );
}

/* ---------------- Flashcards ---------------- */
function Flashcards({ initial }: { initial?: string }) {
  const decks = useTable('decks');
  const cards = useTable('flashcards');
  const { get } = useSubjects();
  const { today } = useNow();
  const { confirm, toast } = useDialogs();
  const ai = useAiStatus();
  const [sel, setSel] = useState<string | null>(initial ?? null);
  const [newDeck, setNewDeck] = useState<{ name: string; subject_id: string | null } | null>(null);
  const [cardEdit, setCardEdit] = useState<Partial<Flashcard> | null>(null);
  const [reviewing, setReviewing] = useState<'due' | 'all' | null>(null);
  const [gen, setGen] = useState<{ text: string; busy: boolean; out: { front: string; back: string }[] } | null>(null);
  const deck = decks.find((d) => d.id === sel);
  const deckCards = cards.filter((c) => c.deck_id === sel);

  if (reviewing && deck) return <ReviewSession cards={reviewing === 'due' ? dueCards(deckCards, today) : deckCards} onExit={() => setReviewing(null)} today={today} />;

  return (
    <div className="grid grid-cols-12 gap-4">
      <div className="col-span-4 space-y-2">
        <Button className="w-full" icon={Plus} onClick={() => setNewDeck({ name: '', subject_id: null })}>New deck</Button>
        {decks.map((d) => {
          const dc = cards.filter((c) => c.deck_id === d.id);
          const due = dueCards(dc, today).length;
          const p = deckProgress(dc);
          return (
            <button key={d.id} onClick={() => setSel(d.id)} className={cx('w-full text-left card p-3', sel === d.id ? 'ring-2 ring-accent/40' : 'hover:shadow-pop')}>
              <div className="flex items-center gap-2 text-[12px] text-muted"><SubjectDot color={get(d.subject_id)?.color} />{get(d.subject_id)?.name ?? 'General'}{due > 0 && <Badge tone="accent" className="ml-auto">{due} due</Badge>}</div>
              <div className="font-medium text-[13.5px] mt-0.5">{d.name}</div>
              <div className="text-[12px] text-subtle mt-0.5">{dc.length} cards · {p.mature} mature</div>
            </button>
          );
        })}
        {!decks.length && <div className="card"><Empty compact icon={Layers} title="No decks yet">Create a deck for each topic you want to memorise.</Empty></div>}
      </div>
      <div className="col-span-8">
        {deck ? (
          <div className="space-y-4">
            <div className="card p-5">
              <div className="flex items-start justify-between">
                <div>
                  <h2 className="text-[19px] font-semibold tracking-tight">{deck.name}</h2>
                  <div className="text-[13px] text-muted">{deckCards.length} cards · {dueCards(deckCards, today).length} due today · {deckProgress(deckCards).pct}% learned</div>
                </div>
                <div className="flex gap-1.5">
                  <IconButton icon={Trash2} label="Delete deck" onClick={async () => { if (await confirm({ title: `Delete “${deck.name}”?`, message: `All ${deckCards.length} cards in this deck will be deleted.`, danger: true, confirmLabel: 'Delete deck' })) { await db.remove('decks', deck.id); setSel(null); } }} />
                </div>
              </div>
              <div className="flex gap-2 mt-4">
                <Button variant="primary" icon={Play} disabled={!dueCards(deckCards, today).length} onClick={() => setReviewing('due')}>Review {dueCards(deckCards, today).length} due</Button>
                <Button icon={RotateCcw} disabled={!deckCards.length} onClick={() => setReviewing('all')}>Practise all</Button>
                <Button icon={Plus} onClick={() => setCardEdit({ deck_id: deck.id })}>Add card</Button>
                {ai.ready && <Button variant="soft" icon={Sparkles} onClick={() => setGen({ text: '', busy: false, out: [] })}>Generate with local AI</Button>}
              </div>
            </div>
            <div className="card divide-y divide-line">
              {deckCards.map((c) => (
                <div key={c.id} className="flex items-start gap-4 px-4 py-3 group">
                  <div className="flex-1 grid grid-cols-2 gap-4 text-[13px]">
                    <div className="font-medium whitespace-pre-wrap">{c.front}</div>
                    <div className="text-muted whitespace-pre-wrap">{c.back}</div>
                  </div>
                  <span className="text-[11.5px] text-subtle whitespace-nowrap">{c.reps ? `next ${c.due}` : 'new'}</span>
                  <div className="opacity-0 group-hover:opacity-100 flex">
                    <IconButton icon={Pencil} label="Edit card" onClick={() => setCardEdit(c)} />
                    <IconButton icon={Trash2} label="Delete card" onClick={async () => (await confirm({ title: 'Delete card?', danger: true, confirmLabel: 'Delete' })) && db.remove('flashcards', c.id)} />
                  </div>
                </div>
              ))}
              {!deckCards.length && <Empty compact icon={Layers} title="No cards in this deck" />}
            </div>
          </div>
        ) : (
          decks.length > 0 && <div className="card"><Empty icon={Layers} title="Choose a deck" /></div>
        )}
      </div>

      <Modal open={!!newDeck} onClose={() => setNewDeck(null)} title="New flashcard deck" width={440} footer={<><Button onClick={() => setNewDeck(null)}>Cancel</Button><Button variant="primary" disabled={!newDeck?.name.trim()} onClick={async () => { const d = await db.create('decks', { name: newDeck!.name.trim(), subject_id: newDeck!.subject_id }); setSel(d.id); setNewDeck(null); }}>Create</Button></>}>
        <div className="space-y-3">
          <Field label="Name"><Input data-autofocus value={newDeck?.name ?? ''} onChange={(e) => setNewDeck({ ...newDeck!, name: e.target.value })} placeholder="e.g. Biology — Cell structure" /></Field>
          <Field label="Subject"><SubjectSelect value={newDeck?.subject_id ?? null} onChange={(v) => setNewDeck({ ...newDeck!, subject_id: v })} /></Field>
        </div>
      </Modal>
      <Modal open={!!cardEdit} onClose={() => setCardEdit(null)} title={cardEdit?.id ? 'Edit card' : 'New card'} width={520}
        footer={<><Button onClick={() => setCardEdit(null)}>Cancel</Button><Button variant="primary" disabled={!cardEdit?.front?.trim() || !cardEdit?.back?.trim()} onClick={async () => {
          try {
            if (cardEdit!.id) await db.update('flashcards', cardEdit!.id, { front: cardEdit!.front, back: cardEdit!.back });
            else await db.create('flashcards', { deck_id: cardEdit!.deck_id!, front: cardEdit!.front!, back: cardEdit!.back!, due: today });
            setCardEdit(cardEdit!.id ? null : { deck_id: cardEdit!.deck_id });
            toast(cardEdit!.id ? 'Card saved' : 'Card added — add another');
          } catch (e: any) { toast(e.message, 'danger'); }
        }}>{cardEdit?.id ? 'Save' : 'Add card'}</Button></>}>
        <div className="space-y-3">
          <Field label="Front (question)"><Textarea data-autofocus rows={3} value={cardEdit?.front ?? ''} onChange={(e) => setCardEdit({ ...cardEdit!, front: e.target.value })} /></Field>
          <Field label="Back (answer)"><Textarea rows={3} value={cardEdit?.back ?? ''} onChange={(e) => setCardEdit({ ...cardEdit!, back: e.target.value })} /></Field>
        </div>
      </Modal>
      <Modal open={!!gen} onClose={() => setGen(null)} title="Generate flashcards with local AI" width={640} description="Runs on your Mac through Ollama. Only the text below is sent to the local model. Always check generated cards for accuracy."
        footer={<><Button onClick={() => setGen(null)}>Cancel</Button>{gen?.out.length ? <Button variant="primary" onClick={async () => { await db.createMany('flashcards', gen.out.map((c) => ({ deck_id: deck!.id, front: c.front.slice(0, 5000), back: c.back.slice(0, 5000), due: today }))); toast(`Added ${gen.out.length} cards`); setGen(null); }}>Add {gen.out.length} cards</Button> : <Button variant="primary" disabled={!gen?.text.trim() || gen?.busy} onClick={async () => {
          setGen({ ...gen!, busy: true });
          try {
            const r = await aiOnce(`Create 8-12 concise flashcards from the study material below for an IB MYP Year 5 student. Reply ONLY with a JSON array of objects with "front" and "back" string fields.\n\n${gen!.text.slice(0, 12000)}`);
            const out = parseJsonArray<{ front: string; back: string }>(r).filter((c) => c && typeof c.front === 'string' && typeof c.back === 'string' && c.front.trim() && c.back.trim());
            setGen({ ...gen!, busy: false, out });
          } catch (e: any) { toast(e.message, 'danger'); setGen({ ...gen!, busy: false }); }
        }}>{gen?.busy ? 'Generating…' : 'Generate'}</Button>}</>}>
        {gen?.out.length ? (
          <div className="space-y-2 max-h-80 overflow-y-auto">{gen.out.map((c, i) => <div key={i} className="grid grid-cols-2 gap-3 text-[13px] border border-line rounded-lg p-2.5"><div className="font-medium">{c.front}</div><div className="text-muted">{c.back}</div></div>)}</div>
        ) : (
          <Textarea rows={10} value={gen?.text ?? ''} onChange={(e) => setGen({ ...gen!, text: e.target.value })} placeholder="Paste notes or a textbook passage…" />
        )}
      </Modal>
    </div>
  );
}

function ReviewSession({ cards, onExit, today }: { cards: Flashcard[]; onExit: () => void; today: string }) {
  const [queue, setQueue] = useState(() => [...cards].sort(() => Math.random() - 0.5));
  const [flip, setFlip] = useState(false);
  const [stats, setStats] = useState({ reviewed: 0, again: 0 });
  const c = queue[0];
  const grade = async (g: ReviewGrade) => {
    if (!c) return;
    const next = review(c, g, today);
    await db.update('flashcards', c.id, { ...next, last_reviewed: new Date().toISOString() });
    setStats((s) => ({ reviewed: s.reviewed + 1, again: s.again + (g === 0 ? 1 : 0) }));
    setQueue((q) => (g === 0 ? [...q.slice(1), { ...c, ...next }] : q.slice(1)));
    setFlip(false);
  };
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === ' ') (e.preventDefault(), setFlip(true));
      if (flip && ['1', '2', '3', '4'].includes(e.key)) grade((+e.key - 1) as ReviewGrade);
      if (e.key === 'Escape') onExit();
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [flip, c]);
  if (!c)
    return (
      <div className="card max-w-xl mx-auto mt-8"><Empty icon={Check} title="Review complete" action={<Button variant="primary" onClick={onExit}>Back to deck</Button>}>{stats.reviewed} reviews · {stats.again} marked “again”. Cards are rescheduled with spaced repetition.</Empty></div>
    );
  return (
    <div className="max-w-2xl mx-auto">
      <div className="flex items-center justify-between mb-4">
        <Button size="sm" variant="ghost" icon={ArrowLeft} onClick={onExit}>End review</Button>
        <span className="text-[12.5px] text-muted">{queue.length} remaining · {stats.reviewed} reviewed</span>
      </div>
      <button className="card w-full min-h-[300px] p-8 flex flex-col items-center justify-center text-center" onClick={() => setFlip(true)}>
        <div className="text-[19px] font-medium whitespace-pre-wrap leading-relaxed">{c.front}</div>
        {flip ? <div className="mt-6 pt-6 border-t border-line w-full text-[16px] text-muted whitespace-pre-wrap animate-in">{c.back}</div> : <div className="mt-8 text-[12.5px] text-subtle">Click or press Space to show the answer</div>}
      </button>
      {flip && (
        <div className="grid grid-cols-4 gap-2 mt-4">
          {(['Again', 'Hard', 'Good', 'Easy'] as const).map((l, i) => (
            <Button key={l} size="lg" variant={i === 2 ? 'primary' : 'secondary'} onClick={() => grade(i as ReviewGrade)} className={i === 0 ? '!text-danger' : ''}>{l} <span className="opacity-50 text-[11px]">{i + 1}</span></Button>
          ))}
        </div>
      )}
    </div>
  );
}

/* ---------------- Quizzes ---------------- */
function Quizzes() {
  const quizzes = useTable('quizzes');
  const attempts = useTable('quiz_attempts');
  const { get } = useSubjects();
  const { confirm, toast } = useDialogs();
  const ai = useAiStatus();
  const [edit, setEdit] = useState<Partial<Quiz> | null>(null);
  const [taking, setTaking] = useState<Quiz | null>(null);
  const [aiGen, setAiGen] = useState<{ topic: string; subject_id: string | null; busy: boolean } | null>(null);

  if (taking) return <TakeQuiz quiz={taking} onExit={() => setTaking(null)} />;
  if (edit) return <QuizBuilder initial={edit} onDone={() => setEdit(null)} />;
  return (
    <div>
      <div className="flex gap-2 mb-4">
        <Button variant="primary" icon={Plus} onClick={() => setEdit({ title: '', questions: [] })}>New quiz</Button>
        {ai.ready && <Button variant="soft" icon={Sparkles} onClick={() => setAiGen({ topic: '', subject_id: null, busy: false })}>Generate practice questions</Button>}
      </div>
      {quizzes.length ? (
        <div className="grid grid-cols-3 gap-3">
          {quizzes.map((q) => {
            const at = attempts.filter((a) => a.quiz_id === q.id).sort((a, b) => b.taken_at.localeCompare(a.taken_at));
            const best = at.length ? Math.max(...at.map((a) => (a.total ? a.score / a.total : 0))) : null;
            return (
              <div key={q.id} className="card p-4 flex flex-col">
                <div className="flex items-center gap-1.5 text-[12px] text-muted"><SubjectDot color={get(q.subject_id)?.color} />{get(q.subject_id)?.name ?? 'General'}</div>
                <div className="font-semibold text-[14px] mt-1">{q.title}</div>
                <div className="text-[12px] text-subtle mt-0.5">{q.questions.length} questions · {at.length} attempt{at.length === 1 ? '' : 's'}{best !== null ? ` · best ${Math.round(best * 100)}%` : ''}</div>
                {at[0] && <div className="text-[11.5px] text-subtle">Last: {at[0].score}/{at[0].total} on {fmtTs(at[0].taken_at)}</div>}
                <div className="flex gap-1.5 mt-auto pt-3">
                  <Button size="sm" variant="primary" icon={Play} disabled={!q.questions.length} onClick={() => setTaking(q)}>Start</Button>
                  <Button size="sm" icon={Pencil} onClick={() => setEdit(q)}>Edit</Button>
                  <IconButton icon={Trash2} label="Delete quiz" onClick={async () => (await confirm({ title: 'Delete quiz?', message: 'The quiz and its attempt history will be deleted.', danger: true, confirmLabel: 'Delete' })) && db.remove('quizzes', q.id)} />
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="card"><Empty icon={HelpCircle} title="No quizzes yet">Build practice quizzes with multiple-choice, true/false and short-answer questions.</Empty></div>
      )}
      <Modal open={!!aiGen} onClose={() => setAiGen(null)} title="Generate practice questions" description="Uses your local Ollama model. Only the topic you type is sent to it. Check answers before relying on them." width={520}
        footer={<><Button onClick={() => setAiGen(null)}>Cancel</Button><Button variant="primary" disabled={!aiGen?.topic.trim() || aiGen?.busy} onClick={async () => {
          setAiGen({ ...aiGen!, busy: true });
          try {
            const r = await aiOnce(`Write 6 practice questions for an IB MYP Year 5 student on: "${aiGen!.topic}". Mix multiple choice and short answer. Reply ONLY with a JSON array; each item: {"type":"mcq"|"short","prompt":string,"options":string[] (4 for mcq, [] for short),"answer":string (for mcq exactly one of the options),"explanation":string}.`);
            const qs: QuizQuestion[] = parseJsonArray<any>(r).filter((q) => q && typeof q.prompt === 'string' && typeof q.answer === 'string').map((q) => ({ id: uid(), type: q.type === 'mcq' && Array.isArray(q.options) && q.options.length >= 2 ? 'mcq' : 'short', prompt: String(q.prompt).slice(0, 5000), options: Array.isArray(q.options) ? q.options.map(String).slice(0, 8) : [], answer: String(q.answer).slice(0, 2000), explanation: String(q.explanation ?? '').slice(0, 5000) }));
            setAiGen(null);
            setEdit({ title: `Practice: ${aiGen!.topic}`.slice(0, 200), subject_id: aiGen!.subject_id, questions: qs });
            toast('Review the generated questions, then save', 'info');
          } catch (e: any) { toast(e.message, 'danger'); setAiGen({ ...aiGen!, busy: false }); }
        }}>{aiGen?.busy ? 'Generating…' : 'Generate'}</Button></>}>
        <div className="space-y-3">
          <Field label="Topic"><Input data-autofocus value={aiGen?.topic ?? ''} onChange={(e) => setAiGen({ ...aiGen!, topic: e.target.value })} placeholder="e.g. Quadratic functions, the causes of WW1" /></Field>
          <Field label="Subject"><SubjectSelect value={aiGen?.subject_id ?? null} onChange={(v) => setAiGen({ ...aiGen!, subject_id: v })} /></Field>
        </div>
      </Modal>
    </div>
  );
}

function QuizBuilder({ initial, onDone }: { initial: Partial<Quiz>; onDone: () => void }) {
  const [q, setQ] = useState<Partial<Quiz>>({ questions: [], ...initial });
  const { toast } = useDialogs();
  const setQuestion = (i: number, p: Partial<QuizQuestion>) => setQ({ ...q, questions: q.questions!.map((x, j) => (j === i ? { ...x, ...p } : x)) });
  const add = (type: QuizQuestion['type']) => setQ({ ...q, questions: [...q.questions!, { id: uid(), type, prompt: '', options: type === 'mcq' ? ['', '', '', ''] : type === 'truefalse' ? ['True', 'False'] : [], answer: type === 'truefalse' ? 'True' : '', explanation: '' }] });
  const save = async () => {
    try {
      const questions = q.questions!.filter((x) => x.prompt.trim()).map((x) => ({ ...x, options: x.type === 'mcq' ? x.options.filter((o) => o.trim()) : x.options }));
      for (const x of questions) if (x.type === 'mcq' && !x.options.includes(x.answer)) throw new Error(`Choose the correct option for “${x.prompt.slice(0, 40)}”.`);
      q.id ? await db.update('quizzes', q.id, { ...q, questions }) : await db.create('quizzes', { ...q, questions });
      toast('Quiz saved');
      onDone();
    } catch (e: any) {
      toast(e.message, 'danger');
    }
  };
  return (
    <div className="max-w-3xl">
      <div className="flex items-center justify-between mb-4">
        <Button variant="ghost" size="sm" icon={ArrowLeft} onClick={onDone}>Back</Button>
        <Button variant="primary" onClick={save} disabled={!q.title?.trim()}>Save quiz</Button>
      </div>
      <div className="card p-4 grid grid-cols-[1fr_220px] gap-3 mb-4">
        <Field label="Quiz title"><Input value={q.title ?? ''} onChange={(e) => setQ({ ...q, title: e.target.value })} /></Field>
        <Field label="Subject"><SubjectSelect value={q.subject_id ?? null} onChange={(v) => setQ({ ...q, subject_id: v })} /></Field>
      </div>
      <div className="space-y-3">
        {q.questions!.map((x, i) => (
          <div key={x.id} className="card p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-[12px] font-semibold text-muted">Question {i + 1} · {x.type === 'mcq' ? 'Multiple choice' : x.type === 'truefalse' ? 'True / false' : 'Short answer'}</span>
              <IconButton icon={Trash2} label="Remove question" onClick={() => setQ({ ...q, questions: q.questions!.filter((_, j) => j !== i) })} />
            </div>
            <Textarea rows={2} placeholder="Question" value={x.prompt} onChange={(e) => setQuestion(i, { prompt: e.target.value })} />
            {x.type === 'mcq' && (
              <div className="space-y-1.5">
                {x.options.map((o, k) => (
                  <div key={k} className="flex items-center gap-2">
                    <input type="radio" name={'ans' + x.id} checked={x.answer === o && !!o} onChange={() => setQuestion(i, { answer: o })} aria-label="Correct answer" className="accent-[rgb(var(--accent))]" />
                    <Input className="!h-8" placeholder={`Option ${k + 1}`} value={o} onChange={(e) => setQuestion(i, { options: x.options.map((y, m) => (m === k ? e.target.value : y)), answer: x.answer === o ? e.target.value : x.answer })} />
                  </div>
                ))}
                <div className="text-[11.5px] text-subtle">Select the radio button next to the correct option.</div>
              </div>
            )}
            {x.type === 'truefalse' && <Segmented size="sm" value={x.answer as any} onChange={(v) => setQuestion(i, { answer: v })} options={[{ value: 'True', label: 'True' }, { value: 'False', label: 'False' }]} />}
            {x.type === 'short' && <Input placeholder="Model answer (matching ignores case and punctuation)" value={x.answer} onChange={(e) => setQuestion(i, { answer: e.target.value })} />}
            <Input placeholder="Explanation shown after answering (optional)" value={x.explanation} onChange={(e) => setQuestion(i, { explanation: e.target.value })} />
          </div>
        ))}
      </div>
      <div className="flex gap-2 mt-4">
        <Button icon={Plus} onClick={() => add('mcq')}>Multiple choice</Button>
        <Button icon={Plus} onClick={() => add('truefalse')}>True / false</Button>
        <Button icon={Plus} onClick={() => add('short')}>Short answer</Button>
      </div>
    </div>
  );
}

export const normalise = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
export function gradeAnswer(q: QuizQuestion, given: string) {
  return q.type === 'short' ? normalise(given) === normalise(q.answer) && !!normalise(given) : given === q.answer;
}

function TakeQuiz({ quiz, onExit }: { quiz: Quiz; onExit: () => void }) {
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [overrides, setOverrides] = useState<Record<string, boolean>>({});
  const [submitted, setSubmitted] = useState(false);
  const [onlyWrong, setOnlyWrong] = useState(false);
  const results = useMemo(() => quiz.questions.map((q) => ({ q, given: answers[q.id] ?? '', correct: overrides[q.id] ?? gradeAnswer(q, answers[q.id] ?? '') })), [answers, overrides, submitted]);
  const score = results.filter((r) => r.correct).length;
  const submit = async () => {
    setSubmitted(true);
    await db.create('quiz_attempts', { quiz_id: quiz.id, score, total: quiz.questions.length, answers: results.map((r) => ({ question_id: r.q.id, given: r.given.slice(0, 2000), correct: r.correct })), taken_at: new Date().toISOString() });
  };
  return (
    <div className="max-w-3xl">
      <div className="flex items-center justify-between mb-4">
        <Button variant="ghost" size="sm" icon={ArrowLeft} onClick={onExit}>Back to quizzes</Button>
        {submitted && <div className="flex items-center gap-3"><span className="text-[15px] font-semibold">Score {score}/{quiz.questions.length} ({Math.round((score / Math.max(1, quiz.questions.length)) * 100)}%)</span><Button size="sm" variant={onlyWrong ? 'soft' : 'secondary'} onClick={() => setOnlyWrong(!onlyWrong)}>Review incorrect</Button></div>}
      </div>
      <h2 className="text-[20px] font-semibold mb-4">{quiz.title}</h2>
      <div className="space-y-3">
        {results.filter((r) => !onlyWrong || !r.correct).map(({ q, given, correct }, i) => (
          <div key={q.id} className={cx('card p-4', submitted && (correct ? 'ring-1 ring-ok/40' : 'ring-1 ring-danger/40'))}>
            <div className="text-[12px] text-muted mb-1">Question {quiz.questions.indexOf(q) + 1}</div>
            <div className="text-[14px] font-medium whitespace-pre-wrap mb-3">{q.prompt}</div>
            {q.type === 'short' ? (
              <Input disabled={submitted} value={given} onChange={(e) => setAnswers({ ...answers, [q.id]: e.target.value })} placeholder="Your answer" />
            ) : (
              <div className="space-y-1.5">
                {q.options.map((o) => (
                  <button key={o} disabled={submitted} onClick={() => setAnswers({ ...answers, [q.id]: o })} className={cx('w-full text-left px-3 py-2 rounded-lg border text-[13.5px] transition-colors', given === o ? 'border-accent bg-accent-soft' : 'border-line hover:bg-hover', submitted && o === q.answer && 'border-ok bg-ok/10')}>{o}</button>
                ))}
              </div>
            )}
            {submitted && (
              <div className="mt-3 text-[13px]">
                <div className={cx('flex items-center gap-1.5 font-medium', correct ? 'text-ok' : 'text-danger')}>{correct ? <Check size={15} /> : <X size={15} />}{correct ? 'Correct' : `Correct answer: ${q.answer}`}</div>
                {q.explanation && <div className="text-muted mt-1">{q.explanation}</div>}
                {q.type === 'short' && <button className="text-[12px] text-accent mt-1 underline" onClick={() => setOverrides({ ...overrides, [q.id]: !correct })}>Mark as {correct ? 'incorrect' : 'correct'}</button>}
              </div>
            )}
          </div>
        ))}
      </div>
      {!submitted && <Button variant="primary" size="lg" className="mt-4" onClick={submit}>Submit answers</Button>}
      {submitted && <div className="text-[12px] text-subtle mt-3">Attempt saved. If you override a short answer, the saved attempt keeps the automatic mark.</div>}
    </div>
  );
}
