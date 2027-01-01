import { addDays, addMonths } from '@/lib/hr/dates';
import { daysText, isDays, numberOf } from '@/lib/hr/leave-text';
import type { NewLeaveLine } from '@/lib/hr/leave-requests';
import type { BalanceRow, LeaveBalance, LeaveType, PersonLeave } from '@/lib/hr/leave-types';

/** What people have left, and entering it by hand. The website's features/hr/leave/BalancesPage, PersonLeaveDrawer and LeaveDaysDialogs. */

type Counted = LeaveBalance & { left: number };
/** Without the types whose days are not counted. */
export const countedOf = ({ balances }: Pick<BalanceRow, 'balances'>): Counted[] => balances.filter((balance): balance is Counted => balance.left !== null);
/** Days off that are owed and late stand beside the type they belong to. */
export const lateOf = ({ kind }: Pick<LeaveBalance, 'kind'>, { lateDays }: Pick<BalanceRow, 'lateDays'>) => (kind === 'DAY_OFF_OWED' ? lateDays : 0);

/** A line of the list: "Casual: 4.5, 2 from last year, 1 day coming, 1 late". */
export function balanceLine({ shortName, left, fromLastYear, comingLeave }: Counted, late: number): string {
  return [`${shortName}: ${left}`, fromLastYear && `${fromLastYear} from last year`, comingLeave && `${daysText(comingLeave)} coming`, late > 0 && `${late} late`].filter(Boolean).join(', ');
}
/** On the page of a person, below the name of the type. */
export function balanceNotes({ fromLastYear, creditedThisYear, comingLeave }: LeaveBalance): string[] {
  return [
    `${fromLastYear !== null ? `${fromLastYear} from last year, ` : ''}${creditedThisYear} added this year`,
    ...(comingLeave ? [`${daysText(comingLeave)} of coming leave ${comingLeave === 1 ? 'is' : 'are'} taken off already`] : []),
  ];
}
export const lateText = (late: number) => `${daysText(late)} should have been given by now`;

/** What to put right by hand, beside its type. `others`: of a type that is not for the person any more, with its name above. */
export function misplacedOf({ misplaced, balances }: Pick<PersonLeave, 'misplaced' | 'balances'>, types: readonly Pick<LeaveType, 'id' | 'name'>[] = []) {
  const counted = countedOf({ balances });
  return {
    of: (typeId: string): string[] => misplaced.filter((one) => one.typeId === typeId).map(({ text }) => text),
    others: misplaced.filter(({ typeId }) => !counted.some((balance) => balance.typeId === typeId)).map(({ typeId, text }) => ({ type: types.find(({ id }) => id === typeId)?.name ?? 'Leave', text })),
  };
}

/** Days can be added to a type that is in use and counted. */
export const typesToAdd = (person: Pick<PersonLeave, 'balances'>, types: readonly LeaveType[]): LeaveType[] =>
  types.filter(({ id, archived }) => !archived && countedOf(person).some(({ typeId }) => typeId === id));
/** Before the first day of leave there is only the opening balance. */
export const mayAddDays = ({ canChange }: Pick<PersonLeave, 'canChange'>, toAdd: readonly LeaveType[], { from, today }: { from: string; today: string }) => canChange && today >= from && toAdd.length > 0;
export const mayEnterOpening = ({ canChange, opening }: Pick<PersonLeave, 'canChange' | 'opening'>) => canChange && Boolean(opening?.days.length);

/** The last day of the second month after a day: until then a day off that is owed is normally given. */
export const lastDayToGive = (day: string) => addDays(`${addMonths(day.slice(0, 7), 3)}-01`, -1);
/** From here a line can be entered: the first day that can still change, or the first day of leave when that is later. */
export const firstDayToAdd = (firstDay: string, leaveFrom: string) => (leaveFrom > firstDay ? leaveFrom : firstDay);

export type DaysForm = {
  typeId: string;
  way: 'ADD' | 'TAKE';
  /** As it is typed. */
  days: string;
  day: string;
  /** '': the usual day. */
  giveBy: string;
  reason: string;
};
/** A day off that is owed has to be given by a day. */
export const isOwed = ({ typeId, way }: Pick<DaysForm, 'typeId' | 'way'>, balances: readonly LeaveBalance[]) => way === 'ADD' && balances.find((balance) => balance.typeId === typeId)?.kind === 'DAY_OFF_OWED';
export const giveByOf = ({ giveBy, day }: Pick<DaysForm, 'giveBy' | 'day'>) => giveBy || lastDayToGive(day);

export function daysProblems({ typeId, days, reason }: Pick<DaysForm, 'typeId' | 'days' | 'reason'>): Record<string, string> {
  const typed = numberOf(days);
  return {
    ...(!typeId && { typeId: 'Choose a leave type from the list.' }),
    ...(!(typed && isDays(typed)) && { days: 'Type a number of days, such as 2 or 0.5.' }),
    ...(!reason.trim() && { reason: 'Write why.' }),
  };
}
/** What is sent, once `daysProblems` has nothing. */
export function daysLine(form: DaysForm, withGiveBy: boolean): NewLeaveLine {
  const days = numberOf(form.days) ?? 0;
  return { typeId: form.typeId, days: form.way === 'ADD' ? days : -days, day: form.day, ...(withGiveBy && { giveBy: giveByOf(form) }), reason: form.reason.trim() };
}
export const daysDone = ({ way, days }: Pick<DaysForm, 'way' | 'days'>) => `${daysText(numberOf(days) ?? 0)} ${way === 'ADD' ? 'added' : 'taken away'}`;

export type OpeningRow = { typeId: string; was: number | null };
/** The name of the field for one type. */
export const openingField = (typeId: string) => `days:${typeId}` as const;
/** One field for each type, named `days:` and its id, beside the numbers that are on screen. */
export type OpeningForm = { rows: OpeningRow[] } & { [field: `days:${string}`]: string };
export function openingFormOf({ opening }: Pick<PersonLeave, 'opening'>): OpeningForm {
  const rows = (opening?.days ?? []).map(({ typeId, days }): OpeningRow => ({ typeId, was: days }));
  return { rows, ...Object.fromEntries(rows.map(({ typeId, was }) => [openingField(typeId), String(was ?? '')])) } as OpeningForm;
}
/** An empty field is nothing left. */
const openingNumber = (typed: string) => (typed.trim() ? numberOf(typed) : 0);
export const openingProblems = (form: OpeningForm): Record<string, string> =>
  Object.fromEntries(form.rows.filter(({ typeId }) => !isDays(openingNumber(form[openingField(typeId)]))).map(({ typeId }) => [openingField(typeId), 'Type a number from 0 to 365 with at most two decimals.']));
export const openingDays = (form: OpeningForm) => form.rows.map(({ typeId, was }) => ({ typeId, was, days: openingNumber(form[openingField(typeId)]) ?? 0 }));
export const openingHint = (was: number | null) => (was === null ? 'Nothing entered yet.' : `Now ${daysText(was)}.`);
