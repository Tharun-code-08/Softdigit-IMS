import { type HrPayInput, type PayslipLine, PayslipLineKind, type PayslipLineSource } from '@prisma/client';
import { monthStart } from '../pay-months';
import { IN_FULL } from './deductions';
import type { LineDetail } from './month-lines';

/** In which order a payslip shows its lines. No database here. It is read from what is stored, so it is the same in an old run too. */
export type StoredLine = Pick<PayslipLine, 'id' | 'componentId' | 'amount' | 'detail' | 'name' | 'type' | 'kind' | 'source'> & { input: Pick<HrPayInput, 'reason' | 'enteredAt'> | null };

const KINDS = Object.values(PayslipLineKind);
/** The pay, what a rule adds to it, what was typed, and what an earlier month left over. */
const SOURCES: PayslipLineSource[] = ['PAY', 'RULE', 'INPUT', 'OWED'];

/** Two lines of one part, such as one per month and one per hour, by what they come from. Never by the id alone: each calculation makes new ones. */
function inPart(a: StoredLine, b: StoredLine): number {
  const placeOf = ({ componentId, detail }: StoredLine) => {
    const from = detail as LineDetail | null;
    return [componentId ?? '', from?.of ?? '', from && 'amounts' in from ? from.amounts[0].from : ''];
  };
  const [first, second] = [placeOf(a), placeOf(b)];
  const at = first.findIndex((place, i) => place !== second[i]);
  if (at >= 0) return first[at] < second[at] ? -1 : 1;
  return a.amount.comparedTo(b.amount) || (a.id < b.id ? -1 : 1);
}

/**
 * The order in which deductions got room: those that are taken in full, what earlier months left over, the oldest first, and the
 * others. In the last two the whole ones come first, then the one that was cut, and then those for which nothing was left.
 */
function takenAt({ type, kind, amount, detail }: StoredLine): [group: number, month: number, room: number] {
  if (type === 'EARNING') return [0, 0, 0];
  const inFull = IN_FULL.indexOf(kind!);
  if (inFull >= 0) return [1 + inFull, 0, 0];
  const from = detail as LineDetail | null;
  const isWhole = !(from?.of === 'CUT' || (from?.of === 'OWED' && Number(from.left) > 0));
  const room = isWhole ? 0 : amount.isZero() ? 2 : 1;
  const [owed, others] = [1 + IN_FULL.length, 2 + IN_FULL.length];
  return from?.of === 'OWED' ? [owed, monthStart(from.month).getTime(), room] : [others, 0, room];
}

/** Earnings before deductions, in each the pay by kind and name, and typed lines as they were typed. */
export function inOrder(a: StoredLine, b: StoredLine): number {
  const placeOf = (line: StoredLine) => [...takenAt(line), SOURCES.indexOf(line.source!), line.input?.enteredAt.getTime() ?? 0, KINDS.indexOf(line.kind!)];
  const [first, second] = [placeOf(a), placeOf(b)];
  const at = first.findIndex((place, i) => place !== second[i]);
  if (at >= 0) return first[at] - second[at];
  return a.name.localeCompare(b.name) || inPart(a, b);
}
