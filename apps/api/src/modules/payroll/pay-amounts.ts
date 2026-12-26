import type { PayLineUnit, PayType, Prisma, SalaryComponent } from '@prisma/client';
import { paidDays, replayPayLines, type PayLineEntry, type PayLineSpan } from './pay-lines';
import { groupBy } from './run-staff';

/**
 * What somebody is paid on a day, with percentages worked out. No database here. Nothing is rounded: a payslip rounds each
 * of its lines once.
 */
export type PricedEntry = PayLineEntry & {
  componentId: string;
  unit: PayLineUnit;
  amount: Prisma.Decimal;
  /** Says nothing about a percentage, which is paid like the other part. */
  payType: PayType;
  /** The company's calendar days of endedAt and voidedAt. */
  endTypedOn: Date | null;
  voidedOn: Date | null;
};
export type PricedLine = PayLineSpan & Pick<PricedEntry, 'componentId' | 'unit' | 'amount' | 'payType' | 'createdAt'>;

/** `percentOfId`: the part it is a percentage of. That one is always an amount. */
export type PricedPart = Pick<SalaryComponent, 'id' | 'name' | 'type' | 'wageGroup' | 'percentOfId'>;
/** Every part of the company, by its id. */
export type Parts = ReadonlyMap<string, PricedPart>;

/** The lines that count, from everything that was typed for a person. With `typedBefore`: from what was known before that day. */
export function pricedLines(entries: readonly PricedEntry[], typedBefore?: Date): PricedLine[] {
  const known = entries.flatMap((entry) => (typedBefore ? knownBefore(entry, typedBefore) : entry));
  return [...groupBy(known, ({ componentId }) => componentId).values()].flatMap((ofPart) => {
    const ends = replayPayLines(ofPart);
    return ofPart.map((entry) => ({ ...entry, ...ends.get(entry.id)! })).filter(({ endReason }) => endReason !== 'CORRECTED');
  });
}

/** The lines that count by what was typed up to a moment. */
export function knownAt(entries: readonly PricedEntry[], at: Date): PricedLine[] {
  const isLater = (typed: Date | null) => !!typed && typed > at;
  return pricedLines(entries.filter(({ createdAt }) => !isLater(createdAt)).map((entry) => ({ ...entry, ...(isLater(entry.endedAt) && { endedOn: null, endedAt: null }), ...(isLater(entry.voidedAt) && { voidedAt: null }) })));
}

/** An entry without what was typed on that day or later: its last day, its taking out, or all of it. */
function knownBefore(entry: PricedEntry, day: Date): PricedEntry[] {
  const isLater = (typed: Date | null) => !!typed && typed >= day;
  if (isLater(entry.typedOn)) return [];
  return [{ ...entry, ...(isLater(entry.endTypedOn) && { endedOn: null, endedAt: null }), ...(isLater(entry.voidedOn) && { voidedAt: null }) }];
}

/** Each line that is paid on a day, per month or per hour. A percentage is paid only on a day on which its other part is. */
export function amountsOn(lines: readonly PricedLine[], parts: Parts, day: Date): { part: PricedPart; amount: Prisma.Decimal; payType: PayType }[] {
  const paid = lines.filter((line) => paidDays(line, { from: day, to: day }));
  return paid.flatMap(({ componentId, unit, amount, payType }) => {
    const part = parts.get(componentId)!;
    if (unit === 'AMOUNT') return { part, amount, payType };
    const other = paid.find((line) => line.componentId === part.percentOfId);
    return other ? { part, amount: amount.times(other.amount).div(100), payType: other.payType } : [];
  });
}
