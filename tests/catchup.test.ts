import { describe, it, expect } from 'vitest';
import { countedAssessments, supersededByCatchUp, predictSubject } from '../shared/grading';

const A = (id: string, assignment_id: string | null, level: number, source = 'assessment') =>
  ({ id, assignment_id, source, subject_id: 's', classification: 'summative', date: '2026-11-10', created_at: id, levels: { A: level, B: null, C: null, D: null }, maxima: {}, period_id: null }) as any;

describe('catch-up assessments never count twice', () => {
  const tasks = [{ id: 'orig' }, { id: 'cu', catch_up: true, original_id: 'orig' }, { id: 'other' }];
  it('leaves the original result out once the catch-up has a result', () => {
    const list = [A('g1', 'orig', 3), A('g2', 'cu', 7), A('g3', 'other', 5)];
    expect([...supersededByCatchUp(list, tasks)]).toEqual(['g1']);
    expect(countedAssessments(list, tasks).map((a) => a.id)).toEqual(['g2', 'g3']);
  });
  it('keeps the original result while the catch-up is ungraded', () => {
    const list = [A('g1', 'orig', 3), A('g3', 'other', 5)];
    expect(countedAssessments(list, tasks)).toHaveLength(2);
  });
  it('ignores hypothetical results on the catch-up', () => {
    const list = [A('g1', 'orig', 3), A('g2', 'cu', 7, 'hypothetical')];
    expect(countedAssessments(list, tasks)).toHaveLength(2);
  });
  it('an unlinked catch-up supersedes nothing', () => {
    const list = [A('g1', 'orig', 3), A('g2', 'cu2', 7)];
    expect(countedAssessments(list, [...tasks, { id: 'cu2', catch_up: true, original_id: null }])).toHaveLength(2);
  });
  it('prediction uses only the catch-up level for criterion A', () => {
    const list = countedAssessments([A('g1', 'orig', 1), A('g2', 'cu', 7)], tasks);
    const p = predictSubject(list, { id: 's', active_criteria: ['A'] } as any, { method: 'average', includeUnclassified: false, includeFormativeSupport: false } as any);
    expect(p.perCriterion.find((c) => c.criterion === 'A')!.count).toBe(1);
    expect(p.perCriterion.find((c) => c.criterion === 'A')!.value).toBe(7);
  });
});
