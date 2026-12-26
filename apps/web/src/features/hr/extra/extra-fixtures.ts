import type { DayExtra, ExtraResult, ExtraResults, ExtraTime, HolidayWork } from '@/hooks/use-hr-extra';
import { at } from '../attendance/attendance-fixtures';

/** Made-up extra time for the tests. 16 January 2027 is a Saturday, and 14 January a holiday. */
export const extraTime = (patch: Partial<ExtraTime> = {}): ExtraTime => ({ date: '2027-01-16', part: 'DAY', found: 120, confirmed: null, waits: true, weekMinutes: 3_120, warnings: [], ...patch });
export const holidayWork = (patch: Partial<HolidayWork> = {}): HolidayWork => ({
  date: '2027-01-14', holiday: 'Pongal', workedMinutes: 600, counts: true, choice: null, problem: null, waits: true, otherDays: ['2027-01-13', '2027-01-15'], ...patch,
});
/** Friday off in place of the holiday. */
export const dayOff = (patch: Partial<HolidayWork> = {}): HolidayWork =>
  holidayWork({ choice: { id: 'h1', choice: 'OTHER_DAY', otherDay: '2027-01-15', madeBy: 'PERSON', by: 'Meena', at: at('10:00', '2027-01-17') }, waits: false, otherDays: [], ...patch });
export const dayExtra = (patch: Partial<DayExtra> = {}): DayExtra => ({
  canDecide: true, exempt: false, week: { from: '2027-01-10', to: '2027-01-16', workedMinutes: 3_120 }, times: [], holidayWork: null, ...patch,
});
export const extraResult = (patch: Partial<ExtraResult> = {}): ExtraResult => ({ employeeId: 'e1', name: 'Asha Rao', date: '2027-01-16', part: 'DAY', ok: true, problem: null, before: null, after: null, ...patch });
export const extraResults = (...lines: ExtraResult[]): ExtraResults => ({ done: lines.filter(({ ok }) => ok).length, results: lines });
