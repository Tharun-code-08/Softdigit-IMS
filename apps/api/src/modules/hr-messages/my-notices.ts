import type { HrCorrectionRequest, HrHistory, HrRequest, HrRequestStep } from '@prisma/client';
import { instantIn } from '../../common/utils/business-date';
import type { Day } from '../attendance/day-result';
import { addDays } from '../attendance/person-days';
import type { HrAction, HrChange } from '../employees/hr-history';
import { formatDay, parseDay } from '../payroll/pay-lines';

/**
 * What a person is told in the HR app. No database here. Nothing of it is stored: each notice is worked out from the HR
 * history, the answers to requests and the days, so it can never say something else than they do. The text gives no amount
 * and no reason; the page that a notice opens does.
 */
export const NOTICE_KINDS = [
  'APPROVED', 'REJECTED', 'DAY_CHANGED', 'CHECK_IN_REJECTED', 'CHECK_IN_ACCEPTED',
  'DAY_CLOSED', 'DAY_NOT_COMPLETE', 'MARKED_ABSENT', 'CHECKED_IN_LATE',
  'LEAVE_APPROVED', 'LEAVE_REJECTED', 'LEAVE_BY_HR', 'LEAVE_COUNTED_AGAIN', 'LEAVE_BALANCE', 'PERMISSION_APPROVED', 'PERMISSION_REJECTED', 'PERMISSION_BY_HR', 'PERMISSION_COUNTED_AGAIN', 'REQUEST_MOVED', 'TEAM_REQUEST', 'TEAM_REMINDER', 'TEAM_DECIDED',
  'SHIFT_CHANGED', 'CHECK_IN_RULE', 'WORK', 'LAST_DAY', 'BANK_ACCOUNT', 'NEW_NUMBER', 'SIGN_IN_CODE', 'NEW_PHONE', 'PHONE_APPROVED',
] as const;
export type NoticeKind = (typeof NOTICE_KINDS)[number];

/** Where a notice leads. The id of a CORRECTION, a LEAVE, a PERMISSION and a TEAM_REQUEST is that of the request, and a LEAVE without one is the list; of ATTENDANCE_DAY and NEW_CORRECTION it is the day. */
export const NOTICE_PLACES = ['CORRECTION', 'NEW_CORRECTION', 'LEAVE', 'PERMISSION', 'TEAM_REQUEST', 'ATTENDANCE_DAY', 'ATTENDANCE', 'PROFILE'] as const;
type Place = (typeof NOTICE_PLACES)[number];

export type Notice = { id: string; kind: NoticeKind; title: string; about: string | null; at: Date; target: { place: Place; id: string | null } };
type Text = Omit<Notice, 'id' | 'at'>;

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const ON_DAYS = { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' } as const;
/** "Wed 9 Dec". */
const short = (date: string) => parseDay(date).toLocaleDateString('en-GB', ON_DAYS).replace(',', '');
const listed = (words: string[]) => (words.length > 1 ? `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}` : words[0]);

const to = (place: Place, id: string | null = null) => ({ place, id });
const has = (changes: HrChange[], ...fields: string[]) => changes.some(({ field, from, to: now }) => fields.includes(field) && (from || now));
/** The day from which a change holds, when it is still to come. */
function starts(changes: HrChange[], field: string, today: string): string | null {
  const day = changes.find((change) => change.field === field)?.to;
  return day && DATE.test(day) && day > today ? `From ${short(day)}` : null;
}

/** The changes to days stand one after the other in a line: a date, and then what was changed on it. */
function daysOf(changes: HrChange[]): { date: string; changes: HrChange[] }[] {
  const days: { date: string; changes: HrChange[] }[] = [];
  for (const change of changes) {
    if (change.field === 'date' && change.to) days.push({ date: change.to, changes: [] });
    else days[days.length - 1]?.changes.push(change);
  }
  return days;
}

/** About one day it leads to the day, about several to the list of days. */
function aboutDays(days: string[], kind: NoticeKind, one: string, many: string, then = ''): Text[] {
  const dates = [...new Set(days)].sort();
  if (!dates.length) return [];
  if (dates.length === 1) return [{ kind, title: one, about: `${short(dates[0])}${then}`, target: to('ATTENDANCE_DAY', dates[0]) }];
  return [{ kind, title: many, about: `${dates.length} days, ${short(dates[0])} to ${short(dates[dates.length - 1])}`, target: to('ATTENDANCE') }];
}

function decided(changes: HrChange[], verdict: 'REJECTED' | 'ACCEPTED'): Text[] {
  const days = daysOf(changes);
  // Yes to one that already counted changes nothing for the person.
  const counts = days.filter((day) => verdict === 'REJECTED' || day.changes.some(({ field, from }) => field === 'decision' && from === 'REFUSED'));
  const isOut = counts.length > 0 && counts.every((day) => !has(day.changes, 'checkIn'));
  const what = isOut ? 'check-out' : 'check-in';
  const said = verdict === 'REJECTED' ? 'rejected' : 'accepted';
  return aboutDays(counts.map(({ date }) => date), verdict === 'REJECTED' ? 'CHECK_IN_REJECTED' : 'CHECK_IN_ACCEPTED', `Your ${what} was ${said}`, `Your ${what}s were ${said}`, verdict === 'REJECTED' ? '. Open the day to see why' : '');
}

const WORK = [['shopId', 'shop'], ['departmentId', 'department'], ['reportsToId', 'manager'], ['designation', 'job'], ['joiningDate', 'joining day']] as const;

function work(changes: HrChange[], today: string): Text[] {
  const words = WORK.filter(([field]) => has(changes, field)).map(([, word]) => word);
  if (!words.length) return [];
  return [{ kind: 'WORK', title: `Your ${listed(words)} ${words.length > 1 ? 'were' : 'was'} changed`, about: starts(changes, 'from', today), target: to('PROFILE') }];
}

function lastDay(changes: HrChange[]): Text[] {
  const change = changes.find(({ field, from, to: day }) => field === 'exitDate' && (from || day));
  if (!change) return [];
  const day = change.to && DATE.test(change.to) ? change.to : null;
  const title = !change.to ? 'Your last working day was taken back' : change.from ? 'Your last working day was changed' : 'Your last working day was entered';
  return [{ kind: 'LAST_DAY', title, about: day && short(day), target: to('PROFILE') }];
}

const NOT_RIGHT = 'Not right? Tell HR now';
const account = (title: string, about: string | null): Text[] => [{ kind: 'BANK_ACCOUNT', title, about, target: to('PROFILE') }];
/** With its first day, when that is to come. */
const accountSet = (first: string | null) => account('Your bank details were changed', first ? `${first}. ${NOT_RIGHT}` : NOT_RIGHT);

function record(changes: HrChange[], today: string): Text[] {
  return [
    ...work(changes, today),
    ...lastDay(changes),
    ...(has(changes, 'bankAccountName', 'bankAccountNumber', 'bankIfsc', 'upiId') ? accountSet(null) : []),
    ...(has(changes, 'phone') ? [{ kind: 'NEW_NUMBER' as const, title: 'Your mobile number was changed', about: NOT_RIGHT, target: to('PROFILE') }] : []),
  ];
}

function rosterDays(changes: HrChange[]): string | null {
  const [first, last] = (changes.find(({ field }) => field === 'days')?.to ?? '').split(' to ');
  if (!DATE.test(first)) return null;
  return last && DATE.test(last) ? `${short(first)} to ${short(last)}` : short(first);
}

const shift = (title: string, about: string | null): Text[] => [{ kind: 'SHIFT_CHANGED', title, about, target: to('ATTENDANCE') }];
const rule = (about: string | null): Text[] => [{ kind: 'CHECK_IN_RULE', title: 'How you check in was changed', about, target: to('ATTENDANCE') }];

/** What the person is told of each kind of line. The others are not for them, or stand in the app without a notice. */
const TOLD: Partial<Record<HrAction, (changes: HrChange[], today: string) => Text[]>> = {
  CHECK_INS_REJECTED: (changes) => decided(changes, 'REJECTED'),
  CHECK_INS_ACCEPTED: (changes) => decided(changes, 'ACCEPTED'),
  DAYS_CORRECTED: (changes) => aboutDays(daysOf(changes).map(({ date }) => date), 'DAY_CHANGED', 'Your day was changed', 'Your days were changed'),
  CORRECTION_UNDONE: (changes) => aboutDays(daysOf(changes).map(({ date }) => date), 'DAY_CHANGED', 'A correction of your day was taken back', 'Corrections of your days were taken back'),
  USUAL_SHIFT_SET: (changes, today) => shift('Your shift or weekly off was changed', starts(changes, 'from', today)),
  USUAL_SHIFT_TAKEN_BACK: () => shift('A change of your shift was taken back', null),
  ROSTER_DAYS_CHANGED: (changes) => shift('Your shift was changed', rosterDays(changes)),
  SHIFT_TIMES_CHANGED: (changes, today) => shift('The times of your shift were changed', starts(changes, 'validFrom', today)),
  SHIFT_CHANGE_TAKEN_BACK: () => shift('A change of your shift times was taken back', null),
  CHECK_IN_RULE_SET: (changes, today) => rule(starts(changes, 'from', today)),
  CHECK_IN_RULE_TAKEN_BACK: () => rule(null),
  LEAVE_DAYS_ADJUSTED: () => [{ kind: 'LEAVE_BALANCE', title: 'Your days of leave were changed', about: null, target: to('LEAVE') }],
  EMPLOYEE_CHANGED: record,
  BANK_ACCOUNT_SET: (changes, today) => accountSet(starts(changes, 'from', today)),
  BANK_ACCOUNT_TAKEN_BACK: () => account('A change of your bank details was taken back', null),
  JOB_CHANGED: work,
  JOB_CHANGE_TAKEN_BACK: () => [{ kind: 'WORK', title: 'A change of your work was taken back', about: null, target: to('PROFILE') }],
  LAST_DAY_SET: lastDay,
  LAST_DAY_TAKEN_BACK: lastDay,
  LOGIN_CODE_SHOWN: () => [{ kind: 'SIGN_IN_CODE', title: 'HR made a sign-in code for you', about: 'Did you not ask for it? Tell HR now', target: to('PROFILE') }],
  PHONE_NEW: () => [{ kind: 'NEW_PHONE', title: 'Your login was used on a new phone', about: 'Was it not you? Tell HR now', target: to('PROFILE') }],
  PHONE_APPROVED: (changes) => (has(changes, 'setting') ? [] : [{ kind: 'PHONE_APPROVED', title: 'Your new phone was approved', about: null, target: to('PROFILE') }]),
};
export const TOLD_ACTIONS = Object.keys(TOLD) as HrAction[];
/** These lines are about a shift and name no employee. */
export const SHIFT_ACTIONS = ['SHIFT_TIMES_CHANGED', 'SHIFT_CHANGE_TAKEN_BACK'] as const satisfies readonly HrAction[];

export function fromHistory({ id, action, changes, createdAt }: Pick<HrHistory, 'id' | 'action' | 'changes' | 'createdAt'>, today: string): Notice[] {
  const texts = TOLD[action as HrAction]?.(changes as HrChange[], today) ?? [];
  // One line can say several things, each of its own kind.
  return texts.map((text) => ({ ...text, id: `${id}:${text.kind}`, at: createdAt }));
}

export function fromRequest({ id, status, date, decidedAt }: Pick<HrCorrectionRequest, 'id' | 'status' | 'date' | 'decidedAt'>): Notice[] {
  if (!decidedAt || (status !== 'APPROVED' && status !== 'REJECTED')) return [];
  const title = `Your correction was ${status === 'APPROVED' ? 'approved' : 'rejected'}`;
  return [{ id: `${id}:${status}`, kind: status, title, about: short(formatDay(date)), at: decidedAt, target: to('CORRECTION', id) }];
}

type StepOf = Pick<HrRequestStep, 'id' | 'kind' | 'at' | 'byId' | 'waitsAs'> & { request: Pick<HrRequest, 'id' | 'kind'> & { leave: { firstDay: Date; lastDay: Date } | null; permission?: { date: Date } | null } };

/** What happened to a request of the person. The words name no type of leave, no reason and no number of days. Nobody is told of what they did themself. */
export function fromStep({ id, kind, at, byId, waitsAs, request }: StepOf, userId: string): Notice[] {
  if (byId === userId) return [];
  const { leave, permission } = request;
  const tell = (of: NoticeKind, title: string, then = ''): Notice[] => {
    const dates = leave ? [leave.firstDay, leave.lastDay] : permission ? [permission.date] : [];
    const days = [...new Set(dates.map((day) => short(formatDay(day))))].join(' to ');
    return [{ id: `${id}:${of}`, kind: of, title, about: days ? `${days}${then}` : null, at, target: to(leave ? 'LEAVE' : permission ? 'PERMISSION' : 'CORRECTION', request.id) }];
  };
  const what = leave ? 'leave' : permission ? 'permission' : 'correction';
  if (kind === 'MOVED' || (kind === 'APPROVED' && waitsAs)) return tell('REQUEST_MOVED', `Somebody else decides about your ${what} now`);
  // The answer to a correction is told from the request itself.
  if (!leave && !permission) return [];
  if (permission) {
    switch (kind) {
      case 'APPROVED': return tell('PERMISSION_APPROVED', 'Your permission was approved');
      case 'REJECTED': return tell('PERMISSION_REJECTED', 'Your permission was rejected', '. Open it to see why');
      case 'FILED': return tell('PERMISSION_BY_HR', 'HR asked for permission for you');
      case 'RECORDED': return tell('PERMISSION_BY_HR', 'HR entered permission for you');
      case 'CHANGED': return tell('PERMISSION_BY_HR', 'Your permission was changed');
      case 'CANCELLED_BY': return tell('PERMISSION_BY_HR', 'Your permission was cancelled');
      case 'RECOUNTED': return tell('PERMISSION_COUNTED_AGAIN', 'Your permission is paid now', '. Another one of the month was cancelled');
      default: return [];
    }
  }
  switch (kind) {
    case 'APPROVED': return tell('LEAVE_APPROVED', 'Your leave was approved');
    case 'REJECTED': return tell('LEAVE_REJECTED', 'Your leave was rejected', '. Open it to see why');
    case 'FILED': return tell('LEAVE_BY_HR', 'HR asked for leave for you');
    case 'RECORDED': return tell('LEAVE_BY_HR', 'HR entered leave for you');
    case 'CHANGED': return tell('LEAVE_BY_HR', 'Your leave was changed');
    case 'CANCELLED_BY': return tell('LEAVE_BY_HR', 'Your leave was cancelled');
    case 'RECOUNTED': return tell('LEAVE_COUNTED_AGAIN', 'Your leave was counted again', '. A shift, a day off or a holiday changed');
    default: return [];
  }
}

type OfTeam = Pick<HrRequest, 'id' | 'kind' | 'remindedAt'> & { employee: { name: string } };
const WHAT: Record<HrRequest['kind'], string> = { LEAVE: 'leave', CORRECTION: 'a correction', PERMISSION: 'permission' };
/** `since`: when the request came to the manager. */
export function forManager({ id, kind, remindedAt, employee: { name } }: OfTeam, since: Date): Notice[] {
  const about = `${name} asks for ${WHAT[kind]}`;
  const waits: Notice = { id: `${id}:TEAM_REQUEST`, kind: 'TEAM_REQUEST', title: 'A request waits for you', about, at: since, target: to('TEAM_REQUEST', id) };
  // The manager who had it before was reminded, not this one.
  return remindedAt && remindedAt > since ? [waits, { ...waits, id: `${id}:TEAM_REMINDER`, kind: 'TEAM_REMINDER', title: 'A request still waits for you', at: remindedAt }] : [waits];
}

/** HR or the Owner decided while the manager had it. */
export const decidedInPlace = ({ id, at }: Pick<HrRequestStep, 'id' | 'at'>, { id: requestId, kind, employee: { name } }: Pick<OfTeam, 'id' | 'kind' | 'employee'>): Notice =>
  ({ id: `${id}:TEAM_DECIDED`, kind: 'TEAM_DECIDED', title: 'A request was decided in your place', about: `${name} asked for ${WHAT[kind]}`, at, target: to('TEAM_REQUEST', requestId) });

/** Nobody is told of a day at night. */
export const MORNING = 8 * 60;

/**
 * `firstToAsk`: the first day the person can still ask about. `waiting`: the requests that wait, by their day. A day that HR
 * has corrected is told as a change of the day and not here.
 */
export function fromDay(day: Day, { now, timeZone, firstToAsk, waiting }: { now: Date; timeZone: string; firstToAsk: string; waiting: ReadonlyMap<string, string> }): Notice[] {
  const { date, state, first, second, checkIn, checkOut, closedAt, lateMinutes, corrected } = day;
  if (corrected) return [];
  const morningAfter = (days: number) => instantIn(formatDay(addDays(parseDay(date), days)), MORNING, timeZone);
  const theDay = to('ATTENDANCE_DAY', date);
  const isAsked = waiting.get(date);
  const canAsk = date >= firstToAsk;
  const ask = isAsked ? to('CORRECTION', isAsked) : canAsk ? to('NEW_CORRECTION', date) : theDay;
  const notRight = canAsk && !isAsked ? `${short(date)}. Not right? Ask for a correction` : short(date);
  const tell = (kind: NoticeKind, title: string, about: string, at: Date, target = theDay): Notice => ({ id: `${date}:${kind}`, kind, title, about, at, target });
  const absent = state === 'DONE' ? [first, second].filter((half) => half === 'ABSENT').length : 0;
  return [
    ...(checkIn && lateMinutes > 0 ? [tell('CHECKED_IN_LATE', 'You checked in late', short(date), new Date(checkIn))] : []),
    ...(closedAt && !checkOut ? [tell('DAY_CLOSED', 'Your day was closed automatically', notRight, morningAfter(1), ask)] : []),
    ...(state === 'NOT_COMPLETE' ? [tell('DAY_NOT_COMPLETE', 'Your day is not complete', notRight, morningAfter(1), ask)] : []),
    // Until the end of the next day a check-in can still arrive from a phone without internet.
    ...(absent ? [tell('MARKED_ABSENT', absent === 2 ? 'You were marked absent' : 'You were marked absent for half a day', notRight, morningAfter(2), ask)] : []),
  ].filter(({ at }) => at <= now);
}
