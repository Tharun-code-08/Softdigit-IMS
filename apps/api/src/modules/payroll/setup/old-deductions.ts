import { ConflictException } from '@nestjs/common';
import type { HrPayroll, PayType, Prisma } from '@prisma/client';
import { isPayHiddenFrom, PayHidden } from '../../../common/auth/hidden-pay';
import type { HrRules } from '../../../common/auth/hr-office.service';
import type { RequestUser } from '../../../common/types/request-user';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { recordHrChanges } from '../../employees/hr-history';
import type { Named } from '../../hr-setup-list/setup-facts';
import { who } from '../../hr-setup-list/setup-lines';
import { inWords } from '../../hr-setup/refusals';
import { endComponent, paySetChanges, recordPayEnded, replayLines } from '../pay-line-writes';
import { dayBefore, formatDay, paidDays, parseDay, replayPayLines, type PayLineEntry } from '../pay-lines';
import { monthInWords } from '../pay-months';
import { groupBy } from '../run-staff';
import type { PartFacts } from './pay-parts';
import { distinct, isInUse } from './start-check';

type Tx = Prisma.TransactionClient;

/** A pay line that the start of the new payroll has ended or taken out. `to`: the last day that somebody had typed for it before. `at`: when it was done. */
export type EndedLine = { lineId: string; to: string | null; at: string };

/** Whether a line is still as the start left it: nobody has ended it or taken it out since. */
const isAsLeft = ({ endedAt, voidedAt }: Pick<PayLineEntry, 'endedAt' | 'voidedAt'>, { at }: EndedLine): boolean => (voidedAt ?? endedAt)?.toISOString() === at;

const typedDay = ({ to }: EndedLine): Date | null => (to === null ? null : parseDay(to));

/**
 * A PF, ESI, tax or advance deduction that somebody types ends on the day before the first month: from then on it would be
 * taken twice. This is that day. Null: the part is another one, or the company has not started the new payroll.
 */
export function lastDayOfOldPart({ name, kind }: PartFacts, from: Date, firstMonth: Date | null): Date | null {
  if (!firstMonth || kind !== 'OLD_STATUTORY') return null;
  const last = dayBefore(firstMonth);
  if (from <= last) return last;
  throw new ConflictException({
    message: `"${name}" ends on ${inWords(last)}: from ${monthInWords(firstMonth)} on the new payroll takes PF, ESI, taxes and advances by itself.`,
    code: 'OLD_PART',
  });
}

/**
 * Ends the lines of a deduction on the day before the first month. For good: also the lines that do not count now, or one
 * could come back when a later line is taken out or somebody's last day is taken back. Answers every line that it changed.
 */
async function endForGood(tx: Tx, user: RequestUser, componentId: string, firstMonth: Date, only: { payType?: PayType } = {}): Promise<EndedLine[]> {
  const companyId = requireCompanyId(user);
  const last = dayBefore(firstMonth);
  const lines = await tx.employeeSalaryStructureLine.findMany({
    where: { ...only, companyId, componentId, voidedAt: null, OR: [{ effectiveFrom: { gt: last } }, { endedOn: null }, { endedOn: { gt: last } }] },
    select: { id: true, employeeId: true, unit: true, amount: true, effectiveFrom: true, effectiveTo: true, endReason: true, endedOn: true, component: { select: { code: true, percentOf: { select: { code: true } } } } },
  });
  if (!lines.length) return [];
  const at = (await endComponent(tx, companyId, componentId, last, only)).toISOString();
  const counted = lines.filter((line) => paidDays(line, { from: firstMonth, to: null }));
  await recordPayEnded(tx, user, counted, last, `The new payroll starts in ${monthInWords(firstMonth)}`);
  return lines.map(({ id, endedOn }) => ({ lineId: id, to: endedOn && formatDay(endedOn), at }));
}

/** The start ends every old deduction, and every deduction per hour. */
export async function endOldDeductions(tx: Tx, user: RequestUser, firstMonth: Date): Promise<EndedLine[]> {
  const parts = await tx.salaryComponent.findMany({ where: { companyId: requireCompanyId(user), type: 'DEDUCTION' }, select: { id: true, kind: true } });
  const ended: EndedLine[] = [];
  for (const { id, kind } of parts) ended.push(...(await endForGood(tx, user, id, firstMonth, kind === 'OLD_STATUTORY' ? {} : { payType: 'HOURLY' })));
  return ended;
}

const loadNotes = async (tx: Tx, companyId: string) => (await tx.hrPayroll.findUniqueOrThrow({ where: { companyId }, select: { endedLines: true } })).endedLines as EndedLine[];
const saveNotes = (tx: Tx, companyId: string, endedLines: EndedLine[]) => tx.hrPayroll.update({ where: { companyId }, data: { endedLines } });

/**
 * After the start: a line for the time before it, which ended with it by itself. It comes back like the others, with the last
 * day that somebody had typed for the line whose place it takes: the page says that it ends, so nobody types that day again.
 */
export async function noteEndedLine(tx: Tx, companyId: string, lineId: string): Promise<void> {
  const notes = await loadNotes(tx, companyId);
  const { employeeId, componentId, createdAt, endedOn, endedAt } = await tx.employeeSalaryStructureLine.findUniqueOrThrow({ where: { id: lineId } });
  const before = await tx.employeeSalaryStructureLine.findFirst({
    where: { companyId, employeeId, componentId, supersededAt: createdAt, id: { not: lineId } }, orderBy: { effectiveFrom: 'desc' },
    select: { id: true, endedOn: true, endedAt: true, voidedAt: true },
  });
  const note = notes.find((one) => one.lineId === before?.id);
  const typed = before && (note && isAsLeft(before, note) ? typedDay(note) : before.endedOn);
  // Not before the day that it has now, up to which it is paid.
  const to = typed && (typed > endedOn! ? typed : endedOn!);
  await saveNotes(tx, companyId, [...notes, { lineId, to: to && formatDay(to), at: endedAt!.toISOString() }]);
}

/** After the start: a part that turns out to be an old deduction ends as the others did, once nobody has it from the first month on. */
export async function endOldPart(tx: Tx, user: RequestUser, rules: HrRules, { id, name }: Named, firstMonth: Date): Promise<void> {
  const companyId = requireCompanyId(user);
  const lines = await tx.employeeSalaryStructureLine.findMany({
    where: { companyId, componentId: id },
    select: { effectiveFrom: true, effectiveTo: true, endReason: true, employee: { select: { id: true, userId: true, payHiddenAt: true, exitDate: true } } },
  });
  const counted = lines.filter((line) => paidDays(line, { from: firstMonth, to: null }));
  counted.forEach(({ employee }) => rules.assertNotOwn(employee));
  if (counted.some(({ employee }) => isPayHiddenFrom(user, employee))) {
    throw new PayHidden(`"${name}" is in the pay of somebody whose pay only the Owner sees. Only the Owner can make it an old deduction.`);
  }
  if (counted.some((line) => isInUse(line, line.employee, firstMonth))) {
    throw new ConflictException({
      message: `Somebody still has "${name}" from ${monthInWords(firstMonth)} on. End it on ${inWords(dayBefore(firstMonth))} first, or choose another kind.`,
      code: 'OLD_PART',
    });
  }
  const ended = await endForGood(tx, user, id, firstMonth);
  await saveNotes(tx, companyId, [...(await loadNotes(tx, companyId)), ...ended]);
}

/**
 * The lines that are still as the start left them, as they were before it (`held`), and those of them that somebody then has
 * again from the first month on (`back`): what was typed since can stand in their place.
 */
export async function linesToBringBack(db: Pick<Tx, 'employeeSalaryStructureLine'>, { companyId, endedLines }: HrPayroll, firstMonth: Date) {
  const notes = new Map((endedLines as EndedLine[]).map((note) => [note.lineId, note]));
  const lines = await db.employeeSalaryStructureLine.findMany({
    where: { companyId, component: { type: 'DEDUCTION' } },
    select: {
      id: true, employeeId: true, unit: true, amount: true, payType: true, effectiveFrom: true, createdAt: true, typedOn: true, endedOn: true, endedAt: true, voidedAt: true,
      component: { select: { id: true, code: true, name: true, isActive: true, percentOf: { select: { code: true } } } }, employee: { select: { exitDate: true } },
    },
  });
  const held = lines.flatMap((line) => {
    const note = notes.get(line.id);
    return note && isAsLeft(line, note) ? [{ ...line, voidedAt: null, endedOn: typedDay(note) }] : [];
  });
  const asBefore = new Map(held.map((line) => [line.id, line]));
  const pays = groupBy(lines.map((line) => asBefore.get(line.id) ?? line), ({ employeeId, component }) => `${employeeId} ${component.id}`);
  const ends = new Map([...pays.values()].flatMap((entries) => [...replayPayLines(entries)]));
  const back = held.filter(({ id, effectiveFrom }) => paidDays({ effectiveFrom, ...ends.get(id)! }, { from: firstMonth, to: null }));
  return { held, back };
}

/** Takes back what the start did to the lines, so that they are again what they would be without it. */
export async function bringBack(tx: Tx, user: RequestUser, payroll: HrPayroll, firstMonth: Date): Promise<void> {
  const { companyId } = payroll;
  const { held, back } = await linesToBringBack(tx, payroll, firstMonth);
  const off = distinct(back.map(({ component }) => component).filter(({ isActive }) => !isActive));
  if (off.length) {
    throw new ConflictException({
      message: `${who(off, 'is', 'are')} switched off. Switch ${off.length === 1 ? 'it' : 'them'} on first, or take the start back without the old deductions.`,
      code: 'PART_SWITCHED_OFF',
    });
  }
  // No line of a part that is switched off is without a last day.
  const lines = held.filter(({ component }) => component.isActive);
  for (const same of groupBy(lines, ({ endedOn }) => (endedOn ? formatDay(endedOn) : '')).values()) {
    const [{ endedOn }] = same;
    await tx.employeeSalaryStructureLine.updateMany({ where: { id: { in: same.map(({ id }) => id) } }, data: { voidedAt: null, endedOn, ...(endedOn ? {} : { endedAt: null }) } });
  }
  for (const componentId of new Set(lines.map(({ component }) => component.id))) await replayLines(tx, { companyId, componentId });
  await recordHrChanges(tx, user, {
    action: 'PAY_SET', reason: 'The start of the new payroll was taken back',
    people: back.map(({ employeeId, component, effectiveFrom, endedOn, ...line }) => ({
      employeeId, changes: paySetChanges(component, { ...line, effectiveFrom: effectiveFrom > firstMonth ? effectiveFrom : firstMonth, lastDay: endedOn }),
    })),
  });
}
