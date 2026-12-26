import type { Employee, HrFatherOrHusband, HrJobLine } from '@prisma/client';
import type { AccountLine } from '../../employees/bank-accounts';
import { balanceOn, balancesOf, entriesOf, sumOf } from '../../hr-leave/balance';
import type { LeavePerson } from '../../hr-leave/credits';
import type { LeaveStart, TypeFacts } from '../../hr-leave/leave-rules';
import { type FromDay, versionOn } from '../../hr-setup/shift-times';
import type { PayMonth } from '../month-pay';
import { amountsOn, type Parts, type PricedLine } from '../pay-amounts';
import { daysInclusive, formatDay, parseDay } from '../pay-lines';
import { money } from '../statutory/pay-view';
import { accountsOn } from './accounts';
import { detailOf, type SlipLine } from './compare';

/**
 * What is printed on a payslip beside its lines, as it is when the run is sent for review. No database here. It is kept as JSON, so it
 * has only texts, numbers and null; a day is '2027-01-31'. What changes later does not change it.
 */
export type Printed = {
  company: string;
  name: string;
  employeeCode: string;
  fatherOrHusband: { name: string; is: HrFatherOrHusband | null } | null;
  designation: string | null;
  department: string | null;
  shop: string | null;
  /** Which shop that is, for the reports: its name can change. Payslips from before have no id. */
  shopId?: string | null;
  joined: string | null;
  /** As it was known then, in whatever month it lies. */
  lastDay: string | null;
  /** Null on a payslip with nothing but arrears of earlier months. */
  days: SlipDays | null;
  /** The earnings as they were agreed for the last day of the person in the month. Empty where there are no days. */
  rates: { name: string; amount: string; per: 'MONTH' | 'HOUR' }[];
  /** `ending`: of an account number the last digits, never more. */
  account: { way: 'BANK' | 'UPI'; ending: string | null } | null;
  uanEnding: string | null;
  esiEnding: string | null;
  /** Null: no leave is kept here yet. */
  leave: PrintedLeave[] | null;
};
/** The days of the month, and on how many of them the person worked here. `hours`: null when none are behind the pay. */
export type SlipDays = { month: number; employed: number; unpaid: string; hours: string | null };
/** `taken`: in the month. `left`: on the last day of the person in it, before leave that lies ahead; null for days that are not counted. */
type PrintedLeave = { name: string; taken: number; left: number | null };

export type PrintedPerson = Pick<Employee, 'name' | 'employeeCode' | 'fatherOrHusband' | 'fatherOrHusbandName' | 'joiningDate' | 'exitDate'> & {
  jobLines: (FromDay & Pick<HrJobLine, 'designation'> & { department: string | null })[];
  /** With the id and the name of the shop. */
  homeShops: (FromDay & { shopId: string | null; shop: string | null })[];
  pay: PricedLine[];
  accounts: AccountLine[];
  /** The last digits, as they are stored beside the sealed number. */
  uanEnding: string | null;
  esiEnding: string | null;
  /** Null: the company keeps no leave here. */
  leave: { person: LeavePerson; types: TypeFacts[]; start: LeaveStart } | null;
};

/** `lines`: those of the payslip. `accountDay`: the day that counts for the accounts. */
export function printedOf(person: PrintedPerson, company: { name: string; parts: Parts }, lines: readonly SlipLine[], month: PayMonth, accountDay: Date): Printed {
  const { name, employeeCode, fatherOrHusband: is, fatherOrHusbandName, joiningDate, exitDate, uanEnding, esiEnding } = person;
  const [ofMonth, ofHours] = [detailOf(lines, 'MONTH'), detailOf(lines, 'HOURS')];
  const employed = (ofMonth ?? ofHours)?.employed;
  const [first, last] = employed ? [employed.from, employed.to].map(parseDay) : [month.start, month.end];
  const [job, home] = [versionOn(person.jobLines, last), versionOn(person.homeShops, last)];
  const [account] = accountsOn(person.accounts, accountDay);
  return {
    company: company.name, name, employeeCode, fatherOrHusband: fatherOrHusbandName ? { name: fatherOrHusbandName, is } : null,
    designation: job?.designation ?? null, department: job?.department ?? null, shop: home?.shop ?? null, shopId: home?.shopId ?? null,
    joined: joiningDate && formatDay(joiningDate), lastDay: exitDate && formatDay(exitDate),
    days: employed ? { month: month.days, employed: daysInclusive(first, last), unpaid: ofMonth?.unpaidDays ?? '0', hours: (ofHours ?? detailOf(lines, 'EXTRA'))?.hours ?? null } : null,
    rates: !employed ? [] : amountsOn(person.pay, company.parts, last)
      .filter(({ part }) => part.type === 'EARNING')
      .map(({ part, amount, payType }) => ({ name: part.name, amount: money(amount), per: payType === 'HOURLY' ? 'HOUR' : 'MONTH' })),
    account: account ? { way: account.way, ending: account.sealed && account.sealed.hint } : null,
    uanEnding, esiEnding, leave: person.leave && leaveOf(person.leave, month, last, Number(detailOf(lines, 'LEAVE')?.days ?? 0)),
  };
}

/** The types that the person has on the day. Null while the leave of the company has not begun. `paidOut`: the days of earned leave that this payslip pays, which leave the balance with the approval. */
function leaveOf({ person, types, start }: NonNullable<PrintedPerson['leave']>, month: PayMonth, day: Date, paidOut: number): PrintedLeave[] | null {
  if (day < start.from) return null;
  return balancesOf(person, types, start, day).map(({ typeId, name, left }) => {
    const type = types.find(({ id }) => id === typeId)!;
    const entries = entriesOf(person, type, start, day);
    const taken = entries.filter((entry) => ['TAKEN', 'RETURNED'].includes(entry.kind) && entry.day >= month.start && entry.day <= day);
    return { name, taken: sumOf(taken.map(({ days }) => -days)), left: left === null ? null : sumOf([balanceOn(entries, type, start, day), type.kind === 'EARNED' ? -paidOut : 0]) };
  });
}
