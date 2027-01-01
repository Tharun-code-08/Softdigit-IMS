import { monthName } from '@/lib/hr/dates';

/** The names of the settings of HR and of what can be chosen, from the website's features/hr/settings/settings-text. */
export type HrSettingKey =
  | 'NEW_PHONE' | 'HR_CONTACT' | 'FORGOTTEN_CHECK_OUT' | 'CORRECTION_DAYS' | 'FACE_CHECK'
  | 'LEAVE_YEAR_START' | 'LEAVE_FROM' | 'NOT_ENOUGH_LEAVE' | 'DECIDES_LEAVE' | 'DECIDES_CORRECTION' | 'DECIDES_PERMISSION' | 'PERMISSION_LIMITS' | 'UNANSWERED'
  | 'CLOSE_FROM' | 'DAYS_FROM' | 'ONE_DAY_PAY' | 'CUT_LATE' | 'PAY_DAY' | 'PAYROLL_APPROVAL';

export const SETTINGS: Record<HrSettingKey, { title: string }> = {
  NEW_PHONE: { title: 'New phone' },
  HR_CONTACT: { title: 'HR contact person' },
  FORGOTTEN_CHECK_OUT: { title: 'Forgotten check-out' },
  CORRECTION_DAYS: { title: 'Days to ask for a correction' },
  FACE_CHECK: { title: 'Face check' },
  LEAVE_YEAR_START: { title: 'Start of the leave year' },
  LEAVE_FROM: { title: 'First day of leave' },
  NOT_ENOUGH_LEAVE: { title: 'When leave is not enough' },
  DECIDES_LEAVE: { title: 'Who decides about leave' },
  DECIDES_CORRECTION: { title: 'Who decides about corrections' },
  DECIDES_PERMISSION: { title: 'Who decides about permission' },
  PERMISSION_LIMITS: { title: 'Limits of permission' },
  UNANSWERED: { title: 'When nobody answers' },
  PAY_DAY: { title: 'Pay day' },
  CLOSE_FROM: { title: 'First month that is closed' },
  DAYS_FROM: { title: 'Days of the month' },
  ONE_DAY_PAY: { title: 'Pay of one day' },
  CUT_LATE: { title: 'Late and early minutes' },
  PAYROLL_APPROVAL: { title: 'Who approves payroll' },
};

type Choice = { value: string; title: string };
export const NEW_PHONE_CHOICES: Choice[] = [{ value: 'FLAG', title: 'HR checks it first' }, { value: 'ACCEPT', title: 'Accept it at once' }];
export const FORGOTTEN_CHOICES: Choice[] = [{ value: 'CLOSE', title: 'Close the day' }, { value: 'LEAVE_OPEN', title: 'Leave the day open' }];
export const FACE_CHOICES: Choice[] = [{ value: 'OFF', title: 'No face check' }, { value: 'MARK', title: 'Only mark' }, { value: 'HOLD', title: 'Hold back' }];
export const NOT_ENOUGH_CHOICES: Choice[] = [{ value: 'UNPAID', title: 'The missing days are unpaid' }, { value: 'REFUSE', title: 'The leave is refused' }];
export const DECIDES_CHOICES: Choice[] = [{ value: 'MANAGER', title: 'The manager' }, { value: 'HR_ONLY', title: 'Only HR' }, { value: 'MANAGER_THEN_HR', title: 'The manager, and then HR' }];
export const DAYS_CHOICES: Choice[] = [{ value: 'TYPED', title: 'HR types them' }, { value: 'ATTENDANCE', title: 'From attendance' }];
export const ONE_DAY_CHOICES: Choice[] = [{ value: 'MONTH_DAYS', title: 'Divide by all days of the month' }, { value: 'WORKING_DAYS', title: 'Divide by the days without weekly days off' }];

export const LEAVE_YEAR_STARTS = Array.from({ length: 12 }, (_, at) => ({ value: String(at + 1), label: `1 ${monthName(at + 1)}` }));
