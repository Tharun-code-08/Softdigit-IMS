import type { HrLeavePart } from '@prisma/client';
import { inWords, refused } from '../hr-setup/refusals';
import type { RosterDay } from '../hr-setup/roster-day';
import { versionOn } from '../hr-setup/shift-times';
import { formatDay, parseDay } from '../payroll/pay-lines';
import { isFor } from './credits';
import { leaveCount, type LeaveCount } from './leave-count';
import { askedHalves, countHalves, sharedHalf, type LeaveAsk } from './leave-halves';
import { notEnoughLeave, notWorkingThen, nothingToCount, overlaps, typeNotForThemNow } from './leave-refusals';
import { settle, type Settled, type StoredHalf } from './leave-settle';
import { halvesAfter } from './leave-writes';
import type { LeaveFacts, LeaveStaff, StoredLeave, StoredType } from './leave.loader';

/** What a leave would be for one person, or why it cannot be. No database here. */
export type Sheet = {
  person: LeaveStaff;
  /** Approved leave that touches the days. */
  leaves: readonly StoredLeave[];
  /** Every half of the leave that is changed, and every unpaid one. */
  stored: readonly StoredHalf[];
  /** The roster of all days that are asked for. */
  days: readonly RosterDay[];
};
export type Wanted = LeaveAsk & { requestId: string; typeId: string };
export type Plan = {
  settled: Settled;
  /** All that count of the leave from then on. */
  halves: StoredHalf[];
  count: LeaveCount;
  /** The days on which a half would come or go, oldest first. */
  moved: string[];
};
/** `payFrom`: unpaid halves before this day stay as they are. `refuses`: the company records no unpaid days of a type with a balance. */
export type PlanFacts = LeaveFacts & { payFrom: Date; refuses: boolean };

/** `before`: the leave until now, when it is changed. What it has already is not checked again. */
export function planLeave({ person, leaves, stored, days }: Sheet, wanted: Wanted, { types, start, today, payFrom, refuses }: PlanFacts, before: LeaveAsk | null = null): Plan {
  const { requestId, typeId, from } = wanted;
  const type = types.find(({ id }) => id === typeId)!;
  const had = new Set(before && askedHalves(before).map(({ date }) => date));
  const asked = new Set(askedHalves(wanted).map(({ date }) => date));
  const away = days.find(({ date, kind }) => kind === 'NOT_WORKING' && asked.has(date) && !had.has(date));
  if (away) throw notWorkingThen(parseDay(away.date));
  if (!before && !isFor(person, type, from)) throw typeNotForThemNow();
  const shared = sharedHalf(wanted, leaves.filter((leave) => leave.requestId !== requestId));
  if (shared) throw overlaps(shared);
  const { halves: counted, notCounted } = countHalves(wanted, days);
  if (!counted.length) throw nothingToCount();

  const settled = settle(person, byId(types), start, { stored, counted: new Map([[requestId, { typeId, halves: counted }]]), payFrom: formatDay(payFrom) });
  const halves = halvesAfter(stored, settled, requestId);
  const isUnpaid = ({ paid }: StoredHalf) => !paid;
  if (refuses && type.kind !== 'UNPAID' && settled.added.some(isUnpaid)) throw notEnoughLeave(halves.length / 2, halves.filter(({ paid }) => paid).length / 2);
  return { settled, halves, count: leaveCount(person, type, start, { from, halves, lines: settled.lines, notCounted }, today), moved: movedDays(settled, requestId) };
}

/** Nothing of the leave counts any more. */
export function planCancel({ person, stored }: Sheet, { requestId, typeId }: Pick<Wanted, 'requestId' | 'typeId'>, { types, start, payFrom }: PlanFacts): Pick<Plan, 'settled' | 'moved'> {
  const settled = settle(person, byId(types), start, { stored, counted: new Map([[requestId, { typeId, halves: [] }]]), payFrom: formatDay(payFrom) });
  return { settled, moved: movedDays(settled, requestId) };
}

export const byId = (types: readonly StoredType[]): ReadonlyMap<string, StoredType> => new Map(types.map((type) => [type.id, type]));

const movedDays = ({ gone, added }: Settled, requestId: string): string[] =>
  [...new Set([...gone, ...added].filter((half) => half.requestId === requestId).map(({ date }) => date))].sort();

/** Half a day: only of a single day, and only of a type that has it on that day. */
export function assertPart(type: StoredType, from: Date, to: Date, part: HrLeavePart): void {
  if (part === 'WHOLE') return;
  if (from.getTime() !== to.getTime()) throw refused('part', 'Half a day is possible for a single day only.');
  if (!versionOn(type.versions, from)?.halfDays) throw refused('part', `${type.name} has no half days.`);
}

/** The first day that can still change: from the first of last month, and not before leave starts here. */
export const firstChangeable = (open: Date, { start }: Pick<LeaveFacts, 'start'>): Date => (open < start.from ? start.from : open);

export const closedDays = (field: 'from' | 'to' | 'dates', first: Date) => refused(field, `Days before ${inWords(first)} can no longer change.`);
