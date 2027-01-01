import type { Decided, HrApproval } from '@/lib/hr/approval-line';
import type { AskedCorrection, ExtraTime, HolidayWork } from '@/lib/hr/attendance-types';
import { asha, at, closed, day, empty, punch, ravi } from '@/lib/hr/attendance-fixtures';
import type { LeaveDetail } from '@/lib/hr/leave-types';
import type { PermissionDetail } from '@/lib/hr/permission-types';

/** Made-up lines for the tests. It is 23 December 2026 in the company. */
export const askedFor = (patch: Partial<AskedCorrection> = {}): AskedCorrection => ({
  id: 'r1', asked: { checkIn: null, checkOut: at('19:05', '2026-12-21') }, recorded: { checkIn: at('08:58', '2026-12-21'), checkOut: null, closedAt: at('18:00', '2026-12-21') },
  reason: 'My phone was empty', askedAt: at('09:10', '2026-12-22'), ...patch,
});
const base = {
  ...asha, date: '2026-12-21', onlyOwner: false, alone: null, forgotten: 0, day: null, punchId: null, request: null, leave: null, permission: null, waitingFor: null, phone: null, extra: null, holidayWork: null,
} satisfies Partial<HrApproval>;

export const correction = (patch: Partial<HrApproval> = {}): HrApproval => ({
  ...base, id: 'r1', kind: 'CORRECTION', since: at('09:10', '2026-12-22'), request: askedFor(), day: closed({ date: '2026-12-21', checkIn: at('08:58', '2026-12-21'), closedAt: at('18:00', '2026-12-21') }), ...patch,
});
export const checkIn = (patch: Partial<HrApproval> = {}, one = punch({ id: 'p7', state: 'TO_CHECK', marks: ['OUTSIDE'], place: 'OUTSIDE', distance: 1204, time: at('09:22') })): HrApproval => ({
  ...base, id: 'p7', kind: 'CHECK_IN', date: '2026-12-23', since: at('09:22'), day: day({ punches: [one], waitingForHr: true }), punchId: 'p7', ...patch,
});
export const checkOut = (patch: Partial<HrApproval> = {}): HrApproval => ({
  ...base, ...ravi, id: 'e2:2026-12-22', kind: 'CHECK_OUT', date: '2026-12-22', since: at('22:00', '2026-12-22'), forgotten: 2, day: closed({ date: '2026-12-22', checkIn: at('08:58', '2026-12-22'), closedAt: at('18:00', '2026-12-22') }), ...patch,
});
export const openDay = (patch: Partial<HrApproval> = {}): HrApproval => ({
  ...base, ...ravi, id: 'e2:2026-12-20', kind: 'DAY', date: '2026-12-20', since: at('18:00', '2026-12-20'), day: day({ date: '2026-12-20', ...empty, state: 'TO_BE_MARKED', way: 'HR_MARKS', waitingForHr: true }), ...patch,
});
export const newPhone = (patch: Partial<HrApproval> = {}): HrApproval => ({
  ...base, id: 'ph1', kind: 'NEW_PHONE', date: null, since: at('08:50'), phone: { id: 'ph1', name: 'Vivo Y18', firstSeenAt: at('08:50'), old: { name: 'Redmi 9' } }, ...patch,
});
export const notice = (patch: Partial<HrApproval> = {}): HrApproval => ({ ...base, ...ravi, id: 'e2', kind: 'NOTICE', date: null, since: at('09:00', '2026-12-22'), ...patch });
export const askedLeave = (patch: Partial<NonNullable<HrApproval['leave']>> = {}): NonNullable<HrApproval['leave']> => ({
  type: { id: 'casual', name: 'Casual leave', shortName: 'Casual' }, from: '2026-12-28', to: '2026-12-30', part: 'WHOLE', days: 3, unpaidDays: 1, reason: 'Family visit', balance: { now: 2, after: 0 }, noticeUntil: null, ...patch,
});
export const leave = (patch: Partial<HrApproval> = {}): HrApproval => ({
  ...base, id: 'l1', kind: 'LEAVE', date: '2026-12-28', since: at('10:00', '2026-12-22'), leave: askedLeave(), waitingFor: { as: 'HR', name: 'Meena', designation: null }, ...patch,
});
export const permission = (patch: Partial<HrApproval> = {}): HrApproval => ({
  ...base, id: 'm1', kind: 'PERMISSION', date: '2026-12-24', since: at('10:00', '2026-12-22'),
  permission: { date: '2026-12-24', from: '16:00', to: '18:30', minutes: 150, unpaidMinutes: 30, reason: 'Bank', used: 1, perMonth: 2, noticeUntil: null }, ...patch,
});

export const decided = (patch: Partial<Decided> = {}): Decided => ({
  ...asha, id: 'r1', kind: 'CORRECTION', date: '2026-12-21', decision: 'APPROVED', at: at('10:00', '2026-12-22'), by: 'Meena', comment: null, request: askedFor(), leave: null, permission: null,
  punch: null, times: null, result: null, phoneName: null, extra: null, holidayWork: null, ...patch,
});

/** 16 January 2027 is a Saturday, and 14 January a holiday. */
export const extraTime = (patch: Partial<ExtraTime> = {}): ExtraTime => ({ date: '2027-01-16', part: 'DAY', found: 120, confirmed: null, waits: true, weekMinutes: 3_120, warnings: [], ...patch });
export const holidayWork = (patch: Partial<HolidayWork> = {}): HolidayWork => ({
  date: '2027-01-14', holiday: 'Pongal', workedMinutes: 600, counts: true, choice: null, problem: null, waits: true, otherDays: ['2027-01-13', '2027-01-15'], ...patch,
});
/** Friday off in place of the holiday. */
export const dayOff = (patch: Partial<HolidayWork> = {}): HolidayWork =>
  holidayWork({ choice: { id: 'h1', choice: 'OTHER_DAY', otherDay: '2027-01-15', madeBy: 'PERSON', by: 'Meena', at: at('10:00', '2027-01-17') }, waits: false, otherDays: [], ...patch });
export const extraLine = (patch: Partial<HrApproval> = {}, extra = extraTime()): HrApproval => ({
  ...base, id: `e1:${extra.date}:${extra.part}`, kind: 'EXTRA_TIME', date: extra.date, since: at('18:00', extra.date), day: day({ date: extra.date, workedMinutes: 600 }), extra, ...patch,
});
export const holidayLine = (patch: Partial<HrApproval> = {}, work = holidayWork()): HrApproval => ({
  ...base, id: `e1:${work.date}:HOLIDAY`, kind: 'HOLIDAY_WORK', date: work.date, since: at('18:00', work.date), day: day({ date: work.date, holiday: work.holiday, workedMinutes: work.workedMinutes }), holidayWork: work, ...patch,
});

/** The request behind `leave()`, read by itself. */
export const leaveDetail = (patch: Partial<LeaveDetail> = {}): LeaveDetail => ({
  ...asha, id: 'l1', type: { id: 'casual', name: 'Casual leave', shortName: 'Casual' }, from: '2026-12-28', to: '2026-12-30', part: 'WHOLE', days: 3, unpaidDays: 1, status: 'WAITING', reason: 'Family visit',
  waitingFor: { as: 'HR', name: 'Meena', designation: null }, count: { days: 3, unpaidDays: 1, balance: { now: 2, after: 0 }, nextYear: null, notCounted: [] }, noticeUntil: null, away: [], past: [],
  version: 1, canChange: false, onlyOwner: false, firstOpenDay: '2026-11-01', halves: [], takenOut: [], notCounted: [], left: null, steps: [], ...patch,
});

/** The same of `permission()`. */
export const permissionDetail = (patch: Partial<PermissionDetail> = {}): PermissionDetail => ({
  id: 'm1', person: asha, date: '2026-12-24', from: '16:00', to: '18:30', status: 'WAITING', waitingFor: { as: 'HR', name: 'Meena', designation: null }, reason: 'Bank', version: 1, canChange: false, onlyOwner: false, firstOpenDay: '2026-11-01',
  count: { minutes: 150, used: 1, usedAfter: 2, perMonth: 2, longestMinutes: 120, over: { why: 'TOO_LONG', minutes: 30 } },
  steps: [{ kind: 'SENT', at: at('10:00', '2026-12-22'), by: null, as: null, inPlaceOf: null, comment: null, days: null, before: null }], ...patch,
});
