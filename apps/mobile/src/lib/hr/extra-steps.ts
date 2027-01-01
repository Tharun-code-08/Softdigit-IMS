import type { HrApproval } from '@/lib/hr/approval-line';
import { lineName } from '@/lib/hr/approval-text';
import type { DayRef, ExtraTime, HolidayWork } from '@/lib/hr/attendance-types';
import { formatDay } from '@/lib/hr/dates';

/** What HR can do about extra time and work on a holiday, in Approvals and on the day. The website's extra/ExtraWindow. */
export type HolidayStep = 'DOUBLE_PAY' | 'OTHER_DAY' | 'TAKE_BACK' | 'KEEP_DAY_OFF';
export type ExtraStep = 'CONFIRM' | HolidayStep;

/** `about` names the person and the day. */
export type ExtraLine = DayRef & { about: string; extra: ExtraTime };
export type HolidayLine = DayRef & { about: string; work: HolidayWork };
/** What was pressed, and about what. */
export type ExtraAsk = { step: 'CONFIRM'; line: ExtraLine } | { step: HolidayStep; line: HolidayLine };

/** What can be done about work on a holiday as it stands. Nothing for a day without a choice that is over for good. */
export function holidaySteps({ choice, problem, waits, otherDays }: HolidayWork): { step: HolidayStep; label: string }[] {
  if (choice) return [{ step: 'TAKE_BACK', label: 'Take back' }, ...(problem === 'NO_WORK' ? [{ step: 'KEEP_DAY_OFF' as const, label: 'Keep the free day' }] : [])];
  if (!waits) return [];
  return [{ step: 'DOUBLE_PAY', label: 'Double pay' }, ...(otherDays.length > 0 ? [{ step: 'OTHER_DAY' as const, label: 'Other day off' }] : [])];
}

/** Of a line in Approvals. Null when the line is about something else. */
export function extraAskOf(line: HrApproval, step: ExtraStep): ExtraAsk | null {
  const { employeeId, name, extra, holidayWork } = line;
  if (step === 'CONFIRM') return extra && { step, line: { employeeId, date: extra.date, about: `${name}, ${formatDay(extra.date)}`, extra } };
  return holidayWork && { step, line: { employeeId, date: holidayWork.date, about: lineName(line), work: holidayWork } };
}
