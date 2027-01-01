import type { HrRequest } from '@/lib/hr/answer-request';
import { COMPANY_ABOUT, COMPANY_FORMS } from '@/lib/hr/company-settings';
import { addMonths, formatDate, formatMonth } from '@/lib/hr/dates';
import { hrKeys } from '@/lib/hr/hr-keys';
import { PAY_ABOUT, PAY_FORMS } from '@/lib/hr/pay-settings';
import { FIRST_PAY_MONTH } from '@/lib/hr/pay-setup-text';
import { DECIDES_CHOICES, LEAVE_YEAR_STARTS, NOT_ENOUGH_CHOICES, type HrSettingKey } from '@/lib/hr/settings-text';
import type { HrSetting, HrSettingLine, HrSettingValue, PermissionLimits, UnansweredDays } from '@/lib/hr/settings-types';

/**
 * How a setting of HR is changed: what it is about, what is asked for, and what is sent. The website's features/hr/settings.
 * A setting of another page is one more line in both tables.
 */

type About = { /** What it decides, on its card. */ about: string; /** The button that changes it. */ button: string };
export const SETTING_ABOUT: Partial<Record<HrSettingKey, About>> = {
  ...COMPANY_ABOUT,
  ...PAY_ABOUT,
  LEAVE_YEAR_START: { about: 'The days of a year are given for twelve months from this day on.', button: 'Choose the month' },
  LEAVE_FROM: { about: 'From this day on leave is kept here. What people have left from before goes into the opening balance.', button: 'Choose the first day' },
  NOT_ENOUGH_LEAVE: { about: 'What happens when somebody takes more days than they have left.', button: 'Change what happens' },
  DECIDES_LEAVE: { about: 'Who gets a request for leave. HR and the Owner can decide every request at any time.', button: 'Change who decides' },
  DECIDES_CORRECTION: { about: 'Who gets it when somebody asks for a correction of their check-in or check-out in the phone app.', button: 'Change who decides' },
  DECIDES_PERMISSION: { about: 'Who gets it when somebody asks for time off inside a shift. HR and the Owner can decide every request at any time.', button: 'Change who decides' },
  PERMISSION_LIMITS: { about: 'How long one permission can be paid, and how many a month. Time above that is unpaid, or half a day of leave.', button: 'Change the limits' },
  UNANSWERED: { about: 'What happens to a request that waits. Nothing is approved or rejected by itself.', button: 'Change the days' },
  CLOSE_FROM: { about: 'From this month on HR closes each month before pay. The days before it stay as they are.', button: 'Choose the month' },
};
/** Those of the page "Leave settings". */
export const LEAVE_SETTING_KEYS: readonly HrSettingKey[] = ['LEAVE_YEAR_START', 'LEAVE_FROM', 'NOT_ENOUGH_LEAVE', 'DECIDES_LEAVE', 'DECIDES_CORRECTION', 'DECIDES_PERMISSION', 'PERMISSION_LIMITS', 'UNANSWERED'];

type Option = { value: string; label: string };
type SettingChoice = { value: string; title: string; body: string };
type Typed = Record<string, string>;
/** `value`: null while something is wrong. */
type ReadNumbers = { value: HrSettingValue; wrong: string | null };
export type SettingForm =
  /** One of a few, each with what it means, from a day on. `startsWith`: what is chosen when the window opens. */
  | { kind: 'CHOICES'; label: string; choices: readonly SettingChoice[]; fromHint: string; startsWith: 'OTHER' | 'NOW' }
  /** Much hangs on it, so it counts from today and can no longer change later. */
  | { kind: 'LIST'; label: string; options: (today: string) => Option[]; valueOf: (chosen: string) => string | number; warning: string }
  /** Whole numbers, from a day on. */
  | { kind: 'NUMBERS'; fields: readonly { name: string; label: string }[]; typedOf: (now: unknown) => Typed; read: (typed: Typed) => ReadNumbers; fromHint: string }
  /** Pay is for whole months, so this counts from the salary of one of them. `isList`: a list in place of cards. `note`: what to know before this one is saved. */
  | { kind: 'MONTH'; label: string; choices: readonly SettingChoice[]; isList?: true; hint?: string; startsWith: (now: unknown) => string; valueOf: (chosen: string) => string | number | boolean; note?: (chosen: string) => string | null }
  /** One of a few that always counts from today. */
  | { kind: 'TODAY'; label: string; choices: readonly SettingChoice[]; note: (chosen: string, now: string) => string | null };

const withBodies = (choices: readonly { value: string; title: string }[], bodies: Record<string, string>) => choices.map(({ value, title }) => ({ value, title, body: bodies[value] ?? '' }));

const COUNTS_FOR_NEW = 'Today, or a later day. Requests that wait by then keep the rule of the day they came.';
const DECIDES: SettingForm = {
  kind: 'CHOICES', label: 'Who decides', fromHint: COUNTS_FOR_NEW, startsWith: 'NOW',
  choices: withBodies(DECIDES_CHOICES, {
    MANAGER: 'The person they report to. If that person cannot, the manager above gets it, and then HR.', HR_ONLY: 'Managers are not asked.', MANAGER_THEN_HR: 'Both have to say yes. A no of the manager is enough.',
  }),
};
const CLOSES = 'This can no longer change once there is a balance or leave. That is with the first opening balance or the first leave, or within an hour after leave has started.';

/** The first of each month from last month to one year ahead: who starts with 1 January can still say so on 2 January. */
export const leaveFirstDays = (today: string): Option[] => Array.from({ length: 14 }, (_, at) => `${addMonths(today.slice(0, 7), at - 1)}-01`).map((day) => ({ value: day, label: formatDate(day) }));
/** The same months, by their name. */
export const closeFirstMonths = (today: string): Option[] => leaveFirstDays(today).map(({ value }) => ({ value, label: formatMonth(value.slice(0, 7)) }));

const LIMITS = { longest: [15, 240], perMonth: [1, 31] } as const;
const MOST_UNANSWERED = 30;
/** 0: no whole number. */
const whole = (typed: string | undefined, digits: number) => (new RegExp(`^\\d{1,${digits}}$`).test((typed ?? '').trim()) ? Number(typed) : 0);
const isIn = (value: number, [least, most]: readonly [number, number]) => value >= least && value <= most;

export const SETTING_FORMS: Partial<Record<HrSettingKey, SettingForm>> = {
  ...COMPANY_FORMS,
  ...PAY_FORMS,
  LEAVE_YEAR_START: { kind: 'LIST', label: 'The leave year starts on', options: () => LEAVE_YEAR_STARTS, valueOf: Number, warning: CLOSES },
  LEAVE_FROM: { kind: 'LIST', label: 'First day of leave', options: leaveFirstDays, valueOf: String, warning: CLOSES },
  NOT_ENOUGH_LEAVE: {
    kind: 'CHOICES', label: 'When somebody takes more days than they have left', fromHint: 'Today, or a later day. It counts for leave that is recorded from this day on.', startsWith: 'OTHER',
    choices: withBodies(NOT_ENOUGH_CHOICES, { UNPAID: 'The leave is recorded. What the balance does not cover is not paid.', REFUSE: 'HR chooses fewer days, or leave without pay.' }),
  },
  DECIDES_LEAVE: DECIDES,
  DECIDES_CORRECTION: DECIDES,
  DECIDES_PERMISSION: DECIDES,
  PERMISSION_LIMITS: {
    kind: 'NUMBERS', fromHint: COUNTS_FOR_NEW,
    fields: [{ name: 'longest', label: 'Longest time that is paid, in minutes' }, { name: 'perMonth', label: 'How many a month' }],
    typedOf: (now) => {
      const { longestMinutes, perMonth } = now as PermissionLimits;
      return { longest: String(longestMinutes), perMonth: String(perMonth) };
    },
    read: (typed) => {
      const [longestMinutes, perMonth] = [whole(typed.longest, 3), whole(typed.perMonth, 3)];
      const isGood = isIn(longestMinutes, LIMITS.longest) && isIn(perMonth, LIMITS.perMonth);
      return isGood ? { value: { longestMinutes, perMonth }, wrong: null } : { value: null, wrong: `Enter ${LIMITS.longest.join(' to ')} minutes, and ${LIMITS.perMonth.join(' to ')} a month.` };
    },
  },
  UNANSWERED: {
    kind: 'NUMBERS', fromHint: COUNTS_FOR_NEW,
    fields: [
      { name: 'remind', label: 'Reminder after so many days' }, { name: 'toHr', label: 'HR gets it from the manager after so many days' }, { name: 'tellOwner', label: 'The Owner is told after so many days' },
    ],
    typedOf: (now) => {
      const { remind, toHr, tellOwner } = now as UnansweredDays;
      return { remind: String(remind), toHr: String(toHr), tellOwner: String(tellOwner) };
    },
    read: (typed) => {
      const [remind, toHr, tellOwner] = [whole(typed.remind, 2), whole(typed.toHr, 2), whole(typed.tellOwner, 2)];
      const isGood = remind > 0 && toHr > remind && tellOwner > toHr && tellOwner <= MOST_UNANSWERED;
      return isGood ? { value: { remind, toHr, tellOwner }, wrong: null } : { value: null, wrong: `Enter whole days from 1 to ${MOST_UNANSWERED}, each number larger than the one before.` };
    },
  },
  CLOSE_FROM: {
    kind: 'LIST', label: 'First month', options: closeFirstMonths, valueOf: String,
    warning: 'This can no longer change once a month is closed. Choose the month from which attendance is complete here.',
  },
};

/** What is typed in the window. `numbers`: by the name of the field. */
export type SettingValues = { chosen: string; numbers: Typed; from: string; reason: string };
export function settingStart(form: SettingForm, now: Pick<HrSettingLine, 'value'>, today: string): SettingValues {
  const value = String(now.value ?? '');
  // Before the first choice it counts for every month that the new payroll can make.
  if (form.kind === 'MONTH') return { chosen: form.startsWith(now.value), numbers: {}, from: `${now.value === null ? FIRST_PAY_MONTH : today.slice(0, 7)}-01`, reason: '' };
  // Whoever changes this mostly wants the other one.
  const other = form.kind === 'CHOICES' && form.startsWith === 'OTHER' ? form.choices.find((choice) => choice.value !== value)?.value : undefined;
  return { chosen: form.kind === 'NUMBERS' ? '' : other ?? value, numbers: form.kind === 'NUMBERS' ? form.typedOf(now.value) : {}, from: today, reason: '' };
}
/** The field that the server calls `value`. */
export const valueField = (form: SettingForm): 'chosen' | 'numbers' => (form.kind === 'NUMBERS' ? 'numbers' : 'chosen');

/** Both as `typedOf` writes them, so 07 is 7. */
const isSameNumbers = (one: Typed, other: Typed) => Object.keys(one).every((name) => one[name] === other[name]);

export type SettingChange = { value: HrSettingValue; from: string };
/**
 * The server changes nothing when the value of now is to hold from today on. For a later day it is a change, as what holds before
 * that day can still become another one, and so is another reason for a value that started today.
 */
const isAsItIs = (now: Pick<HrSettingLine, 'from'>, from: string, today: string) => from === today && now.from !== today;
/** What is sent, and what is wrong before that. */
export function settingChange(form: SettingForm, now: Pick<HrSettingLine, 'value' | 'from'>, { chosen, numbers, from, reason }: SettingValues, today: string): { change: SettingChange; wrong: Record<string, string> } {
  const why: Record<string, string> = reason.trim() ? {} : { reason: 'Write why.' };
  if (form.kind === 'LIST') {
    const wrong = !chosen ? 'Choose one.' : chosen === String(now.value ?? '') ? 'Choose another one.' : '';
    return { change: { value: form.valueOf(chosen), from: today }, wrong: { ...(wrong && { chosen: wrong }), ...why } };
  }
  if (form.kind === 'TODAY') return { change: { value: chosen, from: today }, wrong: { ...(chosen === String(now.value ?? '') ? { chosen: 'Choose another one.' } : {}), ...why } };
  if (form.kind === 'MONTH') return { change: { value: form.valueOf(chosen), from }, wrong: { ...(chosen ? {} : { chosen: 'Choose a day.' }), ...(from ? {} : { from: 'Choose a month.' }), ...why } };
  const day: Record<string, string> = from ? {} : { from: 'Choose a day.' };
  const stays = isAsItIs(now, from, today);
  if (form.kind === 'CHOICES') {
    const isSame = stays && chosen === String(now.value ?? '');
    return { change: { value: chosen, from }, wrong: { ...(isSame && { chosen: 'Choose another one, or a later day.' }), ...day, ...why } };
  }
  const { value, wrong: notRead } = form.read(numbers);
  const wrong = notRead ?? (stays && isSameNumbers(form.typedOf(value), form.typedOf(now.value)) ? 'Change a number, or choose a later day.' : null);
  return { change: { value, from }, wrong: { ...(wrong && { numbers: wrong }), ...day, ...why } };
}

/** `version`: of the setting as it is on screen, 0 while nobody has changed it. When somebody has changed it since, nothing is saved. */
type Opened = Pick<HrSetting, 'key' | 'version'>;
export const setSettingRequest = ({ key, version }: Opened, change: SettingChange, reason: string): HrRequest => ({ path: `/hr-settings/${key}`, body: { ...change, reason, version }, isOne: true });
/** A change that has not started. */
export const takeBackSettingRequest = ({ key, version }: Opened, lineId: string): HrRequest => ({ method: 'DELETE', path: `/hr-settings/${key}/${encodeURIComponent(lineId)}`, params: { version }, isOne: true });
/** Much hangs on the settings. Whether leave has a first day is asked for by itself. */
export const SETTING_CHANGES = [
  hrKeys.settings, hrKeys.available('leave'), hrKeys.histories, hrKeys.leave, hrKeys.permission, hrKeys.months, hrKeys.attendance, hrKeys.payroll, hrKeys.setupList,
] as const;

/** Since when a value holds, and who set it. */
export const sinceText = ({ from, by }: Pick<HrSettingLine, 'from' | 'by'>) => (from ? `Since ${formatDate(from)}, set by ${by}` : 'Nobody has changed this yet.');
export const closedNote = (key: HrSettingKey) => (key === 'CLOSE_FROM' ? 'A month was closed already, so this stays.' : 'There are balances or leave already, so this stays.');
export const notValidText = (name: string) => `${name} no longer works for HR. The Owner gets the notices until you name somebody else.`;
export const TAKE_BACK_SETTING = { title: 'Take back this change?', label: 'Take back', done: 'Change taken back' } as const;
export const takeBackSettingText = ({ from, text }: Pick<HrSettingLine, 'from' | 'text'>) => `From ${formatDate(from ?? '')} it was to be: ${text}. Without this change it stays as it is before that day.`;
/** HR, or only the Owner. NOBODY: something hangs on it by now. */
export const mayChangeSetting = ({ whoMayChange }: Pick<HrSetting, 'whoMayChange'>, { changePeople, isOwner }: { changePeople: boolean; isOwner: boolean }) =>
  changePeople && whoMayChange !== 'NOBODY' && (whoMayChange === 'HR' || isOwner);
