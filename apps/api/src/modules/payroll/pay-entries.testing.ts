import { Prisma } from '@prisma/client';
import type { Parts, PricedEntry, PricedPart } from './pay-amounts';
import { parseDay } from './pay-lines';

/** Pay for the specs. Days are written as 2027-01-15. */
const part = (id: string, name: string, more: Partial<PricedPart> = {}): PricedPart => ({ id, name, type: 'EARNING', wageGroup: 'FULL', percentOfId: null, ...more });

export const PARTS: Parts = new Map([
  part('basic', 'Basic pay'),
  part('rent', 'House rent', { wageGroup: 'ALLOWANCE', percentOfId: 'basic' }),
  part('travel', 'Travel', { wageGroup: 'ALLOWANCE' }),
  part('bills', 'Phone bills', { wageGroup: 'NEVER' }),
  part('special', 'Special pay', { wageGroup: null }),
  part('union', 'Union fee', { type: 'DEDUCTION', wageGroup: null }),
].map((one) => [one.id, one]));

type Typed = Partial<Pick<PricedEntry, 'unit' | 'payType'>> & {
  /** The day it was typed on; without one its first day. */
  on?: string;
  /** Its last day, and the day that one was typed on. */
  ends?: [lastDay: string, on: string];
  /** The day it was taken out on as a mistake. */
  takenOut?: string;
};

let steps = 0;
/** A moment on a day, later than every one before it. */
const momentOn = (day: string) => new Date(parseDay(day).getTime() + (steps += 1));

/** What somebody typed for a part. */
export function entry(componentId: string, amount: number | string, from: string, { on = from, ends, takenOut, unit = 'AMOUNT', payType = 'MONTHLY' }: Typed = {}): PricedEntry {
  const createdAt = momentOn(on);
  return {
    id: `entry ${steps}`, componentId, amount: new Prisma.Decimal(amount), unit, payType, effectiveFrom: parseDay(from), createdAt, typedOn: parseDay(on),
    endedOn: ends ? parseDay(ends[0]) : null, endedAt: ends ? momentOn(ends[1]) : null, endTypedOn: ends ? parseDay(ends[1]) : null,
    voidedAt: takenOut ? momentOn(takenOut) : null, voidedOn: takenOut ? parseDay(takenOut) : null,
  };
}
