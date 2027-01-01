import { describe, expect, it } from 'vitest';
import { ownBody, ownProblems, type CompanyField } from '@/lib/company-fields';
import { joinedAnswers, sameAnswers, storedAnswers, touchedAnswers } from './own-answers';

const field = (fieldKey: string, fieldType: CompanyField['fieldType'], more: Partial<CompanyField> = {}): CompanyField => ({ fieldKey, label: fieldKey, fieldType, required: false, sortOrder: 0, writable: true, ...more });
const stored = { grade: 'B', size: 5, urgent: false, tags: ['a'], gone: null };
const own = [field('grade', 'text'), field('size', 'number', { validation: { max: 4 } }), field('urgent', 'boolean'), field('tags', 'multiselect', { options: [{ value: 'a', label: 'A' }] })];

describe('the own fields of a record that is changed', () => {
  it('start as the record has them, as somebody would have typed them', () => {
    expect(storedAnswers(stored)).toEqual({ grade: 'B', size: '5', urgent: false, tags: ['a'] });
    expect([storedAnswers(null), storedAnswers(undefined)]).toEqual([{}, {}]);
  });

  it('send nothing while nobody has changed them, and then only what is another answer', () => {
    const start = storedAnswers(stored);
    expect(touchedAnswers(start, start)).toEqual({});
    expect(ownBody(own, touchedAnswers(start, { ...start, grade: 'A' }), stored)).toEqual({ customFields: { grade: 'A' } });
    expect(ownBody(own, touchedAnswers(start, { ...start, urgent: null }), stored)).toEqual({ customFields: { urgent: null } });
  });

  it('do not ask again about what the record holds already, also when the rules are others by now', () => {
    const start = storedAnswers(stored);
    expect(ownProblems(own, touchedAnswers(start, start), stored)).toEqual({});
    expect(ownProblems(own, touchedAnswers(start, { ...start, size: '6' }), stored)).toEqual({ size: 'Must be at most 4' });
  });

  it('send only what was touched, also an answer that was taken away', () => {
    const before = storedAnswers(stored);
    const touched = touchedAnswers(before, { ...before, size: '4', tags: [], grade: 'B' });
    expect(touched).toEqual({ size: '4', tags: [] });
    expect(ownBody(own, touched, stored)).toEqual({ customFields: { size: 4, tags: null } });
  });

  it('go over what somebody else has answered meanwhile, each field by itself', () => {
    const began = storedAnswers({ grade: 'B', size: 5, tags: ['a'] });
    const typed = { ...began, size: '6' };
    // Somebody else has changed the grade, and taken the tags away.
    const now = storedAnswers({ grade: 'A', size: 5 });
    const joined = joinedAnswers(typed, began, now);
    expect(joined).toEqual({ grade: 'A', size: '6' });
    expect(touchedAnswers(now, joined)).toEqual({ size: '6' });
    expect(joinedAnswers(began, began, now)).toEqual(now);
    expect(sameAnswers(joinedAnswers({ size: '5', tags: ['a'] }, began, began), { size: '5', tags: ['a'] })).toBe(true);
  });

  it('are the same in any order, and an empty answer is none', () => {
    expect(sameAnswers({ grade: 'A', size: '5' }, { size: '5', grade: 'A' })).toBe(true);
    expect(sameAnswers({ grade: '', tags: [], size: null }, {})).toBe(true);
    expect(sameAnswers({ urgent: false }, {})).toBe(false);
  });

  it('keep each letter while somebody types', () => {
    expect(sameAnswers({ grade: 'B ' }, { grade: 'B' })).toBe(false);
  });
});
