import type { PayslipLine, Prisma } from '@prisma/client';
import { counted } from '../../hr-setup-list/setup-lines';
import { type LineDetail, sum } from '../month/month-lines';
import { daysInclusive, parseDay } from '../pay-lines';
import { groupBy } from '../run-staff';
import { rupees } from '../statutory/covers';

/** What is another one on a payslip than on those of the month before. No database here. */

/** `kind` and `detail` are empty on a line of the payroll of before. */
export type SlipLine = Pick<PayslipLine, 'componentId' | 'kind' | 'name' | 'type' | 'amount'> & { detail: LineDetail | null };

type DetailOf<K extends LineDetail['of']> = Extract<LineDetail, { of: K }>;
/** The numbers behind the first line of this kind. The days of a month are the same in all of them. */
export const detailOf = <K extends LineDetail['of']>(lines: readonly SlipLine[], of: K): DetailOf<K> | undefined =>
  lines.map(({ detail }) => detail).find((detail): detail is DetailOf<K> => detail?.of === of);

const amountOf = (lines: readonly SlipLine[]): Prisma.Decimal => sum(lines.map(({ amount }) => amount));
export const netOf = (lines: readonly SlipLine[]): Prisma.Decimal => amountOf(lines.filter(({ type }) => type === 'EARNING')).minus(amountOf(lines.filter(({ type }) => type === 'DEDUCTION')));

/** More than a tenth of what it was. */
export const isBigChange = (before: Prisma.Decimal, now: Prisma.Decimal): boolean => now.minus(before).abs().times(10).gt(before.abs());

const OF_ANOTHER: readonly SlipLine['kind'][] = ['ARREARS', 'ADVANCE', 'OVERPAID'];
const isOfAnother = ({ kind, name }: Pick<SlipLine, 'kind' | 'name'>) => OF_ANOTHER.includes(kind) || ((kind === 'PF' || kind === 'ESI') && name !== kind);

/** Every part whose amount is another one, the biggest difference first. `then`: "in December 2026". */
export function causesOf(before: readonly SlipLine[], now: readonly SlipLine[], then: string): string[] {
  // One month can take professional tax for two half-years, and each is a part of its own. So is what settles an earlier month, and each advance: the name says which.
  const keyOf = ({ componentId, kind, name, detail }: SlipLine) =>
    (componentId ? `part ${componentId}` : detail?.of === 'PROFESSIONAL_TAX' ? `tax ${detail.halfYear}` : kind && !isOfAnother({ kind, name }) ? `kind ${kind}` : `name ${name}`);
  const [old, own] = [before, now].map((lines) => groupBy([...lines], keyOf));
  const causes = [...new Set([...own.keys(), ...old.keys()])].map((key) => {
    const [was, is] = [old.get(key) ?? [], own.get(key) ?? []];
    const difference = amountOf(is).minus(amountOf(was));
    return { name: [...is, ...was][0].name, size: difference.abs(), change: changeOf(was, is, difference, then) };
  });
  return causes.filter(({ size }) => !size.isZero()).sort((a, b) => b.size.comparedTo(a.size) || a.name.localeCompare(b.name)).map(({ name, change }) => `${name} ${change}`);
}

function changeOf(was: readonly SlipLine[], is: readonly SlipLine[], difference: Prisma.Decimal, then: string): string {
  const amount = rupees(difference.abs());
  if (!is.length) return `${amount}, only ${then}`;
  if (!was.length) return `${amount}${daysBehind(is)}, not ${then}`;
  return `${amount} ${difference.gt(0) ? 'more' : 'less'}${daysBehind(is)}`;
}

/** The days or hours behind an amount: " (13 of 31 days, 2 unpaid days)". Empty for a whole month. */
function daysBehind(lines: readonly SlipLine[]): string {
  const facts = lines.flatMap(({ detail }) => {
    if (detail?.of === 'HOURS') return [counted(Number(detail.hours), 'hour', 'hours')];
    if (detail?.of !== 'MONTH') return [];
    const { employed, monthDays, unpaidDays, reduced } = detail;
    const days = daysInclusive(parseDay(employed.from), parseDay(employed.to));
    return [
      ...(days < monthDays ? [`${days} of ${monthDays} days`] : []),
      // A part that is paid in full in spite of them is not another one because of them.
      ...(reduced && Number(unpaidDays) ? [counted(Number(unpaidDays), 'unpaid day', 'unpaid days')] : []),
    ];
  });
  return facts.length ? ` (${[...new Set(facts)].join(', ')})` : '';
}

const SHOWN = 3;
/** The first causes, and how many more there are. */
export const firstCauses = (causes: readonly string[]): string[] => (causes.length > SHOWN ? [...causes.slice(0, SHOWN), `And ${causes.length - SHOWN} more`] : [...causes]);
