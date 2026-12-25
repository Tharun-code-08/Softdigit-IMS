import type { HrContact, HrSettingKey, HrSettingLine } from '@/hooks/use-hr-settings';
import type { Choice } from '../ui/fields';
import { formatDate } from '../data/dates';

export type NewPhone = 'FLAG' | 'ACCEPT';

export const SETTINGS: Record<HrSettingKey, { title: string; about: string; button: string }> = {
  NEW_PHONE: { title: 'New phone', about: 'What happens when somebody signs in to the phone app on another phone.', button: 'Change what happens' },
  HR_CONTACT: { title: 'HR contact person', about: 'Gets the notices for HR, and is named in the phone app.', button: 'Change the person' },
  DAYS_FROM: { title: 'Days of the month', about: 'Where the new payroll gets the unpaid days and hours of each person from.', button: 'Choose where they come from' },
};

export const NEW_PHONE_CHOICES: Choice<NewPhone>[] = [
  { value: 'FLAG', title: 'HR checks it first', body: 'The new phone waits, and its check-ins have a mark until HR approves it.' },
  { value: 'ACCEPT', title: 'Accept it at once', body: 'The new phone is approved, and the old one is signed out. Some still wait for HR, such as logins that see salaries and phones that were signed out before.' },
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
