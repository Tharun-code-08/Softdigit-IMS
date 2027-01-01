import { describe, expect, it } from 'vitest';
import { monthDay, resultLine } from './attendance-fixtures';
import { aboutDays, correctManyRequest, lineTitle, lineWords, previewWords, savedWords, saveLabel } from './correct-many';

const first = { employeeId: 'e1', name: 'Asha Rao', date: '2026-12-21' };
const second = { employeeId: 'e2', name: 'Ravi', date: '2026-12-21' };
const change = { kind: 'RESULT', first: 'PRESENT', second: 'PRESENT' } as const;
const refused = resultLine({ name: 'Ravi', ok: false, problem: 'This is your own record. Only the Owner can change it.' });

describe('what is sent', () => {
  it('asks first what each day would be, without the names', () => {
    expect(correctManyRequest([first, second], change)).toEqual({
      path: '/attendance/corrections', timeoutMs: 120_000, preview: true,
      body: { days: [{ employeeId: 'e1', date: '2026-12-21' }, { employeeId: 'e2', date: '2026-12-21' }], change, preview: true },
    });
  });

  it('sends back with each day what the server said about it, in the same order', () => {
    const request = correctManyRequest([first, second], change, { lines: [resultLine({ seen: 'a' }), resultLine({ seen: 'b' })], reason: 'Power cut' });
    expect(request.preview).toBeUndefined();
    expect(request.body).toEqual({ days: [{ employeeId: 'e1', date: '2026-12-21', seen: 'a' }, { employeeId: 'e2', date: '2026-12-21', seen: 'b' }], change, reason: 'Power cut', preview: false });
  });
});

describe('what the window says', () => {
  it('names the days and the people', () => {
    expect(aboutDays([first, { ...first, date: '2026-12-22' }, second])).toBe('3 days of 2 people');
    expect(aboutDays([first])).toBe('1 day of 1 person');
  });

  it('says before the save how many days it would change', () => {
    expect(previewWords([resultLine(), refused])).toEqual({ title: 'This changes 1 of 2 days', rest: 'The other days stay as they are. The list says why.' });
    expect(previewWords([resultLine()])).toEqual({ title: 'This changes 1 of 1 day', rest: null });
    expect([saveLabel(null), saveLabel([refused]), saveLabel([resultLine(), refused])]).toEqual(['See what changes', 'See what changes', 'Save for 1 day']);
  });

  it('says after the save what was not changed', () => {
    expect(savedWords([resultLine(), refused])).toEqual({ title: 'Saved for 1 of 2 days', notChanged: 'Not changed: 1 day', refused: [refused] });
    expect(savedWords([refused]).title).toBe('Nothing was changed');
  });

  it('has for each day what it is and what it would be, or why not', () => {
    const before = monthDay({ first: 'ABSENT', second: 'ABSENT', checkIn: null, checkOut: null, workedMinutes: 0 });
    expect(lineTitle(resultLine())).toBe('Asha Rao, Wed 23 Dec 2026');
    expect(lineWords(resultLine({ before, after: monthDay() }))).toEqual({ facts: ['Now: Absent', 'Then: Present, in 08:58, out 18:04, worked 8 h 6 min'], problem: null });
    expect(lineWords(refused)).toEqual({ facts: [], problem: 'This is your own record. Only the Owner can change it.' });
    expect(lineWords(resultLine({ ok: false })).problem).toBe('That was not possible. Try again.');
  });
});
