import { describe, expect, it } from 'vitest';
import type { HrRequest } from './answer-request';
import { asha, ravi } from './attendance-fixtures';
import {
  canChangePaidDays, closedFacts, closedText, daysOfText, kindChips, lastDayOf, monthFile, monthOptions, monthStep, monthToShow, nothingOpenText, openLineId, openText, paidChangeText, paidDayProblems, paidDayText, settlePage, standsText, UNSETTLED_CHOICES, type PaidDayForm,
} from './month-text';
import { lockMonthRequest, lockPersonRequest, paidDayRequest, reopenMonthRequest, reopenPersonRequest, takeBackPaidRequest } from './month-requests';
import type { ClosedPerson, ClosingMonth, OpenKind, OpenLine, PayDay } from './month-types';

const month = (patch: Partial<ClosingMonth> = {}): ClosingMonth => ({ month: '2026-12', status: 'OPEN', version: null, lockedAt: null, lockedBy: null, people: null, closedAlone: 0, run: null, whyNotLock: null, whyNotReopen: { code: 'NOT_LOCKED', text: 'It is open.' }, notClosed: null, ...patch });
const CLOSED = { status: 'LOCKED', version: 4, lockedAt: '2027-01-02T04:56:00Z', lockedBy: 'Meena', people: 14, whyNotLock: { code: 'ALREADY_LOCKED', text: 'It is closed.' }, whyNotReopen: null } as const;
const PAID = { code: 'MONTH_PAID', text: 'December 2026 is paid.' };
const JANUARY = month({ month: '2027-01', whyNotLock: { code: 'TOO_EARLY', text: 'January is not over.' } });
const line = (patch: Partial<OpenLine> = {}): OpenLine => ({ employeeId: 'e1', name: 'Asha Rao', employeeCode: 'EMP-1', date: '2026-12-16', code: 'DAY', about: null, requestId: null, state: null, ...patch });
const closed = (patch: Partial<ClosedPerson> = {}): ClosedPerson => ({
  ...asha, closedAlone: false, paidDays: [],
  sums: { days: { PRESENT: 20, LEAVE: 4.5, UNPAID_LEAVE: 1.5, ABSENT: 0, OFF: 4, HOLIDAY: 1 }, withoutAttendance: 0, worked: 9600, normal: 9600, extra: 90, permission: 0, overLimit: 0, missed: 0, holidaysWorked: 0, daysWorked: 20 },
  leave: [{ typeId: 'casual', name: 'Casual leave', shortName: 'Casual', credited: 0, taken: 4.5, left: 7.5 }], ...patch,
});
const pay = (unpaidHalves: number, absentHalves = 0): PayDay => ({ unpaidHalves, absentHalves, normalMinutes: 480 - unpaidHalves * 240 });

describe('what is open in a month', () => {
  it('leads to the page of this app where it is settled', () => {
    const lines = [line(), line({ code: 'REQUEST', about: 'CORRECTION' }), line({ code: 'REQUEST', about: 'LEAVE', requestId: 'r1' }), line({ code: 'REQUEST', about: 'PERMISSION', requestId: 'r2' })];
    const day = { pathname: '/hr/day', params: { person: 'e1', date: '2026-12-16' } };
    expect(lines.map((one) => [openText(one), settlePage(one)])).toEqual([
      ['The day is not settled', day],
      ['A request for a correction waits', day],
      ['A request for leave waits', { pathname: '/hr/leave-request', params: { id: 'r1' } }],
      ['A request for permission waits', { pathname: '/hr/permission-request', params: { id: 'r2' } }],
    ]);
    // It stands with the login of the person.
    expect([openText(line({ code: 'NEW_PHONE' })), settlePage(line({ code: 'NEW_PHONE' }))]).toEqual(['A new phone waits, and has checked in', null]);
    expect(openText(line({ code: 'HOME_OFFICE' as OpenKind }))).toBe('Something is open');
  });

  it('two things of one day are two lines', () => {
    expect(new Set([line(), line({ code: 'EXTRA_TIME' }), line({ code: 'REQUEST', requestId: 'r1' }), line({ code: 'REQUEST', requestId: 'r2' })].map(openLineId)).size).toBe(4);
  });

  it('has a chip for each kind that there is', () => {
    expect(kindChips({ DAY: 3, REQUEST: 1, CHECK_IN: 0 })).toEqual([{ value: '', label: 'All 4' }, { value: 'REQUEST', label: 'Requests 1' }, { value: 'DAY', label: 'Days 3' }]);
    expect(kindChips({})).toEqual([]);
  });

  it('nothing is another thing in one shop, and in a month that goes on', () => {
    expect([nothingOpenText('2026-12', 's1', '2027-01-05'), nothingOpenText('2027-01', undefined, '2027-01-05'), nothingOpenText('2026-12', undefined, '2027-01-05')]).toEqual([
      'In this shop. Look at all shops before you close the month.', 'Of the days until today. The rest of the month is still to come.', 'Every day of the month is settled.',
    ]);
  });
});

describe('a month', () => {
  it('the oldest one that is open comes first, as it is the next to be closed', () => {
    const months = [JANUARY, month(), month({ ...CLOSED, month: '2026-11' })];
    expect([monthToShow(months, undefined)?.month, monthToShow(months, '2026-11')?.month, monthToShow(months, '2020-01')?.month]).toEqual(['2026-12', '2026-11', '2026-12']);
    expect(monthToShow([month(CLOSED)], undefined)?.month).toBe('2026-12');
    expect(monthOptions(months).map(({ label }) => label)).toEqual(['January 2027: open', 'December 2026: open', 'November 2026: closed']);
  });

  it('says who closed it, and who was closed alone', () => {
    expect(closedText(month({ ...CLOSED, closedAlone: 1 }))).toBe('Closed by Meena, 2 Jan 2027, 10:26. 14 people. 1 person closed alone.');
    expect([standsText(month()), standsText(month({ closedAlone: 2 }))]).toEqual(['Its days can still change.', 'Its days can still change. 2 people were closed alone.']);
  });

  it('can be closed, opened again or changed day by day, or says why not', () => {
    expect(monthStep(month())).toEqual({ step: 'LOCK', whyNot: null });
    expect(monthStep(JANUARY)).toEqual({ step: null, whyNot: 'January is not over.' });
    expect(monthStep(month(CLOSED))).toEqual({ step: 'REOPEN', whyNot: null });
    expect(monthStep(month({ ...CLOSED, status: 'PAID', whyNotReopen: PAID }))).toEqual({ step: 'PAID_DAY', whyNot: PAID.text });
    // Paid by the payroll of a later month, and by an own run of the Owner.
    expect(monthStep(month({ ...CLOSED, canChangePaidDays: true, whyNotReopen: PAID })).step).toBe('PAID_DAY');
    expect(monthStep(month({ ...CLOSED, canChangePaidDays: false, whyNotReopen: PAID })).step).toBeNull();
    expect([canChangePaidDays({ status: 'PAID' }), canChangePaidDays({ status: 'LOCKED' })]).toEqual([true, false]);
  });
});

describe('a closed month', () => {
  it('says what each person has in it', () => {
    expect(daysOfText(closed())).toBe('20 present, 4.5 on leave, 1.5 on unpaid leave, 4 off, 1 on holidays');
    expect(closedFacts(closed()).map(({ value }) => value)).toEqual(['EMP-1', asha.shop?.name, '1 h 30 min', 'Casual 7.5']);
    const alone = closed({ ...ravi, closedAlone: true, leave: [] });
    expect(closedFacts({ ...alone, sums: { ...alone.sums, extra: 0 } }).map(({ value }) => value)).toEqual(['EMP-2', 'No shop', '—', '—', 'Alone']);
  });

  it('becomes a file with the columns of the website', () => {
    const { name, content } = monthFile('2026-12', [closed()]);
    const [head, row] = content.split('\r\n');
    expect(name).toBe('month-2026-12.csv');
    expect(head).toBe('\uFEFFEmployee number,Name,Shop,Present,On leave,Unpaid leave,Absent,Days off,Holidays,Holidays worked for double pay,Worked,Extra time confirmed,Paid permission,Unpaid permission,Late and early,Leave left');
    expect(row).toBe(`EMP-1,Asha Rao,${asha.shop?.name},20,4.5,1.5,0,4,1,0,160 h,1 h 30 min,,,,Casual 7.5`);
  });
});

describe('a paid day', () => {
  const form = (patch: Partial<PaidDayForm> = {}): PaidDayForm => ({ person: { id: 'e1' }, date: '2026-12-16', first: 'SAME', second: 'PRESENT', reason: '', ...patch });
  it('needs a person, a day of the month and a half that changes, and a reason once it was on screen what that changes', () => {
    expect(paidDayProblems(form(), '2026-12', false)).toEqual({});
    expect(paidDayProblems(form(), '2026-12', true)).toEqual({ reason: 'Write why.' });
    expect(paidDayProblems(form({ person: null, date: '2027-01-01', second: 'SAME' }), '2026-12', false)).toEqual({ person: 'Choose one person.', date: 'Choose a day of December 2026.', first: 'Choose what changes.' });
    expect([lastDayOf('2026-12'), lastDayOf('2028-02')]).toEqual(['2026-12-31', '2028-02-29']);
  });

  it('says what changes for the pay', () => {
    expect(paidChangeText({ before: pay(0), after: pay(1) })).toBe('Until now fully paid, then 0.5 days unpaid. A later payroll run pays or takes the difference where the days for the pay come from attendance. Where they are typed, put it right in the payroll.');
    expect(paidChangeText({ before: pay(2, 2), after: pay(2, 1) })).toMatch(/^Until now 1 day unpaid, all of it absent, then 1 day unpaid, 0\.5 days of it absent\./);
  });

  it('says what it counts as since, by whom and why', () => {
    expect(paidDayText({ id: 'p1', date: '2026-12-16', first: 'PRESENT', second: 'PRESENT', reason: 'Was here', at: '2027-01-04T05:00:00Z', by: null })).toBe('Present. “Was here” A former user, 4 Jan 2027, 10:30');
  });
});

describe('what goes over the line', () => {
  /** What is undefined is left out. */
  const sent = ({ path, body }: HrRequest) => JSON.parse(JSON.stringify([path, body]));
  const DAY = { employeeId: 'e1', date: '2026-12-16' };
  it('closes a month with a key, and opens it with the version and a reason', () => {
    expect(sent(lockMonthRequest('2026-12', 'k1'))).toEqual(['/hr-months/2026-12/lock', { key: 'k1' }]);
    expect(sent(reopenMonthRequest(month(CLOSED), 'One day was wrong'))).toEqual(['/hr-months/2026-12/reopen', { version: 4, reason: 'One day was wrong' }]);
    // The server needs up to 80 seconds.
    for (const request of [lockMonthRequest('2026-12', 'k1'), reopenMonthRequest(month(CLOSED), 'x'), lockPersonRequest('e1', { key: 'k1' }), reopenPersonRequest('e1', 'x')]) expect(request.timeoutMs).toBeGreaterThan(80_000);
  });

  it('closes one person, and says how days count that nobody settled only when that was asked', () => {
    expect(sent(lockPersonRequest('e1', { key: 'k1' }))).toEqual(['/hr-months/people/e1/lock', { key: 'k1' }]);
    expect(sent(lockPersonRequest('e1', { key: 'k2', unsettled: 'ABSENT' }))).toEqual(['/hr-months/people/e1/lock', { key: 'k2', unsettled: 'ABSENT' }]);
    expect(sent(reopenPersonRequest('e1', 'Left later'))).toEqual(['/hr-months/people/e1/reopen', { reason: 'Left later' }]);
    expect(UNSETTLED_CHOICES.map(({ value }) => value)).toEqual(['PRESENT', 'ABSENT', 'UNPAID_LEAVE']);
  });

  it('asks first what a paid day would change, and leaves out the half that stays', () => {
    const preview = paidDayRequest(DAY, { first: 'SAME', second: 'PRESENT' });
    expect(sent(preview)).toEqual(['/hr-months/paid-days', { ...DAY, second: 'PRESENT', preview: true }]);
    expect(preview.preview).toBe(true);
    const save = paidDayRequest(DAY, { first: 'ABSENT', second: 'SAME' }, 'Was not here');
    expect(sent(save)).toEqual(['/hr-months/paid-days', { ...DAY, first: 'ABSENT', reason: 'Was not here', preview: false }]);
    expect(save.preview).toBeUndefined();
    expect(sent(takeBackPaidRequest('p1', 'Was here'))).toEqual(['/hr-months/paid-days/p1/take-back', { reason: 'Was here' }]);
  });
});
