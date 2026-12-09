import { z } from 'zod';

/** Shared data model. Every table row is validated with these schemas in the main process. */

const id = z.string().min(1).max(64);
const ts = z.string().max(40); // UTC ISO timestamp
export const dateRe = /^\d{4}-\d{2}-\d{2}$/;
export const timeRe = /^\d{2}:\d{2}$/;
export const dateTimeRe = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
const date = z.string().regex(dateRe, 'Expected YYYY-MM-DD');
const time = z.string().regex(timeRe, 'Expected HH:mm');
const wall = z.string().regex(dateTimeRe, 'Expected YYYY-MM-DDTHH:mm'); // local wall-clock time in the profile time zone
const text = (max = 500) => z.string().max(max);
const level = z.number().int().min(0).max(8).nullable();
const minutes = z.number().int().min(0).max(100000);

const base = {
  id,
  created_at: ts,
  updated_at: ts,
};

export const CRITERIA = ['A', 'B', 'C', 'D'] as const;
export type Criterion = (typeof CRITERIA)[number];

export const subjectSchema = z.object({
  ...base,
  name: text(80).min(1),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#6366f1'),
  teacher: text(120).default(''),
  criteria_names: z
    .object({ A: text(80), B: text(80), C: text(80), D: text(80) })
    .default({ A: 'Criterion A', B: 'Criterion B', C: 'Criterion C', D: 'Criterion D' }),
  target_grade: z.number().int().min(1).max(7).nullable().default(null),
  /** Criteria assessed in this subject (Personal Project uses A–C). */
  active_criteria: z.array(z.enum(['A', 'B', 'C', 'D'])).min(1).max(4).default(['A', 'B', 'C', 'D']),
  /** Lowest total for grades 1..7. null = standard MYP boundaries for 4 criteria × 8. */
  boundaries: z.array(z.number().int().min(0).max(32)).length(7).nullable().default(null),
  sort_order: z.number().int().default(0),
  archived: z.boolean().default(false),
  /* v2 */
  academic_year_id: id.nullable().default(null),
  /** Stable identity of "the same subject" across years (e.g. MYP Chemistry → DP Chemistry HL). */
  lineage_id: id.nullable().default(null),
  programme: z.enum(['myp', 'ibdp', 'general', 'custom']).default('myp'),
  level: z.enum(['HL', 'SL']).nullable().default(null),
  subject_group: text(80).default(''),
  classroom: text(80).default(''),
  credits: z.number().min(0).max(20).default(1),
});

export const subtaskSchema = z.object({ id, title: text(300), done: z.boolean() });

export const ASSIGNMENT_TYPES = ['homework', 'project', 'assessment', 'test', 'presentation', 'lab', 'essay', 'other'] as const;
export const PRIORITIES = ['low', 'medium', 'high', 'urgent'] as const;
export const STATUSES = ['todo', 'in_progress', 'review', 'done'] as const;
/** v2 statuses. 'todo' = not started, 'review' = submitted, 'done' = completed. "Overdue"/"upcoming" are derived from dates, never stored. */
export const ALL_STATUSES = ['todo', 'in_progress', 'review', 'awaiting_grade', 'graded', 'done', 'cancelled', 'excused'] as const;
export const STATUS_LABEL: Record<(typeof ALL_STATUSES)[number], string> = { todo: 'Not started', in_progress: 'In progress', review: 'Submitted', awaiting_grade: 'Awaiting grade', graded: 'Graded', done: 'Completed', cancelled: 'Cancelled', excused: 'Excused' };
export const CLASSIFICATIONS = ['summative', 'formative', 'learning', 'unclassified'] as const;
export const CLASSIFICATION_LABEL: Record<(typeof CLASSIFICATIONS)[number], string> = { summative: 'Summative', formative: 'Formative', learning: 'Learning experience', unclassified: 'Unclassified' };
export const FORMATS = ['test', 'assignment', 'essay', 'project', 'presentation', 'oral', 'practical', 'lab_report', 'worksheet', 'homework', 'other'] as const;
export const FORMAT_LABEL: Record<(typeof FORMATS)[number], string> = { test: 'Test or exam', assignment: 'Assignment', essay: 'Essay', project: 'Project', presentation: 'Presentation', oral: 'Oral', practical: 'Practical', lab_report: 'Laboratory report', worksheet: 'Worksheet', homework: 'Homework', other: 'Other' };

/* ---------------- v2.0.1: record types and optional associations ---------------- */
/** Items in the assignments table. Only 'assessment' and 'assignment' are academic; 'task' is an ordinary to-do. */
export const ITEM_TYPES = ['assessment', 'assignment', 'task'] as const;
export type ItemType = (typeof ITEM_TYPES)[number];
/** Projects and IB core components that any task, meeting, event or reminder may optionally be linked to. */
export const PROJECTS = ['personal_project', 'community_project', 'cas', 'tok', 'ee', 'ia'] as const;
export const PROJECT_LABEL: Record<(typeof PROJECTS)[number], string> = { personal_project: 'Personal Project', community_project: 'Community Project', cas: 'CAS', tok: 'TOK', ee: 'Extended Essay', ia: 'Internal Assessment' };
/** Optional link to another record (e.g. a reminder about an exam). A link never changes how grades are calculated. */
export const LINK_TYPES = ['assignment', 'assessment', 'event', 'exam', 'core_item'] as const;
/** Where a record came from when it was converted with "Change type" — kept so the conversion can be undone. */
const recordRef = z.object({ table: z.enum(['assignments', 'events', 'reminders']), id });
/** `prev` holds the fields the conversion changed on the original, so "Undo change" restores them exactly. */
const convertedFrom = recordRef.extend({ prev: z.record(z.string(), z.any()).default({}) }).nullable().default(null);
const associations = {
  project: z.enum(PROJECTS).nullable().default(null),
  link_type: z.enum(LINK_TYPES).nullable().default(null),
  link_id: id.nullable().default(null),
  converted_from: convertedFrom,
  /** Set on the original after "Change type": it is kept (not deleted) but hidden, and never notifies. */
  converted_to: recordRef.nullable().default(null),
};

export const assignmentSchema = z.object({
  ...base,
  title: text(200).min(1),
  subject_id: id.nullable().default(null),
  description: text(20000).default(''),
  type: z.enum(ASSIGNMENT_TYPES).default('homework'),
  priority: z.enum(PRIORITIES).default('medium'),
  due_date: date.nullable().default(null),
  due_time: time.nullable().default(null),
  status: z.enum(ALL_STATUSES).default('todo'),
  estimated_minutes: minutes.default(60),
  actual_minutes: minutes.default(0),
  subtasks: z.array(subtaskSchema).max(200).default([]),
  notes: text(20000).default(''),
  criteria: z.array(z.enum(CRITERIA)).max(4).default([]),
  reminder_offsets: z.array(z.number().int().min(0).max(60 * 24 * 60)).max(10).nullable().default(null),
  custom_reminder_at: wall.nullable().default(null),
  archived: z.boolean().default(false),
  completed_at: ts.nullable().default(null),
  sort_order: z.number().default(0),
  /* v2 */
  classification: z.enum(CLASSIFICATIONS).default('unclassified'),
  format: z.enum(FORMATS).nullable().default(null),
  academic_year_id: id.nullable().default(null),
  period_id: id.nullable().default(null),
  /** Optional lesson start (from the timetable) and duration for assessments sat in class. */
  start_time: time.nullable().default(null),
  duration_minutes: minutes.nullable().default(null),
  timetable_slot: text(120).nullable().default(null),
  teacher: text(120).default(''),
  classroom: text(80).default(''),
  /* v2.0.1 */
  item_type: z.enum(ITEM_TYPES).default('assignment'),
  /* 2.1.0 catch-up assessments: independent of summative/formative classification. */
  catch_up: z.boolean().default(false),
  /** For a catch-up: the original assessment it replaces (optional). */
  original_id: id.nullable().default(null),
  end_time: time.nullable().default(null),
  /** For an original assessment: what happened to it. 'completed_catch_up' = its result comes from the catch-up. */
  catch_up_status: z.enum(['missed', 'rescheduled', 'awaiting', 'completed_catch_up']).nullable().default(null),
  ...associations,
});

export const ASSESSMENT_SOURCES = ['assessment', 'estimate', 'teacher_confirmed', 'hypothetical'] as const;
export const assessmentSchema = z.object({
  ...base,
  subject_id: id,
  title: text(200).min(1),
  date: date,
  source: z.enum(ASSESSMENT_SOURCES).default('assessment'),
  kind: z.enum(['summative', 'formative']).default('summative'),
  levels: z.object({ A: level, B: level, C: level, D: level }).default({ A: null, B: null, C: null, D: null }),
  max_levels: z
    .object({ A: z.number().int().min(1).max(8), B: z.number().int().min(1).max(8), C: z.number().int().min(1).max(8), D: z.number().int().min(1).max(8) })
    .default({ A: 8, B: 8, C: 8, D: 8 }),
  feedback: text(20000).default(''),
  assignment_id: id.nullable().default(null),
  /* v2 */
  classification: z.enum(CLASSIFICATIONS).default('unclassified'),
  format: z.enum(FORMATS).nullable().default(null),
  academic_year_id: id.nullable().default(null),
  period_id: id.nullable().default(null),
  /** Formative evidence explicitly marked as supporting a summative judgement (only used if the student enables that rule). */
  supporting_evidence: z.boolean().default(false),
  /* 2.2.0: evidence that came from an official examination report (the report stays the official document). */
  report_id: id.nullable().default(null),
  exam_id: id.nullable().default(null),
});

export const EVENT_KINDS = ['class', 'test', 'event', 'deadline', 'other', 'school', 'personal', 'meeting', 'teacher_meeting', 'supervisor_meeting', 'group_meeting', 'extracurricular', 'sports', 'holiday', 'exam_session', 'conference', 'club', 'appointment', 'planning_day'] as const;
/** Event kinds that are meetings (shown with meeting fields: people, place or link, agenda). */
export const MEETING_KINDS = ['meeting', 'teacher_meeting', 'supervisor_meeting', 'group_meeting', 'conference', 'appointment'] as const;
export const isMeetingKind = (k: string) => (MEETING_KINDS as readonly string[]).includes(k);
export const EVENT_STATUSES = ['scheduled', 'attended', 'completed', 'cancelled', 'rescheduled'] as const;
export const EVENT_KIND_LABEL: Record<(typeof EVENT_KINDS)[number], string> = { class: 'Class', test: 'Test', event: 'Event', deadline: 'Deadline', other: 'Other', school: 'School event', personal: 'Personal', meeting: 'Meeting', teacher_meeting: 'Teacher meeting', supervisor_meeting: 'Personal Project supervisor', group_meeting: 'Group project meeting', extracurricular: 'Extracurricular', sports: 'Sports', holiday: 'School holiday', exam_session: 'Examination session', conference: 'Parent-teacher conference', club: 'Club', appointment: 'Appointment', planning_day: 'Teacher planning day' };
export const eventSchema = z.object({
  ...base,
  title: text(200).min(1),
  subject_id: id.nullable().default(null),
  kind: z.enum(EVENT_KINDS).default('event'),
  start: wall,
  end: wall,
  all_day: z.boolean().default(false),
  recurrence: z.enum(['none', 'daily', 'weekly']).default('none'),
  recurrence_until: date.nullable().default(null),
  location: text(200).default(''),
  notes: text(5000).default(''),
  reminder_offsets: z.array(z.number().int().min(0).max(60 * 24 * 60)).max(10).nullable().default(null),
  /* v2 */
  participants: text(1000).default(''),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).nullable().default(null),
  academic_year_id: id.nullable().default(null),
  /* v2.0.1 */
  status: z.enum(EVENT_STATUSES).default('scheduled'),
  meeting_link: z.string().max(500).regex(/^(https?:\/\/\S+)?$/i, 'Use a web link starting with https://').default(''),
  agenda: text(5000).default(''),
  /** 2.1.0, examination sessions only: show exams alongside the normal lessons, or instead of them, on those dates. */
  exam_display: z.enum(['alongside', 'instead']).nullable().default(null),
  ...associations,
});

/** v2.0.1: the student's follow-up on a "Grades to verify" alert for one subject (one row per subject and year).
 * It never changes recorded levels, conversion tables or official report grades. */
export const GRADE_CHECK_STATUSES = ['open', 'discussed', 'confirmed', 'dismissed'] as const;
export const gradeCheckSchema = z.object({
  ...base,
  subject_id: id,
  academic_year_id: id.nullable().default(null),
  status: z.enum(GRADE_CHECK_STATUSES).default('open'),
  /** Evidence fingerprint when the status was set; a different current fingerprint means new evidence arrived. */
  fingerprint: text(400).default(''),
  /** What the calculation showed at that moment (kept unchanged as the "calculated estimate"). */
  snapshot: z.record(z.string(), z.any()).default({}),
  confirmed_grade: z.number().int().min(1).max(7).nullable().default(null),
  confirmed_levels: z.record(z.string(), z.number().int().min(0).max(8)).default({}),
  confirmed_on: date.nullable().default(null),
  teacher: text(120).default(''),
  notes: text(5000).default(''),
  /** 2.2.0: the semester this check/confirmation belongs to (null = recorded before semesters were tracked). */
  period_id: id.nullable().default(null),
});

/** v2.0.1: a saved AI Assistant conversation (kept on the student's devices; syncs like any other record). */
export const aiConversationSchema = z.object({
  ...base,
  title: text(200).default('New conversation'),
  provider: z.enum(['offline', 'local', 'cloud']).default('offline'),
  pinned: z.boolean().default(false),
  messages: z
    .array(z.object({ role: z.enum(['user', 'assistant']), text: text(40000), mode: z.enum(['offline', 'local', 'cloud']).default('offline'), context: z.array(text(40)).default([]), at: ts.nullable().default(null) }))
    .max(200)
    .default([]),
});

/** v2.0.1: a quick "remember to…" notification, separate from tasks and calendar events. */
export const REMINDER_REPEATS = ['none', 'daily', 'weekdays', 'weekly', 'monthly'] as const;
export const reminderSchema = z.object({
  ...base,
  title: text(200).min(1),
  at: wall,
  repeat: z.enum(REMINDER_REPEATS).default('none'),
  repeat_until: date.nullable().default(null),
  /** Notification sound name, or null for the default reminder sound. */
  sound: z.string().max(40).nullable().default(null),
  notes: text(5000).default(''),
  subject_id: id.nullable().default(null),
  status: z.enum(['active', 'done', 'dismissed']).default('active'),
  completed_at: ts.nullable().default(null),
  academic_year_id: id.nullable().default(null),
  ...associations,
});

export const studySessionSchema = z.object({
  ...base,
  title: text(200).min(1),
  subject_id: id.nullable().default(null),
  assignment_id: id.nullable().default(null),
  exam_id: id.nullable().default(null),
  start: wall,
  end: wall,
  status: z.enum(['planned', 'completed', 'missed', 'cancelled']).default('planned'),
  actual_minutes: minutes.default(0),
  source: z.enum(['manual', 'planner']).default('manual'),
  reason: text(500).default(''),
  recurrence: z.enum(['none', 'weekly']).default('none'),
  recurrence_until: date.nullable().default(null),
  notes: text(5000).default(''),
  academic_year_id: id.nullable().default(null),
});

export const focusLogSchema = z.object({
  ...base,
  subject_id: id.nullable().default(null),
  assignment_id: id.nullable().default(null),
  started_at: ts,
  ended_at: ts,
  focus_minutes: z.number().min(0).max(1440),
  kind: z.enum(['focus', 'short_break', 'long_break']).default('focus'),
  completed: z.boolean().default(true),
  /* v2: study tracking */
  session_type: z.enum(['pomodoro', 'stopwatch', 'countdown', 'manual']).default('pomodoro'),
  topic: text(200).default(''),
  notes: text(5000).default(''),
  exam_id: id.nullable().default(null),
  academic_year_id: id.nullable().default(null),
  /** Idempotency key so a timer finished on two devices is saved once. */
  timer_run_id: text(80).nullable().default(null),
});

export const noteSchema = z.object({
  ...base,
  title: text(200).min(1),
  subject_id: id.nullable().default(null),
  assignment_id: id.nullable().default(null),
  content: text(500000).default(''),
  tags: z.array(text(40)).max(30).default([]),
  pinned: z.boolean().default(false),
  academic_year_id: id.nullable().default(null),
});

export const resourceSchema = z.object({
  ...base,
  title: text(200).min(1),
  subject_id: id.nullable().default(null),
  assignment_id: id.nullable().default(null),
  kind: z.enum(['file', 'link']).default('file'),
  stored_name: text(300).default(''), // file name inside the app's resources folder
  cloud_path: text(200).default(''), // 2.0.1: content-addressed path in private cloud storage (identical files stored once)
  url: text(2000).default(''),
  original_name: text(300).default(''),
  size: z.number().int().min(0).default(0),
  mime: text(120).default(''),
  notes: text(5000).default(''),
  academic_year_id: id.nullable().default(null),
});

export const deckSchema = z.object({
  ...base,
  name: text(120).min(1),
  subject_id: id.nullable().default(null),
  description: text(2000).default(''),
  academic_year_id: id.nullable().default(null),
});

export const flashcardSchema = z.object({
  ...base,
  deck_id: id,
  front: text(5000).min(1),
  back: text(5000).min(1),
  ease: z.number().min(1.3).max(5).default(2.5),
  interval: z.number().int().min(0).max(36500).default(0),
  reps: z.number().int().min(0).default(0),
  lapses: z.number().int().min(0).default(0),
  due: date,
  last_reviewed: ts.nullable().default(null),
});

export const quizQuestionSchema = z.object({
  id,
  type: z.enum(['mcq', 'short', 'truefalse']),
  prompt: text(5000).min(1),
  options: z.array(text(1000)).max(8).default([]),
  answer: text(2000),
  explanation: text(5000).default(''),
});
export const quizSchema = z.object({
  ...base,
  title: text(200).min(1),
  subject_id: id.nullable().default(null),
  questions: z.array(quizQuestionSchema).max(200).default([]),
  academic_year_id: id.nullable().default(null),
});
export const quizAttemptSchema = z.object({
  ...base,
  quiz_id: id,
  score: z.number().int().min(0),
  total: z.number().int().min(0),
  answers: z.array(z.object({ question_id: id, given: text(2000), correct: z.boolean() })).default([]),
  taken_at: ts,
});

export const examSchema = z.object({
  ...base,
  title: text(200).min(1),
  subject_id: id.nullable().default(null),
  date: date,
  time: time.nullable().default(null),
  duration_minutes: minutes.default(90),
  location: text(200).default(''),
  topics: z.array(z.object({ id, title: text(300), done: z.boolean(), confidence: z.number().int().min(0).max(5) })).max(300).default([]),
  revision_minutes_goal: minutes.default(300),
  notes: text(10000).default(''),
  academic_year_id: id.nullable().default(null),
  /* 2.1.0: imported exam timetables */
  instructions: text(5000).default(''),
  /** Optional link to an existing assessment task for the same exam (avoids listing it twice). */
  assignment_id: id.nullable().default(null),
  source_resource_id: id.nullable().default(null),
  /* 2.2.0 */
  season_id: id.nullable().default(null),
  end_time: time.nullable().default(null),
});

export const goalSchema = z.object({
  ...base,
  title: text(300).min(1),
  subject_id: id.nullable().default(null),
  kind: z.enum(['grade', 'study_hours', 'habit', 'other']).default('other'),
  target_value: z.number().nullable().default(null),
  due_date: date.nullable().default(null),
  done: z.boolean().default(false),
  academic_year_id: id.nullable().default(null),
});

export const checklistSchema = z.object({
  ...base,
  title: text(300).min(1),
  date: date,
  done: z.boolean().default(false),
  sort_order: z.number().default(0),
});

export const notificationSchema = z.object({
  ...base,
  title: text(300),
  body: text(2000).default(''),
  kind: text(40).default('info'),
  ref_type: text(40).nullable().default(null),
  ref_id: id.nullable().default(null),
  read: z.boolean().default(false),
  dismissed: z.boolean().default(false),
  missed: z.boolean().default(false),
  dedupe_key: text(300).nullable().default(null),
});


/* ---------------- v2 tables ---------------- */

export const PROGRAMMES = ['myp', 'ibdp', 'general', 'custom'] as const;
export const PROGRAMME_LABEL: Record<(typeof PROGRAMMES)[number], string> = { myp: 'IB Middle Years Programme', ibdp: 'IB Diploma Programme', general: 'General secondary', custom: 'Custom programme' };

/**
 * Week A / Week B rotation for one academic year. Each timetable can be tagged Week A, Week B or "every week".
 * The reference Monday says which week letter that week was; alternation counts from there. Holidays either pause
 * the alternation (a week with no school days doesn't count) or let it continue. Overrides correct single weeks
 * ('only') or re-anchor the rotation from a week onwards ('from') when the school changes its schedule.
 */
export const weekOverrideSchema = z.object({ week_start: date, week: z.enum(['A', 'B']), scope: z.enum(['only', 'from']).default('from') });
export const weekScheduleSchema = z
  .object({
    mode: z.enum(['single', 'ab']).default('single'),
    reference_monday: date.nullable().default(null),
    reference_week: z.enum(['A', 'B']).default('A'),
    holidays: z.enum(['continue', 'pause']).default('continue'),
    overrides: z.array(weekOverrideSchema).max(200).default([]),
  })
  .default({ mode: 'single', reference_monday: null, reference_week: 'A', holidays: 'continue', overrides: [] });
export type WeekSchedule = z.infer<typeof weekScheduleSchema>;

export const semesterTransitionSchema = z.object({
  id,
  semester_id: id,
  previous_id: id.nullable(),
  started_on: date,
  at: ts,
  /** True when the transition created the semester record (undo removes it again). */
  created: z.boolean().default(false),
  /** Previous values the transition changed, restored by undo. */
  previous_end: date.nullable().default(null),
  previous_start: date.nullable().default(null),
  previous_status: z.string().max(20).nullable().default(null),
  reassigned: z.array(z.object({ table: z.string().max(40), id, from: id.nullable() })).max(5000).default([]),
  undone_at: ts.nullable().default(null),
});
export const academicYearSchema = z.object({
  ...base,
  name: text(80).min(1),
  start_date: date,
  end_date: date,
  grade_level: text(40).default(''),
  programme: z.enum(PROGRAMMES).default('myp'),
  programme_year: z.number().int().min(1).max(6).nullable().default(null),
  school: text(120).default(''),
  status: z.enum(['active', 'archived', 'planned']).default('active'),
  /** Archived years are read-only unless explicitly unlocked. */
  unlocked: z.boolean().default(false),
  /** Links the two years of one IB Diploma cohort so EE/CAS/TOK/IA carry forward. */
  cohort_id: id.nullable().default(null),
  needs_review: z.boolean().default(false),
  summary: z.record(z.string(), z.unknown()).nullable().default(null),
  archived_at: ts.nullable().default(null),
  /* v2.0.1: which week's timetable applies on a date (per academic year). */
  schedule: weekScheduleSchema,
  /** 2.2.0: the semester the student is in. Changed only by Start Semester 2 (never by the calendar date). */
  active_semester_id: id.nullable().default(null),
  /** 2.2.0: semester transitions, kept so an accidental transition can be undone exactly. */
  semester_log: z.array(semesterTransitionSchema).max(50).default([]),
});

export const EXAM_ITEM_KINDS = ['exam', 'break', 'lunch', 'revision', 'free', 'dismissal', 'other'] as const;
export const examScheduleItemSchema = z.object({
  id,
  date,
  start: time.nullable().default(null),
  end: time.nullable().default(null),
  kind: z.enum(EXAM_ITEM_KINDS).default('exam'),
  label: text(200).default(''),
  subject_id: id.nullable().default(null),
  room: text(120).default(''),
  exam_id: id.nullable().default(null),
});
export const PERIOD_KINDS = ['interim', 'semester', 'exam_season', 'custom'] as const;
export const academicPeriodSchema = z.object({
  ...base,
  academic_year_id: id,
  name: text(80).min(1),
  kind: z.enum(PERIOD_KINDS).default('custom'),
  start_date: date,
  end_date: date,
  /** An interim may sit inside a semester: reporting windows can overlap. */
  parent_id: id.nullable().default(null),
  report_date: date.nullable().default(null),
  sort_order: z.number().int().default(0),
  /** 2.2.0: semesters: planned → active → completed. Exam seasons: planned / cancelled. null = not tracked (older data). */
  status: z.enum(['planned', 'active', 'completed', 'cancelled']).nullable().default(null),
  /* 2.2.0 exam seasons (kind 'exam_season'; parent_id = the semester the season belongs to) */
  display_mode: z.enum(['replace', 'alongside']).nullable().default(null),
  rotation: z.enum(['pause', 'continue']).nullable().default(null),
  resource_id: id.nullable().default(null),
  schedule_items: z.array(examScheduleItemSchema).max(400).default([]),
});

export const timetableRowSchema = z.object({ id, label: text(40), start: time.nullable(), end: time.nullable(), kind: z.enum(['lesson', 'break', 'lunch', 'registration', 'other']) });
export const timetableCellSchema = z.object({
  col: z.number().int().min(0).max(30),
  row: z.number().int().min(0).max(60),
  rowspan: z.number().int().min(1).max(10).default(1),
  kind: z.enum(['lesson', 'free', 'study', 'break', 'lunch', 'registration', 'other']).default('lesson'),
  subject_id: id.nullable().default(null),
  label: text(120).default(''),
  class_code: text(120).default(''),
  teacher: text(120).default(''),
  room: text(60).default(''),
  /** OCR/AI confidence 0–1; < 0.75 is shown as uncertain until confirmed. */
  confidence: z.number().min(0).max(1).default(1),
});
export const timetableSchema = z.object({
  ...base,
  academic_year_id: id.nullable().default(null),
  name: text(120).min(1),
  kind: z.enum(['regular', 'exam', 'temporary', 'special']).default('regular'),
  valid_from: date.nullable().default(null),
  valid_to: date.nullable().default(null),
  active: z.boolean().default(true),
  /** How a calendar date maps to a timetable column. */
  rotation: z
    .object({
      mode: z.enum(['weekdays', 'week_ab', 'day_cycle']),
      /** weekdays/week_ab: weekday (0=Sun…6=Sat) for each column; week_ab: columns 0..n/2-1 are week A. */
      weekdays: z.array(z.number().int().min(0).max(6)).max(30).default([1, 2, 3, 4, 5]),
      /** Date that is the first day of Week A / Day 1. */
      anchor_date: date.nullable().default(null),
      cycle_length: z.number().int().min(1).max(30).default(5),
      /** Skip these dates when counting a day cycle (holidays). */
      skip_dates: z.array(date).max(400).default([]),
    })
    .default({ mode: 'weekdays', weekdays: [1, 2, 3, 4, 5], anchor_date: null, cycle_length: 5, skip_dates: [] }),
  columns: z.array(text(40)).max(30).default([]),
  rows: z.array(timetableRowSchema).max(60).default([]),
  cells: z.array(timetableCellSchema).max(1500).default([]),
  source_resource_id: id.nullable().default(null),
  import_notes: text(5000).default(''),
  confirmed: z.boolean().default(false),
  /** v2.0.1: 'A' / 'B' = used in that week of the year's A/B rotation; null = every week. */
  week: z.enum(['A', 'B']).nullable().default(null),
});

export const REPORT_TYPES = ['interim1', 'semester1', 'interim2', 'semester2', 'end_of_year', 'transcript', 'exam', 'custom'] as const;
export const REPORT_TYPE_LABEL: Record<(typeof REPORT_TYPES)[number], string> = { interim1: 'Interim 1 report', semester1: 'Semester 1 report', interim2: 'Interim 2 report', semester2: 'Semester 2 report', end_of_year: 'End-of-year report', transcript: 'Official transcript', exam: 'Examination report', custom: 'Other report' };
export const reportEntrySchema = z.object({
  id,
  subject_name: text(120),
  subject_id: id.nullable().default(null),
  myp_grade: z.number().int().min(0).max(7).nullable().default(null),
  ib_grade: z.number().min(1).max(7).nullable().default(null),
  mined: z.number().min(0).max(10).nullable().default(null),
  gpa: z.number().min(0).max(4).nullable().default(null),
  usa: text(4).nullable().default(null),
  effort: z.number().int().min(0).max(10).nullable().default(null),
  /* 2.2.0: examination reports */
  percent: z.number().min(0).max(100).nullable().default(null),
  total: z.number().min(0).max(1000).nullable().default(null),
  max_total: z.number().min(0).max(1000).nullable().default(null),
  exam_date: date.nullable().default(null),
  /** Exam reports: the student chose to count this result as semester evidence (linked assessment). */
  contributes: z.boolean().default(false),
  assessment_id: id.nullable().default(null),
  criteria: z.object({ A: level, B: level, C: level, D: level }).default({ A: null, B: null, C: null, D: null }),
  teacher: text(200).default(''),
  comment: text(10000).default(''),
  confidence: z.number().min(0).max(1).default(1),
});
export const EXAM_ENTRY_DEFAULTS = { percent: null, total: null, max_total: null, exam_date: null, contributes: false, assessment_id: null };
export const reportSchema = z.object({
  ...base,
  academic_year_id: id.nullable().default(null),
  period_id: id.nullable().default(null),
  report_type: z.enum(REPORT_TYPES).default('custom'),
  title: text(200).min(1),
  issue_date: date.nullable().default(null),
  resource_id: id.nullable().default(null),
  entries: z.array(reportEntrySchema).max(60).default([]),
  official_gpa: z.number().min(0).max(4).nullable().default(null),
  verified: z.boolean().default(false),
  /** Whether this report counts toward cumulative GPA (the student chooses; overlapping reports must not double-count). */
  counts_for_gpa: z.boolean().default(false),
  notes: text(5000).default(''),
  /* 2.2.0 */
  season_id: id.nullable().default(null),
  /** Marked as imported in error: kept, but never used for GPA or achievements. */
  invalid: z.boolean().default(false),
});

export const coreItemSchema = z.object({
  ...base,
  /** IB Diploma cohort (shared by DP Year 1 and Year 2) so progress carries forward. */
  cohort_id: id.nullable().default(null),
  academic_year_id: id.nullable().default(null),
  kind: z.enum(['tok', 'ee', 'cas', 'ia', 'coursework', 'other']),
  title: text(200).min(1),
  subject_id: id.nullable().default(null),
  status: z.enum(['not_started', 'in_progress', 'submitted', 'completed']).default('not_started'),
  due_date: date.nullable().default(null),
  milestones: z.array(z.object({ id, title: text(300), due: date.nullable(), done: z.boolean() })).max(100).default([]),
  hours: z.number().min(0).max(10000).default(0),
  strand: text(40).default(''),
  reflection: text(50000).default(''),
  notes: text(50000).default(''),
});

/** Active study timer, stored as a record so it survives restarts and syncs across devices. */
export const timerSchema = z.object({
  ...base,
  mode: z.enum(['stopwatch', 'countdown', 'pomodoro']).default('stopwatch'),
  status: z.enum(['idle', 'running', 'paused', 'finished']).default('idle'),
  /** run id changes on each new run; saving a session is idempotent on it. */
  run_id: text(80).nullable().default(null),
  started_at: ts.nullable().default(null),
  /** Accumulated ms before the current running segment. */
  accumulated_ms: z.number().min(0).default(0),
  segment_started_at: ts.nullable().default(null),
  target_ms: z.number().min(0).nullable().default(null),
  phase: z.enum(['focus', 'short_break', 'long_break']).default('focus'),
  cycle: z.number().int().min(0).default(0),
  subject_id: id.nullable().default(null),
  assignment_id: id.nullable().default(null),
  exam_id: id.nullable().default(null),
  topic: text(200).default(''),
  device_id: text(80).default(''),
});

/**
 * 2.2.0: achievement and companion unlocks. Progress itself is always derived from the authoritative records
 * (reports, study logs, tasks); only the unlock history is stored. Ids are stable (`ach:<key>`) so the same unlock
 * syncs to one record on every device and is never duplicated.
 */
export const ACHIEVEMENT_RANKS = ['bronze', 'silver', 'gold', 'platinum', 'diamond', 'legendary'] as const;
export const achievementSchema = z.object({
  ...base,
  key: text(80).min(1),
  /** When it was earned: the report's date for report achievements (not the import date). */
  earned_on: date,
  /** What earned it, e.g. "report:<id>" or "study". */
  source: text(120).default(''),
  academic_year_id: id.nullable().default(null),
  period_id: id.nullable().default(null),
  /** Shown to the student once (celebration / grouped summary). */
  seen: z.boolean().default(false),
  /** Set when the record that earned it was corrected and nothing else qualifies. Kept for transparency. */
  revoked_at: ts.nullable().default(null),
  historical: z.boolean().default(false),
  /** Academic year it belongs to (display only; not `academic_year_id`, so unlocks in archived years still record). */
  year_id: id.nullable().default(null),
});

/** 2.1.0: personal calendar time blocks (no academic fields). */
export const BLOCK_AVAILABILITY = ['busy', 'study', 'flexible', 'personal'] as const;
export const timeBlockSchema = z.object({
  ...base,
  title: text(200).min(1),
  category: text(60).default(''),
  description: text(5000).default(''),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#64748b'),
  /** Time of day; end may be before start for blocks that cross midnight (e.g. sleep). */
  start_time: time,
  end_time: time,
  /** First date of the series (or the only date for a one-off block). */
  start_date: date,
  until: date.nullable().default(null),
  /** none = one date; days = selected weekdays (0=Sun…6=Sat), optionally only in Week A or B. */
  repeat: z.enum(['none', 'daily', 'weekdays', 'weekends', 'days']).default('none'),
  days: z.array(z.number().int().min(0).max(6)).max(7).default([]),
  week: z.enum(['A', 'B']).nullable().default(null),
  /** Every N weeks (custom recurrence); 1 = every week. */
  interval_weeks: z.number().int().min(1).max(8).default(1),
  availability: z.enum(BLOCK_AVAILABILITY).default('busy'),
  reminder_minutes: z.number().int().min(0).max(1440).nullable().default(null),
  /** Dates removed from the series ("delete this occurrence"). */
  exceptions: z.array(date).max(1000).default([]),
  /** Single occurrences moved or changed ("edit this occurrence"): date → new times/title. */
  overrides: z.array(z.object({ date, start_time: time, end_time: time, title: text(200).nullable().default(null), new_date: date.nullable().default(null) })).max(500).default([]),
  academic_year_id: id.nullable().default(null),
});

export const SCHEMAS = {
  subjects: subjectSchema,
  assignments: assignmentSchema,
  assessments: assessmentSchema,
  events: eventSchema,
  study_sessions: studySessionSchema,
  focus_logs: focusLogSchema,
  notes: noteSchema,
  resources: resourceSchema,
  decks: deckSchema,
  flashcards: flashcardSchema,
  quizzes: quizSchema,
  quiz_attempts: quizAttemptSchema,
  exams: examSchema,
  goals: goalSchema,
  checklist: checklistSchema,
  notifications: notificationSchema,
  academic_years: academicYearSchema,
  academic_periods: academicPeriodSchema,
  timetables: timetableSchema,
  reports: reportSchema,
  core_items: coreItemSchema,
  timers: timerSchema,
  reminders: reminderSchema,
  grade_checks: gradeCheckSchema,
  ai_conversations: aiConversationSchema,
  time_blocks: timeBlockSchema,
  achievements: achievementSchema,
} as const;

export type TableName = keyof typeof SCHEMAS;
export const TABLE_NAMES = Object.keys(SCHEMAS) as TableName[];
export type Row<T extends TableName> = z.infer<(typeof SCHEMAS)[T]>;

export type Subject = Row<'subjects'>;
export type Assignment = Row<'assignments'>;
export type GradeCheck = Row<'grade_checks'>;
export type AiConversation = Row<'ai_conversations'>;
export type Assessment = Row<'assessments'>;
export type CalEvent = Row<'events'>;
export type StudySession = Row<'study_sessions'>;
export type FocusLog = Row<'focus_logs'>;
export type Note = Row<'notes'>;
export type Resource = Row<'resources'>;
export type Deck = Row<'decks'>;
export type Flashcard = Row<'flashcards'>;
export type Quiz = Row<'quizzes'>;
export type QuizQuestion = z.infer<typeof quizQuestionSchema>;
export type QuizAttempt = Row<'quiz_attempts'>;
export type Exam = Row<'exams'>;
export type ExamScheduleItem = z.infer<typeof examScheduleItemSchema>;
export type TimeBlock = Row<'time_blocks'>;
export type Achievement = Row<'achievements'>;
export type Goal = Row<'goals'>;
export type ChecklistItem = Row<'checklist'>;
export type AppNotification = Row<'notifications'>;
export type Subtask = z.infer<typeof subtaskSchema>;
export type AcademicYear = Row<'academic_years'>;
export type AcademicPeriod = Row<'academic_periods'>;
export type Timetable = Row<'timetables'>;
export type Reminder = Row<'reminders'>;
export type TimetableCell = z.infer<typeof timetableCellSchema>;
export type TimetableRow = z.infer<typeof timetableRowSchema>;
export type Report = Row<'reports'>;
export type ReportEntry = z.infer<typeof reportEntrySchema>;
export type CoreItem = Row<'core_items'>;
export type Timer = Row<'timers'>;
/** Tables whose records belong to one academic year (filtered out of everyday views when the year is archived). */
export const YEAR_SCOPED: TableName[] = ['subjects', 'assignments', 'assessments', 'events', 'study_sessions', 'focus_logs', 'notes', 'resources', 'decks', 'quizzes', 'exams', 'goals', 'academic_periods', 'timetables', 'reports', 'core_items', 'reminders', 'grade_checks'];

/** Field kinds used for SQLite (de)serialisation. Derived from the zod shape. */
export function fieldKinds(table: TableName): Record<string, 'json' | 'bool' | 'num' | 'text'> {
  const shape = (SCHEMAS[table] as z.ZodObject<z.ZodRawShape>).shape;
  const out: Record<string, 'json' | 'bool' | 'num' | 'text'> = {};
  for (const [k, v] of Object.entries(shape)) out[k] = kindOf(v as z.ZodTypeAny);
  return out;
}
function kindOf(t: z.ZodTypeAny): 'json' | 'bool' | 'num' | 'text' {
  // unwrap defaults / nullables / optionals
  let cur: any = t;
  for (let i = 0; i < 10; i++) {
    const def = cur?._zod?.def ?? cur?._def;
    if (!def) break;
    if (def.type === 'default' || def.type === 'nullable' || def.type === 'optional' || def.type === 'prefault') {
      cur = def.innerType;
      continue;
    }
    if (def.type === 'object' || def.type === 'array' || def.type === 'record') return 'json';
    if (def.type === 'boolean') return 'bool';
    if (def.type === 'number') return 'num';
    return 'text';
  }
  return 'text';
}

/* ---------------- Settings ---------------- */

export const studyWindowSchema = z.object({ start: time, end: time });

export const settingsSchema = z.object({
  onboarded: z.boolean().default(false),
  profile: z
    .object({
      name: text(80).default(''),
      academic_year: text(40).default(''),
      grade_level: text(40).default('Grade 10'),
      programme_year: text(40).default('MYP Year 5'),
      school: text(120).default(''),
      goals: text(2000).default(''),
    })
    .default({ name: '', academic_year: '', grade_level: 'Grade 10', programme_year: 'MYP Year 5', school: '', goals: '' }),
  timezone: text(80).default(''),
  study: z
    .object({
      // 0=Sunday … 6=Saturday
      days: z.array(z.number().int().min(0).max(6)).default([1, 2, 3, 4, 5, 0]),
      windows: z.record(z.string(), z.array(studyWindowSchema)).default({}),
      default_window: studyWindowSchema.default({ start: '16:30', end: '19:30' }),
      session_minutes: z.number().int().min(15).max(180).default(45),
      break_minutes: z.number().int().min(0).max(60).default(10),
      max_daily_minutes: z.number().int().min(15).max(900).default(150),
      exam_revision_days: z.number().int().min(1).max(60).default(14),
    })
    .default({ days: [1, 2, 3, 4, 5, 0], windows: {}, default_window: { start: '16:30', end: '19:30' }, session_minutes: 45, break_minutes: 10, max_daily_minutes: 150, exam_revision_days: 14 }),
  notifications: z
    .object({
      enabled: z.boolean().default(true),
      homework: z.array(z.number().int()).default([2880, 1440]),
      assessment: z.array(z.number().int()).default([10080, 4320, 1440]),
      project: z.array(z.number().int()).default([10080, 4320, 1440]),
      exam: z.array(z.number().int()).default([10080, 4320, 1440]),
      event: z.array(z.number().int()).default([60]),
      study_session: z.array(z.number().int()).default([10]),
      /* v2.0.1 */
      meeting: z.array(z.number().int()).default([60, 30, 10]),
      task: z.array(z.number().int()).default([1440]),
      overdue_enabled: z.boolean().default(true),
      overdue_time: time.default('16:00'),
      daily_enabled: z.boolean().default(true),
      daily_time: time.default('07:30'),
      weekly_enabled: z.boolean().default(true),
      weekly_day: z.number().int().min(0).max(6).default(0),
      weekly_time: time.default('18:00'),
      quiet_enabled: z.boolean().default(true),
      quiet_start: time.default('22:00'),
      quiet_end: time.default('07:00'),
      sound: z.boolean().default(true),
      paused_until: ts.nullable().default(null),
    })
    .default({
      enabled: true, homework: [2880, 1440], assessment: [10080, 4320, 1440], project: [10080, 4320, 1440], exam: [10080, 4320, 1440], event: [60], study_session: [10], meeting: [60, 30, 10], task: [1440],
      overdue_enabled: true, overdue_time: '16:00', daily_enabled: true, daily_time: '07:30', weekly_enabled: true, weekly_day: 0, weekly_time: '18:00',
      quiet_enabled: true, quiet_start: '22:00', quiet_end: '07:00', sound: true, paused_until: null,
    }),
  background: z
    .object({ keep_running: z.boolean().default(true), launch_at_login: z.boolean().default(false), show_menu_bar: z.boolean().default(true) })
    .default({ keep_running: true, launch_at_login: false, show_menu_bar: true }),
  appearance: z
    .object({
      theme: z.enum(['system', 'light', 'dark']).default('system'),
      reduced_motion: z.boolean().default(false),
      font_scale: z.number().min(0.85).max(1.4).default(1),
      high_contrast: z.boolean().default(false),
      week_starts_monday: z.boolean().default(true),
      /** v2.0.1: timetable periods are neutral by default; colour is reserved for activities that need attention. */
      timetable_subject_colors: z.boolean().default(false),
    })
    .default({ theme: 'system', reduced_motion: false, font_scale: 1, high_contrast: false, week_starts_monday: true, timetable_subject_colors: false }),
  /** 2.1.0: the hours the calendar shows, and when the student is awake (the planner never schedules outside). */
  calendar: z
    .object({
      wake: time.default('06:00'),
      bed: time.default('22:00'),
      weekday_start: time.default('06:00'),
      weekday_end: time.default('22:00'),
      weekend_start: time.default('08:00'),
      weekend_end: time.default('22:00'),
    })
    .default({ wake: '06:00', bed: '22:00', weekday_start: '06:00', weekday_end: '22:00', weekend_start: '08:00', weekend_end: '22:00' }),
  backup: z
    .object({ auto: z.enum(['off', 'daily', 'weekly']).default('weekly'), keep: z.number().int().min(1).max(100).default(10), last_auto: ts.nullable().default(null) })
    .default({ auto: 'weekly', keep: 10, last_auto: null }),
  ai: z
    .object({
      enabled: z.boolean().default(false),
      host: z.string().regex(/^http:\/\/(127\.0\.0\.1|localhost):\d{2,5}$/).default('http://127.0.0.1:11434'),
      model: text(120).default(''),
      share_context: z.boolean().default(false),
    })
    .default({ enabled: false, host: 'http://127.0.0.1:11434', model: '', share_context: false }),
  timer: z
    .object({
      focus: z.number().int().min(1).max(180).default(25),
      short_break: z.number().int().min(1).max(60).default(5),
      long_break: z.number().int().min(1).max(90).default(15),
      long_every: z.number().int().min(2).max(10).default(4),
      notify: z.boolean().default(true),
      auto_start_breaks: z.boolean().default(false),
    })
    .default({ focus: 25, short_break: 5, long_break: 15, long_every: 4, notify: true, auto_start_breaks: false }),
  /* ---------- v2 ---------- */
  active_year_id: id.nullable().default(null),
  grading: z
    .object({
      display: z.enum(['myp', 'mined', 'usa', 'gpa', 'criteria', 'raw']).default('myp'),
      prediction: z.enum(['latest', 'mean', 'best', 'manual']).default('latest'),
      include_formative_support: z.boolean().default(false),
      include_unclassified: z.boolean().default(true),
      /** Editable copy of the school conversion table (null = built-in table from the school document). */
      myp_table: z.array(z.object({ myp: z.number().int(), mined: z.number(), ranges: z.array(z.tuple([z.number().int(), z.number().int()])).length(4), usa: text(4), gpa: z.number() })).nullable().default(null),
      gpa_from_grade: z.number().int().min(1).max(13).default(9),
      gpa_target: z.number().min(0).max(4).nullable().default(null),
      /** 2.1.0: Grades page layout. 'classic' = the 1.0 subject cards; both use the same calculations. */
      layout: z.enum(['current', 'classic']).default('current'),
      /** 2.2.0 Current Semester: 'cards' (large criterion cards) or 'table' (compact table). null = follow `layout`. */
      semester_layout: z.enum(['cards', 'table']).nullable().default(null),
      /** 2.2.0 Current Semester analytical view of the evidence. */
      semester_view: z.enum(['mean', 'best', 'worst']).default('mean'),
      /** 2.2.0 Annual GPA when no end-of-year report exists: mean of the two semester report GPAs (estimate) or none. */
      annual_gpa_method: z.enum(['mean_semesters', 'official_only']).default('mean_semesters'),
      /** 2.2.0 Cumulative GPA: credit-weighted subjects of one report per year (2.x behaviour) or mean of annual GPAs. */
      cumulative_method: z.enum(['subjects', 'years']).default('subjects'),
      /** True once the student confirmed the GPA rules above are the school's official ones. */
      gpa_rules_confirmed: z.boolean().default(false),
    })
    .default({ display: 'myp', prediction: 'latest', include_formative_support: false, include_unclassified: true, myp_table: null, gpa_from_grade: 9, gpa_target: null, layout: 'current', semester_layout: null, semester_view: 'mean', annual_gpa_method: 'mean_semesters', cumulative_method: 'subjects', gpa_rules_confirmed: false }),
  /** 2.2.0: optional companions and achievements. Turning it off hides everything and keeps all progress. */
  gamification: z
    .object({
      enabled: z.boolean().default(true),
      widget: z.boolean().default(true),
      animations: z.boolean().default(true),
      sounds: z.boolean().default(false),
      notifications: z.boolean().default(true),
      atlas_name: text(30).default('Atlas'),
      nova_name: text(30).default('Nova'),
      /** Selected appearance (stage number) — any unlocked stage; null = current stage. */
      atlas_look: z.number().int().min(1).max(12).nullable().default(null),
      nova_look: z.number().int().min(1).max(11).nullable().default(null),
      atlas_palette: z.enum(['ember', 'jade', 'midnight', 'aurora']).default('ember'),
      nova_palette: z.enum(['solar', 'rose', 'azure', 'aurora']).default('solar'),
      /** 2.2.1: highest form ever reached (so forms already unlocked are never taken away) and the last one celebrated. */
      atlas_best: z.number().int().min(1).max(26).nullable().default(null),
      nova_best: z.number().int().min(1).max(11).nullable().default(null),
      /** 2.2.1 equipped form (Galactic Ascension numbering; null = current). The 2.2.0 atlas_look/nova_look keys are left untouched for older devices. */
      atlas_form: z.number().int().min(1).max(26).nullable().default(null),
      nova_form: z.number().int().min(1).max(11).nullable().default(null),
      atlas_aura: z.string().max(24).nullable().default(null),
      nova_aura: z.string().max(24).nullable().default(null),
      /** 2.2.1: worn accessory (see shared/cosmetics.ts); unknown ids are ignored when drawing. */
      atlas_accessory: z.string().max(24).nullable().default(null),
      nova_accessory: z.string().max(24).nullable().default(null),
    })
    .default({ enabled: true, widget: true, animations: true, sounds: false, notifications: true, atlas_name: 'Atlas', nova_name: 'Nova', atlas_look: null, nova_look: null, atlas_palette: 'ember', nova_palette: 'solar', atlas_best: null, nova_best: null, atlas_form: null, nova_form: null, atlas_aura: null, nova_aura: null, atlas_accessory: null, nova_accessory: null }),
  locale: z
    .object({ language: z.enum(['en', 'es']).default('en'), date_format: z.enum(['dmy', 'mdy', 'ymd']).default('dmy') })
    .default({ language: 'en', date_format: 'dmy' }),
  defaults: z
    .object({ deadline_time: time.nullable().default(null), last_subject_id: id.nullable().default(null), last_classification: z.enum(['summative', 'formative', 'learning', 'unclassified']).default('summative') })
    .default({ deadline_time: null, last_subject_id: null, last_classification: 'summative' }),
  /** 2.2.2: the one-time Community notice was shown (existing accounts were added automatically). Per device. */
  community: z.object({ notice_seen: z.boolean().default(false) }).default({ notice_seen: false }),
  nav: z
    .object({ favorites: z.array(text(40)).max(12).default([]), dashboard_widgets: z.array(text(40)).max(12).default([]), show_ib_core: z.boolean().default(false) })
    .default({ favorites: [], dashboard_widgets: [], show_ib_core: false }),
  study_timer: z
    .object({
      presets: z.array(z.number().int().min(1).max(600)).max(12).default([5, 15, 25, 30, 45, 60, 90]),
      sound: text(40).default('chime'),
      volume: z.number().min(0).max(1).default(0.8),
      repeat_alarm: z.boolean().default(true),
      count_sleep: z.boolean().default(true),
      pomodoro_cycles: z.number().int().min(1).max(12).default(4),
      auto_continue: z.boolean().default(false),
    })
    .default({ presets: [5, 15, 25, 30, 45, 60, 90], sound: 'chime', volume: 0.8, repeat_alarm: true, count_sleep: true, pomodoro_cycles: 4, auto_continue: false }),
  sounds: z
    .object({
      notification_sound: text(40).default('Glass'),
      enabled: z.boolean().default(true),
      upcoming_lesson: z.boolean().default(false),
      deliver_on: z.enum(['all', 'this_device', 'mobile_only']).default('all'),
      /** v2.0.1: sound per category; a missing entry uses notification_sound. */
      by_category: z.record(z.string(), text(40)).default({}),
    })
    .default({ notification_sound: 'Glass', enabled: true, upcoming_lesson: false, deliver_on: 'all', by_category: {} }),
  sync: z
    .object({
      enabled: z.boolean().default(false),
      supabase_url: z.string().max(200).regex(/^(https:\/\/[a-z0-9-]+\.supabase\.co|http:\/\/(127\.0\.0\.1|localhost):\d{2,5})?$/).default(''),
      /** The publishable "anon" key: safe in clients because Row Level Security protects data. Never the service-role key. */
      anon_key: z.string().max(400).default(''),
      include_documents: z.boolean().default(false),
      linked_user_id: z.string().max(64).nullable().default(null),
      linked_email: z.string().max(200).nullable().default(null),
    })
    .default({ enabled: false, supabase_url: '', anon_key: '', include_documents: false, linked_user_id: null, linked_email: null }),
  ai_cloud: z
    .object({
      enabled: z.boolean().default(false),
      /** Any OpenAI-compatible endpoint (e.g. a free-tier provider). The key is stored in the system keychain, not here. */
      base_url: z.string().max(200).regex(/^(https:\/\/[^\s]+)?$/).default(''),
      model: text(120).default(''),
      consent_documents: z.boolean().default(false),
      /** 2.0.1: separate consent for sending chat messages (and only the context the student ticks) to the provider. */
      consent_chat: z.boolean().default(false),
      preset: text(40).default(''),
    })
    .default({ enabled: false, base_url: '', model: '', consent_documents: false, consent_chat: false, preset: '' }),
  updates: z.object({ github_repo: z.string().max(120).regex(/^([\w.-]+\/[\w.-]+)?$/).default(''), check: z.boolean().default(false) }).default({ github_repo: '', check: false }),
});
export type Settings = z.infer<typeof settingsSchema>;
export const defaultSettings = (): Settings => settingsSchema.parse({});

/** Deep-merge a partial settings patch onto settings, then validate. */
export function mergeSettings(current: Settings, patch: unknown): Settings {
  const merged = deepMerge(current as any, (patch ?? {}) as any);
  return settingsSchema.parse(merged);
}
function deepMerge(a: any, b: any): any {
  if (Array.isArray(b) || b === null || typeof b !== 'object') return b === undefined ? a : b;
  const out: any = { ...(a && typeof a === 'object' && !Array.isArray(a) ? a : {}) };
  for (const [k, v] of Object.entries(b)) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
    out[k] = deepMerge(out[k], v);
  }
  return out;
}

export const DEFAULT_SUBJECTS: { name: string; color: string; criteria: [string, string, string, string]; active?: ('A' | 'B' | 'C' | 'D')[]; boundaries?: number[] }[] = [
  { name: 'Mathematics', color: '#4f46e5', criteria: ['Knowing and understanding', 'Investigating patterns', 'Communicating', 'Applying mathematics in real-life contexts'] },
  { name: 'English', color: '#db2777', criteria: ['Analysing', 'Organizing', 'Producing text', 'Using language'] },
  { name: 'Spanish', color: '#ea580c', criteria: ['Listening', 'Reading', 'Speaking', 'Writing'] },
  { name: 'French', color: '#0284c7', criteria: ['Listening', 'Reading', 'Speaking', 'Writing'] },
  { name: 'Physics', color: '#7c3aed', criteria: ['Knowing and understanding', 'Inquiring and designing', 'Processing and evaluating', 'Reflecting on the impacts of science'] },
  { name: 'Chemistry', color: '#059669', criteria: ['Knowing and understanding', 'Inquiring and designing', 'Processing and evaluating', 'Reflecting on the impacts of science'] },
  { name: 'Biology', color: '#16a34a', criteria: ['Knowing and understanding', 'Inquiring and designing', 'Processing and evaluating', 'Reflecting on the impacts of science'] },
  { name: 'Geography', color: '#0d9488', criteria: ['Knowing and understanding', 'Investigating', 'Communicating', 'Thinking critically'] },
  { name: 'History', color: '#b45309', criteria: ['Knowing and understanding', 'Investigating', 'Communicating', 'Thinking critically'] },
  { name: 'Design', color: '#c026d3', criteria: ['Inquiring and analysing', 'Developing ideas', 'Creating the solution', 'Evaluating'] },
  { name: 'Physical and Health Education', color: '#dc2626', criteria: ['Knowing and understanding', 'Planning for performance', 'Applying and performing', 'Reflecting and improving performance'] },
  { name: 'Personal Project', color: '#475569', criteria: ['Planning', 'Applying skills', 'Reflecting', '(not used)'], active: ['A', 'B', 'C'],
    // Personal Project: 3 criteria × 8 = 24. Boundaries are editable in the subject settings — confirm them with your school's current MYP Projects guide.
    boundaries: [1, 4, 7, 10, 13, 16, 19] },
];
