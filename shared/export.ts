import type { Subject, Assignment, Assessment, Note, Exam } from './schema';
import { CRITERIA, CLASSIFICATION_LABEL, FORMAT_LABEL } from './schema';
import { convertLevels, type MypRow, SCHOOL_MYP_TABLE } from './grading';

export interface ExportOptions {
  requirements: boolean;
  criteria: boolean;
  grades: boolean;
  feedback: boolean;
  notes: string[]; // note ids
  topics: boolean;
  prompt: keyof typeof PROMPTS | null;
}

export const PROMPTS = {
  worksheet: 'Using the material below, create a practice worksheet (10–15 questions, increasing difficulty) aimed at my weakest criteria. Put the answers on a separate page.',
  mock: 'Using the material below, write a mock examination for this subject in the style of an IB MYP Year 5 assessment, with marks per question and a time limit.',
  markscheme: 'Write a markscheme for the mock examination you produced, mapped to the MYP criteria listed below.',
  criteria: 'Suggest measurable success criteria for the upcoming assessment below. Label them clearly as suggestions — they are NOT my school’s official criteria.',
  weaknesses: 'Based on my criterion history and teacher feedback below, explain my main weaknesses and give a concrete 2-week plan to improve each one.',
  guide: 'Turn the notes and topics below into a concise revision guide with key definitions, worked examples and self-test questions.',
  performance: 'Analyse my academic performance in this subject from the data below. Be specific, cite the evidence, and do not invent grades.',
};

/** Clean Markdown pack about one subject, for pasting into an AI assistant or a future StudyLab import. */
export function subjectMarkdown(s: Subject, data: { assignments: Assignment[]; assessments: Assessment[]; notes: Note[]; exams: Exam[] }, o: ExportOptions, today: string, table: MypRow[] = SCHOOL_MYP_TABLE): string {
  const L: string[] = [`# ${s.name}${s.level ? ' ' + s.level : ''}`, '', `_Exported from MYP Student Hub on ${today}. Grades are the student's own records; estimates are not official._`, ''];
  if (o.prompt) L.push('## Request', '', PROMPTS[o.prompt], '');
  if (o.criteria) {
    L.push('## Assessment criteria', '');
    for (const c of CRITERIA.filter((c) => s.active_criteria.includes(c))) L.push(`- **Criterion ${c}:** ${s.criteria_names[c]}`);
    L.push('');
  }
  if (o.requirements) {
    const up = data.assignments.filter((a) => a.subject_id === s.id && !a.archived && !['done', 'graded', 'cancelled'].includes(a.status) && a.due_date && a.due_date >= today).sort((a, b) => a.due_date!.localeCompare(b.due_date!));
    L.push('## Upcoming assessments and tasks', '');
    if (!up.length) L.push('_None recorded._');
    for (const a of up) {
      L.push(`### ${a.title} — ${a.due_date}`, `- Classification: ${CLASSIFICATION_LABEL[a.classification]}${a.format ? ` · Format: ${FORMAT_LABEL[a.format]}` : ''}`);
      if (a.criteria.length) L.push(`- Criteria: ${a.criteria.map((c) => `${c} (${s.criteria_names[c]})`).join(', ')}`);
      if (a.description) L.push('', a.description);
      if (a.subtasks.length) L.push('', ...a.subtasks.map((t) => `- [${t.done ? 'x' : ' '}] ${t.title}`));
      L.push('');
    }
  }
  if (o.grades) {
    const rec = data.assessments.filter((a) => a.subject_id === s.id && a.source === 'assessment').sort((a, b) => a.date.localeCompare(b.date));
    L.push('## Grade history', '', '| Date | Assessment | Type | ' + CRITERIA.join(' | ') + ' | MYP |', '|---|---|---|' + CRITERIA.map(() => '---').join('|') + '|---|');
    for (const a of rec) {
      const c = convertLevels(a.levels, table);
      L.push(`| ${a.date} | ${a.title} | ${CLASSIFICATION_LABEL[a.classification]} | ${CRITERIA.map((x) => a.levels[x] ?? '–').join(' | ')} | ${c.status === 'ok' ? c.myp : '–'} |`);
    }
    L.push('');
  }
  if (o.feedback) {
    const fb = data.assessments.filter((a) => a.subject_id === s.id && a.feedback.trim());
    if (fb.length) L.push('## Teacher feedback', '', ...fb.flatMap((a) => [`**${a.title} (${a.date})**`, '', a.feedback.trim(), '']));
  }
  if (o.topics) {
    const ex = data.exams.filter((e) => e.subject_id === s.id);
    if (ex.length) L.push('## Exam topics', '', ...ex.flatMap((e) => [`### ${e.title} — ${e.date}`, ...e.topics.map((t) => `- [${t.done ? 'x' : ' '}] ${t.title}${t.confidence ? ` (confidence ${t.confidence}/5)` : ''}`), '']));
  }
  const notes = data.notes.filter((n) => o.notes.includes(n.id));
  if (notes.length) L.push('## Notes', '', ...notes.flatMap((n) => [`### ${n.title}`, '', n.content.trim(), '']));
  return L.join('\n').replace(/\n{3,}/g, '\n\n');
}
