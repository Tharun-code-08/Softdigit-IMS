import type { Clock } from '../attendance/day-changes';
import type { Day, DayState } from '../attendance/day-result';
import type { ExtraView, Period } from '../attendance/extra-days';
import { timesOf } from '../attendance/extra-time';
import { holidayWorkOf } from '../attendance/holiday-work';
import { waitingDays } from '../attendance/waiting';

/** What has to be settled before a month can be closed. The same functions as on the page Approvals, so both always agree. No database here. */
export const BLOCKERS = ['REQUEST', 'CHECK_IN', 'NEW_PHONE', 'CHECK_OUT', 'DAY', 'EXTRA_TIME', 'HOLIDAY_WORK'] as const;
export type Blocker = (typeof BLOCKERS)[number];
/** `requestId`: of a request for leave or permission, which has a panel of its own. */
export type BlockingLine = { code: Blocker; date: string; about: 'CORRECTION' | 'LEAVE' | 'PERMISSION' | null; requestId: string | null; state: DayState | null };

export type BlockerFacts = {
  view: ExtraView;
  /** Requests for a correction that wait. */
  corrections: { id: string; date: Date; askedAt: Date }[];
  /** Requests for leave and permission that wait, by their first day in the month. */
  requests: { id: string; kind: 'LEAVE' | 'PERMISSION'; date: string }[];
  /** They have a phone that HR has not approved. */
  hasWaitingPhone: boolean;
  /** Days that are closed already, for this person alone. */
  closed: ReadonlySet<string>;
};

/** Nobody can say yet what such a day is. */
const NOT_OVER = new Set<DayState>(['COMING', 'STARTS_LATER', 'NOT_IN', 'WORKING', 'NOT_CHECKED_OUT']);
const CODE = { CORRECTION: 'REQUEST', CHECK_IN: 'CHECK_IN', CHECK_OUT: 'CHECK_OUT', DAY: 'DAY' } as const;

/** By the day. One day can have several lines, each of its own kind. */
export function whatBlocks({ view, corrections, requests, hasWaitingPhone, closed }: BlockerFacts, period: Period, clock: Clock): BlockingLine[] {
  const isOf = (date: string) => date >= period.from && date <= period.to && !closed.has(date);
  const days: Day[] = [...view.days.values()].map(({ day }) => day).filter(({ date, kind }) => isOf(date) && kind !== 'NOT_WORKING');
  const none = { about: null, requestId: null };
  const known = new Set(days.map(({ date }) => date));
  const waiting = waitingDays(days, corrections.filter(({ date }) => known.has(date.toISOString().slice(0, 10))), clock);
  const waits = new Set(waiting.map(({ date }) => date));
  const lines: BlockingLine[] = [
    ...waiting.map(({ kind, date, day }): BlockingLine => ({ ...none, code: CODE[kind], date, about: kind === 'CORRECTION' ? 'CORRECTION' : null, state: day?.state ?? null })),
    ...days.filter(({ date, state }) => NOT_OVER.has(state) && !waits.has(date)).map(({ date, state }): BlockingLine => ({ ...none, code: 'DAY', date, state })),
    ...requests.filter(({ date }) => isOf(date)).map(({ id, kind, date }): BlockingLine => ({ code: 'REQUEST', date, about: kind, requestId: id, state: null })),
    ...(hasWaitingPhone ? days.filter(({ punches }) => punches.some(({ marks }) => marks.includes('NEW_PHONE'))).slice(0, 1).map(({ date }): BlockingLine => ({ ...none, code: 'NEW_PHONE', date, state: null })) : []),
    ...timesOf(view, period).filter(({ extra }) => extra.waits && isOf(extra.date)).map(({ extra }): BlockingLine => ({ ...none, code: 'EXTRA_TIME', date: extra.date, state: null })),
    ...holidayWorkOf(view, period).filter(({ work }) => work.waits && isOf(work.date)).map(({ work }): BlockingLine => ({ ...none, code: 'HOLIDAY_WORK', date: work.date, state: null })),
  ];
  // One check-in after the other of a day is one line.
  const seen = new Set<string>();
  return lines.filter(({ code, date, requestId }) => { const key = `${code} ${date} ${requestId}`; return !seen.has(key) && !!seen.add(key); }).sort((a, b) => a.date.localeCompare(b.date) || BLOCKERS.indexOf(a.code) - BLOCKERS.indexOf(b.code));
}
