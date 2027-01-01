import type { HrRequest } from '@/lib/hr/answer-request';
import { addDays, addMonths, formatMonth } from '@/lib/hr/dates';
import { closedText, correctionText, mayTypeNow, notPaidText, typedText, type InputRun } from '@/lib/hr/input-text';
import { NUMBER_KINDS, type InputPerson, type NumberKind, type PayInput, type PayInputs } from '@/lib/hr/input-types';
import { rupees } from '@/lib/hr/payroll-format';
import type { PersonRef } from '@/lib/hr/people';
import type { RunNotice } from '@/lib/hr/run-view';
import { addInputRequest, isSameNumber, sentNumber, takeOutRequest, valueIn, type Plan, type Stored } from '@/lib/hr/save-in-turn';

/** The days and hours that are typed for one person and one month, and who comes after them. The website's payroll/month/InputsDrawer and the list in its MonthRun. */

/** The numbers as they are typed, and what stood there when they were read last. */
export type NumbersForm = Record<NumberKind, string> & { reason: string; stored: Stored<NumberKind> };
/** `reason`: the one that came along from the person before. */
export const numbersForm = (stored: Stored<NumberKind>, reason = ''): NumbersForm => ({
  UNPAID_DAYS: valueIn(stored.UNPAID_DAYS), HOURS: valueIn(stored.HOURS), EXTRA_HOURS: valueIn(stored.EXTRA_HOURS), HOLIDAYS_WORKED: valueIn(stored.HOLIDAYS_WORKED), FREE_DAYS: valueIn(stored.FREE_DAYS), reason, stored,
});

/** Those with a field. With the days from attendance other numbers that were typed are only taken out. */
export const fieldsOf = ({ takes, closed }: Pick<InputPerson, 'takes' | 'closed'>, stored: Stored<NumberKind>): NumberKind[] => NUMBER_KINDS.filter((kind) => takes.includes(kind) || (!closed && stored[kind] !== undefined));
/** What is stored is not what stands in the field. */
export const isStoredElse = (kind: NumberKind, values: NumbersForm) => values.stored[kind] !== undefined && !isSameNumber(sentNumber(values[kind]), valueIn(values.stored[kind]));

const A_NUMBER = /^\d{1,6}(\.\d{1,2})?$/;
export type Saving = {
  employeeId: string;
  month: string;
  fields: readonly NumberKind[];
  /** False: a reason alone is fine, because it goes along to the next person, or belongs to what was saved a moment ago. */
  needsNumber: boolean;
};
/** `values`: with what is stored by now. */
export function numbersPlan(values: NumbersForm, { employeeId, month, fields, needsNumber }: Saving): Plan<NumberKind> {
  const { stored } = values;
  const reason = values.reason.trim();
  const typed = Object.fromEntries(NUMBER_KINDS.map((kind) => [kind, sentNumber(values[kind])])) as Record<NumberKind, string>;
  const changed = fields.filter((kind) => !isSameNumber(typed[kind], valueIn(stored[kind])));
  const added = changed.filter((kind) => typed[kind]);
  const wrongReason = added.length > 0 && !reason ? 'Write why.' : changed.length === 0 && needsNumber && reason ? 'Change a number first. The reason is saved with it.' : '';
  return {
    changed,
    typed,
    problems: { ...Object.fromEntries(added.filter((kind) => !A_NUMBER.test(typed[kind])).map((kind) => [kind, 'Type a number with at most two decimals, such as 1.5.'])), ...(wrongReason ? { reason: wrongReason } : {}) },
    requestOf: (kind, keyFor): HrRequest => {
      const was = stored[kind];
      if (!typed[kind] && was) return takeOutRequest(was.id);
      const add = { employeeId, month, kind, number: typed[kind], replaces: was?.id ?? null, reason };
      return addInputRequest({ ...add, key: keyFor(add) });
    },
  };
}

// The list.

export function foundIn<Row extends { employee: PersonRef }>(people: readonly Row[], search: string): Row[] {
  const wanted = search.trim().toLowerCase();
  return people.filter(({ employee: { name, employeeCode } }) => `${name} ${employeeCode}`.toLowerCase().includes(wanted));
}
/** Who comes after this one and can be typed, in the order of the search. A link can open somebody whom the search leaves out. */
export function nextToType(people: readonly InputPerson[], employeeId: string, { search, isClosed }: { search: string; isClosed: boolean }): string | undefined {
  const at = (some: readonly InputPerson[]) => some.findIndex(({ employee }) => employee.id === employeeId);
  const found = foundIn(people, search);
  const inOrder = at(found) >= 0 ? found : people;
  return at(inOrder) < 0 ? undefined : inOrder.slice(at(inOrder) + 1).find((one) => mayTypeNow(one, isClosed) !== 'NOTHING' && one.takes.length > 0)?.employee.id;
}

export const daysInMonth = (month: string) => Number(addDays(`${addMonths(month, 1)}-01`, -1).slice(8));
/** One row: how many days somebody belongs to the month, what was closed and typed for it, and what one has to know. */
export function inputLines({ employedDays, state, closed, inputs, collectOutside }: InputPerson, month: string): { days: string; facts: string[]; warnings: string[] } {
  return {
    days: employedDays ? `${employedDays} of ${daysInMonth(month)} days` : 'Not in the payroll of this month',
    facts: [...(closed ? [closedText(closed)] : []), ...(inputs.length ? [typedText(inputs)] : [])],
    warnings: [...(state === 'NOT_PAID' && employedDays > 0 ? ['Not paid yet'] : []), ...(collectOutside ? [`${rupees(collectOutside)} too much was paid, and no run takes it back`] : [])],
  };
}

const hasNoField = ({ takes, closed }: Pick<InputPerson, 'takes' | 'closed'>, { kind, number }: PayInput) => !!closed && number !== null && !(takes as readonly string[]).includes(kind);
/** What stands in the list below the fields: money, and numbers without a field. */
export const listedInputs = (person: Pick<InputPerson, 'takes' | 'closed' | 'inputs'>, mayType: boolean): PayInput[] => person.inputs.filter((input) => input.kind !== 'LEAVE_OUT' && (!mayType || input.number === null || hasNoField(person, input)));
/** Numbers that have to be taken out, because the days come from attendance now. While days are open nobody knows yet whether two of the kinds are for days before it began. */
export const hasGoneNumbers = (person: Pick<InputPerson, 'takes' | 'closed' | 'inputs'>): boolean =>
  person.inputs.some((input) => hasNoField(person, input) && !(!!person.closed?.openDays && (input.kind === 'HOURS' || input.kind === 'UNPAID_DAYS')));

/**
 * Which month of a leaver or an extra run is shown: the one in the address when the run pays it, else its own, else the newest. Null: it
 * pays none, and what is typed for a month would count elsewhere.
 */
export const monthToShow = (months: readonly string[], asked: string | undefined, ofRun: string): string | null => [asked, ofRun].find((one) => one !== undefined && months.includes(one)) ?? months[months.length - 1] ?? null;

/** In place of the people of a month without anybody. `isOwn`: in the Owner's own run. */
export const nobodyText = (month: string, isOwn: boolean): { title: string; message: string } =>
  (isOwn ? { title: `Nobody is in your own run of ${formatMonth(month)}`, message: 'The people whose pay you hid are listed here.' } : { title: `Nobody works here in ${formatMonth(month)}`, message: 'Everybody who works here in the month is listed here.' });

/** Of the newest list. Nobody whose pay is hidden is in it, and neither is somebody of another run. */
export const personIn = (inputs: Pick<PayInputs, 'people'> | null | undefined, employeeId: string): InputPerson | undefined => inputs?.people.find(({ employee }) => employee.id === employeeId);

// What stands over the fields.

/** How the month of somebody stands. `may`: what can be typed now. `hasTyped`: something stands on the page that can be taken out. */
export function personNotices(person: InputPerson, month: string, run: InputRun, { may, hasTyped }: { may: ReturnType<typeof mayTypeNow>; hasTyped: boolean }): RunNotice[] {
  const { employee: { name }, employedDays, collectOutside, state } = person;
  const notices: RunNotice[] = [];
  if (employedDays === 0) notices.push({ tone: 'warning', title: `${name} is not in the payroll of ${formatMonth(month)}`, ...(hasTyped ? { message: 'What is typed here has to be taken out.' } : {}) });
  if (may === 'NUMBERS') notices.push({ tone: 'info', title: `${formatMonth(month)} is approved for ${name}.`, message: correctionText(person, run) });
  if (collectOutside) notices.push({ tone: 'warning', title: `${rupees(collectOutside)} too much was paid.`, message: 'No run takes it back: collect it outside payroll.' });
  if (state === 'NOT_PAID' && employedDays > 0) notices.push({ tone: 'warning', title: `${formatMonth(month)} is not paid yet for ${name}.`, message: notPaidText(person, run) });
  if (hasGoneNumbers(person)) notices.push({ tone: 'warning', title: 'Days or hours are typed for this month', message: 'The days come from attendance now, so they have to be taken out.' });
  return notices;
}
/** Why nothing can be typed for somebody. Null for whoever only reads payroll: nothing is missing for them. `canManage`: the right to change payroll. */
export function whyNotType({ state }: Pick<InputPerson, 'state'>, { isClosed, readOnly, canManage }: { isClosed: boolean; readOnly: boolean; canManage: boolean }): string | null {
  if (state === 'IN_REVIEW') return 'The run with this month is in review, so nothing can be typed for it now.';
  if (!state && isClosed) return 'The run is no longer a draft, so nothing can be typed for it.';
  if (!canManage) return null;
  return readOnly ? 'Your workspace is read-only, so nothing can be typed here.' : 'The Owner types this.';
}
