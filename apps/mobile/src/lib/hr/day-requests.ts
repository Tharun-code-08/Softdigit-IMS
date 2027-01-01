import type { HrRequest } from '@/lib/hr/answer-request';
import type { Change, DayRef, ExtraTime, MadeBy } from '@/lib/hr/attendance-types';
import type { LeavePeriod, RecordAs } from '@/lib/hr/leave-types';

/** What is sent to change a day, its leave, its extra time or work on a holiday. */
const id = encodeURIComponent;

/** `seen`: that of the preview. When the day is another one by then, nothing is saved. */
export const correctRequest = ({ employeeId, date }: DayRef, change: Change, saving?: { seen?: string; reason: string }): HrRequest => ({
  path: '/attendance/corrections',
  ...(saving
    ? { body: { days: [{ employeeId, date, seen: saving.seen }], change, reason: saving.reason, preview: false } }
    : { body: { days: [{ employeeId, date }], change, preview: true }, preview: true as const }),
});
export const undoRequest = (correctionId: string): HrRequest => ({ method: 'DELETE', path: `/attendance/corrections/${id(correctionId)}`, isOne: true });
/** The same correction once more, for the day as it is now. */
export const keepCorrectionRequest = (correctionId: string, seen: string): HrRequest => ({ path: `/attendance/corrections/${id(correctionId)}/keep`, body: { seen }, isOne: true });
/** Leaves a day as it is: nobody worked on a holiday although there was a shift, or somebody worked on leave. */
export const keepDayRequest = ({ employeeId, date }: DayRef, seen: string, reason: string): HrRequest => ({ path: `/attendance/people/${id(employeeId)}/${id(date)}/keep`, body: { seen, reason }, isOne: true });
/** Leaves the day of a closed month as it was closed. */
export const keepClosedDayRequest = ({ employeeId, date }: DayRef, reason: string): HrRequest => ({ path: '/hr-months/days/keep', body: { employeeId, date, reason }, isOne: true });

/** `version`: of the leave as it was read just before. */
export const takeLeaveBackRequest = (requestId: string, { version, date, reason }: { version: number; date: string; reason: string }): HrRequest => ({
  path: `/hr-leave/requests/${id(requestId)}/take-out`, body: { version, dates: [date], reason }, isOne: true,
});

export type LeaveEntry = LeavePeriod & { employeeIds: string[]; typeId: string; as: RecordAs };
/** `key`: made once for each entry, so that sending it twice records it once. */
export const recordLeaveRequest = (entry: LeaveEntry, saving?: { key: string; reason: string }): HrRequest => ({
  path: '/hr-leave/requests',
  ...(saving ? { body: { ...entry, ...saving, preview: false } } : { body: { ...entry, preview: true }, preview: true as const }),
});

export type ExtraToConfirm = { employeeId: string; extra: ExtraTime; minutes: number; reason?: string };
/** `found` is what was on screen. What somebody has confirmed meanwhile is refused, unless it was confirmed on screen too. */
export const confirmExtraRequest = (lines: readonly ExtraToConfirm[]): HrRequest => ({
  path: '/hr-extra/confirm',
  body: {
    items: lines.map(({ employeeId, extra: { date, part, found }, minutes, reason }) => ({ employeeId, date, part, found, minutes, reason })),
    undecided: lines.every(({ extra }) => !extra.confirmed),
  },
});
export const holidayWorkRequest = (day: DayRef, choice: { choice: 'DOUBLE_PAY' | 'OTHER_DAY'; madeBy: MadeBy; otherDay?: string }): HrRequest => ({ path: '/hr-extra/holiday-work', body: { items: [{ employeeId: day.employeeId, date: day.date, ...choice }] } });
/** `keepDayOff`: the other day stays as it is in the roster. */
export const takeBackChoiceRequest = (choiceId: string, keepDayOff: boolean): HrRequest => ({
  method: 'DELETE', path: `/hr-extra/holiday-work/${id(choiceId)}`, params: keepDayOff ? { keepDayOff: true } : undefined, isOne: true,
});
