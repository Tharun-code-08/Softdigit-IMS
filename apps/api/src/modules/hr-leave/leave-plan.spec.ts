import type { HttpException } from '@nestjs/common';
import type { RosterDay } from '../hr-setup/roster-day';
import { formatDay, parseDay } from '../payroll/pay-lines';
import type { LeaveAsk } from './leave-halves';
import { assertPart, firstChangeable, planCancel, planLeave, type PlanFacts, type Sheet, type Wanted } from './leave-plan';
import type { StoredHalf } from './leave-settle';
import type { LeaveStaff, StoredLeave, StoredType } from './leave.loader';
import { leaveFrom, leaveType, opening, person, rules } from './leave.testing';

const CASUAL = leaveType() as StoredType;
const MATERNITY = leaveType({ id: 'maternity', kind: 'MATERNITY', name: 'Maternity leave' }) as StoredType;
const UNPAID = leaveType({ id: 'unpaid', kind: 'UNPAID', name: 'Leave without pay' }) as StoredType;
const facts = (more: Partial<PlanFacts> = {}): PlanFacts => ({ types: [CASUAL, MATERNITY, UNPAID], start: leaveFrom('2026-10-01'), today: parseDay('2027-01-04'), payFrom: parseDay('2026-12-01'), refuses: false, ...more }) as PlanFacts;

const ask = (from: string, to = from, more: Partial<Wanted> = {}): Wanted => ({ requestId: 'new', typeId: 'casual', from: parseDay(from), to: parseDay(to), part: 'WHOLE', takenOut: [], ...more });
/** Sundays are off, and nobody works here before `since`. */
const roster = ({ from, to }: LeaveAsk, since = '2020-01-01'): RosterDay[] => {
  const days: RosterDay[] = [];
  for (let day = from; day <= to; day = new Date(day.getTime() + 86_400_000)) {
    const kind = formatDay(day) < since ? 'NOT_WORKING' : day.getUTCDay() === 0 ? 'OFF' : 'SHIFT';
    days.push({ date: formatDay(day), kind, shift: null, holiday: null, changed: false });
  }
  return days;
};
const sheet = (wanted: LeaveAsk, { left = 12, ...more }: Partial<Omit<Sheet, 'person'>> & { left?: number } = {}): Sheet =>
  ({ person: { id: 'asha', ...person({ lines: [opening('2026-10-01', 0), opening('2027-01-01', left - 12)] }) } as unknown as LeaveStaff, leaves: [], stored: [], days: roster(wanted), ...more });
const code = (work: () => unknown) => {
  try { work(); } catch (error) { return ((error as HttpException).getResponse() as { code: string }).code; }
  return 'done';
};
const other = (from: string, to = from, more: Partial<StoredLeave> = {}): StoredLeave => ({ ...ask(from, to), requestId: 'other', employeeId: 'asha', ...more });
const half = (date: string, which: 'FIRST' | 'SECOND', more: Partial<StoredHalf> = {}): StoredHalf => ({ requestId: 'new', typeId: 'casual', date, half: which, paid: true, ...more });

describe('what a leave would be', () => {
  it('counts the working days, and says on which days something comes', () => {
    const wanted = ask('2027-01-09', '2027-01-11');
    const { count, moved, halves } = planLeave(sheet(wanted), wanted, facts());
    expect(count).toMatchObject({ days: 2, unpaidDays: 0, notCounted: [{ date: '2027-01-10', why: 'OFF' }] });
    expect(moved).toEqual(['2027-01-09', '2027-01-11']);
    expect(halves).toHaveLength(4);
  });

  it('is refused for days without work here, for a day that is taken, and when nothing counts', () => {
    const wanted = ask('2027-01-11', '2027-01-12');
    expect(code(() => planLeave(sheet(wanted, { days: roster(wanted, '2027-01-12') }), wanted, facts()))).toBe('NOT_WORKING_THEN');
    expect(code(() => planLeave(sheet(wanted, { leaves: [other('2027-01-12', '2027-01-20')] }), wanted, facts()))).toBe('OVERLAPS');
    expect(code(() => planLeave(sheet(wanted, { leaves: [other('2027-01-12', '2027-01-20', { takenOut: ['2027-01-12'] })] }), wanted, facts()))).toBe('done');
    const sunday = ask('2027-01-10');
    expect(code(() => planLeave(sheet(sunday), sunday, facts()))).toBe('NOTHING_TO_COUNT');
  });

  it('is only for the people of the type, but stays when the rule changes later', () => {
    const interns = leaveType({}, rules({ forWhom: ['INTERN'] })) as StoredType;
    const wanted = ask('2027-01-11');
    expect(code(() => planLeave(sheet(wanted), wanted, facts({ types: [interns] })))).toBe('TYPE_NOT_OFFERED');
    expect(code(() => planLeave(sheet(wanted), wanted, facts({ types: [interns] }), ask('2027-01-12')))).toBe('done');
  });

  it('is refused without enough days only when the company says so, and never for leave without pay', () => {
    const wanted = ask('2027-01-11', '2027-01-29');
    expect(planLeave(sheet(wanted), wanted, facts()).count).toMatchObject({ days: 17, unpaidDays: 5 });
    expect(code(() => planLeave(sheet(wanted), wanted, facts({ refuses: true })))).toBe('NOT_ENOUGH_LEAVE');
    for (const typeId of ['unpaid', 'maternity']) expect(code(() => planLeave(sheet(wanted), { ...wanted, typeId }, facts({ refuses: true })))).toBe('done');
  });

  it('does not check again what the leave had before', () => {
    const before = ask('2027-01-11', '2027-01-12');
    const longer = ask('2027-01-11', '2027-01-13');
    const gone = roster(longer).map((day) => (day.date === '2027-01-12' ? { ...day, kind: 'NOT_WORKING' as const } : day));
    const stored = (['FIRST', 'SECOND'] as const).map((which) => half('2027-01-11', which));
    const { moved, count } = planLeave(sheet(longer, { days: gone, stored }), longer, facts(), before);
    expect([moved, count.days]).toEqual([['2027-01-13'], 2]);
    expect(code(() => planLeave(sheet(longer, { days: gone.map((day) => ({ ...day, kind: 'NOT_WORKING' as const })), stored }), longer, facts(), before))).toBe('NOT_WORKING_THEN');
  });

  it('gives every day back when it is cancelled', () => {
    const wanted = ask('2027-01-11');
    const stored = [half('2027-01-11', 'FIRST'), half('2027-01-11', 'SECOND', { paid: false })];
    const { settled, moved } = planCancel(sheet(wanted, { stored }), wanted, facts());
    expect(settled.gone).toHaveLength(2);
    expect(settled.lines).toEqual([{ requestId: 'new', typeId: 'casual', date: '2027-01-11', kind: 'RETURNED', days: 0.5 }]);
    expect(moved).toEqual(['2027-01-11']);
  });
});

it('half a day is for a single day, and for a type that has it then', () => {
  const [one, next] = [parseDay('2027-01-11'), parseDay('2027-01-12')];
  const whole = leaveType({}, rules(), rules({ halfDays: false }, '2027-01-12')) as StoredType;
  expect(() => assertPart(whole, one, one, 'FIRST')).not.toThrow();
  expect(() => assertPart(whole, one, next, 'FIRST')).toThrow('Half a day is possible for a single day only.');
  expect(() => assertPart(whole, next, next, 'SECOND')).toThrow('Casual leave has no half days.');
  expect(() => assertPart(whole, one, next, 'WHOLE')).not.toThrow();
});

it('no day before the first day of leave can change', () => {
  const start = leaveFrom('2027-01-01');
  expect(firstChangeable(parseDay('2026-12-01'), { start })).toEqual(parseDay('2027-01-01'));
  expect(firstChangeable(parseDay('2027-02-01'), { start })).toEqual(parseDay('2027-02-01'));
});
