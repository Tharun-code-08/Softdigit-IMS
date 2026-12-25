import type { HrContact, HrSettingKey, HrSettingLine } from '@/hooks/use-hr-settings';
import type { Choice } from '../ui/fields';
import { formatDate } from '../data/dates';

export type NewPhone = 'FLAG' | 'ACCEPT';
export type ForgottenCheckOut = 'CLOSE' | 'LEAVE_OPEN';

export const SETTINGS: Record<HrSettingKey, { title: string; about: string; button: string }> = {
  NEW_PHONE: { title: 'New phone', about: 'What happens when somebody signs in to the phone app on another phone.', button: 'Change what happens' },
  HR_CONTACT: { title: 'HR contact person', about: 'Gets the notices for HR, and is named in the phone app.', button: 'Change the person' },
  FORGOTTEN_CHECK_OUT: { title: 'Forgotten check-out', about: 'What happens to a day with a shift when the check-out is still missing 4 hours after the end.', button: 'Change how the day ends' },
  CORRECTION_DAYS: { title: 'Days to ask for a correction', about: 'How many days back somebody can ask HR for a correction in the phone app. Days before last month cannot be asked about.', button: 'Change the number of days' },
  DAYS_FROM: { title: 'Days of the month', about: 'Where the new payroll gets the unpaid days and hours of each person from.', button: 'Choose where they come from' },
};

export const NEW_PHONE_CHOICES: Choice<NewPhone>[] = [
  { value: 'FLAG', title: 'HR checks it first', body: 'The new phone waits, and its check-ins have a mark until HR approves it.' },
  { value: 'ACCEPT', title: 'Accept it at once', body: 'The new phone is approved, and the old one is signed out. Some still wait for HR, such as logins that see salaries and phones that were signed out before.' },
];
export const FORGOTTEN_CHOICES: Choice<ForgottenCheckOut>[] = [
  { value: 'CLOSE', title: 'Close the day', body: 'It ends with the shift and gets a mark, and HR confirms the time.' },
  { value: 'LEAVE_OPEN', title: 'Leave the day open', body: 'The day is not complete, and counts neither as present nor as absent, until HR enters the time.' },
];
/** Where the days come from, in the change history. */
export const DAYS_FROM_TYPED = 'HR types them';
/** What accepting means, before somebody chooses it. */
export const ACCEPT_WARNING = 'Whoever gets into the login on another phone signs the old phone out, and nobody checks it.';

/** A select has no empty value, so this one stands for "nobody named". */
export const THE_OWNER = 'owner';
export const contactOptions = (contacts: HrContact[]) => [
  { value: THE_OWNER, label: 'Nobody named: the Owner' },
  ...contacts.map(({ userId, name, role }) => ({ value: userId, label: `${name}, ${role === 'OWNER' ? 'Owner' : 'works for HR'}` })),
];

/** Since when a value holds, and who set it. */
export const sinceText = ({ from, by }: HrSettingLine) => (from ? `Since ${formatDate(from)}, set by ${by}` : 'Nobody has changed this yet.');
