import type { HttpException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { RuleLine } from '../hr-settings/company-rules';
import { refused } from '../hr-setup/refusals';
import { versionOn } from '../hr-setup/shift-times';
import { formatDay } from '../payroll/pay-lines';
import { notEnoughOn } from '../hr-leave/leave-asked';
import type { LeaveAsk } from '../hr-leave/leave-halves';
import { isTooMuch, loadPlanning, whatItTakes, whyNotPossible, type Takes } from '../hr-leave/leave-plan';
import { ABOUT_THEM } from '../hr-leave/leave-refusals';
import { loadOpenLeave, type LeaveFacts, type LeaveStaff } from '../hr-leave/leave.loader';
import type { DeciderView } from '../hr-leave/request-people';
import { halfWith, isShared, lengthOf, paidOf, spanOfHalf, type PermissionLimits, type PermissionMinutes } from './permission-count';
import { loadOpenPermissions, loadWorkDays, monthAround, spanOn, type AskedTimes, type OpenPermission } from './permission.loader';
import type { PermissionWords } from './permission-refusals';

type Tx = Prisma.TransactionClient;
export const OVER_CHOICES = ['UNPAID', 'HALF_DAY_LEAVE'] as const;
export type OverChoice = (typeof OVER_CHOICES)[number];
export type HalfDay = { typeId: string; shortName: string; left: number | null; part: 'FIRST' | 'SECOND'; unpaidDays: number; /** Who would have it: leave can go another way than permission. Null: nobody has to. */ decides: DeciderView | null };
/** What a permission takes, as people see it. */
export type PermissionCount = PermissionLimits & {
  /** Without the rest. */
  minutes: number;
  /** Of the month, without this one and with it. */
  used: number;
  usedAfter: number;
  /** Null within both limits. MONTH_USED also when it is too long. */
  over: { why: 'TOO_LONG' | 'MONTH_USED'; minutes: number; choice: OverChoice; /** Null: half a day of leave cannot stand for it. */ halfDay: HalfDay | null } | null;
  /** Null: nobody has to, or it is decided. */
  decides: DeciderView | null;
};

export type Planned = PermissionMinutes & {
  times: AskedTimes; minutes: number; used: number; limits: PermissionLimits;
  /** The half of the shift in which all of it lies. */
  half: 'FIRST' | 'SECOND' | null;
};
type Who = { companyId: string; employeeId: string; timeZone: string };
/** `requestId`: of one that is there already. `sentBefore`: also counts what waits and came before that moment; null: only what is approved. */
type Asking = { times: AskedTimes; limits: PermissionLimits; requestId?: string; sentBefore: Date | null; /** It is one of the month already. */ staysInMonth?: boolean };

export const usedBefore = (ofMonth: readonly OpenPermission[], { requestId, sentBefore }: Pick<Asking, 'requestId' | 'sentBefore'>): number =>
  ofMonth.filter((one) => one.requestId !== requestId && (one.status === 'APPROVED' || (sentBefore !== null && one.receivedAt < sentBefore))).length;

/** Those that hold a place of the month: one that is unpaid because the month was used up holds none. For one that has a place already. */
const placesTaken = (ofMonth: readonly OpenPermission[], requestId: string | undefined): number => ofMonth.filter((one) => one.requestId !== requestId && one.status === 'APPROVED' && !one.monthUsed).length;

/** What it takes, or a refusal of what cannot be. */
export async function planPermission(db: Tx, { companyId, employeeId, timeZone }: Who, { times, limits, requestId, sentBefore, staysInMonth = false }: Asking, words: PermissionWords): Promise<Planned> {
  const { date } = times;
  const [first, last] = monthAround(date);
  const [dayOf, ofMonth, leaves] = [
    await loadWorkDays(db, companyId, [employeeId], date, date), await loadOpenPermissions(db, companyId, [employeeId], first, last),
    await loadOpenLeave(db, companyId, { firstDay: { lte: date }, lastDay: { gte: date }, request: { employeeId } }),
  ];
  const day = dayOf(employeeId, date);
  const found = spanOn(day, times, timeZone);
  if (!found) throw words.noShiftThen(date);
  const { shift, span } = found;
  if (span.from < shift.from || span.to > shift.to) throw words.outsideShift(day!.shift!.starts, day!.shift!.ends);
  if (span.to <= span.from) throw refused('to', 'The end has to be after the start.');
  const minutes = lengthOf(span, shift);
  if (minutes < 1) throw refused('to', 'These times are all in the rest, so no permission is needed.');

  const other = ofMonth.find((one) => {
    const theirs = one.requestId !== requestId && one.date.getTime() === date.getTime() && spanOn(day, one, timeZone);
    return theirs && isShared(theirs.span, span);
  });
  if (other) throw words.overlaps({ requestId: other.requestId, date: formatDay(date), isLeave: false, isWaiting: other.status === 'WAITING' });
  const onLeave = leaves.find(({ requestId: id, part, takenOut }) => id !== requestId && !takenOut.includes(formatDay(date)) && isShared(part === 'WHOLE' ? shift : spanOfHalf(part, shift), span));
  if (onLeave) throw words.overlaps({ requestId: onLeave.requestId, date: formatDay(date), isLeave: true, isWaiting: onLeave.isWaiting });

  const used = staysInMonth ? placesTaken(ofMonth, requestId) : usedBefore(ofMonth, { requestId, sentBefore });
  return { times, limits, minutes, used, half: halfWith(span, shift), ...paidOf(minutes, used, limits) };
}

export const isOver = ({ unpaidMinutes }: PermissionMinutes): boolean => unpaidMinutes > 0;
export const countOf = ({ minutes, used, limits, unpaidMinutes, monthUsed }: Pick<Planned, 'minutes' | 'used' | 'limits' | 'unpaidMinutes' | 'monthUsed'>, { halfDay = null, choice = 'UNPAID', decides = null }: Partial<{ halfDay: HalfDay | null; choice: OverChoice; decides: DeciderView | null }> = {}): PermissionCount => ({
  ...limits, minutes, used, usedAfter: choice === 'HALF_DAY_LEAVE' ? used : used + 1,
  over: unpaidMinutes > 0 ? { why: monthUsed ? 'MONTH_USED' : 'TOO_LONG', minutes: unpaidMinutes, choice, halfDay } : null,
  decides,
});

export type HalfDayLeave = { view: HalfDay; ask: LeaveAsk; takes: Takes; person: LeaveStaff; typeId: string };
/** Half a day of leave in place of a permission. Null when it is not possible: another shift, no half days, or a type that is not for them. */
export async function planHalfDay(db: Tx, companyId: string, facts: LeaveFacts, settings: readonly RuleLine[], { employeeId, requestId, date, half, typeId, isOwn }: { employeeId: string; requestId: string; date: Date; half: Planned['half']; typeId?: string; isOwn: boolean }): Promise<HalfDayLeave | null> {
  if (!half || date < facts.start.from) return null;
  const type = facts.types.find((one) => (typeId ? one.id === typeId : one.kind === 'CASUAL') && !one.archived);
  const rules = type && versionOn(type.versions, date);
  if (!type || !rules?.halfDays || rules.onlyHr) return null;
  const ask: LeaveAsk = { from: date, to: date, part: half, takenOut: [] };
  const planning = await loadPlanning(db, companyId, facts, [employeeId], ask);
  const person = planning.people.get(employeeId);
  if (!person) return null;
  const wanted = { requestId, typeId: type.id, ask };
  const takes = whatItTakes(planning, person, wanted, { isOwn });
  const problem: HttpException | null = whyNotPossible(planning, person, wanted, takes, ABOUT_THEM);
  if (problem || (notEnoughOn(settings, facts.today) === 'REFUSE' && isTooMuch(takes))) return null;
  return { view: { typeId: type.id, shortName: type.shortName, left: takes.count.balance?.now ?? null, part: half, unpaidDays: takes.count.unpaidDays, decides: null }, ask, takes, person, typeId: type.id };
}

