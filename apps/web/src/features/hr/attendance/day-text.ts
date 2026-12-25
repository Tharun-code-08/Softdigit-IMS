import type { Day, DayLeave, DayPlace, DayRow, HalfResult, HandResult, MonthDay, PlacedRow, Punch, PunchMark } from '@/hooks/use-attendance';
import { formatLength } from '../data/dates';
import type { HrIconName } from '../ui/icons';
import { STATUS, type StatusName } from '../ui/status';
import { timeOn } from './clock';

/** What a day of the panel and a day of the month both have. */
type DayFacts = Pick<Day, 'date' | 'state' | 'first' | 'second' | 'kind' | 'leave' | 'holiday' | 'checkIn' | 'checkOut' | 'closedAt' | 'lateMinutes' | 'workedMinutes'>;

const HALF: Record<HalfResult, StatusName> = {
  PRESENT: 'present', ABSENT: 'absent', LEAVE: 'leave', UNPAID_LEAVE: 'unpaid-leave', OFF: 'day-off', HOLIDAY: 'holiday',
};
const STATE: Record<Day['state'], StatusName> = {
  NO_ATTENDANCE: 'no-attendance', COMING: 'still-to-come', FREE: 'day-off', STARTS_LATER: 'starts-later', NOT_IN: 'not-in', WORKING: 'in',
  NOT_CHECKED_OUT: 'not-checked-out', NOT_COMPLETE: 'not-complete', NO_SHIFT: 'no-shift', TO_BE_MARKED: 'to-be-marked',
  // Without halves: somebody worked on a day without a shift.
  DONE: 'no-shift',
};
export const MARK: Record<PunchMark, StatusName> = {
  OUTSIDE: 'outside', NO_LOCATION: 'no-location', POOR_LOCATION: 'poor-location', FAKE_LOCATION: 'fake-location', TIME_NOT_SURE: 'time-not-sure',
  NEW_PHONE: 'new-phone', NOT_BY_PHONE: 'not-by-phone', PHOTO_MISSING: 'photo-missing', AFTER_TIME: 'after-time', SENT_LATER: 'sent-later',
};
export const PUNCH_STATE: Record<Punch['state'], StatusName> = {
  COUNTED: 'counts', TO_CHECK: 'to-look-at', REFUSED: 'refused', ACCEPTED: 'accepted', REJECTED: 'rejected',
};

/** Somebody came, and the day is not over. */
const IS_HERE: Day['state'][] = ['WORKING', 'NOT_CHECKED_OUT', 'NOT_COMPLETE'];

/** One for the day, or one for each half when they differ. A half without a result yet can be known to be leave. */
export function resultOf({ state, first, second, leave }: Pick<DayFacts, 'state' | 'first' | 'second' | 'leave'>): StatusName[] {
  // They came on a whole day of leave.
  const known = leave?.first && leave.second && IS_HERE.includes(state) ? null : leave;
  const nameOf = (result: HalfResult | null, half: DayLeave | null | undefined) => (result ? HALF[result] : half ? HALF[half.paid ? 'LEAVE' : 'UNPAID_LEAVE'] : STATE[state]);
  const names = [nameOf(first, known?.first), nameOf(second, known?.second)];
  return names[0] === names[1] ? [names[0]] : names;
}

/** "To be marked by HR" keeps its last word. */
const withinText = (label: string) => label[0].toLowerCase() + label.slice(1);
/** "Present", "Christmas", or "First half present, second half absent". */
export function resultText(day: Pick<DayFacts, 'state' | 'first' | 'second' | 'kind' | 'leave' | 'holiday'>): string {
  if (day.kind === 'NOT_WORKING') return 'Does not work here';
  const words = resultOf(day).map((status) => (status === 'holiday' && day.holiday) || STATUS[status].label);
  return words.length === 1 ? words[0] : `First half ${withinText(words[0])}, second half ${withinText(words[1])}`;
}

/** What HR set by hand: "Absent", or "Second half absent" beside a half that was leave. */
export function handText({ first, second }: { first: HandResult | null; second: HandResult | null }): string {
  if (first && second) return resultText({ state: 'DONE', first, second, kind: 'SHIFT', holiday: null });
  const [name, result] = first ? ['First half', first] : ['Second half', second!];
  return `${name} ${withinText(STATUS[HALF[result]].label)}`;
}

/** "22 minutes", and "1 h 5 min" from an hour on. */
export const lengthText = (minutes: number) => (minutes >= 60 ? formatLength(minutes) : `${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`);

/** The end that counts: the automatic time once the day is closed, even beside a check-out. */
export const endOf = ({ checkOut, closedAt }: Pick<DayFacts, 'checkOut' | 'closedAt'>) => closedAt ?? checkOut;

/** Somebody is at work. Also when HR has set the result meanwhile: a check-out can still come. */
export const isGoingOn = ({ state, checkIn, checkOut, checkOutUntil, closedAt }: Day) =>
  state === 'WORKING' || state === 'NOT_CHECKED_OUT' || Boolean(checkIn && !checkOut && !closedAt && checkOutUntil && Date.now() <= Date.parse(checkOutUntil));

/** The day in full: "Present, late 22 minutes, in 09:22, out 18:00, closed automatically, worked 7 h 38 min, waiting for HR". */
export function dayText(day: DayFacts, { waiting, corrected }: { waiting: boolean; corrected: boolean }): string {
  const end = endOf(day);
  // Also none at all: a day with both times can be empty between them.
  const hasWorked = day.workedMinutes > 0 || (day.checkIn && end);
  return [
    resultText(day),
    day.lateMinutes > 0 && `late ${lengthText(day.lateMinutes)}`,
    day.checkIn && `in ${timeOn(day.date, day.checkIn)}`,
    end && `out ${timeOn(day.date, end)}`,
    day.closedAt && 'closed automatically',
    hasWorked && `worked ${lengthText(day.workedMinutes)}`,
    corrected && 'corrected by HR',
    waiting && 'waiting for HR',
  ].filter(Boolean).join(', ');
}
export const monthDayText = (day: MonthDay) => dayText(day, day);

/** Beside the result: what HR has to look at, and what is only a mark. Each once. */
export function flagsOf({ day, waiting }: Pick<DayRow, 'day' | 'waiting'>): StatusName[] {
  const marks = day.punches.flatMap(({ state, marks: all }) => [
    ...(state === 'REFUSED' ? ['refused' as const] : []),
    ...all.filter((mark) => mark === 'SENT_LATER' || state === 'TO_CHECK').map((mark) => MARK[mark]),
  ]);
  return [...new Set<StatusName>([...(waiting ? ['for-hr' as const] : []), ...marks, ...(day.closedAt ? ['closed' as const] : []), ...(day.corrected ? ['corrected' as const] : [])])];
}

export type Group = 'in' | 'late' | 'out' | 'leave' | 'later' | 'off' | 'no-shift' | 'hr-marks' | 'look';
/** `onlyWithPeople`: shows only while somebody is in it. */
export const GROUPS: { value: Group; label: string; icon: HrIconName; onlyWithPeople?: true }[] = [
  { value: 'in', label: 'In', icon: 'check-circle' },
  { value: 'late', label: 'Late', icon: 'clock' },
  { value: 'out', label: 'Not in', icon: 'close' },
  { value: 'leave', label: 'On leave', icon: 'sun', onlyWithPeople: true },
  { value: 'later', label: 'Starts later', icon: 'more' },
  { value: 'off', label: 'Off', icon: 'minus' },
  { value: 'no-shift', label: 'No shift', icon: 'calendar', onlyWithPeople: true },
  { value: 'hr-marks', label: 'HR marks', icon: 'edit', onlyWithPeople: true },
  { value: 'look', label: 'To look at', icon: 'warning' },
];
const PLACE: Record<Exclude<Group, 'late' | 'look'>, DayPlace> = {
  in: 'IN', out: 'NOT_IN', leave: 'ON_LEAVE', later: 'STARTS_LATER', off: 'OFF', 'no-shift': 'NO_SHIFT', 'hr-marks': 'HR_MARKS',
};

/** The server says where somebody stands. Late people are in, and who waits for HR also stands in the group of the day. */
export function inGroup({ day, waiting, place }: Pick<PlacedRow, 'day' | 'waiting' | 'place'>, group: Group): boolean {
  if (group === 'look') return waiting;
  if (group === 'late') return place === 'IN' && day.lateMinutes > 0;
  return place === PLACE[group];
}

export type Reason =
  | 'NEW_CHECK_IN' | 'DAY_CHANGED' | 'TIMES_AFTER_RESULT' | 'CHECK' | 'REFUSED' | 'REFUSED_CORRECTED' | 'CLOSED' | 'TWO_TIMES' | 'TWO_ENDS' | 'END'
  | 'CAME_ON_LEAVE' | 'NO_SHIFT' | 'TO_BE_MARKED' | 'HOLIDAY_TO_MARK' | 'HOLIDAY_WORKED' | 'NOT_COMPLETE' | 'ABSENT' | 'HALF_ABSENT' | 'ABSENT_HOLIDAY' | 'OUTSIDE_SHIFT' | 'MISSING_IN' | 'NOT_SURE';
export const REASON: Record<Reason, string> = {
  NEW_CHECK_IN: 'After HR corrected the day, something came from the phone or was accepted.',
  DAY_CHANGED: 'The shift, day off, holiday or leave is another one than when HR corrected the day.',
  TIMES_AFTER_RESULT: 'They worked, but the result that HR set before the times takes the pay. Keep the result, or undo it so that the times count.',
  CHECK: 'Accept or reject what is marked “To look at”.',
  REFUSED: 'A check-in or check-out was refused at the phone. It counts only if you accept it.',
  REFUSED_CORRECTED: 'HR has corrected the day, but nobody has decided about a check-in or check-out that was refused at the phone. Reject it to settle the day. If you accept it, look at the day again.',
  CLOSED: 'No check-out counts, so the day was closed automatically. Confirm the time, or enter the real one.',
  TWO_TIMES: 'There are two times for the end of the work. Choose one, or enter the real one.',
  TWO_ENDS: 'There are two check-outs at the end, and the first one counts. Enter the real time, or reject the wrong one.',
  END: 'The end of the work is not settled. Take the check-out, or enter the real time.',
  CAME_ON_LEAVE: 'They worked on a day of leave. Take the leave back, or keep it.',
  NO_SHIFT: 'There is no shift on this day. Change the result to settle it.',
  TO_BE_MARKED: 'HR marks the days of this person. Change the result, or enter the times.',
  HOLIDAY_TO_MARK: 'They had a shift on a holiday, and no check-in says whether they worked. Enter the times if they did. If nobody worked, keep the day: it stays a paid holiday.',
  HOLIDAY_WORKED: 'They worked on a holiday. Enter the times to settle the day.',
  NOT_COMPLETE: 'A check-in or check-out is missing. Enter the time.',
  ABSENT: 'They did not come. Enter the times, or change the result. Choose “Absent” if it stays so.',
  HALF_ABSENT: 'They missed half the day. Enter the times, or change the result. Choose “Absent” for that half if it stays so.',
  ABSENT_HOLIDAY: 'They did not come. This is a holiday, which is never cut from pay. Choose “Present”, or take the shift away in the roster.',
  OUTSIDE_SHIFT: 'They worked, but only outside the shift, so the day counts as absent. Change the result, or the shift in the roster.',
  MISSING_IN: 'There are two check-outs in a row, and the work before the second one does not count. Reject the wrong one, or change the result.',
  NOT_SURE: 'The check-ins and check-outs do not fit together, and one of them was left out. Reject the wrong one, or enter the times.',
};

/** Why the day waits for HR, by the rules of the server. */
export function reasonsOf(day: Day): Reason[] {
  const { state, punches, corrected, checkOut, closedAt, endOpen } = day;
  // A result by hand settles the check-ins, and so do both times.
  const settled = Boolean(corrected?.result || (corrected?.times?.checkIn && corrected.times.checkOut));
  const refused: Reason[] = state !== 'NO_ATTENDANCE' && punches.some((punch) => punch.state === 'REFUSED') ? [settled ? 'REFUSED_CORRECTED' : 'REFUSED'] : [];
  if (!day.waitingForHr) return refused;
  const reasons: (Reason | false | null | undefined)[] = [
    corrected?.lookAgain,
    !settled && punches.some((punch) => punch.state === 'TO_CHECK') && 'CHECK',
    ...refused,
    endOpen && endReason(day),
    day.cameOnLeave && !day.kept && 'CAME_ON_LEAVE',
    // Also when the other half is leave.
    (state === 'NO_SHIFT' || (state === 'DONE' && (!day.first || !day.second))) && 'NO_SHIFT',
    state === 'TO_BE_MARKED' && markReason(day),
    state === 'NOT_COMPLETE' && !endOpen && 'NOT_COMPLETE',
    !corrected?.result && absentReason(day),
  ];
  const found = reasons.filter((reason): reason is Reason => Boolean(reason));
  // A missed half waits beside whatever else is wrong with the check-ins, unless HR typed times.
  const mayHideMore = found.includes('HALF_ABSENT') && !corrected?.times;
  if (found.some((reason) => !refused.includes(reason) && !(mayHideMore && reason === 'HALF_ABSENT'))) return found;
  const kinds = countedOf(day).map(({ kind }) => kind);
  if (kinds.some((kind, index) => kind === 'OUT' && kinds[index - 1] === 'OUT')) return [...found, 'MISSING_IN'];
  // Each check-in is followed by one check-out.
  const takesTurns = kinds.every((kind, index) => kind === (index % 2 ? 'OUT' : 'IN'));
  if (takesTurns && mayHideMore) return found;
  return [...found, takesTurns && (!day.checkIn || (!checkOut && !closedAt)) ? 'NOT_COMPLETE' : 'NOT_SURE'];
}

/**
 * What HR can keep about the day: leave on which somebody worked, once the end of the work is settled, or a holiday with a
 * shift when nothing says whether they worked. Null: nothing.
 */
export function keepOf(day: Day): 'LEAVE' | 'HOLIDAY' | null {
  if (day.kept === undefined || !day.waitingForHr) return null;
  if (day.cameOnLeave) return day.endOpen || day.kept ? null : 'LEAVE';
  return day.state === 'TO_BE_MARKED' && day.holiday !== null && !countedOf(day).length && !day.corrected?.times ? 'HOLIDAY' : null;
}

function markReason(day: Day): Reason {
  if (keepOf(day) === 'HOLIDAY') return 'HOLIDAY_TO_MARK';
  if (day.kept === undefined || day.holiday === null) return 'TO_BE_MARKED';
  // Something says that they were there, and only times that HR enters settle such a day.
  return day.checkIn && day.checkOut ? 'HOLIDAY_WORKED' : 'NOT_COMPLETE';
}

function endReason(day: Day): Reason {
  if (day.closedAt) return day.checkOut ? 'TWO_TIMES' : 'CLOSED';
  if (!day.checkOut) return 'NOT_COMPLETE';
  return countedOf(day).slice(-2).every(({ kind }) => kind === 'OUT') ? 'TWO_ENDS' : 'END';
}

function absentReason({ state, first, second, checkIn, workedMinutes, holiday }: Day): Reason | null {
  if (state !== 'DONE' || (first !== 'ABSENT' && second !== 'ABSENT')) return null;
  if (first !== second) return 'HALF_ABSENT';
  if (checkIn || workedMinutes > 0) return 'OUTSIDE_SHIFT';
  return holiday ? 'ABSENT_HOLIDAY' : 'ABSENT';
}

/** The check-ins and check-outs that count, by the time of the tap. */
const countedOf = ({ punches }: Day) => punches.filter(({ state }) => state !== 'REFUSED' && state !== 'REJECTED');

/** After a day without it the photo is missing. */
export const isPhotoComing = ({ photo, marks }: Pick<Punch, 'photo' | 'marks'>) => photo === 'WAITING' && !marks.includes('PHOTO_MISSING');
/** The phone sent where it was, so there is a map point, for 6 months. */
export const hasPoint = ({ place, distance, marks }: Pick<Punch, 'place' | 'distance' | 'marks'>) =>
  place !== 'UNKNOWN' || distance !== null || marks.includes('POOR_LOCATION') || marks.includes('FAKE_LOCATION');

const metres = (distance: number) => (distance < 1000 ? `${distance} m` : `${(distance / 1000).toFixed(1)} km`);

/** "At Main shop (40 m)", "1.2 km from Main shop" */
export function placeText({ place, shop, distance }: Pick<Punch, 'place' | 'shop' | 'distance'>): string {
  const away = distance === null ? '' : metres(distance);
  if (place === 'AT_SHOP') return `At ${shop?.name ?? 'the shop'}${away && ` (${away})`}`;
  const from = shop && away ? `${away} from ${shop.name}` : '';
  if (place === 'OUTSIDE') return from || 'Outside the shop';
  return from ? `Place not sure, by the phone ${from}` : 'Place not known';
}

export const punchName = ({ kind }: Pick<Punch, 'kind'>) => (kind === 'IN' ? 'check-in' : 'check-out');

export const shiftText = ({ shift, kind, holiday }: Pick<Day, 'shift' | 'kind' | 'holiday'>) => {
  if (shift) return `${shift.name}, ${shift.starts} to ${shift.ends}${shift.ends <= shift.starts ? ', next day' : ''}`;
  if (kind === 'HOLIDAY') return holiday ?? 'Holiday';
  return kind === 'OFF' ? 'Day off' : 'No shift';
};
