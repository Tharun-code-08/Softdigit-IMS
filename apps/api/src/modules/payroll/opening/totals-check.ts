import { createHash } from 'node:crypto';
import { type Employee, type HrOpeningTotals, Prisma } from '@prisma/client';
import { CellProblem, type CellReader, type CheckedRow, checkedList, filledRows, NUMBER_COLUMN, peopleIn, readHeader, Row, same, type Sheet } from '../../../common/spreadsheets/list-file';
import { type LawRow, lawOn, TAMIL_NADU } from '../../hr-settings/law-values';
import { inWords } from '../../hr-setup/refusals';
import { type Employment, workingPeriod } from '../../hr-setup/roster-day';
import { dayBefore, formatDay } from '../pay-lines';
import { monthInWords, monthsLater } from '../pay-months';
import { rupees } from '../statutory/covers';
import { halvesInWords, totalsColumns, type TotalsField, totalsSpan } from './totals-span';

/**
 * Checks a file with what each person was paid before the first month of the new payroll. No database here: the cells and what the
 * company has go in, every problem of every row comes out, and beside it the totals as they would be saved.
 */
export type Totals = Pick<HrOpeningTotals, TotalsField>;
export type TotalsPerson = Pick<Employee, 'id' | 'employeeCode' | 'name'> & Employment & {
  notPaidFrom: Date | null;
  /** Whether the pay is hidden from whoever sends the file. */
  isHidden: boolean;
  /** Free from professional tax. */
  taxFree: boolean;
  saved: (Totals & Pick<HrOpeningTotals, 'firstMonth'>) | null;
};
export type TotalsCompany = {
  firstMonth: Date;
  law: readonly LawRow[];
  people: readonly TotalsPerson[];
  /** The records of the person who sends the file. None for the Owner, who may enter their own. */
  own: readonly string[];
  /** Whether this person may hear who is free from professional tax. Nobody else is warned about the tax of anybody, or a warning that is not there would say it. */
  tellsTaxFree: boolean;
};
type CheckedTotals = { checked: string; people: number; changed: number; errors: number; warnings: number; rows: CheckedRow[] };

export const TOTALS_FIELDS = ['pay', 'payWithoutBonus', 'incomeTax', 'ptFirstHalf', 'ptSecondHalf', 'lastYearPay'] as const satisfies readonly TotalsField[];
const TAX_FIELDS = ['ptFirstHalf', 'ptSecondHalf'] as const;
const isTax = (field: TotalsField) => field === 'ptFirstHalf' || field === 'ptSecondHalf';
const ZERO = new Prisma.Decimal(0);

const WRONG = { BAD_AMOUNT: 'Type an amount such as 145000 or 145000.50.', MORE_THAN_PAY: 'This cannot be more than the salary.' } as const;
type Wrong = { field: TotalsField; code: keyof typeof WRONG | 'NOT_ASKED'; text: string };

/** The digits in groups of two or three, and at the end three, or without groups. */
const AMOUNT = /^₹?\s*(\d+|\d{1,3}(?:,\d{2,3})*,\d{3})(\.\d+)?$/;

/** What a formula leaves behind is rounded: 145000.49999999997 is 145000.50. */
export const amountOf: CellReader<Prisma.Decimal> = ({ kind, text }) => {
  const typed = kind === 'number' ? text : kind === 'text' && AMOUNT.test(text) ? text.replace(/[₹,\s]/g, '') : null;
  const amount = typed === null ? null : new Prisma.Decimal(typed);
  const rounded = amount?.toDecimalPlaces(2);
  if (!amount || !rounded || rounded.lt(0) || amount.minus(rounded).abs().gte('0.000001')) throw new CellProblem('BAD_AMOUNT', WRONG.BAD_AMOUNT);
  return rounded.abs();
};
/** The same, or in words that nothing was taken yet. */
export const taxOf: CellReader<Prisma.Decimal> = (cell) => (same(cell.text) === 'not taken yet' ? ZERO : amountOf(cell));

/** Totals that cannot be, for the file and for one person typed in. */
export function wrongTotals(totals: Totals, firstMonth: Date): Wrong[] {
  const { fields } = totalsSpan(firstMonth);
  const wrong = (field: TotalsField, code: keyof typeof WRONG): Wrong => ({ field, code, text: WRONG[code] });
  return TOTALS_FIELDS.flatMap((field) => {
    const amount = totals[field];
    if (!amount) return [];
    if (!fields.includes(field)) return amount.isZero() ? [] : { field, code: 'NOT_ASKED', text: `With ${monthInWords(firstMonth)} as the first month this is not asked for. Leave it at 0.` };
    // More does not fit into the column.
    if (amount.isNegative() || amount.dp() > 2 || amount.gte(isTax(field) ? 1e6 : 1e12)) return wrong(field, 'BAD_AMOUNT');
    return (field === 'payWithoutBonus' || field === 'incomeTax') && amount.gt(totals.pay) ? wrong(field, 'MORE_THAN_PAY') : [];
  });
}

type InFirstMonth = Employment & Pick<TotalsPerson, 'name' | 'notPaidFrom'>;
/** Why nobody asks for the totals of a person; null: they work here in the first month, and did before. */
export function whyNoTotals({ name, joiningDate, notPaidFrom, ...person }: InFirstMonth, firstMonth: Date): string | null {
  const month = monthInWords(firstMonth);
  if (joiningDate && joiningDate >= firstMonth) return `${name} did not work here before ${inWords(firstMonth)}.`;
  if (!workingPeriod({ ...person, joiningDate }, firstMonth, dayBefore(monthsLater(firstMonth, 1)))) return `${name} does not work here in ${month}.`;
  return notPaidFrom && notPaidFrom <= firstMonth ? `${name} is not paid through payroll in ${month}.` : null;
}
export const belongsInTotals = (person: InFirstMonth, firstMonth: Date): boolean => whyNoTotals(person, firstMonth) === null;

/** Throws only what concerns the file as a whole. `checksum`: of the file. */
export function checkTotals(sheet: Sheet, checksum: string, company: TotalsCompany): { result: CheckedTotals; people: { employeeId: string; totals: Totals }[] } {
  const { firstMonth, own } = company;
  const columns = totalsColumns(firstMonth);
  const header = readHeader(sheet, columns.map(({ name }) => name), [NUMBER_COLUMN]);
  const rows = filledRows(sheet, header).map(({ number, cells }) => new Row(number, cells, header.columnOf));
  const found = peopleIn(rows, header, company.people, (person) => {
    // First, because anything else would tell something about them.
    if (own.includes(person.id)) return { code: 'OWN_RECORD', text: 'The Owner enters this. Delete the row.' };
    if (person.isHidden) return { code: 'PAY_HIDDEN', text: 'The Owner enters this. Delete the row.' };
    const why = whyNoTotals(person, firstMonth);
    return why ? { code: 'NOT_HERE_THEN', text: `${why} Delete the row.` } : null;
  });
  const columnOf = new Map(columns.flatMap(({ name, field }) => (field ? [[field, name] as const] : [])));
  const people = found.flatMap(({ row, person }) => {
    const totals = totalsOf(row, person, columnOf, company);
    return totals ? [{ person, totals }] : [];
  });

  const changed = people.filter(({ person: { saved }, totals }) => saved?.firstMonth.getTime() !== firstMonth.getTime() || inWriting(saved).join() !== inWriting(totals).join());
  const { people: count, ...problems } = checkedList(header, rows);
  const result = { people: count, changed: changed.length, ...problems };
  // Also names what the numbers of the file stand for here, and what is here now: both can be something else at the save.
  const meant = people.map(({ person: { id, saved }, totals }) => [id, inWriting(totals), saved && [formatDay(saved.firstMonth), inWriting(saved)]]);
  const checked = createHash('sha256').update(JSON.stringify([checksum, formatDay(firstMonth), result, meant])).digest('hex');
  return { result: { checked, ...result }, people: people.map(({ person, totals }) => ({ employeeId: person.id, totals })) };
}

const inWriting = (totals: Totals) => TOTALS_FIELDS.map((field) => totals[field]?.toFixed(2) ?? null);

/**
 * The totals of one row. An empty cell leaves what is saved for the same first month, so a file can hold a single column. Null
 * when they cannot be saved: then the row says why.
 */
function totalsOf(row: Row<string>, person: TotalsPerson, columnOf: ReadonlyMap<TotalsField, string>, { firstMonth, law, tellsTaxFree }: TotalsCompany): Totals | null {
  const saved = person.saved?.firstMonth.getTime() === firstMonth.getTime() ? person.saved : null;
  const errorsBefore = row.problems.filter(({ kind }) => kind === 'ERROR').length;
  const read = (field: TotalsField, whenEmpty: () => Prisma.Decimal | null): Prisma.Decimal | null => {
    const column = columnOf.get(field);
    if (!column || row.isEmpty(column)) return saved ? saved[field] : column ? whenEmpty() : null;
    return row.read(column, isTax(field) ? taxOf : amountOf);
  };
  const needed = (field: TotalsField) => read(field, () => { row.error(columnOf.get(field)!, 'NEEDED', 'Type the salary, or 0.'); return null; }) ?? ZERO;
  const orEmpty = (field: TotalsField) => read(field, () => null);
  const totals: Totals = {
    pay: needed('pay'), payWithoutBonus: needed('payWithoutBonus'), incomeTax: orEmpty('incomeTax') ?? ZERO,
    ptFirstHalf: orEmpty('ptFirstHalf'), ptSecondHalf: orEmpty('ptSecondHalf'), lastYearPay: orEmpty('lastYearPay'),
  };
  const hasErrors = () => row.problems.filter(({ kind }) => kind === 'ERROR').length > errorsBefore;
  // Only once every cell is an amount: otherwise it would be compared with something that nobody typed.
  if (!hasErrors()) for (const { field, code, text } of wrongTotals(totals, firstMonth)) row.error(columnOf.get(field)!, code, text);
  if (hasErrors()) return null;
  warnAbout(row, person, totals, columnOf, { firstMonth, law, tellsTaxFree });
  return totals;
}

function warnAbout(row: Row<string>, { joiningDate, taxFree }: TotalsPerson, totals: Totals, columnOf: ReadonlyMap<TotalsField, string>, { firstMonth, law, tellsTaxFree }: Pick<TotalsCompany, 'firstMonth' | 'law' | 'tellsTaxFree'>): void {
  const taxColumns = TAX_FIELDS.flatMap((field) => { const column = columnOf.get(field); return column ? [{ field, column }] : []; });
  const halves = halvesInWords(firstMonth);
  if (tellsTaxFree && !taxFree) {
    for (const { field, column } of taxColumns) if (!totals[field]) row.warn(column, 'TAX_NOT_SAID', `Nobody has said what was taken for ${halves[field]}. Type it, or: Not taken yet.`);
  }
  const taken = TAX_FIELDS.reduce((sum, field) => sum.plus(totals[field] ?? 0), ZERO);
  const most = lawOn(law, 'PT_LIMIT', TAMIL_NADU, firstMonth)?.yearly;
  const last = taxColumns.at(-1);
  if (last && most && taken.gt(most)) row.warn(last.column, 'TAX_OVER_LIMIT', `${rupees(taken)} together. The most for one tax year is ${rupees(most)}.`);
  const wasHere = !joiningDate || joiningDate <= totalsSpan(firstMonth).lastYear.to;
  if (!totals.lastYearPay && wasHere) row.warn(columnOf.get('lastYearPay')!, 'NO_LAST_YEAR', "Without last year's pay HR picks the professional tax by hand.");
}
