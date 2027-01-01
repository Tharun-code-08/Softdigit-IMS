import { describe, expect, it } from 'vitest';
import { assignHints, assignProblems, assignRequest, dateProblems, startDay, startEmpty, startUsual, takeBackUsualRequest, type AssignForm } from './assign-form';
import { ashaWeek, raviWeek, rosterDay, shift, TODAY, usual } from './roster-fixtures';

const asha = { id: 'e1', name: 'Asha Rao', employeeCode: 'EMP-1' };
const empty = startEmpty(TODAY);
const form = (patch: Partial<AssignForm> = {}): AssignForm => ({ ...empty.form, people: [asha], ...patch });

describe('what the window opens with', () => {
  it('is nobody, and the working days of next week', () => {
    expect(empty.form).toMatchObject({ what: 'usual', people: [], from: '2026-12-28', to: '2027-01-02', weeklyOffs: [0] });
  });

  it('has the usual shift of one person, the one that holds then', () => {
    const start = startUsual(ashaWeek, TODAY);
    expect(start).toMatchObject({ form: { what: 'usual', people: [asha], weeklyOffs: [0] }, about: 'Asha Rao. Now General, Sunday off', shiftFor: { usual: 'g', days: 'g' } });
    // From the Monday of the next week on, the change that comes that day holds.
    expect(startUsual(ashaWeek, '2026-12-30')).toMatchObject({ form: { from: '2027-01-04', weeklyOffs: [6, 0] }, shiftFor: { usual: 'n', days: 'n' } });
    expect(startUsual(raviWeek, TODAY)).toMatchObject({ form: { weeklyOffs: [0] }, about: 'Ravi. No usual shift now', shiftFor: { usual: '', days: '' } });
  });

  it('has what one day is now', () => {
    const [, , wednesday, thursday, friday] = ashaWeek.days;
    expect(startDay(ashaWeek, wednesday, TODAY)).toMatchObject({
      form: { what: 'days', from: '2026-12-23', to: '2026-12-23', change: 'SHIFT' }, about: 'Asha Rao, Wed 23 Dec 2026: Night, 21:00 to 07:00, next day, set for this day only', shiftFor: { usual: 'g', days: 'n' },
    });
    expect(startDay(ashaWeek, thursday, TODAY).form.change).toBe('OFF');
    // A holiday is opened to give a shift on it.
    expect(startDay(ashaWeek, friday, TODAY)).toMatchObject({ form: { change: 'SHIFT' }, shiftFor: { days: 'g' } });
  });
});

describe('what is wrong', () => {
  it('is said about the days, each at its field', () => {
    expect(dateProblems(form({ from: '' }))).toEqual({ from: 'Choose the first day.' });
    expect(dateProblems(form({ what: 'days', from: '', to: '' }))).toEqual({ from: 'Choose the first day.', to: 'Choose the last day.' });
    expect(dateProblems(form({ what: 'days', from: '2027-01-02', to: '2027-01-01' }))).toEqual({ to: 'Choose a day on or after the first day.' });
    expect(dateProblems(form({ what: 'days', from: '2027-01-01', to: '2027-03-03' }))).toEqual({});
    expect(dateProblems(form({ what: 'days', from: '2027-01-01', to: '2027-03-04' }))).toEqual({ to: 'Choose at most 62 days at a time.' });
    // The last day does not count for a usual shift.
    expect(dateProblems(form({ from: '2027-01-02', to: '' }))).toEqual({});
  });

  it('is said about everything else that is missing', () => {
    const known = { hasShift: true, needsReason: false };
    expect(assignProblems(form(), known)).toEqual({});
    expect(Object.keys(assignProblems(form({ people: [], weeklyOffs: [0, 1, 2, 3] }), { hasShift: false, needsReason: true })).sort()).toEqual(['people', 'reason', 'shiftId', 'weeklyOffs']);
    expect(assignProblems(form({ reason: ' ' }), { ...known, needsReason: true })).toEqual({ reason: 'Write why. Days that are over change.' });
    // A day off has no shift, and keeps to no weekly days off.
    expect(assignProblems(form({ what: 'days', change: 'OFF', weeklyOffs: [0, 1, 2, 3] }), { ...known, hasShift: false })).toEqual({});
  });
});

describe('what is sent', () => {
  it('is a usual shift from a day on', () => {
    expect(assignRequest(form({ reason: 'not asked for' }), { shiftId: 'g', needsReason: false })).toMatchObject({ path: '/roster/usual', body: { employeeIds: ['e1'], from: '2026-12-28', shiftId: 'g', weeklyOffs: [0] } });
    expect(assignRequest(form(), { shiftId: 'g', needsReason: false }).body).not.toHaveProperty('reason');
    expect(assignRequest(form({ reason: ' Asked for it ' }), { shiftId: 'g', needsReason: true }).body).toMatchObject({ reason: 'Asked for it' });
  });

  it('is a change of some days, and a shift only with one', () => {
    const days = { what: 'days', from: '2026-12-28', to: '2026-12-29' } as const;
    expect(assignRequest(form({ ...days, change: 'SHIFT' }), { shiftId: 'n', needsReason: false })).toMatchObject({ path: '/roster/days', body: { employeeIds: ['e1'], from: '2026-12-28', to: '2026-12-29', change: 'SHIFT', shiftId: 'n' } });
    expect(assignRequest(form({ ...days, change: 'OFF' }), { shiftId: 'n', needsReason: false }).body).toEqual({ employeeIds: ['e1'], from: '2026-12-28', to: '2026-12-29', change: 'OFF' });
  });

  it('waits long enough for 200 people', () => {
    expect(assignRequest(form(), { shiftId: 'g', needsReason: false }).timeoutMs).toBeGreaterThan(30_000);
  });

  it('takes one change back at its own address', () => {
    expect(takeBackUsualRequest(usual)).toEqual({ method: 'DELETE', path: '/roster/usual/u1', isOne: true });
  });
});

it('a hint that holds for one of the people shows', () => {
  const [eight, long] = [shift('g', 'General'), shift('n', 'Night', { workMinutes: 600 })];
  const about = { shifts: [eight, long], today: TODAY };
  expect(assignHints(form({ weeklyOffs: [] }), { ...about, shift: eight, known: [ashaWeek] })).toEqual(['NO_DAY_OFF', 'OVER_48_HOURS']);
  const sunday = form({ what: 'days', from: '2026-12-27', to: '2026-12-27' });
  const busy = { ...raviWeek, days: [0, 1, 2, 3, 4, 5].map((index) => rosterDay(index)) };
  expect(assignHints(sunday, { ...about, shift: eight, known: [undefined, raviWeek] })).toEqual([]);
  expect(assignHints(sunday, { ...about, shift: eight, known: [raviWeek, busy] })).toEqual(['NO_DAY_OFF', 'OVER_48_HOURS']);
  // Nothing is worked out without a shift, for a day off, or while the days are wrong.
  for (const patch of [{ change: 'OFF' as const }, { to: '2026-12-01' }]) expect(assignHints({ ...sunday, ...patch }, { ...about, shift: eight, known: [busy] })).toEqual([]);
  expect(assignHints(sunday, { ...about, shift: undefined, known: [busy] })).toEqual([]);
});
