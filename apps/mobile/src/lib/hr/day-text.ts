import type { Day, DayLeave, DayPlace, HalfResult, HandHalves, MonthDay, PersonDay, PlacedRow, Punch, PunchMark } from '@/lib/hr/attendance-types';
import { timeOn } from '@/lib/hr/clock';
import { formatLength } from '@/lib/hr/dates';
import { statusWord, type StatusName } from '@/lib/hr/status-words';

/** The words for a day of attendance, from the website's features/hr/attendance/day-text. */

/** What a day of the list and a day of an answer both have. */
type DayFacts = Omit<MonthDay, 'waiting' | 'corrected'>;

const HALF: Record<HalfResult, StatusName> = {
  PRESENT: 'present', ABSENT: 'absent', LEAVE: 'leave', UNPAID_LEAVE: 'unpaid-leave', OFF: 'day-off', HOLIDAY: 'holiday',
};
const STATE: Record<Day['state'], StatusName> = {
  NO_ATTENDANCE: 'no-attendance', COMING: 'still-to-come', FREE: 'day-off', STARTS_LATER: 'starts-later', NOT_IN: 'not-in', WORKING: 'in',
  NOT_CHECKED_OUT: 'not-checked-out', NOT_COMPLETE: 'not-complete', NO_SHIFT: 'no-shift', TO_BE_MARKED: 'to-be-marked',
  // Without halves: somebody worked on a day without a shift.
  DONE: 'no-shift',
};
const MARK: Record<PunchMark, StatusName> = {
  OUTSIDE: 'outside', NO_LOCATION: 'no-location', POOR_LOCATION: 'poor-location', FAKE_LOCATION: 'fake-location', TIME_NOT_SURE: 'time-not-sure',
  NEW_PHONE: 'new-phone', NOT_BY_PHONE: 'not-by-phone', FACE_DIFFERENT: 'face-different', FACE_NOT_CHECKED: 'face-not-checked', FACE_NOT_REGISTERED: 'face-not-registered', PHOTO_MISSING: 'photo-missing', AFTER_TIME: 'after-time', SENT_LATER: 'sent-later',
};
export const markStatus = (mark: PunchMark): StatusName => MARK[mark];
export const markText = (mark: PunchMark) => statusWord(MARK[mark]);
const PUNCH_STATE: Record<Punch['state'], StatusName> = { COUNTED: 'counts', TO_CHECK: 'to-look-at', REFUSED: 'refused', ACCEPTED: 'accepted', REJECTED: 'rejected' };
export const punchStatus = ({ state }: Pick<Punch, 'state'>): StatusName => PUNCH_STATE[state];

/** Still to come, or before attendance started: only leave says something about such a day. */
export const isWithoutResult = ({ state }: Pick<DayFacts, 'state'>) => state === 'COMING' || state === 'NO_ATTENDANCE';
const leaveStatus = (leave: DayLeave | null): StatusName | null => leave && (leave.paid ? 'leave' : 'unpaid-leave');

/** One for the day, or one for each half when they differ. */
export function resultOf({ state, first, second, leave }: Pick<DayFacts, 'state' | 'first' | 'second' | 'leave'>): StatusName[] {
  const known: (StatusName | null)[] = isWithoutResult({ state }) && leave
    ? [leaveStatus(leave.first), leaveStatus(leave.second)]
    : [first && HALF[first], second && HALF[second]];
  // With one half on leave, the other one can still be open.
  const [morning, afternoon] = known.map((status) => status || STATE[state]);
  return morning === afternoon ? [morning] : [morning, afternoon];
}

/** "Present", "Christmas", or "First half present, second half absent". */
export function resultText(day: Pick<DayFacts, 'state' | 'first' | 'second' | 'kind' | 'holiday' | 'leave'>): string {
  if (day.kind === 'NOT_WORKING') return 'Does not work here';
  const words = resultOf(day).map((status) => (status === 'holiday' && day.holiday) || statusWord(status));
  return words.length === 1 ? words[0] : `First half ${words[0].toLowerCase()}, second half ${words[1].toLowerCase()}`;
}

/** What HR set by hand. Of a day with half a day of leave only the other half: "First half present". */
export function handText({ first, second }: HandHalves): string {
  if (first && second) return resultText({ state: 'DONE', first, second, kind: 'SHIFT', holiday: null });
  const [half, result] = first ? ['First', first] : ['Second', second];
  return result ? `${half} half ${statusWord(HALF[result]).toLowerCase()}` : '';
}

/** "Casual leave, unpaid" */
export const leaveName = ({ type, paid }: DayLeave) => `${type.name}${paid ? '' : ', unpaid'}`;

/** "22 minutes", and "1 h 5 min" from an hour on. */
export const lengthText = (minutes: number) => (minutes >= 60 ? formatLength(minutes) : `${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`);

/** The end that counts: the automatic time once the day is closed, even beside a check-out. */
export const endOf = ({ checkOut, closedAt }: Pick<DayFacts, 'checkOut' | 'closedAt'>) => closedAt ?? checkOut;

/** Somebody is at work. Also when HR has set the result meanwhile: a check-out can still come. */
export const isGoingOn = ({ state, checkIn, checkOut, checkOutUntil, closedAt }: Day): boolean =>
  state === 'WORKING' || state === 'NOT_CHECKED_OUT' || Boolean(checkIn && !checkOut && !closedAt && checkOutUntil && Date.now() <= Date.parse(checkOutUntil));

/** While somebody is at work the server has counted only what lies before the last check-out. */
export function workedText(day: Day): string {
  if (!isGoingOn(day)) return lengthText(day.workedMinutes);
  return day.workedMinutes > 0 ? `${lengthText(day.workedMinutes)} up to the last check-out` : 'Counted after the check-out';
}

/** The day in full: "Present, late 22 minutes, in 09:22, out 18:00, closed automatically, worked 7 h 38 min, waiting for HR". */
export function monthDayText(day: MonthDay): string {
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
    day.corrected && 'corrected by HR',
    day.waiting && 'waiting for HR',
  ].filter(Boolean).join(', ');
}

const isAboutFace = (mark: PunchMark) => mark === 'FACE_DIFFERENT' || mark === 'FACE_NOT_REGISTERED';
/** Beside the result: what HR has to look at, and what is only a mark. Each once. */
export function flagsOf({ day, waiting }: Pick<PersonDay, 'day' | 'waiting'>): StatusName[] {
  const marks = day.punches.flatMap(({ state, marks: all }) => [
    ...(state === 'REFUSED' ? ['refused' as const] : []),
    ...all.filter((mark) => mark === 'SENT_LATER' || mark === 'FACE_NOT_CHECKED' || state === 'TO_CHECK' || (isAboutFace(mark) && state === 'REFUSED')).map(markStatus),
  ]);
  return [...new Set<StatusName>([...(waiting ? ['for-hr' as const] : []), ...marks, ...(day.closedAt ? ['closed' as const] : []), ...(day.corrected ? ['corrected' as const] : [])])];
}

/** Why one that was refused does not count, when it is about the face. Null: it was refused at the phone. */
export function faceProblem({ marks }: Pick<Punch, 'marks'>): string | null {
  if (marks.includes('FACE_DIFFERENT')) return 'the face in its photo does not match';
  return marks.includes('FACE_NOT_REGISTERED') ? 'no face is registered for this person' : null;
}

export type Group = 'in' | 'late' | 'out' | 'leave' | 'later' | 'off' | 'no-shift' | 'hr-marks' | 'look';
/** Where people stand on a day. `onlyWithPeople`: shows only while somebody is in it. */
export const GROUPS: { value: Group; label: string; onlyWithPeople?: true }[] = [
  { value: 'in', label: 'In' },
  { value: 'late', label: 'Late' },
  { value: 'out', label: 'Not in' },
  { value: 'leave', label: 'On leave', onlyWithPeople: true },
  { value: 'later', label: 'Starts later' },
  { value: 'off', label: 'Off' },
  { value: 'no-shift', label: 'No shift', onlyWithPeople: true },
  { value: 'hr-marks', label: 'HR marks', onlyWithPeople: true },
  { value: 'look', label: 'To look at' },
];
export const groupName = (group: Group): string => GROUPS.find(({ value }) => value === group)?.label ?? '';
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
  | 'NEW_CHECK_IN' | 'DAY_CHANGED' | 'TIMES_AFTER_RESULT' | 'CHECK' | 'REFUSED' | 'FACE_REFUSED' | 'NO_FACE' | 'REFUSED_CORRECTED' | 'CLOSED' | 'TWO_TIMES' | 'TWO_ENDS' | 'END'
  | 'NO_SHIFT' | 'TO_BE_MARKED' | 'HOLIDAY_TO_MARK' | 'HOLIDAY_WORKED' | 'NOT_COMPLETE' | 'ABSENT' | 'HALF_ABSENT' | 'ABSENT_HOLIDAY' | 'OUTSIDE_SHIFT' | 'MISSING_IN' | 'CAME_BACK' | 'CAME_ON_LEAVE' | 'NOT_SURE';
export const REASON: Record<Reason, string> = {
  NEW_CHECK_IN: 'After HR corrected the day, something came from the phone or was accepted.',
  DAY_CHANGED: 'The shift, day off, holiday or leave is another one than when HR corrected the day.',
  TIMES_AFTER_RESULT: 'They worked, but the result that HR set before the times takes the pay. Keep the result, or undo it so that the times count.',
  CHECK: 'Accept or reject what is marked “To look at”.',
  REFUSED: 'A check-in or check-out was refused at the phone. It counts only if you accept it.',
  FACE_REFUSED: 'The face in the photo of a check-in or check-out does not match the registered picture. It counts only if you accept it.',
  NO_FACE: 'No face was registered for this person when the check-in or check-out came. It counts only if you accept it.',
  REFUSED_CORRECTED: 'HR has corrected the day, but nobody has decided about a check-in or check-out that was refused. Reject it to settle the day. If you accept it, look at the day again.',
  CLOSED: 'No check-out counts, so the day was closed automatically. Confirm the time, or enter the real one.',
  TWO_TIMES: 'There are two times for the end of the work. Choose one, or enter the real one.',
  TWO_ENDS: 'There are two check-outs at the end, and the first one counts. Enter the real time, or reject the wrong one.',
  END: 'The end of the work is not settled. Take the check-out, or enter the real time.',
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
  CAME_BACK: 'They came back after the shift without a check-out before, so the first part of the work ends with the shift. Enter only the last check-out, or change the result. If they never left, reject the second check-in and enter the check-out.',
  CAME_ON_LEAVE: 'They worked on a day of leave. Take the leave back, or keep it.',
  NOT_SURE: 'The check-ins and check-outs do not fit together, and one of them was left out. Reject the wrong one, or enter the times.',
};

/** Why the day waits for HR, by the rules of the server. */
export function reasonsOf(day: Day): Reason[] {
  const { state, punches, corrected, checkOut, closedAt, endOpen } = day;
  // A result by hand settles the check-ins, and so do both times.
  const settled = Boolean(corrected?.result || (corrected?.times?.checkIn && corrected.times.checkOut));
  const refusedOnes = state === 'NO_ATTENDANCE' ? [] : punches.filter((punch) => punch.state === 'REFUSED');
  const refused = [...new Set(refusedOnes.map(({ marks }): Reason => (settled ? 'REFUSED_CORRECTED' : marks.includes('FACE_DIFFERENT') ? 'FACE_REFUSED' : marks.includes('FACE_NOT_REGISTERED') ? 'NO_FACE' : 'REFUSED')))];
  if (!day.waitingForHr) return refused;
  const reasons: (Reason | false | null | undefined)[] = [
    corrected?.lookAgain,
    !settled && punches.some((punch) => punch.state === 'TO_CHECK') && 'CHECK',
    ...refused,
    endOpen && endReason(day),
    (state === 'NO_SHIFT' || (state === 'DONE' && !(day.first && day.second))) && 'NO_SHIFT',
    state === 'TO_BE_MARKED' && markReason(day),
    state === 'NOT_COMPLETE' && !endOpen && 'NOT_COMPLETE',
    !corrected?.result && absentReason(day),
    day.cameOnLeave && !day.kept && 'CAME_ON_LEAVE',
  ];
  const found = reasons.filter((reason): reason is Reason => Boolean(reason));
  // A missed half waits beside whatever else is wrong with the check-ins, unless HR typed times.
  const mayHideMore = found.includes('HALF_ABSENT') && !corrected?.times;
  if (found.some((reason) => !refused.includes(reason) && !(mayHideMore && reason === 'HALF_ABSENT'))) return found;
  if (cameBack(day)) return [...found, 'CAME_BACK'];
  const kinds = countedOf(day).map(({ kind }) => kind);
  if (kinds.some((kind, index) => kind === 'OUT' && kinds[index - 1] === 'OUT')) return [...found, 'MISSING_IN'];
  // Each check-in is followed by one check-out.
  const takesTurns = kinds.every((kind, index) => kind === (index % 2 ? 'OUT' : 'IN'));
  if (takesTurns && mayHideMore) return found;
  return [...found, takesTurns && (!day.checkIn || (!checkOut && !closedAt)) ? 'NOT_COMPLETE' : 'NOT_SURE'];
}

/** A check-in after the end of the work, and the one before it has no check-out. One that HR typed comes first. */
function cameBack(day: Day): boolean {
  const typed = day.corrected?.times?.checkIn;
  const { workTo } = day;
  if (!workTo) return false;
  const taps = [...(typed ? [{ kind: 'IN', time: typed }] : []), ...countedOf(day).filter(({ time }) => !typed || time > typed)];
  return taps.some(({ kind, time }, index) => kind === 'IN' && time >= workTo && index > 0 && taps[index - 1].kind === 'IN' && taps[index - 1].time < workTo);
}

/** A shift on a holiday, and nothing says whether they worked. */
export const canKeepDay = (day: Day): boolean =>
  day.kept !== undefined && day.state === 'TO_BE_MARKED' && day.holiday !== null && day.waitingForHr && !countedOf(day).length && !day.corrected?.times;

/** They worked on leave, and HR can leave it so once it is settled when the work ended. */
export const canKeepLeave = ({ cameOnLeave, kept, endOpen }: Day): boolean => cameOnLeave === true && kept === null && !endOpen;

function markReason(day: Day): Reason {
  if (canKeepDay(day)) return 'HOLIDAY_TO_MARK';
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

export function shiftText({ shift, kind, holiday }: Pick<Day, 'shift' | 'kind' | 'holiday'>): string {
  if (shift) return `${shift.name}, ${shift.starts} to ${shift.ends}${shift.ends <= shift.starts ? ', next day' : ''}`;
  if (kind === 'HOLIDAY') return holiday ?? 'Holiday';
  return kind === 'OFF' ? 'Day off' : 'No shift';
}
