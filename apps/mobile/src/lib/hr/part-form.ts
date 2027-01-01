import { describeError, refusalDetails } from '@/lib/errors';
import type { HrRequest } from '@/lib/hr/answer-request';
import { formatDate } from '@/lib/hr/dates';
import { inOneLine } from '@/lib/hr/job-text';
import { changedMarks, kindOf, PART_CALCS, WAGE_GROUPS, type TaxMarks } from '@/lib/hr/pay-part-text';
import type { PartCalc, PartKind, PartType, PayPart, WageGroup } from '@/lib/hr/pay-types';
import { people } from '@/lib/hr/payroll-format';

/** The parts that pay can have: the list, what is typed in its windows, and what is sent. The website's features/hr/payroll/ComponentsPage and its dialogs. */

/** In a company with the new payroll each part has a kind, in place of the mark "statutory". */
export const PART_WORDS = {
  about: 'The earnings and deductions a pay structure can use.',
  title: { withKinds: 'Pay parts', without: 'Components' },
  none: { withKinds: 'No pay parts yet', without: 'No components yet' },
  listed: 'They are listed here once somebody adds one.',
  add: { withKinds: 'Add a pay part', without: 'Add a component' },
  addLabel: { withKinds: 'Add pay part', without: 'Add component' },
  added: { withKinds: 'Pay part added', without: 'Component added' },
  archived: 'Component archived',
  restored: 'Component restored',
  renamed: 'Component renamed',
  kindSaved: 'Kind saved',
  statutory: 'Statutory (PF, ESI, TDS…)',
  reduced: 'Reduced for unpaid days',
  notReduced: 'Not reduced for unpaid days',
  countsForPt: 'Counts for professional tax',
  taxable: 'Counts as taxable pay',
  accountant: 'Ask your accountant when you are not sure.',
  oldStatutory: 'It ends when the new payroll starts, which takes PF, ESI, taxes and advances by itself.',
  never: 'It never counts for PF and ESI.',
  inFull: 'It counts for PF and ESI in full.',
  codeStays: 'The code stays the same.',
  rename: 'Payslips that are already built keep the old name. A draft run takes the new one when its payslips are built again.',
  archive: 'It stops for all of them after the last day you choose. Restoring the component later does not bring their pay lines back.',
  laterGoes: 'If you archive it now, those amounts are taken out and never paid. To keep them, choose a later last day.',
} as const;
/** Words of this app alone. */
export const PART_NOTES = {
  addSome: 'Add basic pay, allowances and deductions.',
  /** The server takes a code once, so this is what the first press has added. */
  wasAdded: 'It was added, although no answer came back. You can close this window.',
  changed: 'This pay part is another one than when you opened this window. Close it and look at the part again.',
  /** After a lost answer, beside the one above. */
  mayBeOwn: 'That can be your own change, for which no answer came back.',
} as const;
export const wordsFor = (hasKinds: boolean) => (hasKinds ? 'withKinds' : 'without');

export const TYPES: { value: PartType; title: string }[] = [{ value: 'EARNING', title: 'Earning' }, { value: 'DEDUCTION', title: 'Deduction' }];
export const CALCS = (Object.keys(PART_CALCS) as PartCalc[]).map((value) => ({ value, label: PART_CALCS[value] }));
/** A kind of a newer server has only its name there. */
const kindText = (kind: string) => kindOf(kind)?.label ?? kind;
const calcText = ({ calc, percentOfId }: PayPart, parts: readonly PayPart[]) =>
  calc === 'PERCENT' ? `A percentage of ${parts.find(({ id }) => id === percentOfId)?.name ?? 'another part'}` : PART_CALCS.FIXED;

/** One row: what matters most, and every column of the website. */
export function partRow(part: PayPart, parts: readonly PayPart[], hasKinds: boolean): { text: string; facts: { label: string; value: string }[] } {
  const { code, type, kind, wageGroup, reducedForUnpaid, isStatutory } = part;
  const facts = [{ label: 'Code', value: code }, { label: 'Type', value: TYPES.find(({ value }) => value === type)?.title ?? type }];
  if (!hasKinds) return { text: code, facts: [...facts, { label: 'Statutory', value: isStatutory ? 'Yes' : 'No' }] };
  const typedAs = calcText(part, parts);
  return {
    text: [kind ? kindText(kind) : 'No kind yet', part.calc === 'PERCENT' && typedAs, reducedForUnpaid === false && PART_WORDS.notReduced].filter(Boolean).join('. '),
    facts: [...facts, { label: 'Kind', value: kind ? kindText(kind) : 'Not set' }, { label: 'Counts for PF and ESI', value: wageGroup ? WAGE_GROUPS[wageGroup] : '—' }, { label: 'Typed as', value: typedAs }],
  };
}
/** Those in use by what they do, and below them the archive. */
export function partGroups(parts: readonly PayPart[]): { title: string; parts: PayPart[] }[] {
  const groups = [
    { title: 'Earnings', parts: parts.filter(({ isActive, type }) => isActive && type === 'EARNING') },
    { title: 'Deductions', parts: parts.filter(({ isActive, type }) => isActive && type === 'DEDUCTION') },
    { title: 'Archived', parts: parts.filter(({ isActive }) => !isActive) },
  ];
  return groups.filter((group) => group.parts.length > 0);
}
/** On Pay setup: before the new payroll can start each part in use needs a kind. */
export function withoutKindText(parts: readonly PayPart[]): string {
  const open = parts.filter(({ isActive, kind }) => isActive && !kind).map(({ name }) => name);
  if (open.length > 0) return `${inOneLine(open)} ${open.length === 1 ? 'has' : 'have'} no kind yet.`;
  return parts.length > 0 ? 'Every active pay part has a kind.' : 'There are no pay parts yet.';
}

export type CalcForm = { calc: PartCalc; percentOfId: string };
const AN_AMOUNT: CalcForm = { calc: 'FIXED', percentOfId: '' };
/** The other part goes only with a percentage. */
const sentCalc = ({ calc, percentOfId }: CalcForm) => (calc === 'PERCENT' ? { calc, percentOfId } : { calc });
const calcProblem = ({ calc, percentOfId }: CalcForm): Record<string, string> => (calc === 'PERCENT' && !percentOfId ? { percentOfId: 'Choose the other part.' } : {});
/** What an earning can be a percentage of: another earning in use that is an amount itself, and the one of now. */
export const basesOf = (parts: readonly PayPart[], { percentOfId, partId }: { percentOfId: string; partId?: string }) =>
  parts.filter((part) => part.id === percentOfId || (part.isActive && part.type === 'EARNING' && part.calc !== 'PERCENT' && part.id !== partId)).map(({ id, name }) => ({ value: id, label: name }));

const pathOf = (id: string) => `/payroll/components/${encodeURIComponent(id)}`;
const change = (id: string, body: object): HrRequest => ({ method: 'PATCH', path: pathOf(id), body });

/** What a part is and how it is typed. `marks`: null for a deduction and without a kind. */
export type KindForm = CalcForm & { kind: PartKind | ''; wageGroup: WageGroup | ''; reducedForUnpaid: boolean; marks: TaxMarks | null };
const savedMarks = ({ countsForPt, taxable }: PayPart): TaxMarks | null => (typeof countsForPt === 'boolean' && typeof taxable === 'boolean' ? { countsForPt, taxable } : null);
/** Another kind brings its own. */
const marksOf = (part: PayPart, kind: PartKind | ''): TaxMarks | null => (kind === (part.kind ?? '') ? savedMarks(part) : kindOf(kind)?.marks ?? null);

export function kindStart(part: PayPart): KindForm {
  const kind = part.kind ?? (part.type === 'DEDUCTION' && part.isStatutory ? 'OLD_STATUTORY' : '');
  return { kind, wageGroup: part.wageGroup ?? '', calc: part.calc ?? 'FIXED', percentOfId: part.percentOfId ?? '', reducedForUnpaid: part.reducedForUnpaid ?? true, marks: marksOf(part, kind) };
}
/** Another kind starts with its own group and marks. */
export const withKind = (part: PayPart, kind: PartKind): Pick<KindForm, 'kind' | 'wageGroup' | 'marks'> => ({ kind, wageGroup: kindOf(kind)?.groups[0] ?? '', marks: marksOf(part, kind) });
/** Only when it changes: a part that somebody has a percentage of already stays as it is. */
export function isNewCalc(part: PayPart, { calc, percentOfId }: CalcForm): boolean {
  const before = kindStart(part);
  return calc !== before.calc || (calc === 'PERCENT' && percentOfId !== before.percentOfId);
}
export const kindProblems = (values: KindForm): Record<string, string> => ({ ...(values.kind ? {} : { kind: 'Choose a kind.' }), ...calcProblem(values) });
export function kindRequest(part: PayPart, values: KindForm): HrRequest {
  const { kind, wageGroup, reducedForUnpaid, marks } = values;
  return change(part.id, {
    kind,
    ...(wageGroup ? { wageGroup } : {}),
    ...(isNewCalc(part, values) ? sentCalc(values) : {}),
    ...(reducedForUnpaid !== (part.reducedForUnpaid ?? true) ? { reducedForUnpaid } : {}),
    ...(marks ? changedMarks(marks, marksOf(part, kind) ?? undefined) : {}),
  });
}
/** There is no version of a part. So a window compares what the list says now with what it was opened with, but for the name, which nothing here hangs on. */
export function isOtherPart(openedWith: PayPart, now: PayPart | undefined): boolean {
  const facts = (part: PayPart) => JSON.stringify([part.isActive, part.isStatutory, part.onlyOwner ?? false, kindStart(part)]);
  return now === undefined || facts(now) !== facts(openedWith);
}

export type AddForm = Omit<KindForm, 'wageGroup'> & { code: string; name: string; type: PartType; isStatutory: boolean };
export const ADD_START: AddForm = { ...AN_AMOUNT, code: '', name: '', type: 'EARNING', kind: '', reducedForUnpaid: true, marks: null, isStatutory: false };
/** A kind belongs to one type. A deduction is always an amount, and no day changes it. */
export const withType = (type: PartType): Partial<AddForm> => ({ ...AN_AMOUNT, type, kind: '', reducedForUnpaid: true, marks: null });
export const withNewKind = (kind: PartKind): Partial<AddForm> => ({ kind, marks: kindOf(kind)?.marks ?? null });
/** As the server writes it. */
export const codeOf = ({ code }: Pick<AddForm, 'code'>) => code.trim().toUpperCase();
export const addProblems = (values: AddForm, hasKinds: boolean): Record<string, string> => ({
  ...(codeOf(values) ? {} : { code: 'Type a code' }), ...(values.name.trim() ? {} : { name: 'Type a name' }), ...(!hasKinds || values.kind ? {} : { kind: 'Choose a kind' }), ...(hasKinds ? calcProblem(values) : {}),
});
export function addRequest(values: AddForm, hasKinds: boolean): HrRequest {
  const { type, kind, calc, reducedForUnpaid, marks, isStatutory } = values;
  const named = { code: codeOf(values), name: values.name.trim(), type };
  const path = '/payroll/components';
  if (!hasKinds) return { path, body: { ...named, isStatutory } };
  return {
    path,
    body: { ...named, kind, ...(calc === 'PERCENT' ? sentCalc(values) : {}), ...(reducedForUnpaid ? {} : { reducedForUnpaid }), ...(marks ? changedMarks(marks, kindOf(kind)?.marks) : {}) },
  };
}
/** A code that is there already is refused without naming the field. */
export function aboutCode(error: unknown): unknown {
  const { code, message, status } = describeError(error);
  return code === 'DUPLICATE_RECORD' ? { response: { status, data: { error: { code, message, details: { field: 'code' } } } } } : error;
}
/** After a lost answer: the part that the first press has added. `before`: the ids that were there when the window opened. */
export const addedMeanwhile = (parts: readonly PayPart[], before: ReadonlySet<string>, values: AddForm) =>
  parts.some(({ id, code, name }) => !before.has(id) && code === codeOf(values) && name === values.name.trim());

export const renameRequest = (part: Pick<PayPart, 'id'>, name: string): HrRequest => change(part.id, { name: name.trim() });
/** Archives it while nobody has it, or takes it out of the archive. */
export const switchRequest = ({ id, isActive }: Pick<PayPart, 'id' | 'isActive'>): HrRequest => change(id, { isActive: !isActive });

/** How many people a refusal is about. Null: the server did not say. */
export function employeeCountOf(error: unknown): number | null {
  const { employeeCount } = refusalDetails(error);
  return typeof employeeCount === 'number' ? employeeCount : null;
}
/** Pay for this part starts after the chosen day: archiving now takes that pay out. The question, and the yes to it, are only about that day. */
export type LaterLines = { lastDay: string; employeeCount: number | null };
export const archiveRequest = ({ id }: Pick<PayPart, 'id'>, lastDay: string, later: LaterLines | null): HrRequest =>
  change(id, { isActive: false, lastDay, ...(later?.lastDay === lastDay ? { confirmLaterLines: true } : {}) });
export const stillHaveText = (count: number | null) => (count ? `${people(count)} still ${count === 1 ? 'has' : 'have'} it in their pay.` : 'Some people still have it in their pay.');
export const laterText = ({ lastDay, employeeCount: count }: LaterLines) =>
  `${count ? people(count) : 'Some people'} ${count === 1 ? 'has' : 'have'} an amount for it that starts after ${formatDate(lastDay)}. ${PART_WORDS.laterGoes}`;
