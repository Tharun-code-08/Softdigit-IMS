import { type PayslipLineKind, Prisma } from '@prisma/client';
import { inWords } from '../../hr-setup/refusals';
import { formatDay, paidDays } from '../pay-lines';
import { monthInWords, monthText } from '../pay-months';
import { money } from '../statutory/pay-view';
import { type Advance, cutOf, type Limits } from '../owed/advance-plan';
import { type LineDetail, type LinePart, type MonthLine, NO_MARKS, type MonthPart, type Span, sum } from './month-lines';
import type { MonthPerson } from './person-month';

/** Which deductions a month takes, and in which order. No database here. */

/** What an earlier month left over of a deduction. `open`: what is still to be taken. */
export type Owed = { id: string; month: Date; componentId: string; open: Prisma.Decimal };

/** Pay of an earlier month that was too much. `id`: null while no finished run says so. `parts`: of all that was too much. */
export type Overpaid = { id: string | null; month: Date; parts: LinePart[]; open: Prisma.Decimal };

/** The pay that the limit is a part of: all earnings but refunded bills and what else never counts. Arrears count with the parts of them that do. */
export const payOf = (earnings: readonly MonthLine[]): Prisma.Decimal =>
  sum(earnings.filter(({ wageGroup }) => wageGroup !== 'NEVER').map(({ amount, detail }) => (detail?.of === 'ARREARS' ? new Prisma.Decimal(detail.counts) : amount)));

/** So many percent of the pay, cut down to the paisa. */
export const limitOf = (pay: Prisma.Decimal, percent: number): Prisma.Decimal => pay.times(percent).div(100).toDecimalPlaces(2, Prisma.Decimal.ROUND_DOWN);

/** Those that are taken in full whatever the limit is, in the order in which they are taken. */
export const IN_FULL: readonly PayslipLineKind[] = ['PF', 'PF_MISSED', 'ESI', 'PROFESSIONAL_TAX', 'WELFARE_FUND', 'INCOME_TAX', 'COURT_ORDER'];
export const inFullOf = (deductions: readonly MonthLine[]): MonthLine[] => IN_FULL.flatMap((kind) => deductions.filter((line) => line.kind === kind));

/** The oldest month first. Each asks for all that is open. */
export function owedLines(owed: readonly Owed[], parts: ReadonlyMap<string, MonthPart>): MonthLine[] {
  const oldestFirst = [...owed].sort((a, b) => a.month.getTime() - b.month.getTime() || (a.id < b.id ? -1 : 1));
  return oldestFirst.map(({ id: owedId, month, componentId, open }) => {
    const { name, kind } = parts.get(componentId)!;
    return {
      kind: kind as PayslipLineKind, source: 'OWED', componentId, inputId: null, owedId, name, type: 'DEDUCTION', wageGroup: null, ...NO_MARKS, amount: open,
      detail: { of: 'OWED', month: monthText(month), open: money(open), left: money(open) },
    };
  });
}

const owedLine = { source: 'OWED', componentId: null, inputId: null, type: 'DEDUCTION', wageGroup: null, ...NO_MARKS } as const;

/** The oldest advance first. Each asks for the cut of its plan from so much pay. */
export function advanceLines(advances: readonly Advance[], pay: Prisma.Decimal, month: Date, limits: Limits): MonthLine[] {
  const oldestFirst = [...advances].sort((a, b) => a.givenOn.getTime() - b.givenOn.getTime() || (a.id < b.id ? -1 : 1));
  return oldestFirst.flatMap((advance): MonthLine[] => {
    const cut = cutOf(advance, pay, month, limits);
    if (!cut) return [];
    const { id: owedId, givenOn, open } = advance;
    return [{ ...owedLine, kind: 'ADVANCE', owedId, name: `Advance of ${inWords(givenOn)}`, amount: cut, detail: { of: 'ADVANCE', givenOn: formatDay(givenOn), open: money(open), asked: money(cut), left: money(open) } }];
  });
}

/** The oldest month first. Each asks for all that is open. */
export function overpaidLines(overpaid: readonly Overpaid[]): MonthLine[] {
  const oldestFirst = [...overpaid].sort((a, b) => a.month.getTime() - b.month.getTime() || ((a.id ?? '~') < (b.id ?? '~') ? -1 : 1));
  return oldestFirst.map(({ id: owedId, month, parts, open }) => ({
    ...owedLine, kind: 'OVERPAID', owedId, name: `Overpaid in ${monthInWords(month)}`, amount: open,
    detail: { of: 'OVERPAID', month: monthText(month), open: money(open), left: money(open), found: owedId === null, parts },
  }));
}

/** Deductions of the pay and typed ones together, in the order in which somebody typed them. */
export function asTyped(deductions: readonly MonthLine[], { inputs, lines }: Pick<MonthPerson, 'inputs' | 'lines'>, { first, last }: Span): MonthLine[] {
  // When the amount in the pay changed inside the month, the last one is taken.
  const payLine = (part: string) =>
    lines.filter((line) => line.componentId === part && paidDays(line, { from: first, to: last })).sort((a, b) => b.effectiveFrom.getTime() - a.effectiveFrom.getTime())[0];
  const typed = deductions.map((line) => {
    const input = inputs.find(({ id }) => id === line.inputId);
    return { line, id: input?.id ?? line.componentId!, at: input?.enteredAt ?? payLine(line.componentId!).createdAt };
  });
  return typed.sort((a, b) => a.at.getTime() - b.at.getTime() || (a.id < b.id ? -1 : 1)).map(({ line }) => line);
}

/**
 * All deductions. Those in `inFull` keep their amount. Each of the others, in their order, gets what is left of the limit; one that
 * does not get all stays, also with 0, and says what is left over. `percent`: what the limit is of the pay.
 */
export function takeDeductions(limit: Prisma.Decimal, percent: number, inFull: readonly MonthLine[], ifRoom: readonly MonthLine[]): MonthLine[] {
  let room = Prisma.Decimal.max(0, limit.minus(sum(inFull.map(({ amount }) => amount))));
  const taken = ifRoom.map((line) => {
    const amount = Prisma.Decimal.min(line.amount, room);
    room = room.minus(amount);
    return { ...line, amount, detail: detailOf(line, amount, percent) };
  });
  return [...inFull, ...taken];
}

function detailOf({ amount, detail }: MonthLine, taken: Prisma.Decimal, percent: number): LineDetail | null {
  if (detail && 'open' in detail) return { ...detail, left: money(new Prisma.Decimal(detail.open).minus(taken)) };
  const left = amount.minus(taken);
  return left.isZero() ? detail : { of: 'CUT', asked: money(amount), left: money(left), percent };
}
