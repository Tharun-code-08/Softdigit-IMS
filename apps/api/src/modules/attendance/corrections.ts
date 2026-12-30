import type { HalfResult } from './day-result';
import type { HrLeavePart } from '@prisma/client';
import { madeToCountAfter, wholeMinute } from './punch';
import type { LeaveHalves, PlacedPunch, WorkDay, WorkShift } from './punch-days';

/** What HR corrected on a day, beside its check-ins, which stay as they came. No database here. */

/** What HR can set by hand. Leave takes from a balance, so it is not one of them. */
export const HAND_RESULTS = ['PRESENT', 'ABSENT', 'UNPAID_LEAVE'] as const satisfies HalfResult[];
export type HandResult = (typeof HAND_RESULTS)[number];

/** What the day was when HR corrected it. */
export type Basis = Pick<WorkDay, 'kind' | 'holiday'> & {
  shift: Pick<WorkShift, (typeof SHIFT_BASIS)[number]> | null;
  /** Left out without leave. Whether it is paid is not in it: that can change without HR. */
  leave?: HrLeavePart;
  /** The times of approved permission. Left out without any. */
  permission?: string;
};
const SHIFT_BASIS = ['id', 'starts', 'ends', 'restFrom', 'restTo'] as const;

/** What the person asked for, null for a time they did not ask for, and the yes of HR to it. */
export type Origin = { checkIn: Date | null; checkOut: Date | null; by: string | null; at: Date; comment: string | null };

type Line = {
  id: string;
  reason: string;
  /** The name of the person who corrected. */
  by: string | null;
  at: Date;
  undoneAt: Date | null;
  basis: Basis;
};
/** HR has looked at the day and leaves it as it is. */
export type Kept = Pick<Line, 'reason' | 'by' | 'at' | 'basis'>;
/** At least one of the two times. */
export type TimesCorrection = Line & {
  kind: 'TIMES';
  checkIn: Date | null;
  checkOut: Date | null;
  /** The request that led to it: then the reason is what the person wrote. `kept`: HR kept the correction later. */
  request?: (Origin & { kept: boolean }) | null;
};
/** At least one of the two halves. Null for one that was leave: that one HR does not set. */
export type ResultCorrection = Line & { kind: 'RESULT'; first: HandResult | null; second: HandResult | null };
export type Correction = TimesCorrection | ResultCorrection;

/** NEW_CHECK_IN: it came after the correction, or HR made it count then. TIMES_AFTER_RESULT: times that show work stand beside an older result that takes its pay. */
export type LookAgain = 'NEW_CHECK_IN' | 'DAY_CHANGED' | 'TIMES_AFTER_RESULT';

/** Which part of the day is leave; undefined when none is. */
const leavePart = (leave: LeaveHalves | null): HrLeavePart | undefined => (leave?.first && leave.second ? 'WHOLE' : leave?.first ? 'FIRST' : leave?.second ? 'SECOND' : undefined);

export function basisOf({ kind, holiday, shift, leave, permissions = [] }: Pick<WorkDay, 'kind' | 'holiday' | 'shift' | 'leave' | 'permissions'>): Basis {
  const part = leavePart(leave);
  const permission = permissions.map(({ from, to }) => `${from}-${to}`).sort().join(', ');
  const about = { kind, holiday, ...(part && { leave: part }), ...(permission && { permission }) };
  if (!shift) return { ...about, shift: null };
  const { id, starts, ends, restFrom, restTo } = shift;
  return { ...about, shift: { id, starts, ends, restFrom, restTo } };
}

type Typed = Pick<TimesCorrection, 'at' | 'reason' | 'checkIn' | 'checkOut'>;

/** "Keep it" makes the same correction once more, for the day as it is then. */
export function isKept(line: Typed, from: Typed): boolean {
  return line.at >= from.at && line.reason === from.reason && line.checkIn?.getTime() === from.checkIn?.getTime() && line.checkOut?.getTime() === from.checkOut?.getTime();
}

/** One that HR kept also comes from the request. Not from one that was undone: HR can only keep what counts. `lines`: those of one day. */
export function withRequests(lines: Correction[]): Correction[] {
  const asked = lines.filter((line): line is TimesCorrection => line.kind === 'TIMES' && !!line.request && !line.undoneAt).sort((a, b) => b.at.getTime() - a.at.getTime());
  return lines.map((line) => {
    if (line.kind !== 'TIMES' || line.request) return line;
    const origin = asked.find((one) => isKept(line, one))?.request;
    return origin ? { ...line, request: { ...origin, kept: true } } : line;
  });
}

/** Of each kind the newest correction that is not undone. `newest`: the newer one of the two. */
export function standing(corrections: Correction[]): { times: TimesCorrection | null; result: ResultCorrection | null; newest: Correction | null } {
  const lines = corrections.filter(({ undoneAt }) => !undoneAt).sort((a, b) => b.at.getTime() - a.at.getTime() || b.id.localeCompare(a.id));
  return {
    times: lines.find((line) => line.kind === 'TIMES') ?? null,
    result: lines.find((line) => line.kind === 'RESULT') ?? null,
    newest: lines[0] ?? null,
  };
}

/**
 * The check-ins and check-outs once typed times take the place of the ends of the work. The breaks in the middle stay.
 * `taps` are in the order of their time. `workTo`: the end of the work, when there is a shift. A check-in after it is somebody
 * who came back, so a typed check-in before it does not take its place.
 */
export function withTyped<T extends Pick<PlacedPunch, 'kind' | 'time'>>(taps: T[], checkIn: T | null, checkOut: T | null, workTo: number | null = null): T[] {
  let left = taps;
  const cameBack = (tap: T) => workTo !== null && checkIn!.time.getTime() < workTo && tap.time.getTime() >= workTo;
  if (checkIn) {
    const from = checkIn.time.getTime();
    left = left.filter(({ kind, time }) => (kind === 'IN' ? wholeMinute(time) >= from : wholeMinute(time) > from));
    while (left[0]?.kind === 'IN' && !cameBack(left[0])) left = left.slice(1);
    left = [checkIn, ...left];
  }
  if (checkOut) {
    const to = checkOut.time.getTime();
    left = left.filter(({ kind, time }) => (kind === 'IN' ? wholeMinute(time) < to : wholeMinute(time) <= to));
    while (left.at(-1)?.kind === 'OUT') left = left.slice(0, -1);
    left = [...left, checkOut];
  }
  return left;
}

/** A day off, or a holiday also when somebody has a shift on it: these days are never cut from pay. */
export const neverCut = ({ kind, holiday }: Pick<WorkDay, 'kind' | 'holiday'>): 'OFF' | 'HOLIDAY' | null => (kind === 'OFF' ? 'OFF' : kind === 'HOLIDAY' || holiday !== null ? 'HOLIDAY' : null);

/** One half of a result by hand. The day can have become a day off or a holiday after the correction. */
export const handedHalf = (half: HandResult, day: Pick<WorkDay, 'kind' | 'holiday'>): HalfResult => (half === 'PRESENT' ? half : (neverCut(day) ?? half));

/** Why HR has to look at a corrected day again. Every correction, also "Keep it", settles what was there before it. */
export function lookAgainAt({ at, basis }: Pick<Line, 'at' | 'basis'>, day: WorkDay, punches: PlacedPunch[]): LookAgain | null {
  if (punches.some((punch) => punch.receivedAt > at || (punch.faceAt !== undefined && punch.faceAt > at) || madeToCountAfter(punch, at))) return 'NEW_CHECK_IN';
  const now = basisOf(day);
  // An older server did not write down the permission. One that was there already when HR looked at the day has not changed it.
  const isLeftOut = basis.permission === undefined && !!day.permissionSince && day.permissionSince <= at;
  return isSame(isLeftOut ? { ...basis, permission: now.permission } : basis, now) ? null : 'DAY_CHANGED';
}

/**
 * The newest one while the day is the same. Null once something came in, the roster says something else, or a correction was
 * made or undone after it. On a day of leave a result by hand after it changes nothing: it is about the other half.
 */
export function keptOf(lines: readonly Kept[], day: WorkDay, punches: PlacedPunch[], corrections: Correction[]): Kept | null {
  if (!lines.length) return null;
  const newest = lines.reduce((latest, line) => (line.at > latest.at ? line : latest));
  const isOver = corrections.some(({ kind, at, undoneAt }) => (kind === 'TIMES' || !day.leave) && (at > newest.at || (undoneAt !== null && undoneAt > newest.at)));
  return isOver || lookAgainAt(newest, day, punches) ? null : newest;
}

const isSame = (a: Basis, b: Basis): boolean => a.kind === b.kind && a.holiday === b.holiday && a.leave === b.leave && a.permission === b.permission && SHIFT_BASIS.every((field) => a.shift?.[field] === b.shift?.[field]);
