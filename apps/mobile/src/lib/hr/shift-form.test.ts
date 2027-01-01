import { describe, expect, it } from 'vitest';
import { shift, TODAY, version } from './roster-fixtures';
import { addShiftRequest, archiveShiftRequest, newShiftProblems, newTimesProblems, newTimesRequest, NO_TIMES, renameShiftRequest, takeBackTimesRequest, timesFormOf, timesProblems } from './shift-form';
import { changeText, comingOf, currentOf, otherChangesText, shiftFacts, shiftLines, shortDay } from './shift-text';

const typed = { starts: '09:00', ends: '18:00', restFrom: '13:00', restTo: '14:00', graceMinutes: '10' };

describe('what is typed for a shift', () => {
  it('says what is missing, by field', () => {
    expect(Object.keys(timesProblems(NO_TIMES))).toEqual(['starts', 'ends']);
    expect(timesProblems(typed)).toEqual({});
    expect(timesProblems({ ...typed, restFrom: '', restTo: '' })).toEqual({});
    expect(timesProblems({ ...typed, restTo: '' })).toEqual({ restTo: 'Enter a time like 14:00, or leave both empty.' });
    for (const graceMinutes of ['', '-5', '2.5', '121', 'ten']) expect(timesProblems({ ...typed, graceMinutes })).toEqual({ graceMinutes: 'Enter whole minutes, from 0 to 120.' });
    for (const graceMinutes of ['0', ' 120 ']) expect(timesProblems({ ...typed, graceMinutes })).toEqual({});
    expect(newShiftProblems({ ...typed, name: '  ' })).toEqual({ name: 'Enter a name.' });
    expect(newTimesProblems({ ...typed, validFrom: '' })).toEqual({ validFrom: 'Choose the first day with the new times.' });
  });

  it('sends a shift without a rest as one without a rest', () => {
    expect(addShiftRequest({ ...typed, name: ' Morning ', restFrom: '', restTo: '', graceMinutes: ' 5 ' })).toEqual({
      path: '/shifts', body: { name: 'Morning', starts: '09:00', ends: '18:00', restFrom: null, restTo: null, graceMinutes: 5 }, isOne: true,
    });
  });

  it('changes one shift at its own address', () => {
    const one = { id: 'g' };
    expect(renameShiftRequest(one, ' Day ')).toEqual({ method: 'PATCH', path: '/shifts/g', body: { name: 'Day' }, isOne: true });
    expect(archiveShiftRequest(one, true)).toEqual({ method: 'PATCH', path: '/shifts/g', body: { archived: true }, isOne: true });
    expect(newTimesRequest(one, { ...timesFormOf(version()), validFrom: '2027-01-05' })).toEqual({
      path: '/shifts/g/versions', body: { starts: '09:00', ends: '18:00', restFrom: '13:00', restTo: '14:00', graceMinutes: 10, validFrom: '2027-01-05' }, isOne: true,
    });
    expect(takeBackTimesRequest(one, { id: 'v2' })).toEqual({ method: 'DELETE', path: '/shifts/g/versions/v2', isOne: true });
  });
});

describe('what a shift says of itself', () => {
  const coming = version({ id: 'v3', validFrom: '2027-02-01', state: 'COMING', starts: '11:00', ends: '20:00', restFrom: null, restTo: null, graceMinutes: 0, warnings: ['WORK_OVER_8_HOURS'] });
  const next = version({ id: 'v2', validFrom: '2027-01-05', state: 'COMING', starts: '10:00', ends: '19:00' });
  const general = shift('g', 'General', {}, { versions: [coming, next, version(), version({ id: 'v0', validFrom: null, state: 'PAST' })] });

  it('has the times of today and, the next one first, the changes that are coming', () => {
    expect(currentOf(general).id).toBe('v1');
    expect(comingOf(general).map(({ id }) => id)).toEqual(['v2', 'v3']);
    expect(shiftLines(general, TODAY)).toEqual([
      '09:00 to 18:00', 'From 5 Jan: 10:00 to 19:00', 'From 1 Feb: 11:00 to 20:00, no rest, grace 0 min', 'More than 8 hours of work, the limit in Tamil Nadu.',
    ]);
    expect(changeText(version({ restFrom: '12:00', restTo: '12:30' }), version())).toBe('09:00 to 18:00, rest 12:00 to 12:30');
    expect([shortDay('2027-01-05', TODAY), shortDay('2027-12-20', TODAY)]).toEqual(['5 Jan', '20 Dec 2027']);
  });

  it('has the other columns of the website', () => {
    expect(shiftFacts(shift('n', 'Night', { starts: '21:00', ends: '07:00', overnight: true, restFrom: null, restTo: null, workMinutes: 600 })).map(({ value }) => value)).toEqual(['21:00', '07:00, next day', 'None', '10 min', '10 h']);
  });

  it('says what new times do to the changes that are set already', () => {
    expect(otherChangesText(general, '')).toBe('Already set: from 5 Jan 2027 10:00 to 19:00, from 1 Feb 2027 11:00 to 20:00. That stays.');
    expect(otherChangesText(general, '2027-01-05')).toBe('This replaces the change already set for 5 Jan 2027: 10:00 to 19:00.');
    expect(otherChangesText(shift('g', 'General'), '2027-01-05')).toBe('');
  });
});
