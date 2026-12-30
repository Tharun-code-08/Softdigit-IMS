import type { HrContact, HrSettingKey, HrSettingLine, UnansweredDays } from '@/hooks/use-hr-settings';
import type { Choice } from '../ui/fields';
import { addMonths, formatDate, formatMonth, monthName } from '../data/dates';

export type NewPhone = 'FLAG' | 'ACCEPT';
export type ForgottenCheckOut = 'CLOSE' | 'LEAVE_OPEN';
export type FaceCheck = 'OFF' | 'MARK' | 'HOLD';
export type PayApproval = 'OWNER' | 'HR' | 'OWNER_ALL';
export type NotEnoughLeave = 'UNPAID' | 'REFUSE';
export type WhoDecides = 'MANAGER' | 'HR_ONLY' | 'MANAGER_THEN_HR';

/** `group`: the page of the settings on which it stands. */
export const SETTINGS: Record<HrSettingKey, { group: 'COMPANY' | 'LEAVE' | 'PAYROLL'; title: string; about: string; button: string }> = {
  NEW_PHONE: { group: 'COMPANY', title: 'New phone', about: 'What happens when somebody signs in to the phone app on another phone.', button: 'Change what happens' },
  HR_CONTACT: { group: 'COMPANY', title: 'HR contact person', about: 'Gets the notices for HR, and is named in the phone app.', button: 'Change the person' },
  FORGOTTEN_CHECK_OUT: { group: 'COMPANY', title: 'Forgotten check-out', about: 'What happens to a day with a shift when the check-out is still missing 4 hours after the end.', button: 'Change how the day ends' },
  CORRECTION_DAYS: { group: 'COMPANY', title: 'Days to ask for a correction', about: 'How many days back somebody can ask HR for a correction in the phone app. Days before last month cannot be asked about.', button: 'Change the number of days' },
  FACE_CHECK: { group: 'COMPANY', title: 'Face check', about: 'Whether the photo of a check-in is compared with the registered picture of the person. Whoever does not want this can say no: then HR marks their days.', button: 'Change the face check' },
  LEAVE_YEAR_START: { group: 'LEAVE', title: 'Start of the leave year', about: 'The days of a year are given for twelve months from this day on.', button: 'Choose the month' },
  LEAVE_FROM: { group: 'LEAVE', title: 'First day of leave', about: 'From this day on leave is kept here. What people have left from before goes into the opening balance.', button: 'Choose the first day' },
  NOT_ENOUGH_LEAVE: { group: 'LEAVE', title: 'When leave is not enough', about: 'What happens when somebody takes more days than they have left.', button: 'Change what happens' },
  DECIDES_LEAVE: { group: 'LEAVE', title: 'Who decides about leave', about: 'Who gets a request for leave. HR and the Owner can decide every request at any time.', button: 'Change who decides' },
  DECIDES_CORRECTION: { group: 'LEAVE', title: 'Who decides about corrections', about: 'Who gets it when somebody asks for a correction of their check-in or check-out in the phone app.', button: 'Change who decides' },
  DECIDES_PERMISSION: { group: 'LEAVE', title: 'Who decides about permission', about: 'Who gets it when somebody asks for time off inside a shift. HR and the Owner can decide every request at any time.', button: 'Change who decides' },
  PERMISSION_LIMITS: { group: 'LEAVE', title: 'Limits of permission', about: 'How long one permission can be paid, and how many a month. Time above that is unpaid, or half a day of leave.', button: 'Change the limits' },
  UNANSWERED: { group: 'LEAVE', title: 'When nobody answers', about: 'What happens to a request that waits. Nothing is approved or rejected by itself.', button: 'Change the days' },
  PAY_DAY: { group: 'PAYROLL', title: 'Pay day', about: 'The day of the month after on which salaries are due. A Sunday or a holiday of the default shop: the working day before.', button: 'Change the day' },
  CLOSE_FROM: { group: 'COMPANY', title: 'First month that is closed', about: 'From this month on HR closes each month before pay. The days before it stay as they are.', button: 'Choose the month' },
  DAYS_FROM: { group: 'PAYROLL', title: 'Days of the month', about: 'Where the new payroll gets the unpaid days and hours of each person from.', button: 'Choose where they come from' },
  ONE_DAY_PAY: { group: 'PAYROLL', title: 'Pay of one day', about: 'What an unpaid day costs somebody who is paid per month. Used only when the days come from attendance.', button: 'Change how it is worked out' },
  CUT_LATE: { group: 'PAYROLL', title: 'Late and early minutes', about: 'Whether somebody is paid for minutes in which they came late or left early. Used only when the days come from attendance.', button: 'Change whether they are paid' },
  PAYROLL_APPROVAL: { group: 'PAYROLL', title: 'Who approves payroll', about: 'Who says yes to a payroll run, and what happens when somebody other than the Owner changes the pay, the bank account or the UPI ID of a person.', button: 'Choose who approves' },
};

export const NEW_PHONE_CHOICES: Choice<NewPhone>[] = [
  { value: 'FLAG', title: 'HR checks it first', body: 'The new phone waits, and its check-ins have a mark until HR approves it.' },
  { value: 'ACCEPT', title: 'Accept it at once', body: 'The new phone is approved, and the old one is signed out. Some still wait for HR, such as logins that see salaries and phones that were signed out before.' },
];
export const FORGOTTEN_CHOICES: Choice<ForgottenCheckOut>[] = [
  { value: 'CLOSE', title: 'Close the day', body: 'It ends with the shift and gets a mark, and HR confirms the time.' },
  { value: 'LEAVE_OPEN', title: 'Leave the day open', body: 'The day is not complete, and counts neither as present nor as absent, until HR enters the time.' },
];
export const FACE_CHOICES: Choice<FaceCheck>[] = [
  { value: 'OFF', title: 'No face check', body: 'Nothing is compared, and the app asks nobody for a picture.' },
  { value: 'MARK', title: 'Only mark', body: 'When the face does not match, or none is registered, HR sees a mark. The check-in counts.' },
  { value: 'HOLD', title: 'Hold back', body: 'When the face does not match, or none is registered, the check-in does not count until HR accepts it.' },
];
/** Only the Owner chooses. */
export const APPROVAL_CHOICES: Choice<PayApproval>[] = [
  { value: 'OWNER', title: 'The Owner', body: 'Changes of pay and accounts count at once, and I am told.' },
  { value: 'HR', title: 'The Owner or HR', body: 'Changes count at once, and I am told. A run with the pay of somebody in HR is always yours.' },
  { value: 'OWNER_ALL', title: 'The Owner, and changes wait until I say yes', body: 'Until then the old amount or account counts. What you change yourself counts at once.' },
];

export const NOT_ENOUGH_CHOICES: Choice<NotEnoughLeave>[] = [
  { value: 'UNPAID', title: 'The missing days are unpaid', body: 'The leave is recorded. What the balance does not cover is not paid.' },
  { value: 'REFUSE', title: 'The leave is refused', body: 'HR chooses fewer days, or leave without pay.' },
];
export const DECIDES_CHOICES: Choice<WhoDecides>[] = [
  { value: 'MANAGER', title: 'The manager', body: 'The person they report to. If that person cannot, the manager above gets it, and then HR.' },
  { value: 'HR_ONLY', title: 'Only HR', body: 'Managers are not asked.' },
  { value: 'MANAGER_THEN_HR', title: 'The manager, and then HR', body: 'Both have to say yes. A no of the manager is enough.' },
];
export const MOST_PERMISSION = { longest: [15, 240], perMonth: [1, 31] } as const;
export const MOST_UNANSWERED = 30;
export const UNANSWERED_FIELDS: { key: keyof UnansweredDays; label: string }[] = [
  { key: 'remind', label: 'Reminder after so many days' }, { key: 'toHr', label: 'HR gets it from the manager after so many days' }, { key: 'tellOwner', label: 'The Owner is told after so many days' },
];
/** Where the days come from, in the change history. */
export const DAYS_FROM_TYPED = 'HR types them';
export type DaysFrom = 'TYPED' | 'ATTENDANCE';
export const DAYS_CHOICES: Choice<DaysFrom>[] = [
  { value: 'TYPED', title: DAYS_FROM_TYPED, body: 'What stands in Attendance changes no pay by itself.' },
  { value: 'ATTENDANCE', title: 'From attendance', body: 'Each month has to be closed under Month close first. Nobody types days or hours any more.' },
];
export type OneDayPay = 'MONTH_DAYS' | 'WORKING_DAYS';
export const ONE_DAY_CHOICES: Choice<OneDayPay>[] = [
  { value: 'MONTH_DAYS', title: 'Divide by all days of the month', body: '₹18,000 in a month of 30 days: a day is ₹600.' },
  { value: 'WORKING_DAYS', title: 'Divide by the days without weekly days off', body: '₹18,000 in a month with 25 such days: a day is ₹720.' },
];
/** A yes or no, as the choices have it. */
export type YesNo = 'true' | 'false';
export const LATE_CHOICES: Choice<YesNo>[] = [
  { value: 'false', title: 'They are paid', body: 'Late and early minutes are only shown in Attendance.' },
  { value: 'true', title: 'They are not paid', body: 'The minutes are taken off the pay of the day.' },
];
/** What accepting means, before somebody chooses it. */
export const ACCEPT_WARNING = 'Whoever gets into the login on another phone signs the old phone out, and nobody checks it.';

/** A select has no empty value, so this one stands for "nobody named". */
export const THE_OWNER = 'owner';
export const contactOptions = (contacts: HrContact[]) => [
  { value: THE_OWNER, label: 'Nobody named: the Owner' },
  ...contacts.map(({ userId, name, role }) => ({ value: userId, label: `${name}, ${role === 'OWNER' ? 'Owner' : 'works for HR'}` })),
];

export const LEAVE_YEAR_STARTS = Array.from({ length: 12 }, (_, at) => ({ value: String(at + 1), label: `1 ${monthName(at + 1)}` }));
/** The same months, by their name. */
export const closeFirstMonths = (today: string) => leaveFirstDays(today).map(({ value }) => ({ value, label: formatMonth(value.slice(0, 7)) }));
/** The first of each month from last month to one year ahead: who starts with 1 January can still say so on 2 January. */
export const leaveFirstDays = (today: string) => Array.from({ length: 14 }, (_, at) => `${addMonths(today.slice(0, 7), at - 1)}-01`).map((day) => ({ value: day, label: formatDate(day) }));

/** Since when a value holds, and who set it. */
export const sinceText = ({ from, by }: HrSettingLine) => (from ? `Since ${formatDate(from)}, set by ${by}` : 'Nobody has changed this yet.');
