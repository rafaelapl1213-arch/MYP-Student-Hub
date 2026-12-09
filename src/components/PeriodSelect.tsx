import { useEffect } from 'react';
import { Select, Field, Button } from './ui';
import { useTable, useYear } from '../lib/store';
import { useNav } from '../lib/nav';
import { activeSemester, semesterFor, semesterIdOfPeriod, startedSemesters, suggestAcademicPeriod } from '../../shared/semesters';

/**
 * 2.2.0 academic period picker for assessments and assignments. Lists the semesters the student has reached, with
 * their interims and exam seasons nested underneath. Without a value the record belongs to the semester its date
 * falls in (shown as "From the date: …"). With no periods at all it offers set-up instead of an empty dropdown.
 */
export function usePeriodChoices(yearId?: string | null) {
  const { year } = useYear();
  const all = useTable('academic_periods');
  const y = year && (!yearId || yearId === year.id) ? year : null;
  const periods = y ? all.filter((p) => p.academic_year_id === y.id && p.status !== 'cancelled') : [];
  const started = y ? new Set(startedSemesters(y, periods).map((s) => s.id)) : new Set<string>();
  // Semesters the student has reached, plus anything already holding the record (a pre-assigned future semester).
  const options = periods
    .filter((p) => (p.kind === 'semester' ? started.has(p.id) : started.has(semesterIdOfPeriod(periods, p.id) ?? '')))
    .sort((a, b) => a.start_date.localeCompare(b.start_date) || (a.kind === 'semester' ? -1 : 1));
  return { year: y, periods, options, suggest: (date: string | null | undefined) => (y ? suggestAcademicPeriod(y, periods, date) : null), semesterOf: (rec: { period_id?: string | null; date?: string | null }) => (y ? semesterFor(rec, y, periods) : null), active: y ? activeSemester(y, periods) : null };
}

export function AcademicPeriodSelect({ value, onChange, date, compact, autoSuggest, yearId }: { value: string | null | undefined; onChange: (v: string | null) => void; date: string | null | undefined; compact?: boolean; autoSuggest?: boolean; yearId?: string | null }) {
  const { navigate } = useNav();
  const c = usePeriodChoices(yearId);
  const suggestion = c.suggest(date);
  useEffect(() => {
    if (autoSuggest && !value && suggestion) onChange(suggestion.id);
  }, [suggestion?.id]);
  if (!c.year) return null;
  if (!c.periods.length) {
    return compact ? null : (
      <Field label="Academic period" hint="Semesters let you follow grades per semester.">
        <Button size="sm" variant="soft" onClick={() => navigate('years')}>Set up semesters</Button>
      </Field>
    );
  }
  const current = c.periods.find((p) => p.id === value);
  const extra = current && !c.options.includes(current) ? [current] : [];
  const select = (
    <Select className={compact ? '!w-44 !h-8' : undefined} value={value ?? ''} onChange={(e) => onChange(e.target.value || null)} aria-label="Academic period">
      <option value="">{suggestion ? `From the date: ${suggestion.name}` : 'Not in a semester'}</option>
      {[...c.options, ...extra].map((p) => (
        <option key={p.id} value={p.id}>{p.kind === 'semester' ? p.name : `   ${p.name}`}{p.kind === 'semester' && p.status === 'planned' ? ' (not started)' : ''}</option>
      ))}
    </Select>
  );
  if (compact) return select;
  return (
    <Field label="Academic period" hint={value ? (suggestion && suggestion.id !== value ? `The date suggests ${suggestion.name}.` : 'Change it if this belongs to another semester.') : suggestion ? `Counts for ${suggestion.name} from its date. Choose a period to fix it.` : undefined}>
      {select}
    </Field>
  );
}
