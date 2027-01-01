import { formatDate } from '@/lib/hr/dates';
import { labelOf } from '@/lib/hr/job-text';
import { CREDITS, daysText, forWhomText, JOINING } from '@/lib/hr/leave-text';
import type { LeaveKind, LeaveLeast, LeaveRules, LeaveTypeFull, LeaveVersion } from '@/lib/hr/leave-types';

/** What the leave types and their rules say. The website's features/hr/leave/leave-text, LeaveTypesPage and RulesFields. */

/** Days of the others are not counted. */
export const hasBalance = (kind: LeaveKind) => kind !== 'MATERNITY' && kind !== 'UNPAID';
/** The law gives these to everybody. */
export const isByLaw = (kind: LeaveKind) => kind === 'EARNED' || kind === 'SICK' || kind === 'CASUAL';
export const LATER_THAN_LAW = 'By the month these days can come later than the law gives them.';

type Versions = Pick<LeaveTypeFull, 'versions'>;
/** Soonest first. */
export const comingOf = ({ versions }: Versions): LeaveVersion[] => versions.filter(({ state }) => state === 'COMING').reverse();
/** The rules of today; of a type that starts later its first ones. */
export const currentOf = (type: Versions): LeaveVersion => type.versions.find(({ state }) => state === 'CURRENT') ?? comingOf(type)[0];
/** The rules that hold on a day. */
export const rulesOn = ({ versions }: Versions, day: string): LeaveVersion => versions.find(({ validFrom }) => !validFrom || validFrom <= day) ?? versions[versions.length - 1];

export const afterText = (months: number) => (months ? `after ${months} ${months === 1 ? 'month' : 'months'}` : 'from the first day on');
/** "Yearly, after 12 months" */
export const givenText = ({ credit, afterMonths }: Pick<LeaveRules, 'credit' | 'afterMonths'>) => `${labelOf(CREDITS, credit)}${afterMonths ? `, ${afterText(afterMonths)}` : ''}`;
export const carryText = ({ carryOver }: Pick<LeaveRules, 'carryOver'>) => (carryOver === null ? 'No limit' : carryOver ? `Up to ${daysText(carryOver)}` : 'Nothing');

const inWords = (rules: LeaveRules) => [
  rules.credit === 'NONE' ? '' : `${daysText(rules.days)} a year`,
  givenText(rules),
  `who joins during the year: ${labelOf(JOINING, rules.joining).toLowerCase()}`,
  `carried over: ${carryText(rules).toLowerCase()}`,
  rules.halfDays ? 'half days' : 'no half days',
  `for: ${forWhomText(rules.forWhom).toLowerCase()}`,
  rules.onlyHr ? 'only HR records it' : 'people can ask for it',
];
/** What becomes different: "15 days a year, no half days". */
export function changeText(rules: LeaveRules, before: LeaveRules): string {
  const old = inWords(before);
  return inWords(rules).filter((text, at) => text && text !== old[at]).join(', ') || 'the same rules';
}

const isLate = ({ warnings }: LeaveVersion) => warnings.includes('LATER_THAN_LAW');
/** What the row of a type says while it is folded: how many days it gives, what the rules of today break, and the changes that are coming. */
export function typeSummary(type: LeaveTypeFull): string[] {
  const current = currentOf(type);
  const coming = type.archived ? [] : comingOf(type);
  return [
    `${current.days ? `${daysText(current.days)} a year. ` : ''}${givenText(current)}`,
    ...(isLate(current) ? [LATER_THAN_LAW] : []),
    ...coming.flatMap((rules, at) => [
      `From ${formatDate(rules.validFrom ?? '')}${rules === current ? '' : `: ${changeText(rules, coming[at - 1] ?? current)}`}`,
      ...(rules !== current && isLate(rules) ? [LATER_THAN_LAW] : []),
    ]),
  ];
}
/** The columns of the website, in their order. */
export function typeFacts(type: LeaveTypeFull): { label: string; value: string | number }[] {
  const current = currentOf(type);
  return [
    { label: 'Short name', value: type.shortName },
    { label: 'Days a year', value: current.days || '—' },
    { label: 'Given', value: givenText(current) },
    { label: 'Carried over', value: hasBalance(type.kind) ? carryText(current) : '—' },
    { label: 'Half days', value: current.halfDays ? 'Yes' : 'No' },
    { label: 'People', value: type.people },
  ];
}

export type TypeAction = { what: 'RULES' | 'RENAME' | 'RESTORE' | 'ARCHIVE'; label: string } | { what: 'TAKE_BACK'; label: string; rules: LeaveVersion };
/** What can be done with a type. The server refuses the rest. */
export function typeActions(type: LeaveTypeFull): TypeAction[] {
  const rename: TypeAction = { what: 'RENAME', label: 'Edit the name' };
  if (type.archived) return [rename, { what: 'RESTORE', label: 'Take out of the archive' }];
  return [
    { what: 'RULES', label: 'Change the rules' },
    rename,
    // A type needs rules, so its only ones stay.
    ...(type.versions.length > 1 ? comingOf(type) : []).map((rules): TypeAction => ({ what: 'TAKE_BACK', label: `Take back the change from ${formatDate(rules.validFrom ?? '')}`, rules })),
    ...(isByLaw(type.kind) ? [] : [{ what: 'ARCHIVE', label: 'Archive' } as const]),
  ];
}

export const TYPE_WORDS = {
  ADD: { save: 'Add leave type', done: 'Leave type added' },
  RENAME: { title: 'Edit the name', subtitle: 'To change the days, use “Change the rules”.', done: 'Leave type saved' },
  ARCHIVE: {
    label: 'Archive', done: 'Leave type archived',
    follows: 'It gives no days any more. What people have left stays, but nobody can change it while the type is in the archive. When you take it out again, it counts from that day on.',
  },
  RESTORE: { done: 'This leave type is in use again. It counts from today on.' },
  RULES: { save: 'Save the new rules', same: 'Change at least one rule.' },
  TAKE_BACK: { title: 'Take back this change?', label: 'Take back', done: 'Change taken back' },
} as const;
export const archiveTitle = ({ name }: Pick<LeaveTypeFull, 'name'>) => `Put ${name} in the archive?`;

/** What holds once coming rules are taken back. */
export function takeBackText({ versions }: Versions, rules: Pick<LeaveVersion, 'id' | 'validFrom'>): string {
  // Newest first. Behind the first rules of a type nothing holds, so it starts with those after them.
  const next = versions[versions.length - 1]?.id === rules.id ? versions[versions.length - 2] : undefined;
  return `New rules were to start on ${formatDate(rules.validFrom ?? '')}. ${next ? `Without them the type starts on ${formatDate(next.validFrom ?? '')}.` : 'Without them it keeps the rules it has before that day.'}`;
}
/** What happens to the changes that are set already when another one is saved for `day`. Null: none is set. */
export function otherChangesText(type: Versions, day: string): string | null {
  const days = comingOf(type).map(({ validFrom }) => validFrom ?? '');
  if (days.length === 0) return null;
  if (days.includes(day)) return `This replaces the change that is set for ${formatDate(day)}.`;
  return `Already set: a change from ${days.map(formatDate).join(' and from ')}. That stays as it is.`;
}

/** What the law gives at least, in one sentence. */
export const leastText = ({ days, afterMonths, carryOver }: LeaveLeast) =>
  `The law gives at least ${daysText(days)} a year, ${afterText(afterMonths)}${carryOver ? `, and lets people save up ${daysText(carryOver)}` : ''}.`;
/** What is fixed for a kind that has few fields. */
export const FIXED: Partial<Record<LeaveKind, string>> = {
  DAY_OFF_OWED: 'HR adds each day by hand, with a day until which it must be given. It does not lapse.',
  MATERNITY: 'Only HR records it, and its days are not counted.',
  UNPAID: 'Its days are not counted.',
};
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
/** How long somebody waits for the days after they joined. */
export const WAITING_TIMES = Array.from({ length: 13 }, (_, months) => ({ value: String(months), label: capital(afterText(months)) }));
export const RULES_TEXT = {
  credit: 'Once leave has started, this can change only on the first day of a leave year.',
  days: 'People who already have the days of this leave year keep them. The new number comes with the next credit.',
  noWaiting: 'By the month there is no waiting time',
  carryOver: '0: what is left at the end of the year lapses.',
  counts: 'Half days and who may ask count for leave recorded from now on.',
  stays: 'Days that were given stay. Yearly days follow the rules of their own day.',
} as const;
/** Earned leave that comes by the month from now on. `atStart`: from the first day of leave on. */
export const monthlyText = (least: LeaveLeast | null, atStart: boolean) =>
  `${RULES_TEXT.noWaiting}.${atStart && least ? ` Whoever has not had ${least.afterMonths} months here yet needs the months so far in the opening balance.` : ''}`;
