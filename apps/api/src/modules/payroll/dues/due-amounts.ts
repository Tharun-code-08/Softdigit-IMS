import { type PayslipStatutory, Prisma } from '@prisma/client';
import type { NumberMark } from '../../employees/employee-secrets';
import { lawOn, type LawRow, TAMIL_NADU } from '../../hr-settings/law-values';
import type { LineDetail } from '../month/month-lines';
import { payMonth, type PayMonth } from '../month-pay';
import { pfAdminCharge } from '../statutory/contributions';
import { dueNextMonth } from './due-days';
import { arrearsOf, isSplitAnew, type PfAmounts, wholeRupees } from './pf-fields';

/** What a company owes for PF and ESI of a salary month, added up from its payslips. No database here. */

const ZERO = new Prisma.Decimal(0);
/** `isOwners`: only the Owner sees it, because of the run or of the person. `payslipId`: which one brings it. `isBooked`: the run of that has an entry in the books. */
type Whose = { employeeId: string; isOwners: boolean; payslipId?: string; isBooked?: boolean };
/**
 * `pf`: as the file has it. `chargedOn`: the wages for the admin charge, which are those that the employee pays on. `ofWholeMonth`: the
 * wages are all of the month, though the shares are only what was missing. Otherwise they are what this payslip added.
 */
export type PfPart = Whose & { pf: PfAmounts; insurance: Prisma.Decimal; chargedOn: Prisma.Decimal; ofWholeMonth?: true };
export type EsiPart = Whose & { employee: Prisma.Decimal; employer: Prisma.Decimal };

type PfRow = Pick<PayslipStatutory, 'pfEmployeeOn' | 'pfEmployerOn' | 'pfWages' | 'pensionWages' | 'insuranceWages' | 'pfEmployee' | 'pension' | 'pfEmployer' | 'insurance'>;
/** Null for somebody who is not in PF. The file wants the wages that the company pays on: the insurance is on the same when only the employee pays on more. */
export function pfPart(row: PfRow, whose: Whose): PfPart | null {
  if (!row.pfWages) return null;
  const onlyEmployee = row.pfEmployeeOn === 'FULL_PAY' && row.pfEmployerOn === 'CEILING';
  return {
    ...whose, insurance: row.insurance!, chargedOn: row.pfWages,
    pf: { pfWages: onlyEmployee ? row.insuranceWages! : row.pfWages, pensionWages: row.pensionWages!, insuranceWages: row.insuranceWages!, employeeShare: row.pfEmployee!, pensionPart: row.pension!, employerShare: row.pfEmployer! },
  };
}

/** PF that was missed and is paid later: it belongs to its own month. Which wages counted follows from the amounts and the ceiling of then. */
export function missedPfPart(detail: Extract<LineDetail, { of: 'PF_MISSED' }>, whose: Whose, law: readonly LawRow[]): PfPart {
  const { end } = monthOfText(detail.month);
  const [wages, employee, pension, employer, insurance] = [detail.wages, detail.employee, detail.pension, detail.employer, detail.insurance].map((amount) => new Prisma.Decimal(amount));
  const base = Prisma.Decimal.min(wages, lawOn(law, 'PF_CEILING', TAMIL_NADU, end)!.monthly);
  const onBase = wholeRupees(base.times(lawOn(law, 'PF_RATE', TAMIL_NADU, end)!.employer).div(100));
  const pfWages = employer.plus(pension).gt(onBase) ? wages : base;
  return { ...whose, ofWholeMonth: true, insurance, chargedOn: wages, pf: { pfWages, pensionWages: pension.isZero() ? ZERO : base, insuranceWages: base, employeeShare: employee, pensionPart: pension, employerShare: employer } };
}

export const monthOfText = (month: string): PayMonth => payMonth(Number(month.slice(0, 4)), Number(month.slice(5, 7)));

/** Several payslips can hold something of one month. The shares add up, and the wages of the month count once, also when PF that was missed was taken in two steps. */
export function pfByPerson(parts: readonly PfPart[]): Map<string, PfPart> {
  const people = new Map<string, PfPart>();
  for (const part of [...parts.filter(({ ofWholeMonth }) => !ofWholeMonth), ...parts.filter(({ ofWholeMonth }) => ofWholeMonth)]) {
    const before = people.get(part.employeeId);
    const wages = (was: Prisma.Decimal, now: Prisma.Decimal) => (part.ofWholeMonth ? Prisma.Decimal.max(was, now) : was.plus(now));
    people.set(part.employeeId, before ? {
      ...part, isOwners: before.isOwners || part.isOwners, insurance: before.insurance.plus(part.insurance), chargedOn: wages(before.chargedOn, part.chargedOn),
      pf: {
        ...plus(before.pf, part.pf), pfWages: wages(before.pf.pfWages, part.pf.pfWages), pensionWages: wages(before.pf.pensionWages, part.pf.pensionWages),
        insuranceWages: wages(before.pf.insuranceWages, part.pf.insuranceWages),
      },
    } : part);
  }
  return people;
}

const KEYS = ['pfWages', 'pensionWages', 'insuranceWages', 'employeeShare', 'pensionPart', 'employerShare'] as const satisfies (keyof PfAmounts)[];
export const plus = (a: PfAmounts, b: PfAmounts) => Object.fromEntries(KEYS.map((key) => [key, a[key].plus(b[key])])) as PfAmounts;

export type DueLine = { name: string; amount: Prisma.Decimal };
const sum = (amounts: Prisma.Decimal[]) => amounts.reduce((all, amount) => all.plus(amount), ZERO);
export const totalOf = (lines: readonly Pick<DueLine, 'amount'>[]) => sum(lines.map(({ amount }) => amount));

/** What is due for PF of a month, for the people given. The admin charge is on all of them together. */
export function pfDue(parts: readonly PfPart[], law: readonly LawRow[], { end }: PayMonth): DueLine[] {
  return [
    { name: "Employees' share", amount: sum(parts.map(({ pf }) => pf.employeeShare)) }, { name: 'Provident fund, paid by the company', amount: sum(parts.map(({ pf }) => pf.employerShare)) },
    { name: 'Pension', amount: sum(parts.map(({ pf }) => pf.pensionPart)) }, { name: 'Insurance', amount: sum(parts.map(({ insurance }) => insurance)) },
    { name: 'Admin charge', amount: pfAdminCharge(sum([...pfByPerson(parts).values()].map(({ chargedOn }) => chargedOn)), law, end) },
  ];
}

export const esiDue = (parts: readonly EsiPart[]): DueLine[] => [
  { name: "Employees' share", amount: sum(parts.map(({ employee }) => employee)) }, { name: 'Share of the company', amount: sum(parts.map(({ employer }) => employer)) },
];

/** The last day by the law, which is asked on the first day of the month in which it is due. Null when it says nothing for then. */
export function dueByLaw(kind: 'PF' | 'ESI', month: PayMonth, law: readonly LawRow[]): Date | null {
  const rule = lawOn(law, kind === 'PF' ? 'PF_DUE' : 'ESI_DUE', TAMIL_NADU, dueNextMonth(month, 1));
  return rule && dueNextMonth(month, rule.day);
}

/** The amounts of one person in a file, as texts: they are kept as JSON. `uan`: under which number, which nobody can read from it. */
export type FiledPerson = { employeeId: string; uan?: NumberMark } & Record<keyof PfAmounts, string>;
export const toFiled = (employeeId: string, amounts: PfAmounts, uan?: NumberMark): FiledPerson => ({ employeeId, ...(uan && { uan }), ...(Object.fromEntries(KEYS.map((key) => [key, amounts[key].toFixed(0)])) as Record<keyof PfAmounts, string>) });
const fromFiled = (filed: FiledPerson) => Object.fromEntries(KEYS.map((key) => [key, new Prisma.Decimal(filed[key])])) as PfAmounts;

/** What was filed for each person, all files together. */
function filedBefore(filed: readonly FiledPerson[]): Map<string, PfAmounts> {
  const before = new Map<string, PfAmounts>();
  for (const person of filed) {
    const [amounts, other] = [fromFiled(person), before.get(person.employeeId)];
    before.set(person.employeeId, other ? plus(other, amounts) : amounts);
  }
  return before;
}

/** Whose share of the company is split in another way than it was filed. */
export function splitAnew(people: Iterable<PfPart>, filed: readonly FiledPerson[]): Set<string> {
  const before = filedBefore(filed);
  return new Set([...people].flatMap(({ employeeId, pf: now }) => {
    const was = before.get(employeeId);
    return was && isSplitAnew({ now, filed: was }) ? [employeeId] : [];
  }));
}

export type OpenForFile = { month: PfPart[]; arrears: { employeeId: string; pf: PfAmounts }[] };
/**
 * Who has to go into a file. `filed`: what approved returns hold. Somebody who is in none goes into a file of the month, with
 * everything; for the others only what came on top since, in the file of arrears.
 */
export function openForFile(people: Iterable<PfPart>, filed: readonly FiledPerson[]): OpenForFile {
  const before = filedBefore(filed);
  const open: OpenForFile = { month: [], arrears: [] };
  for (const person of people) {
    const was = before.get(person.employeeId);
    if (!was) open.month.push(person);
    else {
      const pf = arrearsOf([{ now: person.pf, filed: was }]);
      if (KEYS.some((key) => !pf[key].isZero())) open.arrears.push({ employeeId: person.employeeId, pf });
    }
  }
  return open;
}

export type DueState = 'OPEN' | 'PART' | 'PAID' | 'LATE';
/** What is owed until when. The places of a professional tax can have different days; a payment does not say for which one it is, so it counts for the first ones. */
export type ByDay = readonly { amount: Prisma.Decimal; day: Date | null }[];
/** `paid`: without interest and fee. Late when less was paid than what had to be by yesterday. */
export function stateOf(byDay: ByDay, paid: Prisma.Decimal, today: Date): DueState {
  if (paid.gte(totalOf(byDay))) return 'PAID';
  if (paid.lt(totalOf(byDay.filter(({ day }) => day && today > day)))) return 'LATE';
  return paid.isZero() ? 'OPEN' : 'PART';
}
/** The first day by which more has to be paid. With everything paid it is the last one. Null: nobody knows it. */
export function openDay(byDay: ByDay, paid: Prisma.Decimal): Date | null {
  const known = byDay.flatMap(({ day }) => day ?? []).sort((a, b) => a.getTime() - b.getTime());
  return known.find((day) => paid.lt(totalOf(byDay.filter((one) => one.day && one.day <= day)))) ?? (paid.lt(totalOf(byDay)) ? null : (known.at(-1) ?? null));
}
