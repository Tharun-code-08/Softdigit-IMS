import { createHash, randomUUID } from 'node:crypto';
import type { HrChange } from '../employees/hr-history';
import { basisOf, standing, type Correction, type HandResult, type ResultCorrection, type TimesCorrection } from './corrections';
import { forgotCheckOut } from './day-counts';
import type { AttendanceFacts, Day } from './day-result';
import type { PersonDays } from './person-days';
import { isCounted } from './punch';
import { NOT_AN_OPEN_DAY, typedInstants, whyNoCorrection, whyNoResult, type TypedTimes } from './typed-times';

/** What HR may change about the days of one person, and what the history says about it. No database here. */

/** `firstDay`: the first one that can still be changed. */
export type Clock = { now: Date; timeZone: string; firstDay: string; today: string };
export type Change = ({ kind: 'TIMES' } & TypedTimes) | { kind: 'RESULT'; first?: HandResult; second?: HandResult };
/** What became of one day or one check-in; without `problem` it is done. */
export type Answer = { date: string; problem?: string; before?: Day; after?: Day; /** Only in a preview: see seenOf. */ seen?: string };

/** From this one on in a month HR looks at each alone: otherwise somebody could leave early every day and be paid to the end. */
const FORGOTTEN_ALONE = 4;

export const CHANGED_SINCE = 'This day has changed since you looked. Look at it again.';

export const isOpen = ({ date }: { date: string }, { firstDay, today }: Clock): boolean => date >= firstDay && date <= today;

/**
 * The moment of a change: after everything that is there already, because the newest one counts. Two servers do not have
 * exactly the same clock.
 */
export function momentAfter({ punches, confirmed, corrections, kept }: Omit<AttendanceFacts, 'days'>, now: Date): Date {
  const changes = [...punches.flatMap(({ decision, earlier }) => [...(decision ? [decision.at] : []), ...earlier.map(({ at }) => at)]), ...[...confirmed.values()].map(({ at }) => at), ...[...corrections.values(), ...kept.values()].flat().map(({ at }) => at)];
  const received = punches.flatMap(({ receivedAt, faceAt }) => [receivedAt.getTime(), ...(faceAt ? [faceAt.getTime()] : [])]);
  return new Date([...changes.map((at) => at.getTime() + 1), ...received].reduce((latest, time) => Math.max(latest, time), now.getTime()));
}

/**
 * What a day is made of when HR looks at it, as a short text: another one once something came in, HR decided or corrected
 * something, or the day in the roster changed. Not when only time has passed.
 */
export function seenOf({ facts }: Pick<PersonDays, 'facts'>, { date, way, punches, kept, permissions }: Day): string {
  const { times, result } = standing(facts.corrections.get(date) ?? []);
  const made = [basisOn(facts, date), way, punches.map((punch) => [punch.id, isCounted(punch), punch.decision?.at, ...(punch.marks.includes('FACE_DIFFERENT') ? ['face'] : [])]), facts.confirmed.get(date), times?.id, result?.id, ...(kept ? [kept.at] : []), ...(permissions ?? []).map(({ requestId, from, to }) => [requestId, from, to])];
  return createHash('sha256').update(JSON.stringify(made)).digest('base64url').slice(0, 22);
}

/**
 * What a correction makes of these days, each with its own answer. `lines`: what has to be stored, by the day. `seen`: what
 * HR saw, by the day. A correction settles all that is there, so one for a day that HR has not seen like this is refused.
 */
export function correctDays(theirs: PersonDays | undefined, dates: string[], change: Change, reason: string, clock: Clock, seen: ReadonlyMap<string, string> = new Map()): { answers: Answer[]; lines: Map<string, Correction> } {
  const lines = new Map<string, Correction>();
  if (!theirs) return { answers: dates.map((date) => ({ date, problem: NOT_AN_OPEN_DAY })), lines };
  const { facts, days, daysWith } = theirs;
  const at = momentAfter(facts, clock.now);
  const answers = dates.map((date): Answer => {
    const before = days.find((day) => day.date === date);
    if (!before) return { date, problem: NOT_AN_OPEN_DAY };
    const isAnother = seen.has(date) && seen.get(date) !== seenOf(theirs, before);
    const content = whyNoCorrection(before, clock) ?? (isAnother ? CHANGED_SINCE : contentOf(before, change, clock));
    if (typeof content === 'string') return { date, problem: content, before };
    lines.set(date, { id: randomUUID(), reason, by: null, at, undoneAt: null, basis: basisOn(facts, date), ...content });
    return { date, before };
  });
  const corrections = new Map(facts.corrections);
  for (const [date, line] of lines) corrections.set(date, [...(corrections.get(date) ?? []), line]);
  const after = new Map(daysWith(corrections).map((day) => [day.date, day]));
  return { answers: answers.map((answer) => (answer.problem ? answer : { ...answer, after: after.get(answer.date) })), lines };
}

type Content = Pick<TimesCorrection, 'kind' | 'checkIn' | 'checkOut'> | Pick<ResultCorrection, 'kind' | 'first' | 'second'>;

function contentOf(day: Day, change: Change, clock: Clock): Content | string {
  if (change.kind === 'RESULT') return whyNoResult(day, change) ?? { kind: 'RESULT', first: change.first ?? null, second: change.second ?? null };
  const times = typedInstants(day, change, { ...clock, forHr: true });
  return typeof times === 'string' ? times : { kind: 'TIMES', ...times };
}

/** What the day is now, to be kept with a correction. */
export const basisOn = ({ days }: Pick<AttendanceFacts, 'days'>, date: string) => basisOf(days.find((day) => day.date === date)!);

const NOTHING_TO_KEEP = 'There is nothing to keep on this day. Load the page again.';

/**
 * Why a day cannot be kept as it is; null when it can. That is a shift on a holiday, when nothing says whether they worked: a
 * check-in that counts says that they did, and a time HR typed has to be completed or undone first. And it is a day on which
 * they worked although it is leave, once it is settled when the work ended.
 */
export function whyNotKept({ state, holiday, waitingForHr, punches, corrected, cameOnLeave, endOpen, kept }: Day): string | null {
  const isUnknown = state === 'TO_BE_MARKED' && holiday !== null && waitingForHr && !punches.some(isCounted) && !corrected?.times;
  return isUnknown || (cameOnLeave && !endOpen && !kept) ? null : NOTHING_TO_KEEP;
}

/** Why the automatic end of a day cannot be confirmed; null when it can. `days`: from the first one of its month. `alone`: no other day is confirmed with it. */
export function whyNotConfirmed(day: Day, days: Day[], { seen, alone }: { seen: Date; alone: boolean }, clock: Clock): string | null {
  if (!day.closedAt) return 'This day has no automatic end any more. Load the page again.';
  if (Date.parse(day.closedAt) !== seen.getTime()) return 'The time is another one now. Load the page again.';
  const why = alone ? null : whyAlone(day, days, clock);
  if (why === 'TWO_TIMES') return 'There are two times to choose from. Confirm this day alone.';
  return why && `This person forgot to check out ${forgottenUntil(day, days, clock)} times this month. Confirm this day alone.`;
}

/** Why HR settles the end of this day by itself and not together with others; null when it can go with them. */
export function whyAlone(day: Day, days: Day[], clock: Clock): 'TWO_TIMES' | 'FORGOTTEN_OFTEN' | null {
  if (day.checkOut !== null || day.punches.some(({ kind, state }) => kind === 'OUT' && state === 'REFUSED')) return 'TWO_TIMES';
  return forgottenUntil(day, days, clock) >= FORGOTTEN_ALONE ? 'FORGOTTEN_OFTEN' : null;
}

/** Which forgotten check-out of its month this day is; 0 when it is none. `days`: from the first one of that month. */
export function forgottenUntil(day: Day, days: Day[], clock: Clock): number {
  if (!forgotCheckOut(day, clock)) return 0;
  return days.filter(({ date }) => date.slice(0, 7) === day.date.slice(0, 7) && date <= day.date).filter((one) => forgotCheckOut(one, clock)).length;
}

type Shown = Pick<Day, 'checkIn' | 'checkOut' | 'first' | 'second'>;
const ENDS = ['checkIn', 'checkOut'] as const;
const HALVES = [['first', 'firstHalf'], ['second', 'secondHalf']] as const;

/** A correction in the history. `before`: the day without it, null when only the correction itself is said. */
export function correctionChanges(line: Correction, before: Shown | null, timeZone: string): HrChange[] {
  if (line.kind === 'RESULT') return HALVES.flatMap(([half, field]) => (line[half] ? [changed(field, before?.[half], line[half])] : []));
  return ENDS.flatMap((end) => (line[end] ? [changed(end, clockTime(before?.[end], timeZone), clockTime(line[end], timeZone))] : []));
}

/** The same for one that is undone: back to what the day is without it. */
export function undoneChanges(line: Correction, after: Shown, timeZone: string): HrChange[] {
  if (line.kind === 'RESULT') return HALVES.flatMap(([half, field]) => (line[half] ? [changed(field, line[half], after[half])] : []));
  return ENDS.flatMap((end) => (line[end] ? [changed(end, clockTime(line[end], timeZone), clockTime(after[end], timeZone))] : []));
}

/** Without the old value when it is the same. */
const changed = (field: string, from: string | null | undefined, to: string | null): HrChange => ({ field, from: from === to ? null : (from ?? null), to });

/** 2026-12-24 08:58, as the clocks of the company show it. */
export const clockTime = (time: Date | string | null | undefined, timeZone: string): string | null =>
  time ? new Intl.DateTimeFormat('sv-SE', { timeZone, dateStyle: 'short', timeStyle: 'short' }).format(new Date(time)) : null;
