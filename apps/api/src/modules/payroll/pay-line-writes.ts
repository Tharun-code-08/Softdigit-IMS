import { ConflictException } from '@nestjs/common';
import type { PayLineUnit, PayType, Prisma } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { businessDate } from '../../common/utils/business-date';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { recordHrChange, recordHrChanges, type HrActor, type HrChange } from '../employees/hr-history';
import type { Named } from '../hr-setup-list/setup-facts';
import { formatDay, paidDays, replayPayLines, type PayLineEnd } from './pay-lines';
import { groupBy } from './run-staff';
import type { PartFacts } from './setup/pay-parts';

type Tx = Prisma.TransactionClient;

/** `percentOf`: the part that this one is a percentage of. */
type PayPart = { code: string; percentOf: { code: string } | null };
/** `lastDay`: when it is known already as it is typed. */
type PayEntry = { unit: PayLineUnit; amount: Prisma.Decimal; payType: PayType; effectiveFrom: Date; lastDay: Date | null };

/** What the history says about pay that somebody gets from a day on. */
export const paySetChanges = ({ code, percentOf }: PayPart, { unit, amount, payType, effectiveFrom, lastDay }: PayEntry): HrChange[] => [
  { field: 'component', to: code },
  ...(unit === 'PERCENT'
    ? [{ field: 'percent', to: amount.toString() }, { field: 'percentOf', to: percentOf?.code }]
    : [{ field: 'amount', to: amount.toFixed(2) }, { field: 'payType', to: payType }]),
  { field: 'effectiveFrom', to: formatDay(effectiveFrom) },
  ...(lastDay ? [{ field: 'effectiveTo', to: formatDay(lastDay) }] : []),
];

/** After a change that waited: the Owner who said yes. */
const confirmedBy = (ownerId: string | undefined): HrChange[] => (ownerId ? [{ field: 'confirmedBy', to: ownerId }] : []);

/**
 * Stores what was typed for one person and one part as the last entry, works out what it does to the other lines, and writes
 * the history. Answers the id of the new line.
 */
export async function enterPayLine(tx: Tx, user: HrActor, employeeId: string, part: PayPart & { id: string }, entry: PayEntry & { reason?: string; confirmedById?: string }, timeZone: string): Promise<string> {
  const { unit, amount, payType, effectiveFrom, lastDay, reason, confirmedById } = entry;
  const pay = { companyId: requireCompanyId(user as RequestUser), employeeId, componentId: part.id };
  const { _max } = await tx.employeeSalaryStructureLine.aggregate({ where: pay, _max: { createdAt: true } });
  // The order of the entries decides the result, so a new one is always the last, whatever the server's clock says.
  const createdAt = new Date(Math.max(Date.now(), (_max.createdAt?.getTime() ?? 0) + 1));
  const { id } = await tx.employeeSalaryStructureLine.create({
    data: {
      ...pay,
      unit,
      amount,
      payType,
      effectiveFrom,
      reason,
      createdAt,
      createdById: user.id,
      confirmedById,
      typedOn: businessDate(createdAt, timeZone),
      endedOn: lastDay,
      endedAt: lastDay && createdAt,
      // Not counted until the replay below, so it cannot clash with a line that has the same start date.
      endReason: 'CORRECTED',
      supersededAt: createdAt,
    },
    select: { id: true },
  });
  await replayLines(tx, pay);
  await recordHrChange(tx, user, { action: 'PAY_SET', employeeId, changes: [...paySetChanges(part, entry), ...confirmedBy(confirmedById)], reason });
  return id;
}

/**
 * Stores a last day for everybody who has the component, or for the lines of one pay type. Lines that do not count now get
 * it too: taking out a later mistake would otherwise bring one back without an end. Answers the moment that it stored.
 */
export async function endComponent(tx: Tx, companyId: string, componentId: string, lastDay: Date, only: { payType?: PayType } = {}): Promise<Date> {
  const typed = { ...only, companyId, componentId, voidedAt: null };
  const now = new Date();
  await tx.employeeSalaryStructureLine.updateMany({ where: { ...typed, effectiveFrom: { gt: lastDay } }, data: { voidedAt: now } });
  await tx.employeeSalaryStructureLine.updateMany({
    where: { ...typed, effectiveFrom: { lte: lastDay }, OR: [{ endedOn: null }, { endedOn: { gt: lastDay } }] },
    data: { endedOn: lastDay, endedAt: now },
  });
  await replayLines(tx, { companyId, componentId });
  return now;
}

/** Works out again when the lines of a component end, after an entry was stored, and saves the ones that changed. */
export async function replayLines(tx: Tx, pay: { companyId: string; componentId: string; employeeId?: string }) {
  const entries = await tx.employeeSalaryStructureLine.findMany({
    where: pay,
    select: {
      id: true, employeeId: true, effectiveFrom: true, createdAt: true, typedOn: true, endedOn: true, endedAt: true, voidedAt: true,
      effectiveTo: true, endReason: true,
    },
  });
  const changes = [...groupBy(entries, (entry) => entry.employeeId).values()].flatMap((ofEmployee) => {
    const ends = replayPayLines(ofEmployee);
    return ofEmployee
      .map(({ id, effectiveTo, endReason }) => ({ id, end: ends.get(id)!, was: { effectiveTo, endReason } }))
      .filter(({ end, was }) => end.endReason !== was.endReason || end.effectiveTo?.getTime() !== was.effectiveTo?.getTime());
  });
  const save = async (rows: { id: string; end: PayLineEnd }[]) => {
    // One update per outcome: a component that is switched off gives hundreds of people the same one.
    for (const same of groupBy(rows, ({ end }) => JSON.stringify(end)).values()) {
      await tx.employeeSalaryStructureLine.updateMany({ where: { id: { in: same.map(({ id }) => id) } }, data: same[0].end });
    }
  };
  // Corrected lines first: only then is their start date free for the line that takes it.
  await save(changes.filter(({ end }) => end.endReason === 'CORRECTED'));
  await save(changes.filter(({ end }) => end.endReason !== 'CORRECTED'));
}

/**
 * After a replay: the new payroll has to know what it pays, so no line of a part without a kind counts from the first month
 * on. Only while it is switched on: nobody can set a kind without it.
 */
export async function assertKindIsSet(tx: Tx, companyId: string, employeeId: string, { id, name, kind }: Named & Pick<PartFacts, 'kind'>, firstMonth: Date | null): Promise<void> {
  if (!firstMonth || kind) return;
  const lines = await tx.employeeSalaryStructureLine.findMany({ where: { companyId, employeeId, componentId: id }, select: { effectiveFrom: true, effectiveTo: true, endReason: true } });
  if (!lines.some((line) => paidDays(line, { from: firstMonth, to: null }))) return;
  throw kindMissing({ id, name });
}

export const kindMissing = ({ id, name }: Named) =>
  new ConflictException({ message: `${name} has no kind yet. Set it under Pay parts first.`, code: 'PART_NOT_SET', details: { part: { id, name } } });

type EndedPay = { employeeId: string; component: PayPart; unit: PayLineUnit; amount: Prisma.Decimal; effectiveFrom: Date; effectiveTo: Date | null };

/** What the history says about pay that gets a last day, given as it was before. With a day before its first one it was taken out. */
export function endedChanges({ component, unit, amount, effectiveFrom, effectiveTo }: Omit<EndedPay, 'employeeId'>, lastDay: Date): { action: 'PAY_ENDED' | 'PAY_TAKEN_OUT'; changes: HrChange[] } {
  const isEnded = effectiveFrom <= lastDay;
  return {
    action: isEnded ? 'PAY_ENDED' : 'PAY_TAKEN_OUT',
    changes: [
      { field: 'component', to: component.code },
      ...(unit === 'PERCENT' ? [{ field: 'percent', from: amount.toString() }, { field: 'percentOf', from: component.percentOf?.code }] : [{ field: 'amount', from: amount.toFixed(2) }]),
      { field: 'effectiveFrom', from: formatDay(effectiveFrom) },
      ...(isEnded ? [{ field: 'effectiveTo', from: effectiveTo && formatDay(effectiveTo), to: formatDay(lastDay) }] : []),
    ],
  };
}

export async function recordPayEnded(tx: Tx, user: HrActor, lines: EndedPay[], lastDay: Date, reason?: string, confirmedById?: string): Promise<void> {
  const ended = lines.map((line) => ({ employeeId: line.employeeId, ...endedChanges(line, lastDay) }));
  for (const action of ['PAY_ENDED', 'PAY_TAKEN_OUT'] as const) {
    const people = ended.filter((one) => one.action === action).map(({ employeeId, changes }) => ({ employeeId, changes: [...changes, ...confirmedBy(confirmedById)] }));
    if (people.length) await recordHrChanges(tx, user, { action, reason, people });
  }
}
