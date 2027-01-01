import { describe, expect, it } from 'vitest';
import { companyRules, ownBody, ownProblems } from './company-fields';
import { answersOf, sameAnswers, touchedAnswers } from './own-answers';

const field = (fieldKey: string, fieldType: string, more: object = {}) => ({ fieldKey, label: fieldKey, fieldType, required: false, sortOrder: 0, writable: true, ...more });
const own = companyRules({ modules: { suppliers: { config: { customFields: [
  field('grade', 'text', { validation: { maxLength: 3 } }), field('weight', 'number', { defaultValue: 7 }), field('local', 'boolean'), field('marks', 'multiselect', { options: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }] }),
] } } } } as never, 'suppliers').own;

describe('the own fields of a record that is changed', () => {
  const stored = { grade: 'long ago', weight: 5, marks: ['a'], gone: 'x' };
  const before = answersOf(own, stored);

  it('start with what it holds, and never with a default', () => {
    expect(before).toEqual({ grade: 'long ago', weight: '5', local: null, marks: ['a'] });
    expect(answersOf(own, null)).toEqual({ grade: null, weight: null, local: null, marks: null });
  });

  it('are the same whichever way nothing is written', () => {
    expect(sameAnswers({ grade: '', marks: [] }, { weight: null })).toBe(true);
    expect(sameAnswers({ local: false }, {})).toBe(false);
    expect(sameAnswers({ weight: '5' }, { weight: '5.' })).toBe(false);
  });

  it('send only what was changed, and check only that', () => {
    const now = { ...before, weight: '8', marks: [], local: false };
    const touched = touchedAnswers(before, now);
    expect(touched).toEqual({ weight: '8', marks: [], local: false });
    expect(ownBody(own, touched, stored)).toEqual({ customFields: { weight: 8, marks: null, local: false } });
    // The grade is longer than the company allows by now, and nobody has touched it.
    expect(ownProblems(own, touched, stored)).toEqual({});
  });

  it('stand as asked once they are saved', () => {
    expect(sameAnswers({ ...before, weight: '8', marks: [] }, answersOf(own, { grade: 'long ago', weight: 8 }))).toBe(true);
  });
});
