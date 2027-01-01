import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { doneText, notSavedText, otherPage, possibleText, recordedName, recordedText, recordLabel, recordProblems, savedTitle } from './leave-record';
import type { Recorded, RecordedLine } from './leave-types';

const line = (patch: Partial<RecordedLine> = {}): RecordedLine => ({
  employeeId: 'e1', name: 'Asha Rao', ok: true, problem: null, details: null, count: { days: 2, unpaidDays: 0, balance: { now: 4, after: 2 }, nextYear: null, notCounted: [] }, decides: null, ...patch,
});
const no = line({ employeeId: 'e2', name: 'Ravi', ok: false, count: null, problem: 'They have leave on 4 January 2027 already.', details: { requestId: 'l1', date: '2027-01-04' } });
const ABOUT = { type: 'Casual leave', from: '2027-01-04', yearStart: 1, as: 'RECORDED' } as const;
const answer = (...results: RecordedLine[]): Recorded => ({ done: results.filter(({ ok }) => ok).length, results });

it('asks for people and for a type first', () => {
  expect(recordProblems({ people: [], typeId: '' })).toEqual({ people: 'Choose 1 to 200 people.', typeId: 'Choose a leave type from the list.' });
  expect(recordProblems({ people: Array.from({ length: 201 }), typeId: 'casual' })).toEqual({ people: 'Choose 1 to 200 people.' });
  expect(recordProblems({ people: ['e1'], typeId: 'casual' })).toEqual({});
});

describe('the line of one person', () => {
  it('says what it takes, and why it is not possible', () => {
    expect(recordedText(line(), ABOUT)).toBe('2 days. Casual leave: 4 now, 2 after.');
    expect(recordedText(no, ABOUT)).toBe('They have leave on 4 January 2027 already.');
    expect(recordedText(line({ ok: false, problem: null }), ABOUT)).toBe('That was not possible. Try again.');
  });

  it('says to whom a request goes', () => {
    const filed = { ...ABOUT, as: 'FILED' } as const;
    expect(recordedText(line({ decides: { as: 'MANAGER', name: 'Ravi', designation: null } }), filed)).toBe('2 days. Casual leave: 4 now, 2 after. It goes to Ravi, manager.');
    expect(recordedText(line(), filed)).toMatch(/ It counts at once\.$/);
  });

  it('leads to what is there already, leave or permission', () => {
    const words = (what: string) => [`They have ${what} on 4 January 2027 already.`, `They have asked for ${what} on 4 January 2027 already. Decide that request first.`];
    for (const problem of words('leave')) expect(otherPage({ ...no, problem })).toEqual({ href: { pathname: '/hr/leave-request', params: { id: 'l1' } }, label: 'Open that leave' });
    for (const problem of words('permission')) expect(otherPage({ ...no, problem })).toEqual({ href: { pathname: '/hr/permission-request', params: { id: 'l1' } }, label: 'Open that permission' });
    expect(otherPage(line())).toBeNull();
    // The server says which of the two it is only in these sentences.
    const server = readFileSync(path.resolve(__dirname, '../../../../api/src/modules/hr-leave/leave-refusals.ts'), 'utf8');
    for (const text of ["isPermission ? 'permission' : 'leave'", ...words('${whatOf(other)}').map((one) => one.replace('4 January 2027', '${inWords(day)}'))]) expect(server).toContain(text);
  });

  it('has a name also for somebody who was deleted', () => {
    expect([recordedName(line()), recordedName({ name: '' })]).toEqual(['Asha Rao', 'Somebody who is no longer here']);
  });
});

it('of many it says for how many, before and after the save', () => {
  const some = answer(line(), no, line({ employeeId: 'e3' }));
  expect(possibleText(some)).toBe('Possible for 2 of 3 people. The others get no leave. The list says why.');
  expect(possibleText(answer(line(), line({ employeeId: 'e3' })))).toBe('Possible for 2 of 2 people.');
  expect([recordLabel(some, 'RECORDED'), recordLabel(some, 'FILED'), recordLabel(answer(line()), 'RECORDED')]).toEqual(['Record leave for 2 people', 'Send request for 2 people', 'Record leave']);
  expect([savedTitle(some, 'RECORDED'), savedTitle(some, 'FILED'), savedTitle(answer(no, no), 'RECORDED')]).toEqual(['Recorded for 2 of 3 people', 'Sent for 2 of 3 people', 'Nothing was recorded']);
  expect(notSavedText(some, 'FILED')).toBe('Not sent: 1 person');
  expect([doneText(answer(line()), 'RECORDED'), doneText(answer(line(), line()), 'FILED')]).toEqual(['Leave recorded', 'Request sent for 2 people']);
});
