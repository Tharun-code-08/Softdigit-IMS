import { hrRouteFor } from '@/lib/hr/hr-links';
import type { SettingForm } from '@/lib/hr/setting-forms';
import { FACE_CHOICES, FORGOTTEN_CHOICES, NEW_PHONE_CHOICES, type HrSettingKey } from '@/lib/hr/settings-text';
import type { HrSettingLine } from '@/lib/hr/settings-types';

/** The rules of HR for the whole company: lines for the tables of lib/hr/setting-forms, and the contact person. The website's features/hr/settings/CompanyPage. */

/** Those of the page "Company settings", in the order of the server. */
export const COMPANY_SETTING_KEYS: readonly HrSettingKey[] = ['NEW_PHONE', 'HR_CONTACT', 'FORGOTTEN_CHECK_OUT', 'CORRECTION_DAYS', 'FACE_CHECK', 'CLOSE_FROM'];

export const COMPANY_ABOUT = {
  NEW_PHONE: { about: 'What happens when somebody signs in to the phone app on another phone.', button: 'Change what happens' },
  HR_CONTACT: { about: 'Gets the notices for HR, and is named in the phone app.', button: 'Change the person' },
  FORGOTTEN_CHECK_OUT: { about: 'What happens to a day with a shift when the check-out is still missing 4 hours after the end.', button: 'Change how the day ends' },
  CORRECTION_DAYS: { about: 'How many days back somebody can ask HR for a correction in the phone app. Days before last month cannot be asked about.', button: 'Change the number of days' },
  FACE_CHECK: { about: 'Whether the photo of a check-in is compared with the registered picture of the person. Whoever does not want this can say no: then HR marks their days.', button: 'Change the face check' },
} as const satisfies Partial<Record<HrSettingKey, { about: string; button: string }>>;

/** The short names of lib/hr/settings-text with what each means. */
export const withBodies = (choices: readonly { value: string; title: string }[], bodies: Record<string, string>) => choices.map(({ value, title }) => ({ value, title, body: bodies[value] ?? '' }));
/** What accepting means, before somebody chooses it. */
const ACCEPT_WARNING = 'Whoever gets into the login on another phone signs the old phone out, and nobody checks it.';
const MOST_DAYS = 31;
/** 0: no whole number. */
const days = (typed: string | undefined) => (/^\d{1,2}$/.test((typed ?? '').trim()) ? Number(typed) : 0);

export const COMPANY_FORMS: Partial<Record<HrSettingKey, SettingForm>> = {
  NEW_PHONE: {
    kind: 'CHOICES', label: 'When somebody signs in on another phone', fromHint: 'Today, or a later day. Phones that wait by then go on waiting.', startsWith: 'OTHER',
    choices: withBodies(NEW_PHONE_CHOICES, {
      FLAG: 'The new phone waits, and its check-ins have a mark until HR approves it.',
      ACCEPT: `The new phone is approved, and the old one is signed out. Some still wait for HR, such as logins that see salaries and phones that were signed out before. ${ACCEPT_WARNING}`,
    }),
  },
  FORGOTTEN_CHECK_OUT: {
    kind: 'CHOICES', label: 'When the check-out is still missing 4 hours after the end of the shift', fromHint: 'Today, or a later day. A shift that begins before this day still ends by the rule of its own day.', startsWith: 'OTHER',
    choices: withBodies(FORGOTTEN_CHOICES, {
      CLOSE: 'It ends with the shift and gets a mark, and HR confirms the time.',
      LEAVE_OPEN: 'The day is not complete, and counts neither as present nor as absent, until HR enters the time.',
    }),
  },
  FACE_CHECK: {
    // One of three, so nothing is taken for the one that is wanted.
    kind: 'CHOICES', label: 'When somebody checks in', fromHint: 'Today, or a later day. The app asks everybody for their yes and a picture before it.', startsWith: 'NOW',
    choices: withBodies(FACE_CHOICES, {
      OFF: 'Nothing is compared, and the app asks nobody for a picture.',
      MARK: 'When the face does not match, or none is registered, HR sees a mark. The check-in counts.',
      HOLD: 'When the face does not match, or none is registered, the check-in does not count until HR accepts it.',
    }),
  },
  CORRECTION_DAYS: {
    kind: 'NUMBERS', fields: [{ name: 'days', label: `Days back, from 1 to ${MOST_DAYS}` }],
    fromHint: 'Today, or a later day. It counts for requests that are sent from this day on. With 7, a request on the 24th can be about the 17th or later.',
    typedOf: (now) => ({ days: String(now ?? '') }),
    read: (typed) => {
      const value = days(typed.days);
      return value >= 1 && value <= MOST_DAYS ? { value, wrong: null } : { value: null, wrong: `Enter a whole number from 1 to ${MOST_DAYS}.` };
    },
  },
};

/** Somebody who can stand for HR. */
export type HrContact = { userId: string; name: string; role: 'OWNER' | 'HR' };
/** For nobody named, as a list has no empty choice. */
const THE_OWNER = 'owner';
export const contactOptions = (contacts: readonly HrContact[]) => [
  { value: THE_OWNER, label: 'Nobody named: the Owner' },
  ...contacts.map(({ userId, name, role }) => ({ value: userId, label: `${name}, ${role === 'OWNER' ? 'Owner' : 'works for HR'}` })),
];
export type ContactForm = { chosen: string; reason: string };
export const contactStart = ({ value }: Pick<HrSettingLine, 'value'>): ContactForm => ({ chosen: typeof value === 'string' ? value : THE_OWNER, reason: '' });
export const contactProblems = (now: Pick<HrSettingLine, 'value'>, { chosen, reason }: ContactForm): Record<string, string> => ({
  ...(chosen === contactStart(now).chosen ? { chosen: 'Choose somebody else.' } : {}), ...(reason.trim() ? {} : { reason: 'Write why.' }),
});
export const contactValue = ({ chosen }: Pick<ContactForm, 'chosen'>) => (chosen === THE_OWNER ? null : chosen);

export const COMPANY_TEXT = {
  intro: 'The rules of HR for the whole company. Each change needs a reason, and stands in the change history.',
  offTitle: 'Settings are not switched on',
  off: 'Once they are switched on for your company, you choose here what happens with a new phone, who stands for HR, and the departments.',
  contactHint: 'It counts from today. Only an Owner, or somebody who works for HR, can be named.',
};

const PLACE = '/hr/settings/';
/** The pages of the settings beside each other, by their address on the website. Those of leave are there only where leave is switched on. */
export type SettingsTab = 'company' | 'departments' | 'leave';
export function settingsTabs(keys: readonly string[]): { value: SettingsTab; label: string }[] {
  const all: { value: SettingsTab; label: string }[] = [{ value: 'company', label: 'Company' }, { value: 'departments', label: 'Departments' }, ...(keys.includes('LEAVE_FROM') ? [{ value: 'leave' as const, label: 'Leave' }] : [])];
  return all.map(({ value, label }) => ({ value, label: hrRouteFor(PLACE + value) ? label : `${label}, on the website` }));
}
export const settingsAddress = (tab: SettingsTab) => PLACE + tab;
