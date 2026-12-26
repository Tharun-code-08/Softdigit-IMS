import type { AskedCorrection } from '@/hooks/use-attendance';
import type { Approval, Decided } from '@/hooks/use-hr-approvals';
import { extraTime, holidayWork } from '../extra/extra-fixtures';
import { asha, at, closed, day, empty, punch, ravi } from '../attendance/attendance-fixtures';

/** Made-up lines for the tests. It is 23 December 2026 in the company. */
export const askedFor = (patch: Partial<AskedCorrection> = {}): AskedCorrection => ({
  id: 'r1', asked: { checkIn: null, checkOut: at('19:05', '2026-12-21') }, recorded: { checkIn: at('08:58', '2026-12-21'), checkOut: null, closedAt: at('18:00', '2026-12-21') },
  reason: 'My phone was empty', askedAt: at('09:10', '2026-12-22'), ...patch,
});
const base = { ...asha, date: '2026-12-21', onlyOwner: false, alone: null, forgotten: 0, day: null, punchId: null, request: null, leave: null, waitingFor: null, phone: null } satisfies Partial<Approval>;

export const correction = (patch: Partial<Approval> = {}): Approval => ({
  ...base, id: 'r1', kind: 'CORRECTION', since: at('09:10', '2026-12-22'), request: askedFor(), day: closed({ date: '2026-12-21', checkIn: at('08:58', '2026-12-21'), closedAt: at('18:00', '2026-12-21') }), ...patch,
});
export const checkIn = (patch: Partial<Approval> = {}, one = punch({ id: 'p7', state: 'TO_CHECK', marks: ['OUTSIDE'], place: 'OUTSIDE', distance: 1204, time: at('09:22') })): Approval => ({
  ...base, id: 'p7', kind: 'CHECK_IN', date: '2026-12-23', since: at('09:22'), day: day({ punches: [one], waitingForHr: true }), punchId: 'p7', ...patch,
});
export const checkOut = (patch: Partial<Approval> = {}): Approval => ({
  ...base, ...ravi, id: 'e2 2026-12-22', kind: 'CHECK_OUT', date: '2026-12-22', since: at('22:00', '2026-12-22'), forgotten: 2, day: closed({ date: '2026-12-22', checkIn: at('08:58', '2026-12-22'), closedAt: at('18:00', '2026-12-22') }), ...patch,
});
export const openDay = (patch: Partial<Approval> = {}): Approval => ({
  ...base, ...ravi, id: 'e2 2026-12-20', kind: 'DAY', date: '2026-12-20', since: at('18:00', '2026-12-20'), day: day({ date: '2026-12-20', ...empty, state: 'TO_BE_MARKED', way: 'HR_MARKS', waitingForHr: true }), ...patch,
});
export const newPhone = (patch: Partial<Approval> = {}): Approval => ({
  ...base, id: 'ph1', kind: 'NEW_PHONE', date: null, since: at('08:50'), phone: { id: 'ph1', name: 'Vivo Y18', firstSeenAt: at('08:50'), old: { name: 'Redmi 9' } }, ...patch,
});
export const notice = (patch: Partial<Approval> = {}): Approval => ({ ...base, ...ravi, id: 'e2', kind: 'NOTICE', date: null, since: at('09:00', '2026-12-22'), ...patch });
export const askedLeave = (patch: Partial<NonNullable<Approval['leave']>> = {}): NonNullable<Approval['leave']> => ({
  type: { id: 'casual', name: 'Casual leave', shortName: 'Casual' }, from: '2026-12-28', to: '2026-12-30', part: 'WHOLE', days: 3, unpaidDays: 1, reason: 'Family visit', balance: { now: 2, after: 0 }, noticeUntil: null, ...patch,
});
export const leave = (patch: Partial<Approval> = {}): Approval => ({
  ...base, id: 'l1', kind: 'LEAVE', date: '2026-12-28', since: at('10:00', '2026-12-22'), leave: askedLeave(), waitingFor: { as: 'HR', name: 'Meena', designation: null }, ...patch,
});
export const decided = (patch: Partial<Decided> = {}): Decided => ({
  ...asha, id: 'r1', kind: 'CORRECTION', date: '2026-12-21', decision: 'APPROVED', at: at('10:00', '2026-12-22'), by: 'Meena', comment: null, request: askedFor(), leave: null, punch: null, times: null, result: null, phoneName: null, ...patch,
});
/** Of Saturday, 16 January 2027. */
export const extraLine = (patch: Partial<Approval> = {}, extra = extraTime()): Approval => ({
  ...base, id: `e1:${extra.date}:${extra.part}`, kind: 'EXTRA_TIME', date: extra.date, since: at('18:00', extra.date), day: day({ date: extra.date, workedMinutes: 600 }), extra, holidayWork: null, ...patch,
});
export const holidayLine = (patch: Partial<Approval> = {}, work = holidayWork()): Approval => ({
  ...base, id: `e1:${work.date}:HOLIDAY`, kind: 'HOLIDAY_WORK', date: work.date, since: at('18:00', work.date), day: day({ date: work.date, holiday: work.holiday, workedMinutes: work.workedMinutes }), extra: null, holidayWork: work, ...patch,
});
