import type { HrLocalBodyKind } from '@prisma/client';
import { lawOn, TAMIL_NADU, type LawRow, type LawValues } from '../../hr-settings/law-values';
import { refused } from '../../hr-setup/refusals';
import { FIRST_PAY_MONTH, halfYearStart, monthsLater, monthStart } from '../pay-months';

const BANDS = 6;
/** In months. */
const HALF_YEAR = 6;

/** A place as it is stored. Chennai is known by its kind or by its name, and has amounts of its own. */
export const bodyOf = ({ kind, name }: { kind: HrLocalBodyKind; name: string }): { kind: HrLocalBodyKind; name: string } =>
  (kind === 'CHENNAI' || name.trim().toLowerCase() === 'chennai' ? { kind: 'CHENNAI', name: 'Chennai' } : { kind, name });

/** Professional tax goes to a town, to Chennai or to a village. No database here. This is what the law says for each on a day. */
export const professionalTax = (law: LawRow[], kind: HrLocalBodyKind, day: Date): LawValues['PT_TOWN'] | null => lawOn(law, `PT_${kind}`, TAMIL_NADU, day);

/** The amounts that HR starts from and compares with a document of the place. Null: the law gives none, or they are not certain. */
export function startAmounts(law: LawRow[], { kind, name }: { kind: HrLocalBodyKind; name: string }, day: Date): number[] | null {
  const tax = professionalTax(law, kind, day);
  if (!tax || tax.notFor?.some((town) => name.toLowerCase().includes(town.toLowerCase()))) return null;
  return tax.amounts;
}

/** What HR confirms for a place: an amount for each band, for a half-year. `yearlyLimit` is the most the law allows. */
export function assertAmounts(amounts: number[], yearlyLimit: number): void {
  const most = yearlyLimit / 2;
  const wrong = (message: string) => refused('amounts', message);
  if (amounts.length !== BANDS) throw wrong('Enter six amounts, one for each band.');
  if (!amounts.every((amount) => Number.isInteger(amount) && amount >= 0)) throw wrong('Enter whole rupees, 0 or more.');
  if (amounts.some((amount, band) => amount < amounts[band - 1])) throw wrong('An amount cannot be lower than the one before it.');
  if (amounts[BANDS - 1] > most) throw wrong(`An amount can be at most ${most.toLocaleString('en-IN')} rupees for a half-year.`);
}

/** The first days of the half-years that HR can confirm: from that of the first possible month to the coming one, newest first. */
export function halfYears(today: Date): Date[] {
  const starts: Date[] = [];
  const coming = monthsLater(halfYearStart(today), HALF_YEAR);
  for (let start = monthStart(FIRST_PAY_MONTH); start <= coming; start = monthsLater(start, HALF_YEAR)) starts.unshift(start);
  return starts;
}
