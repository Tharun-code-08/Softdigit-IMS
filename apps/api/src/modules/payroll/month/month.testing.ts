import { type HrLegalGroup, type HrLocalBodyKind, type HrPayInputKind, type PayslipLineKind, Prisma, type SalaryWageGroup } from '@prisma/client';
import { PAY_LAW } from '../../hr-settings/law-rows.testing';
import { payMonth } from '../month-pay';
import { type PricedEntry, pricedLines } from '../pay-amounts';
import { parseDay } from '../pay-lines';
import { monthStart } from '../pay-months';
import type { EsiLine, PfLine } from '../statutory/covers';
import type { TaxPlace, TaxShop } from '../statutory/professional-tax';
import { type MonthLine, type MonthPart, NO_MARKS } from './month-lines';
import type { MonthCompany, MonthPerson } from './person-month';
import type { MonthInput } from './typed-inputs';

/** Parts, people and typed inputs for the specs of a month. The pay itself comes from `entry` in pay-entries.testing.ts. */
const part = (id: string, name: string, kind: MonthPart['kind'], more: Partial<MonthPart> = {}): MonthPart =>
  ({ id, name, kind, type: 'EARNING', wageGroup: 'FULL', percentOfId: null, reducedForUnpaid: true, countsForPt: null, taxable: null, ...more });
const DEDUCTION = { type: 'DEDUCTION', wageGroup: null } as const;
const ALLOWANCE = { wageGroup: 'ALLOWANCE' } as const;

export const PARTS: ReadonlyMap<string, MonthPart> = new Map([
  part('basic', 'Basic pay', 'BASIC'),
  part('rent', 'House rent', 'HOUSE_RENT', { ...ALLOWANCE, percentOfId: 'basic' }),
  part('house', 'Housing', 'HOUSE_RENT', ALLOWANCE),
  part('travel', 'Travel', 'TRAVEL', ALLOWANCE),
  part('phone', 'Phone', 'TRAVEL', { ...ALLOWANCE, reducedForUnpaid: false }),
  part('bills', 'Bills', 'BILL_REFUND', { wageGroup: 'NEVER' }),
  part('bonus', 'Festival bonus', 'BONUS', ALLOWANCE),
  part('special', 'Special pay', null, { wageGroup: null }),
  part('union', 'Union fee', 'UNION', DEDUCTION),
  part('damage', 'Damage', 'DAMAGE', DEDUCTION),
  part('pf', 'PF', 'OLD_STATUTORY', DEDUCTION),
].map((one) => [one.id, one]));

/** A place with the amounts that hold from a day on. */
export const taxPlace = (name: string, kind: HrLocalBodyKind, amounts: number[], from = '2026-10-01'): TaxPlace => ({ id: name, name, kind, rates: [{ validFrom: parseDay(from), amounts }] });
export const MADURAI = taxPlace('Madurai', 'TOWN', [0, 135, 315, 690, 1025, 1250]);
export const CHENNAI = taxPlace('Chennai', 'CHENNAI', [0, 180, 425, 930, 1025, 1250]);
export const VILLAGE = taxPlace('Karadipatti', 'VILLAGE', [0, 60, 150, 300, 450, 600]);
/** The shop is known by its place, or is T. Nagar. */
export const shopIn = (place: TaxPlace | null, more: Partial<TaxShop> = {}): TaxShop => ({ id: place?.id ?? 'T. Nagar', name: place?.name ?? 'T. Nagar', state: 'TN', place, ...more });
export const shopsIn = (...shops: TaxShop[]): ReadonlyMap<string, TaxShop> => new Map(shops.map((shop) => [shop.id, shop]));

/** Not registered for PF or ESI. Its one shop is in a town. */
export const COMPANY: MonthCompany = { parts: PARTS, law: PAY_LAW, pfSince: null, esiSince: null, firstMonth: monthStart('2026-10'), defaultShopId: 'Madurai', shops: shopsIn(shopIn(MADURAI)), mostPeople: 0, attendance: null, daysBefore: null };
export const REGISTERED: MonthCompany = { ...COMPANY, pfSince: parseDay('2020-04-01'), esiSince: parseDay('2020-04-01') };
/** Decisions from a month such as '2026-11' on. */
export const pfFrom = (month: string, cover: PfLine['cover']): PfLine => ({ month: monthStart(month), cover, employeeOn: 'CEILING', employerOn: 'CEILING', proposed: null });
export const esiFrom = (month: string, cover: EsiLine['cover'], until: string | null = null): EsiLine => ({ month: monthStart(month), cover, until: until ? parseDay(until) : null, proposed: null });
export const IN_BOTH = { pfCovers: [pfFrom('2026-10', 'PF_AND_PENSION')], esiCovers: [esiFrom('2026-10', 'IN')] };

/** Lines of a payslip. */
const line = { source: 'RULE', componentId: null, inputId: null, owedId: null, detail: null } as const;
export const earning = (amount: number | string, wageGroup: SalaryWageGroup = 'FULL'): MonthLine => ({ ...line, kind: 'OTHER', name: 'Pay', type: 'EARNING', wageGroup, countsForPt: true, taxable: true, amount: new Prisma.Decimal(amount) });
export const deduction = (kind: PayslipLineKind, amount: number | string, more: Partial<MonthLine> = {}): MonthLine => ({ ...line, kind, name: kind, type: 'DEDUCTION', wageGroup: null, ...NO_MARKS, amount: new Prisma.Decimal(amount), ...more });

export const november = payMonth(2026, 11);
export const december = payMonth(2026, 12);
export const january = payMonth(2027, 1);

let typed = 0;
function input(kind: HrPayInputKind, more: Partial<MonthInput>): MonthInput {
  typed += 1;
  return { id: `input ${typed}`, kind, componentId: null, amount: null, number: null, missedMonth: null, paidBy: null, consent: null, enteredAt: new Date(parseDay('2026-11-01').getTime() + typed), ...more };
}
/** Something typed for the month: a number of days or hours, or an amount, with the part it belongs to. */
export const numberOf = (kind: HrPayInputKind, number: number | string): MonthInput => input(kind, { number: new Prisma.Decimal(number) });
export const amountOf = (kind: HrPayInputKind, amount: number | string, componentId: string | null = null): MonthInput => input(kind, { amount: new Prisma.Decimal(amount), componentId });
/** PF of an earlier month such as '2027-01'. With a consent the employee pays. */
export const missedOf = (month: string, consent: string | null = null): MonthInput => input('PF_MISSED', { missedMonth: monthStart(month), paidBy: consent ? 'EMPLOYEE' : 'COMPANY', consent });

/** A line of the job of somebody who works full time. Without a day it holds from any day. */
export const jobFrom = (day: string | null, legalGroup: HrLegalGroup | null, more: Partial<MonthPerson['jobLines'][number]> = {}): MonthPerson['jobLines'][number] =>
  ({ validFrom: day ? parseDay(day) : null, legalGroup, employmentType: 'FULL_TIME', apprentice: false, ...more });

/** Asha, who has worked here for years, with this pay and these inputs. She is free from professional tax, unless a test says otherwise. */
export const personWith = (entries: PricedEntry[], inputs: MonthInput[] = [], more: Partial<MonthPerson> = {}): MonthPerson => ({
  id: 'asha', name: 'Asha Rao', employeeCode: 'E-1', payType: 'MONTHLY', status: 'ACTIVE', isActive: true, joiningDate: parseDay('2024-03-04'), exitDate: null,
  notPaidFrom: null, jobLines: [jobFrom(null, null)], lines: pricedLines(entries), inputs, pfCovers: [], esiCovers: [], owed: [], advances: [], overpaid: [], finished: [],
  homeShops: [], isFree: true, choices: [], totals: null, finishedTax: [], hasPan: true, ...more,
});
