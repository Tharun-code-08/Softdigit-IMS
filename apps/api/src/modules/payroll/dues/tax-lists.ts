import type { HrLocalBodyKind, Prisma } from '@prisma/client';
import { type Columns, fill, type Table, withNotes } from '../../../common/spreadsheets/table-file';
import type { Named } from '../../hr-setup-list/setup-facts';
import { monthInWords } from '../pay-months';
import type { PtPart } from './tax-dues';
import type { LeftOutReason, WelfareCounts } from './welfare-fund';

/** The lists for the offices, to type from. None of them is an official form. No database here. */

/** `pan`: whole, as the file for PF has the whole UAN. */
export type ListedPerson = {
  employeeId: string; name: string; employeeCode: string; gender: string | null; email: string | null; phone: string | null; pan: string | null; department: string | null; designation: string | null;
};
type People = (employeeId: string) => ListedPerson;

/** The rows of one person stay in their order. */
const byName = <T extends { person: ListedPerson }>(rows: T[]) => rows.sort((a, b) => a.person.name.localeCompare(b.person.name) || a.person.employeeId.localeCompare(b.person.employeeId));
const text = (value: string | null) => value ?? '';
/** Numbers, so that Excel can add them up. */
const amount = (value: Prisma.Decimal) => value.toNumber();
/** Whoever gets the file does not see the page. `count`: people who are left out. */
const leftOutNote = (count: number) => (count ? [`${count} ${count === 1 ? 'person is' : 'people are'} in the Owner's run and not in this list. Only the Owner sees this pay.`] : []);

type PtRow = { person: ListedPerson; income: number | null; tax: Prisma.Decimal };
/** The nine columns that Chennai asks for, in its order. */
const CHENNAI: Columns<PtRow> = [
  ['Name', ({ person }) => person.name], ['Employee ID', ({ person }) => person.employeeCode], ['Gender', ({ person }) => text(person.gender)], ['Email', ({ person }) => text(person.email)],
  ['Mobile', ({ person }) => text(person.phone)], ['PAN', ({ person }) => text(person.pan)], ['Department', ({ person }) => text(person.department)], ['Designation', ({ person }) => text(person.designation)],
  ['Half-yearly gross', ({ income }) => income ?? ''],
];
const placeColumns = ({ name }: Named, halfYear: string): Columns<PtRow> => [
  ['Name', ({ person }) => person.name], ['Employee number', ({ person }) => person.employeeCode], ['Designation', ({ person }) => text(person.designation)], ['Place', () => name], ['Half-year', () => halfYear],
  ['Income of half a year', ({ income }) => income ?? ''], ['Tax', ({ tax }) => amount(tax)],
];

/** Professional tax of one place, each person once. `halfYear`: in words. `before`: as takenBefore says it. */
export function placeTable(parts: readonly PtPart[], place: Named & { kind: HrLocalBodyKind | null }, halfYear: string, people: People, inOwnersRun: number, before: Date | null): Table {
  const rows = new Map<string, PtRow>();
  for (const { employeeId, income, tax } of parts.filter((part) => part.place.id === place.id)) {
    const before = rows.get(employeeId);
    rows.set(employeeId, { person: people(employeeId), income: before?.income ?? income, tax: before ? before.tax.plus(tax) : tax });
  }
  return withNotes(fill(byName([...rows.values()]), place.kind === 'CHENNAI' ? CHENNAI : placeColumns(place, halfYear)), [...leftOutNote(inOwnersRun), ...(before ? [`Tax that was taken before ${monthInWords(before)} is not in this amount.`] : [])]);
}

const REASONS: Record<LeftOutReason, string> = {
  MANAGER: 'Mainly in management', SUPERVISOR: 'Supervisor with higher wages', APPRENTICE: 'Apprentice', PART_TIME: 'Part-time', TOO_FEW_DAYS: 'Employed here for too few days',
};
/** Somebody who counts for the fund, and for whom nothing is in the amount of the due. */
export type WithoutShare = { employeeId: string; why: string };
/** The four head counts, and below them by name who is left out and why, and who is not in the amount. */
export function fundTable({ total, leftOut, notRecovered, recovered, leftOutPeople }: WelfareCounts, withoutShare: readonly WithoutShare[], people: People, inOwnersRun: number): Table {
  const names = byName(leftOutPeople.map(({ employeeId, reason }) => ({ person: people(employeeId), reason })));
  return withNotes({
    columns: ['What', 'People', 'Employee number', 'Why'],
    rows: [
      ['Employees on the last day', total, '', ''], ['Left out of the fund', leftOut, '', ''], ['Share not taken from the pay', notRecovered, '', ''], ['Share taken from the pay', recovered, '', ''],
      ...names.map(({ person, reason }) => [`Left out: ${person.name}`, '', person.employeeCode, REASONS[reason]]),
      ...byName(withoutShare.map(({ employeeId, why }) => ({ person: people(employeeId), why }))).map(({ person, why }) => [`Not in the amount: ${person.name}`, '', person.employeeCode, why]),
    ],
  }, leftOutNote(inOwnersRun));
}

type IncomeRow = { employeeId: string; month: string; pay: Prisma.Decimal; tax: Prisma.Decimal };
/** Income tax by person and salary month. `month`: in words. */
export function incomeTaxTable(rows: readonly IncomeRow[], people: People, inOwnersRun: number): Table {
  const columns: Columns<IncomeRow & { person: ListedPerson }> = [
    ['Name', ({ person }) => person.name], ['Employee number', ({ person }) => person.employeeCode], ['PAN', ({ person }) => text(person.pan)], ['Pay for', ({ month }) => month],
    ['Taxable pay', ({ pay }) => amount(pay)], ['Income tax', ({ tax }) => amount(tax)],
  ];
  return withNotes(fill(byName(rows.map((row) => ({ ...row, person: people(row.employeeId) }))), columns), leftOutNote(inOwnersRun));
}
