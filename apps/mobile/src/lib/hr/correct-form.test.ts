import { describe, expect, it } from 'vitest';
import { onLeave } from './attendance-fixtures';
import { changeOf, correctProblems, fieldsOf, startForm, withFirstHalf } from './correct-form';

const morningOff = { first: onLeave(), second: null };

describe('times by hand', () => {
  const form = startForm('TIMES');
  it('sends only the times that were entered', () => {
    expect(changeOf({ ...form, checkOut: '18:05' })).toEqual({ kind: 'TIMES', checkOut: '18:05' });
    expect(changeOf({ ...form, checkIn: '09:00', checkOut: '18:05' })).toEqual({ kind: 'TIMES', checkIn: '09:00', checkOut: '18:05' });
  });

  it('needs at least one time, and a reason only to save', () => {
    expect(correctProblems(form, { saving: false })).toEqual({ checkIn: 'Enter at least one of the two times.' });
    expect(correctProblems({ ...form, checkIn: '09:00' }, { saving: false })).toEqual({});
    expect(correctProblems({ ...form, checkIn: '09:00', reason: '  ' }, { saving: true })).toEqual({ reason: 'Write why.' });
    expect(fieldsOf(form)).toEqual(['reason', 'checkIn', 'checkOut']);
  });
});

describe('a result by hand', () => {
  const form = startForm('RESULT');
  it('takes the first choice for the whole day, until the second half is another one', () => {
    expect(withFirstHalf(form, 'ABSENT')).toMatchObject({ first: 'ABSENT', second: 'ABSENT' });
    expect(withFirstHalf({ ...form, second: 'PRESENT' }, 'ABSENT')).toMatchObject({ first: 'ABSENT', second: 'PRESENT' });
  });

  it('has nothing for a half that is leave', () => {
    expect(correctProblems(form, { saving: false, leave: morningOff })).toEqual({ second: 'Choose a result.' });
    expect(changeOf({ ...form, second: 'PRESENT' }, morningOff)).toEqual({ kind: 'RESULT', second: 'PRESENT' });
    expect(withFirstHalf(form, 'ABSENT', { first: null, second: onLeave() })).toMatchObject({ first: 'ABSENT', second: '' });
    expect(fieldsOf(form)).toEqual(['reason', 'first', 'second']);
  });
});
