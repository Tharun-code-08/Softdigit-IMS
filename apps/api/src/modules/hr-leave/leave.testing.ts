import type { HrLeaveLineKind } from '@prisma/client';
import type { LawRow } from '../hr-settings/law-values';
import { parseDay } from '../payroll/pay-lines';
import type { LeavePerson, LineFacts } from './credits';
import type { LeaveRules, LeaveStart, TypeFacts } from './leave-rules';

/** Facts for the specs of leave. Days are written as 2027-01-15. */
export const LAW: LawRow[] = [
  { state: 'TN', key: 'LEAVE_EARNED', validFrom: parseDay('1900-01-01'), value: { days: 12, afterMonths: 12 } },
  { state: 'TN', key: 'LEAVE_SICK', validFrom: parseDay('1900-01-01'), value: { days: 12 } },
  { state: 'TN', key: 'LEAVE_CASUAL', validFrom: parseDay('1900-01-01'), value: { days: 12 } },
  { state: 'TN', key: 'LEAVE_EARNED_LIMIT', validFrom: parseDay('2018-11-14'), value: { days: 45 } },
];

/** The rules of casual leave as they are there from the start, but for what is given. Without a day they hold from any day. */
export const rules = (more: Partial<LeaveRules> = {}, from?: string): TypeFacts['versions'][number] => ({
  credit: 'YEARLY', days: 12, afterMonths: 0, joining: 'ALL', carryOver: 0, halfDays: true, forWhom: [], onlyHr: false, ...more, validFrom: from ? parseDay(from) : null,
});
export const EARNED: Partial<LeaveRules> = { afterMonths: 12, carryOver: 45 };

/** Casual leave, but for what is given. */
export const leaveType = (more: Partial<TypeFacts> = {}, ...versions: TypeFacts['versions']): TypeFacts => ({
  id: 'casual', kind: 'CASUAL', name: 'Casual leave', shortName: 'Casual', archived: false, restoredOn: null, versions: versions.length ? versions : [rules()], ...more,
});
export const earned = (...versions: TypeFacts['versions']) => leaveType({ id: 'earned', kind: 'EARNED', name: 'Earned leave', shortName: 'Earned' }, ...(versions.length ? versions : [rules(EARNED)]));

/** Somebody who has worked here full time for years, but for what is given. */
export const person = (more: Partial<Omit<LeavePerson, 'joiningDate' | 'exitDate'>> & { joined?: string | null; left?: string } = {}): LeavePerson => {
  const { joined = '2020-01-01', left, ...rest } = more;
  return {
    joiningDate: joined ? parseDay(joined) : null, exitDate: left ? parseDay(left) : null, status: 'ACTIVE', isActive: true,
    jobLines: [{ validFrom: null, employmentType: 'FULL_TIME' }], lines: [], ...rest,
  };
};

/** A line of casual leave, but for what is given. */
export const line = (day: string, kind: HrLeaveLineKind, days: number, more: Partial<LineFacts> = {}): LineFacts => ({
  id: `${kind} ${day}`, typeId: 'casual', day: parseDay(day), days, kind, key: null, reason: null, giveBy: null, enteredById: null, requestId: null, enteredAt: parseDay(day), ...more,
});
export const opening = (day: string, days: number, more: Partial<LineFacts> = {}) => line(day, 'OPENING', days, { key: 'OPENING', ...more });
/** For a line of another type. */
export const by = ({ id }: TypeFacts) => ({ typeId: id });

export const leaveFrom = (from: string, yearStart = 1): LeaveStart => ({ yearStart, from: parseDay(from) });
