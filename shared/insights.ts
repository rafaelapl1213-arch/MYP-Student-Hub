import type { Assessment, Assignment, Exam, FocusLog, StudySession, Subject, Settings, CalEvent } from './schema';
import { addDays, diffDays, dueWall, humanDuration, relativeDay, startOfWeek, wallMinutes } from './dates';
import { summariseSubject } from './grades';
import { generatePlan, workloadByDay } from './planner';

export interface AppData {
  subjects: Subject[];
  assignments: Assignment[];
  assessments: Assessment[];
  exams: Exam[];
  sessions: StudySession[];
  events: CalEvent[];
  focus: FocusLog[];
}

export const active = (a: Assignment) => !a.archived && a.status !== 'done';
export function isOverdue(a: Assignment, nowWall: string) {
  return active(a) && !!a.due_date && dueWall(a.due_date, a.due_time) < nowWall;
}
export function overdue(d: AppData, nowWall: string) {
  return d.assignments.filter((a) => isOverdue(a, nowWall)).sort((a, b) => (a.due_date! < b.due_date! ? -1 : 1));
}
export function upcoming(d: AppData, nowWall: string, days = 7) {
  const today = nowWall.slice(0, 10);
  const limit = addDays(today, days);
  return d.assignments
    .filter((a) => active(a) && a.due_date && dueWall(a.due_date, a.due_time) >= nowWall && a.due_date <= limit)
    .sort((a, b) => dueWall(a.due_date!, a.due_time).localeCompare(dueWall(b.due_date!, b.due_time)));
}

/** Minutes studied per subject (focus timer logs + completed sessions) since `fromDate`. */
export function studyMinutesBySubject(d: AppData, fromDate: string) {
  const m = new Map<string | null, number>();
  for (const f of d.focus) if (f.kind === 'focus' && f.started_at.slice(0, 10) >= fromDate) m.set(f.subject_id, (m.get(f.subject_id) ?? 0) + f.focus_minutes);
  for (const s of d.sessions)
    if (s.status === 'completed' && s.start.slice(0, 10) >= fromDate) m.set(s.subject_id, (m.get(s.subject_id) ?? 0) + (s.actual_minutes || wallMinutes(s.end) - wallMinutes(s.start)));
  return m;
}

export interface Recommendation {
  id: string;
  title: string;
  detail: string;
  tone: 'urgent' | 'warn' | 'info' | 'good';
  action?: { label: string; page: string; params?: Record<string, string> };
}

/** Rule-based recommendations derived only from recorded data. */
export function recommendations(d: AppData, nowWall: string, settings?: Settings): Recommendation[] {
  const today = nowWall.slice(0, 10);
  const recs: Recommendation[] = [];
  const od = overdue(d, nowWall);
  if (od.length)
    recs.push({
      id: 'overdue',
      title: `${od.length} overdue assignment${od.length === 1 ? '' : 's'}`,
      detail: `Start with “${od[0].title}” (due ${od[0].due_date}). Finish it or agree a new date with your teacher, then update the due date.`,
      tone: 'urgent',
      action: { label: 'Open assignment', page: 'assignment', params: { id: od[0].id } },
    });
  const soon = upcoming(d, nowWall, 2).filter((a) => a.priority === 'high' || a.priority === 'urgent' || a.type !== 'homework');
  for (const a of soon.slice(0, 2)) {
    const left = Math.max(0, a.estimated_minutes - a.actual_minutes);
    recs.push({
      id: 'soon-' + a.id,
      title: `${a.title} is due ${relativeDay(a.due_date!, today)}`,
      detail: left ? `About ${humanDuration(left)} of work left based on your estimate.` : 'Your estimate says it is nearly done — review and submit.',
      tone: 'warn',
      action: { label: 'Open', page: 'assignment', params: { id: a.id } },
    });
  }
  const noEstimate = d.assignments.filter((a) => active(a) && a.due_date && a.estimated_minutes === 0);
  if (noEstimate.length) recs.push({ id: 'estimates', title: 'Add time estimates', detail: `${noEstimate.length} assignment(s) have no time estimate, so the planner cannot schedule them.`, tone: 'info', action: { label: 'Assignments', page: 'assignments' } });

  const exams = d.exams.filter((e) => e.date >= today && diffDays(e.date, today) <= 21).sort((a, b) => a.date.localeCompare(b.date));
  for (const e of exams.slice(0, 2)) {
    const open = e.topics.filter((t) => !t.done).length;
    recs.push({
      id: 'exam-' + e.id,
      title: `${e.title} ${relativeDay(e.date, today)}`,
      detail: open ? `${open} of ${e.topics.length} revision topics still open.` : e.topics.length ? 'All topics checked off — use flashcards and practice quizzes to consolidate.' : 'Add the topics you need to revise to track progress.',
      tone: diffDays(e.date, today) <= 7 ? 'warn' : 'info',
      action: { label: 'Revision', page: 'revision' },
    });
  }

  const missed = d.sessions.filter((s) => s.status === 'planned' && s.recurrence === 'none' && s.end < nowWall);
  if (missed.length) recs.push({ id: 'missed', title: `${missed.length} missed study session${missed.length === 1 ? '' : 's'}`, detail: 'Mark them completed, or let the planner suggest a replacement time.', tone: 'warn', action: { label: 'Planner', page: 'planner' } });

  // Subject attention: lowest indicative grade vs target, only from real records.
  const gaps: { s: Subject; gap: number; grade: number }[] = [];
  for (const s of d.subjects.filter((x) => !x.archived)) {
    const sum = summariseSubject(d.assessments, s);
    if (sum.indicativeGrade !== null && s.target_grade && sum.indicativeGrade < s.target_grade) gaps.push({ s, gap: s.target_grade - sum.indicativeGrade, grade: sum.indicativeGrade });
  }
  gaps.sort((a, b) => b.gap - a.gap);
  if (gaps[0])
    recs.push({
      id: 'gap',
      title: `${gaps[0].s.name}: indicative ${gaps[0].grade}, target ${gaps[0].s.target_grade}`,
      detail: 'Use the grade simulator to see which criteria would close the gap fastest.',
      tone: 'info',
      action: { label: 'Open subject', page: 'subject', params: { id: gaps[0].s.id } },
    });

  const weekAgo = addDays(today, -7);
  const studied = [...studyMinutesBySubject(d, weekAgo).values()].reduce((a, b) => a + b, 0);
  const plannedAhead = d.sessions.filter((s) => s.status === 'planned' && s.start >= nowWall).length;
  if (!plannedAhead && d.assignments.some((a) => active(a) && a.due_date))
    recs.push({ id: 'plan', title: 'No study sessions planned', detail: 'Generate a plan so your deadlines are spread across the week.', tone: 'info', action: { label: 'Open planner', page: 'planner' } });
  if (studied > 0 && !od.length) recs.push({ id: 'studied', title: `${humanDuration(studied)} studied in the last 7 days`, detail: 'Logged from the focus timer and completed sessions.', tone: 'good' });
  void settings;
  return recs;
}

/* ---------------- Offline rule-based assistant ---------------- */

export interface AssistantAnswer {
  text: string;
  bullets?: string[];
  intent: string;
}

const intents: { id: string; re: RegExp }[] = [
  { id: 'overdue', re: /overdue|late|missed (deadline|work)|behind/i },
  { id: 'today', re: /(work on|do|focus on|start).*(today|now|tonight)|what should i|priorit/i },
  { id: 'when_study', re: /when (should|can|do) i (study|revise|work on)/i },
  { id: 'deadlines', re: /deadline|due|upcoming|coming up|next/i },
  { id: 'workload', re: /how much|workload|busy|hours of work|this week/i },
  { id: 'lowest_criterion', re: /criterion|criteria|lowest|weakest/i },
  { id: 'attention', re: /subject.*(attention|focus|improv)|need(s)? (more )?(attention|work)|struggl/i },
  { id: 'exams', re: /exam|test|revision|revise/i },
  { id: 'grades', re: /grade|mark|score|level/i },
  { id: 'studied', re: /studied|study time|focus time|how long have i/i },
];

export function detectIntent(q: string): string {
  for (const i of intents) if (i.re.test(q)) return i.id;
  return 'help';
}

function findSubject(q: string, subjects: Subject[]) {
  const lower = q.toLowerCase();
  return subjects.find((s) => lower.includes(s.name.toLowerCase())) ?? subjects.find((s) => s.name.length > 3 && lower.includes(s.name.toLowerCase().slice(0, 4)));
}

export function answer(q: string, d: AppData, nowWall: string, settings: Settings): AssistantAnswer {
  const today = nowWall.slice(0, 10);
  const name = (id: string | null) => d.subjects.find((s) => s.id === id)?.name ?? 'No subject';
  const fmtA = (a: Assignment) => `${a.title} — ${name(a.subject_id)}, due ${a.due_date}${a.due_time ? ' ' + a.due_time : ''} (${relativeDay(a.due_date!, today)})`;
  const subject = findSubject(q, d.subjects);
  const intent = subject && /when|schedule|study|revise/i.test(q) ? 'when_study' : detectIntent(q);

  switch (intent) {
    case 'overdue': {
      const od = overdue(d, nowWall);
      if (!od.length) return { intent, text: 'You have no overdue assignments.' };
      return { intent, text: `You have ${od.length} overdue assignment${od.length === 1 ? '' : 's'}:`, bullets: od.map(fmtA) };
    }
    case 'today': {
      const plan = generatePlan({ now: nowWall, assignments: d.assignments, exams: d.exams, sessions: d.sessions, events: d.events, study: settings.study, horizonDays: 7, subjectName: name });
      const todaysSessions = d.sessions.filter((s) => s.status === 'planned' && s.start.slice(0, 10) === today);
      const bullets = [
        ...overdue(d, nowWall).slice(0, 3).map((a) => `Overdue: ${a.title} (${name(a.subject_id)})`),
        ...todaysSessions.map((s) => `Planned ${s.start.slice(11)}–${s.end.slice(11)}: ${s.title}`),
        ...plan.priorities.slice(0, 4).map((p) => `${p.title} — ${p.why}`),
      ];
      if (!bullets.length) return { intent, text: 'Nothing is due and nothing is planned. Consider reviewing flashcards or getting ahead on a long-term project.' };
      return { intent, text: 'Based on your deadlines, priorities and plan, focus on these in order:', bullets: [...new Set(bullets)].slice(0, 7) };
    }
    case 'deadlines': {
      const up = upcoming(d, nowWall, 14);
      const ex = d.exams.filter((e) => e.date >= today && diffDays(e.date, today) <= 14);
      if (!up.length && !ex.length) return { intent, text: 'No deadlines or exams in the next 14 days.' };
      return { intent, text: 'Deadlines in the next 14 days:', bullets: [...up.map(fmtA), ...ex.map((e) => `Exam: ${e.title} — ${e.date} (${relativeDay(e.date, today)})`)] };
    }
    case 'workload': {
      const ws = startOfWeek(today, settings.appearance.week_starts_monday);
      const wl = workloadByDay(d.assignments, today, Math.max(1, 7 - diffDays(today, ws)));
      const total = wl.reduce((s, x) => s + x.minutes, 0);
      const count = wl.reduce((s, x) => s + x.count, 0);
      const busiest = [...wl].sort((a, b) => b.minutes - a.minutes)[0];
      const planned = d.sessions.filter((s) => s.status === 'planned' && s.start >= nowWall && s.start.slice(0, 10) < addDays(ws, 7)).reduce((t, s) => t + wallMinutes(s.end) - wallMinutes(s.start), 0);
      if (!count) return { intent, text: 'No assignments are due for the rest of this week.' };
      return {
        intent,
        text: `${count} assignment${count === 1 ? '' : 's'} due for the rest of this week, about ${humanDuration(total)} of estimated work remaining.`,
        bullets: [busiest && busiest.minutes ? `Heaviest day: ${busiest.date} (${humanDuration(busiest.minutes)})` : '', `Study time already planned: ${humanDuration(planned)}`].filter(Boolean),
      };
    }
    case 'when_study': {
      if (!subject) return { intent, text: 'Which subject? Try “When should I study Chemistry?”' };
      const planned = d.sessions.filter((s) => s.subject_id === subject.id && s.status === 'planned' && s.start >= nowWall).sort((a, b) => a.start.localeCompare(b.start));
      if (planned.length) return { intent, text: `You already have ${subject.name} sessions planned:`, bullets: planned.slice(0, 5).map((s) => `${s.start.replace('T', ' ')}–${s.end.slice(11)}: ${s.title}`) };
      const plan = generatePlan({ now: nowWall, assignments: d.assignments, exams: d.exams, sessions: d.sessions, events: d.events, study: settings.study, horizonDays: 14, subjectName: name });
      const blocks = plan.blocks.filter((b) => b.subject_id === subject.id);
      if (blocks.length) return { intent, text: `The planner would schedule ${subject.name} at:`, bullets: blocks.slice(0, 5).map((b) => `${b.start.replace('T', ' ')}–${b.end.slice(11)} — ${b.reason}`) };
      return { intent, text: `Nothing in ${subject.name} needs scheduled work in the next two weeks. Your next free study window would be a good time for review.` };
    }
    case 'lowest_criterion': {
      const rows: { s: string; c: string; v: number; n: string }[] = [];
      for (const s of d.subjects) {
        const sum = summariseSubject(d.assessments, s);
        for (const c of sum.criteria) if (c.mean !== null) rows.push({ s: s.name, c: c.criterion, v: c.mean, n: s.criteria_names[c.criterion] });
      }
      if (!rows.length) return { intent, text: 'No criterion levels recorded yet. Add assessment results in Grades.' };
      rows.sort((a, b) => a.v - b.v);
      return { intent, text: `Your lowest recorded criterion average is ${rows[0].s} criterion ${rows[0].c} (${rows[0].n}) at ${rows[0].v}/8.`, bullets: rows.slice(0, 5).map((r) => `${r.s} ${r.c} – ${r.n}: mean ${r.v}`) };
    }
    case 'attention': {
      const scores = d.subjects.filter((s) => !s.archived).map((s) => {
        const sum = summariseSubject(d.assessments, s);
        const od = d.assignments.filter((a) => a.subject_id === s.id && isOverdue(a, nowWall)).length;
        const studied = studyMinutesBySubject(d, addDays(today, -14)).get(s.id) ?? 0;
        const gap = sum.indicativeGrade !== null && s.target_grade ? s.target_grade - sum.indicativeGrade : 0;
        return { s, score: gap * 2 + od * 1.5 - studied / 120, gap, od, studied, g: sum.indicativeGrade };
      });
      scores.sort((a, b) => b.score - a.score);
      const top = scores.filter((x) => x.gap > 0 || x.od > 0);
      if (!top.length) return { intent, text: 'No subject stands out: none has overdue work or an indicative grade below its target in your records.' };
      return {
        intent,
        text: `${top[0].s.name} needs the most attention right now.`,
        bullets: top.slice(0, 4).map((x) => `${x.s.name}: ${x.g !== null ? `indicative ${x.g}${x.s.target_grade ? ` vs target ${x.s.target_grade}` : ''}` : 'no grade data'}, ${x.od} overdue, ${humanDuration(x.studied)} studied in 14 days`),
      };
    }
    case 'exams': {
      const ex = d.exams.filter((e) => e.date >= today).sort((a, b) => a.date.localeCompare(b.date));
      if (!ex.length) return { intent, text: 'No upcoming exams registered. Add them in Revision.' };
      return { intent, text: 'Upcoming exams:', bullets: ex.slice(0, 6).map((e) => `${e.title} — ${e.date} (${relativeDay(e.date, today)}), ${e.topics.filter((t) => t.done).length}/${e.topics.length} topics done`) };
    }
    case 'grades': {
      const list = (subject ? [subject] : d.subjects).map((s) => {
        const sum = summariseSubject(d.assessments, s);
        return `${s.name}: ${sum.teacherGrade !== null ? `teacher-confirmed ${sum.teacherGrade}` : sum.indicativeGrade !== null ? `indicative ${sum.indicativeGrade} (total ${sum.indicativeTotal})` : 'not enough data'}`;
      });
      return { intent, text: 'Grades from your records (indicative grades are not official IB grades):', bullets: list };
    }
    case 'studied': {
      const m = studyMinutesBySubject(d, addDays(today, -7));
      const total = [...m.values()].reduce((a, b) => a + b, 0);
      if (!total) return { intent, text: 'No study time logged in the last 7 days.' };
      return { intent, text: `You logged ${humanDuration(total)} in the last 7 days.`, bullets: [...m.entries()].sort((a, b) => b[1] - a[1]).map(([id, v]) => `${name(id)}: ${humanDuration(v)}`) };
    }
    default:
      return {
        intent: 'help',
        text: 'I’m the offline assistant: I answer from your own records using fixed rules (no AI model). Try:',
        bullets: ['What should I work on today?', 'Which assignments are overdue?', 'What deadlines are approaching?', 'Which subject needs more attention?', 'How much work do I have this week?', 'When should I study Chemistry?', 'Which MYP criterion has my lowest recorded performance?'],
      };
  }
}
