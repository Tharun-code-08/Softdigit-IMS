import type { Person } from '@/lib/hr/attendance-types';
import { stampText } from '@/lib/hr/clock';
import { formatDate } from '@/lib/hr/dates';
import { daysText, numberOf } from '@/lib/hr/leave-text';
import type { LeaveKind } from '@/lib/hr/leave-types';

/** The end of a leave year: what comes over into the next one, and what lapses. The website's hooks/use-leave-years and features/hr/leave/YearEndPage. */

export type LeaveYear = {
  /** The one in which it begins. */
  year: number;
  from: string;
  to: string;
  /** The last yes; null: nobody has confirmed it yet. */
  confirmedAt: string | null;
  confirmedBy: string | null;
  /** Numbers that nobody has confirmed. After the first yes: what has changed since. */
  open: number;
  /** Null: it can be confirmed now. */
  whyNot: { code: string; text: string } | null;
};
/** `years`: those that are over, the newest first. `nextEnd`: the last day of the one that goes on. */
export type LeaveYears = { years: LeaveYear[]; nextEnd: string };
type EndingType = { id: string; name: string; kind: LeaveKind };
/** What one person had left of one type on the last day of the year. */
export type Ending = {
  person: Pick<Person, 'employeeId' | 'name' | 'employeeCode'>;
  type: EndingType;
  left: number;
  carriedOver: number;
  lapses: number;
  /** The fewest days that can come over. The most is `left`. */
  least: number;
  canChange: boolean;
  /** Nobody has confirmed this number yet. */
  isOpen: boolean;
  /** Of earned leave: days that were asked for and rejected. */
  rejectedDays: number;
};
/** `checked`: names these numbers. It goes back with the yes, so that nobody confirms what they did not see. */
export type LeaveYearPage = LeaveYear & { checked: string; types: EndingType[]; lines: Ending[]; nextCursor: number | null };
/** Another number than the one by the rules. */
export type CarriedOver = { employeeId: string; typeId: string; carriedOver: number; reason: string };
/** By `endingKey`. They count once the year is confirmed. */
export type Changes = Record<string, CarriedOver>;

/** 2026, or 2026-27 where the leave year does not start in January. */
export const yearName = ({ from, to }: Pick<LeaveYear, 'from' | 'to'>) => (from.slice(0, 4) === to.slice(0, 4) ? from.slice(0, 4) : `${from.slice(0, 4)}-${to.slice(2, 4)}`);
export const endingKey = ({ person, type }: Pick<Ending, 'person' | 'type'>) => `${person.employeeId} ${type.id}`;

export const yearOptions = (years: readonly LeaveYear[]) =>
  years.map((one) => ({ value: String(one.year), label: `${yearName(one)}${!one.confirmedAt ? ': not confirmed' : one.open ? ': changed since it was confirmed' : ': confirmed'}` }));
/** The one in the address, or the oldest one that waits. */
export const yearToShow = (years: readonly LeaveYear[], asked: string | undefined): LeaveYear | undefined =>
  years.find(({ year }) => String(year) === asked) ?? [...years].reverse().find(({ confirmedAt, open }) => !confirmedAt || open > 0) ?? years[0];

/** "Confirmed by Meena, 5 Jan 2027, 10:26. 2 numbers have changed since." */
export function confirmedText({ confirmedAt, confirmedBy, open }: LeaveYear): string {
  if (!confirmedAt) return 'Not confirmed yet.';
  return `Confirmed by ${confirmedBy ?? 'a former user'}, ${stampText(confirmedAt)}.${open > 0 ? ` ${open === 1 ? '1 number has' : `${open} numbers have`} changed since.` : ''}`;
}
/** A confirmed year can be confirmed again only when a number is another one. */
export const mayConfirm = ({ whyNot }: LeaveYear, changes: number) => !whyNot || (whyNot.code === 'ALREADY_CONFIRMED' && changes > 0);
/** Why it waits. That it is confirmed says the text above. */
export const whyItWaits = ({ whyNot }: LeaveYear) => (whyNot && whyNot.code !== 'ALREADY_CONFIRMED' ? whyNot.text : null);
export const changedText = (changes: number) => `You have changed ${changes === 1 ? '1 number. It counts' : `${changes} numbers. They count`} once you confirm the year.`;

/** In hundredths, as the server counts them. */
const inHundredths = (days: number) => Math.round(days * 100) / 100;
type Over = { text: string; /** What HR has changed about it. */ note: string | null; /** The days of the person have changed since HR typed the number. */ isImpossible: boolean };
/** "Left 50, comes over 45, lapses 5", in the words of the website's columns. */
export function overText({ left, carriedOver, least }: Ending, change: CarriedOver | undefined): Over {
  const over = change?.carriedOver ?? carriedOver;
  if (change && (over < least || over > left)) return { text: `Left ${left}, comes over ${over}`, note: `Change it again: ${least} to ${left}`, isImpossible: true };
  const lapses = inHundredths(left - over);
  return { text: [`Left ${left}`, `comes over ${over}`, lapses && `lapses ${lapses}`].filter(Boolean).join(', '), note: change ? `Changed from ${carriedOver}` : null, isImpossible: false };
}
export const rejectedText = ({ rejectedDays }: Ending) => (rejectedDays > 0 ? `${daysText(rejectedDays)} asked for in this year and rejected` : null);

const wrongDays = ({ least, left }: Ending) => `Type days from ${least} to ${left}.`;
export const overHint = ({ least, left }: Ending) => `From ${least} to ${left}. The rest lapses.${least > 0 ? ' Fewer would take days that the law gives, or that are used already.' : ''}`;
/** What HR has typed for one line: the change, null when it is the number by the rules again, or what is wrong. */
export function typedOver(line: Ending, { days, reason }: { days: string; reason: string }): { wrong: Record<string, string>; change: CarriedOver | null } {
  const over = numberOf(days);
  const isFine = over !== null && over >= line.least && over <= line.left && inHundredths(over) === over;
  const isSame = isFine && over === line.carriedOver;
  const wrong: Record<string, string> = { ...(!isFine && { days: wrongDays(line) }), ...(!isSame && !reason.trim() && { reason: 'Write why.' }) };
  const change = isFine && !isSame ? { employeeId: line.person.employeeId, typeId: line.type.id, carriedOver: over, reason: reason.trim() } : null;
  return { wrong, change };
}
/** With this line changed, or back at the number by the rules. */
export function withChange(changes: Changes, line: Ending, change: CarriedOver | null): Changes {
  const others = Object.fromEntries(Object.entries(changes).filter(([key]) => key !== endingKey(line)));
  return change ? { ...others, [endingKey(line)]: change } : others;
}

export const YEAR_WORDS = {
  about: 'What is left goes into the next leave year up to the limit of its type, and the rest lapses. People can use what comes over before you confirm it.',
  notHere: 'Whoever left by the last day of the year is not here: those days belong to the final pay',
  CHANGE: { title: 'Change what comes over', label: 'Days that come over', save: 'Use this number' },
  CONFIRM: { open: 'Confirm the year', save: 'Confirm', follows: 'This counts for everybody, not only for the people or the type that you see now. What comes over and what lapses is written down for each person.' },
} as const;
export const noYearText = (nextEnd: string) => `The first one ends on ${formatDate(nextEnd)}. After that you confirm here what comes over.`;
/** In the window with the yes. */
export function yoursText(changes: number): string {
  const whose = changes === 0 ? 'All numbers are those by the rules.' : `${changes === 1 ? '1 number is' : `${changes} numbers are`} yours, all others are those by the rules.`;
  return `${whose} If a day of this year changes later, the difference waits here again.`;
}
