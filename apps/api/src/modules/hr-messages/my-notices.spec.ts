import type { Day } from '../attendance/day-result';
import type { HrAction, HrChange } from '../employees/hr-history';
import { decidedInPlace, forManager, fromDay, fromHistory, fromRequest, fromStep } from './my-notices';

const TODAY = '2026-12-24';
const at = new Date('2026-12-23T10:00:00Z');
const told = (action: HrAction, ...changes: HrChange[]) => fromHistory({ id: 'h1', action, changes, createdAt: at }, TODAY).map(({ kind, title, about, target }) => [kind, title, about, target.place, target.id]);
const date = (day: string): HrChange => ({ field: 'date', from: null, to: day });
const decision = (from: string, to: string): HrChange => ({ field: 'decision', from, to });

describe('what a person is told of the HR history', () => {
  it('a check-in that was rejected, and the day to open', () => {
    expect(fromHistory({ id: 'h1', action: 'CHECK_INS_REJECTED', changes: [date('2026-12-09'), { field: 'checkIn', to: '08:58' }, decision('TO_CHECK', 'REJECTED')], createdAt: at }, TODAY)).toEqual([
      { id: 'h1:CHECK_IN_REJECTED', kind: 'CHECK_IN_REJECTED', title: 'Your check-in was rejected', about: 'Wed 9 Dec. Open the day to see why', at, target: { place: 'ATTENDANCE_DAY', id: '2026-12-09' } },
    ]);
    expect(told('CHECK_INS_REJECTED', date('2026-12-09'), { field: 'checkOut', to: '18:00' }, decision('TO_CHECK', 'REJECTED'))[0][1]).toBe('Your check-out was rejected');
  });

  it('a yes only to a check-in that did not count before', () => {
    expect(told('CHECK_INS_ACCEPTED', date('2026-12-09'), { field: 'checkIn', to: '08:58' }, decision('TO_CHECK', 'ACCEPTED'))).toEqual([]);
    expect(told('CHECK_INS_ACCEPTED', date('2026-12-08'), { field: 'checkIn', to: '08:58' }, decision('TO_CHECK', 'ACCEPTED'), date('2026-12-09'), { field: 'checkIn', to: '08:58' }, decision('REFUSED', 'ACCEPTED')))
      .toEqual([['CHECK_IN_ACCEPTED', 'Your check-in was accepted', 'Wed 9 Dec', 'ATTENDANCE_DAY', '2026-12-09']]);
  });

  it('one corrected day by its date, and several together', () => {
    expect(told('DAYS_CORRECTED', date('2026-12-09'), { field: 'checkOut', to: '18:00' })).toEqual([['DAY_CHANGED', 'Your day was changed', 'Wed 9 Dec', 'ATTENDANCE_DAY', '2026-12-09']]);
    expect(told('DAYS_CORRECTED', date('2026-12-11'), date('2026-12-09'), date('2026-12-10'))).toEqual([['DAY_CHANGED', 'Your days were changed', '3 days, Wed 9 Dec to Fri 11 Dec', 'ATTENDANCE', null]]);
  });

  it('a shift, with the day it starts when that is to come', () => {
    expect(told('USUAL_SHIFT_SET', { field: 'shift', to: 'Night' }, { field: 'from', to: '2027-01-04' })[0].slice(0, 3)).toEqual(['SHIFT_CHANGED', 'Your shift or weekly off was changed', 'From Mon 4 Jan']);
    expect(told('USUAL_SHIFT_SET', { field: 'shift', to: 'Night' }, { field: 'from', to: TODAY })[0][2]).toBeNull();
    expect(told('ROSTER_DAYS_CHANGED', { field: 'days', to: '2026-12-24' }, { field: 'to', to: 'OFF' })[0][2]).toBe('Thu 24 Dec');
    expect(told('ROSTER_DAYS_CHANGED', { field: 'days', to: '2026-12-24 to 2026-12-26' })[0][2]).toBe('Thu 24 Dec to Sat 26 Dec');
  });

  it('each kind of change in one save of the record, and no number or name', () => {
    const lines = told('EMPLOYEE_CHANGED', { field: 'shopId', from: 'Main', to: 'Second' }, { field: 'reportsToId', from: null, to: 'Bala' }, { field: 'bankAccountNumber', from: '••••1111', to: '••••2222' }, { field: 'phone', from: '+91 1', to: '+91 2' });
    expect(lines.map(([kind, title]) => [kind, title])).toEqual([['WORK', 'Your shop and manager were changed'], ['BANK_ACCOUNT', 'Your bank details were changed'], ['NEW_NUMBER', 'Your mobile number was changed']]);
    expect(JSON.stringify(lines)).not.toMatch(/2222|Second|Bala|\+91/);
  });

  it('another bank account, with its first day when that is to come, and one that was taken back', () => {
    const entered = (day: string) => told('BANK_ACCOUNT_SET', { field: 'bankAccountNumber', from: '••••1111', to: '••••2222' }, { field: 'from', from: null, to: day });
    expect(entered(TODAY)).toEqual([['BANK_ACCOUNT', 'Your bank details were changed', 'Not right? Tell HR now', 'PROFILE', null]]);
    expect(entered('2027-01-04')).toEqual([['BANK_ACCOUNT', 'Your bank details were changed', 'From Mon 4 Jan. Not right? Tell HR now', 'PROFILE', null]]);
    expect(told('BANK_ACCOUNT_TAKEN_BACK', { field: 'upiId', from: 'asha@upi', to: null }, { field: 'from', from: '2027-01-04', to: null })).toEqual([['BANK_ACCOUNT', 'A change of your bank details was taken back', null, 'PROFILE', null]]);
  });

  it('nothing of pay, of the name or of what the clock did', () => {
    for (const field of ['name', 'basicSalary', 'payType', 'status', 'panNumber']) expect(told('EMPLOYEE_CHANGED', { field, from: 'a', to: 'b' })).toEqual([]);
    for (const action of ['PAY_SET', 'EMPLOYEE_ADDED', 'NUMBER_SHOWN', 'DAY_ENDS_CONFIRMED', 'REQUEST_APPROVED', 'DOCUMENT_ADDED'] as const) expect(told(action, { field: 'component', to: 'x' })).toEqual([]);
  });

  it('the last working day, and no word of why', () => {
    expect(told('LAST_DAY_SET', { field: 'exitDate', from: null, to: '2026-12-31' }, { field: 'leavingKind', from: null, to: 'DISMISSED' })).toEqual([['LAST_DAY', 'Your last working day was entered', 'Thu 31 Dec', 'PROFILE', null]]);
    expect(told('LAST_DAY_SET', { field: 'exitDate', from: '2026-12-30', to: '2026-12-31' })[0][1]).toBe('Your last working day was changed');
    expect(told('LAST_DAY_TAKEN_BACK', { field: 'exitDate', from: '2026-12-31', to: null })[0].slice(1, 3)).toEqual(['Your last working day was taken back', null]);
    expect(told('LAST_DAY_SET', { field: 'leavingKind', from: 'OTHER', to: 'DISMISSED' })).toEqual([]);
  });

  it('a phone that HR approved, not one that a setting approved', () => {
    expect(told('PHONE_APPROVED', { field: 'newPhone', to: 'Vivo' })[0][0]).toBe('PHONE_APPROVED');
    expect(told('PHONE_APPROVED', { field: 'setting', to: 'NEW_PHONE' })).toEqual([]);
  });
});

it('tells of an answer to a request, and not of one that was taken back', () => {
  const row = { id: 'r1', date: new Date('2026-12-03'), decidedAt: at };
  expect(fromRequest({ ...row, status: 'REJECTED' })).toEqual([{ id: 'r1:REJECTED', kind: 'REJECTED', title: 'Your correction was rejected', about: 'Thu 3 Dec', at, target: { place: 'CORRECTION', id: 'r1' } }]);
  expect(fromRequest({ ...row, status: 'APPROVED' })[0].title).toBe('Your correction was approved');
  for (const status of ['WAITING', 'CANCELLED'] as const) expect(fromRequest({ ...row, status })).toEqual([]);
});

describe('what a person is told of a request', () => {
  const leave = { firstDay: new Date('2026-12-28'), lastDay: new Date('2026-12-29') };
  const tell = (kind: Parameters<typeof fromStep>[0]['kind'], more: object = {}, days: typeof leave | null = leave) =>
    fromStep({ id: 's1', kind, at, byId: 'hema', waitsAs: null, request: { id: 'r1', kind: days ? 'LEAVE' : 'CORRECTION', leave: days }, ...more }, 'arun').map(({ kind: of, title, about, target }) => [of, title, about, target.place, target.id]);

  it('an answer, and what HR did about their leave, with its dates and nothing else', () => {
    expect(tell('APPROVED')).toEqual([['LEAVE_APPROVED', 'Your leave was approved', 'Mon 28 Dec to Tue 29 Dec', 'LEAVE', 'r1']]);
    expect(tell('REJECTED')).toEqual([['LEAVE_REJECTED', 'Your leave was rejected', 'Mon 28 Dec to Tue 29 Dec. Open it to see why', 'LEAVE', 'r1']]);
    expect((['FILED', 'RECORDED', 'CHANGED', 'CANCELLED_BY', 'RECOUNTED'] as const).map((kind) => tell(kind)[0][0])).toEqual(['LEAVE_BY_HR', 'LEAVE_BY_HR', 'LEAVE_BY_HR', 'LEAVE_BY_HR', 'LEAVE_COUNTED_AGAIN']);
    expect(tell('APPROVED', {}, { firstDay: leave.firstDay, lastDay: leave.firstDay })[0][2]).toBe('Mon 28 Dec');
  });

  it('that somebody else decides now, also about a correction', () => {
    expect(tell('MOVED', { byId: null, waitsAs: 'HR' })).toEqual([['REQUEST_MOVED', 'Somebody else decides about your leave now', 'Mon 28 Dec to Tue 29 Dec', 'LEAVE', 'r1']]);
    expect(tell('APPROVED', { waitsAs: 'HR' })[0][0]).toBe('REQUEST_MOVED');
    expect(tell('MOVED', { byId: null, waitsAs: 'HR' }, null)).toEqual([['REQUEST_MOVED', 'Somebody else decides about your correction now', null, 'CORRECTION', 'r1']]);
    expect(tell('APPROVED', {}, null)).toEqual([]);
  });

  it('nothing of what they did themself', () => {
    expect([...tell('SENT', { byId: null }), ...tell('COUNTED', { byId: null }), ...tell('CANCELLED', { byId: 'arun' }), ...tell('RECORDED', { byId: 'arun' })]).toEqual([]);
  });
});

it('tells a manager of a request that waits, once more when nobody answered, and of a decision in their place', () => {
  const request = { id: 'r1', kind: 'LEAVE' as const, remindedAt: null, employee: { name: 'Arun' } };
  const waits = { id: 'r1:TEAM_REQUEST', kind: 'TEAM_REQUEST', title: 'A request waits for you', about: 'Arun asks for leave', at, target: { place: 'TEAM_REQUEST', id: 'r1' } };
  expect(forManager(request, at)).toEqual([waits]);
  const remindedAt = new Date('2026-12-24T10:00:00Z');
  expect(forManager({ ...request, remindedAt }, at)).toEqual([waits, { ...waits, id: 'r1:TEAM_REMINDER', kind: 'TEAM_REMINDER', title: 'A request still waits for you', at: remindedAt }]);
  // It came from another manager, who had been reminded.
  expect(forManager({ ...request, remindedAt: new Date('2026-12-22T10:00:00Z') }, at)).toEqual([waits]);
  expect(decidedInPlace({ id: 's1', at }, request)).toEqual({ id: 's1:TEAM_DECIDED', kind: 'TEAM_DECIDED', title: 'A request was decided in your place', about: 'Arun asked for leave', at, target: { place: 'TEAM_REQUEST', id: 'r1' } });
});

describe('what a person is told of their days', () => {
  const day = (more: Partial<Day>): Day => ({
    date: '2026-12-22', state: 'DONE', first: 'PRESENT', second: 'PRESENT', kind: 'SHIFT', shift: null, holiday: null, leave: null, workFrom: null, workTo: null, shop: null, way: 'PHONE', checkIn: '2026-12-22T03:28:00.000Z',
    checkOut: '2026-12-22T12:35:00.000Z', checkOutUntil: null, closedAt: null, waitingForHr: false, workedMinutes: 0, lateMinutes: 0, earlyMinutes: 0, extraMinutes: 0, punches: [], corrected: null, ...more,
  });
  const facts = { now: new Date('2026-12-24T12:00:00Z'), timeZone: 'Asia/Kolkata', firstToAsk: '2026-12-17', waiting: new Map<string, string>() };
  const tell = (more: Partial<Day>, given: Partial<typeof facts> = {}) => fromDay(day(more), { ...facts, ...given });
  const CLOSED = { checkOut: null, closedAt: '2026-12-22T12:30:00.000Z' };

  it('nothing of a good day', () => expect(tell({})).toEqual([]));

  it('one that was closed automatically, on the next morning, with the way to ask', () => {
    expect(tell(CLOSED)).toEqual([{
      id: '2026-12-22:DAY_CLOSED', kind: 'DAY_CLOSED', title: 'Your day was closed automatically', about: 'Tue 22 Dec. Not right? Ask for a correction', at: new Date('2026-12-23T02:30:00Z'), target: { place: 'NEW_CORRECTION', id: '2026-12-22' },
    }]);
    expect(tell(CLOSED, { now: new Date('2026-12-23T02:29:00Z') })).toEqual([]);
    expect(tell({ ...CLOSED, checkOut: '2026-12-22T14:00:00.000Z' })).toEqual([]);
  });

  it('leads to the request that waits, and to the day when it is too late to ask', () => {
    expect(tell(CLOSED, { waiting: new Map([['2026-12-22', 'r1']]) })[0]).toMatchObject({ about: 'Tue 22 Dec', target: { place: 'CORRECTION', id: 'r1' } });
    expect(tell(CLOSED, { firstToAsk: '2026-12-23' })[0]).toMatchObject({ about: 'Tue 22 Dec', target: { place: 'ATTENDANCE_DAY', id: '2026-12-22' } });
  });

  it('late at the check-in; absent only when nothing can arrive any more', () => {
    expect(tell({ lateMinutes: 12 })).toEqual([expect.objectContaining({ kind: 'CHECKED_IN_LATE', at: new Date('2026-12-22T03:28:00Z'), about: 'Tue 22 Dec' })]);
    const ABSENT = { checkIn: null, checkOut: null, first: 'ABSENT', second: 'ABSENT' } as const;
    expect(tell(ABSENT)[0]).toMatchObject({ kind: 'MARKED_ABSENT', title: 'You were marked absent', at: new Date('2026-12-24T02:30:00Z') });
    expect(tell({ second: 'ABSENT' })[0].title).toBe('You were marked absent for half a day');
    expect(tell({ ...ABSENT, date: '2026-12-23' })).toEqual([]);
    expect(tell({ ...ABSENT, state: 'NOT_COMPLETE' }).map(({ kind }) => kind)).toEqual(['DAY_NOT_COMPLETE']);
  });

  it('nothing here of a day that HR has corrected', () => expect(tell({ ...CLOSED, lateMinutes: 5, corrected: { times: null, result: null, lookAgain: null } })).toEqual([]));
});
