import { startOfDayIn } from '../../common/utils/business-date';
import { formatDay, parseDay } from '../payroll/pay-lines';
import { withTyped } from './corrections';
import { forgottenUntil, whyAlone, type Clock } from './day-changes';
import { isWaiting } from './day-counts';
import type { Day } from './day-result';
import { addDays } from './person-days';
import { isCounted, type Punch } from './punch';

/** What waits for HR about the days of one person. No database here. */

/** A day gives lines of one kind only: the first of these that it has. */
export const DAY_KINDS = ['CORRECTION', 'CHECK_IN', 'CHECK_OUT', 'DAY'] as const;
/** LEAVE and PERMISSION: a request for it. AFTER_LOCK: something came or changed on a day whose month is closed. NOTICE: somebody who does not agree to the privacy notice and still checks in by phone. It is settled by another way of checking in, so nothing of it stands in the list of decisions. */
export const APPROVAL_KINDS = [...DAY_KINDS, 'EXTRA_TIME', 'HOLIDAY_WORK', 'LEAVE', 'PERMISSION', 'AFTER_LOCK', 'NEW_PHONE', 'NOTICE'] as const;
export type ApprovalKind = (typeof APPROVAL_KINDS)[number];

/** Why HR decides about it by itself and not many at once. TOO_OLD: the day cannot be corrected any more, so the request can only be rejected. MONTH_CLOSED: the same until HR opens the month of the day again. */
export const ALONE = ['TWO_TIMES', 'FORGOTTEN_OFTEN', 'TOO_OLD', 'MONTH_CLOSED'] as const;
export type Alone = (typeof ALONE)[number];

export type WaitingDay<R> = {
  kind: (typeof DAY_KINDS)[number];
  date: string;
  since: Date;
  alone: Alone | null;
  /** For CHECK_OUT: which forgotten check-out of the month it is. 0 for the others, and when none was forgotten. */
  forgotten: number;
  /** Null when it is older than the days that can be changed. */
  day: Day | null;
  punchId: string | null;
  request: R | null;
};

/** `days`: from the first one that can be changed to today. `requests`: those that wait, at most one for a day. */
export function waitingDays<R extends { date: Date; askedAt: Date }>(days: Day[], requests: R[], clock: Clock): WaitingDay<R>[] {
  const nothing = { alone: null, forgotten: 0, punchId: null, request: null };
  const asked = requests.map((request): WaitingDay<R> => {
    const date = formatDay(request.date);
    const day = days.find((one) => one.date === date) ?? null;
    return { ...nothing, kind: 'CORRECTION', date, day, since: request.askedAt, alone: day ? null : 'TOO_OLD', request };
  });
  const isAsked = new Set(asked.map(({ date }) => date));
  const others = days.filter((day) => isWaiting(day) && !isAsked.has(day.date)).flatMap((day): WaitingDay<R>[] => {
    const { date } = day;
    const checkIns = checkInsToLookAt(day);
    if (checkIns.length) return checkIns.map(({ id, receivedAt }) => ({ ...nothing, kind: 'CHECK_IN', date, day, since: new Date(receivedAt), punchId: id }));
    if (day.closedAt && day.endOpen) return [{ ...nothing, kind: 'CHECK_OUT', date, day, since: closedSince(day), alone: whyAlone(day, days, clock), forgotten: forgottenUntil(day, days, clock) }];
    return [{ ...nothing, kind: 'DAY', date, day, since: waitsSince(day, clock.timeZone) }];
  });
  return [...asked, ...others];
}

/** The check-ins HR has to decide about, as attendanceDays asks for them: not those that a result or typed times have settled. */
export function checkInsToLookAt({ punches, corrected, workTo }: Pick<Day, 'punches' | 'corrected' | 'workTo'>): Punch[] {
  const times = corrected?.times;
  const isSettled = Boolean(corrected?.result || (times?.checkIn && times.checkOut));
  const typed = (kind: Punch['kind'], time: string | null | undefined) => (time ? { id: '', kind, time: new Date(time) } : null);
  const counted = punches.filter(isCounted).map(({ id, kind, time }) => ({ id, kind, time: new Date(time) }));
  const left = new Set(isSettled ? [] : withTyped(counted, typed('IN', times?.checkIn), typed('OUT', times?.checkOut), workTo === null ? null : Date.parse(workTo)).map(({ id }) => id));
  return punches.filter(({ id, state }) => state === 'REFUSED' || (state === 'TO_CHECK' && left.has(id)));
}

/**
 * Since the last time for the check-out, or since the check-in arrived when that was later. When a check-out came although HR
 * had confirmed the automatic time: since then.
 */
function closedSince({ punches, checkOut, checkOutUntil, closedAt }: Day): Date {
  const came = checkOut && punches.find(({ kind, time }) => kind === 'OUT' && time === checkOut);
  return came ? new Date(came.receivedAt) : latest([checkOutUntil ?? closedAt, ...punches.filter((punch) => punch.kind === 'IN' && isCounted(punch)).map(({ receivedAt }) => receivedAt)]);
}

const latest = (times: (string | null | undefined)[]) => new Date(Math.max(...times.flatMap((time) => (time ? [Date.parse(time)] : []))));

/** Never before the day can wait: whoever was told of something later in the meantime would not hear of it. */
function waitsSince(day: Day, timeZone: string): Date {
  return new Date(Math.max(cameUp(day, timeZone).getTime(), missedSince(day, timeZone)?.getTime() ?? 0));
}

/** When it is certain that somebody missed some of the shift. Null when nothing was missed, or when HR said so by hand. */
function missedSince({ date, state, workTo, first, second, punches, corrected }: Day, timeZone: string): Date | null {
  if (state !== 'DONE' || !workTo || corrected?.result || (first !== 'ABSENT' && second !== 'ABSENT')) return null;
  return corrected?.times || punches.some(isCounted) ? new Date(workTo) : absentSince(date, timeZone);
}

/** Until the end of the next day a check-in without internet could still arrive. */
const absentSince = (date: string, timeZone: string) => startOfDayIn(formatDay(addDays(parseDay(date), 2)), timeZone);

/** As near as the day still says it: a change of the roster leaves no time behind. */
function cameUp({ date, state, workFrom, corrected, punches, checkIn, checkOutUntil }: Day, timeZone: string): Date {
  if (corrected) return latest(corrected.lookAgain === 'NEW_CHECK_IN' ? punches.flatMap(({ receivedAt, decision }) => [receivedAt, decision?.at]) : [corrected.times?.at, corrected.result?.at]);
  if (state === 'NOT_COMPLETE' && checkIn && checkOutUntil) return new Date(checkOutUntil);
  if (state === 'TO_BE_MARKED') return new Date(workFrom!);
  // Only a no starts the wait again: a check-in that was accepted leaves the day waiting as before.
  if (punches.length) return latest(punches.flatMap(({ receivedAt, state: of, decision }) => [receivedAt, of === 'REJECTED' ? decision?.at : null]));
  return state === 'DONE' ? absentSince(date, timeZone) : startOfDayIn(date, timeZone);
}
