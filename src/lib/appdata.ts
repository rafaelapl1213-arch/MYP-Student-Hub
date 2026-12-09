import { useMemo } from 'react';
import { useTable, useSemesterAssessments } from './store';
import type { AppData } from '../../shared/insights';

/** Everything the rule-based assistant/analytics need, for the academic year on screen. */
export function useAppData(): AppData {
  const subjects = useTable('subjects');
  const assignments = useTable('assignments');
  const assessments = useSemesterAssessments();
  const exams = useTable('exams');
  const sessions = useTable('study_sessions');
  const events = useTable('events');
  const focus = useTable('focus_logs');
  return useMemo(() => ({ subjects, assignments, assessments, exams, sessions, events, focus }), [subjects, assignments, assessments, exams, sessions, events, focus]);
}
