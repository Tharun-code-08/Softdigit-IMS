import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { type PayLineUnit, type PayType, Prisma, type SalaryComponent } from '@prisma/client';
import { assertPayShown } from '../../common/auth/hidden-pay';
import type { HrRules } from '../../common/auth/hr-office.service';
import type { RequestUser } from '../../common/types/request-user';
import { requireCompanyId } from '../../common/utils/shop-scope';
import type { HrActor } from '../employees/hr-history';
import { refused } from '../hr-setup/refusals';
import { assertKindIsSet, enterPayLine, kindMissing, recordPayEnded, replayLines } from './pay-line-writes';
import { formatDay } from './pay-lines';
import { lastDayOfOldPart, noteEndedLine } from './setup/old-deductions';
import { assertUnit, PERCENTAGES } from './setup/percent-parts';
import { firstPayMonth } from './setup/setup.loader';

type Tx = Prisma.TransactionClient;
/** Whose pay it is: nobody changes their own, and only the Owner sees a hidden one. */
export const WHOSE = { id: true, userId: true, payHiddenAt: true } satisfies Prisma.EmployeeSelect;

/** Who changes pay, with what holds for them. `hasNewPayroll`: whether it is switched on. */
export type PayChanger = { user: RequestUser; rules: HrRules; hasNewPayroll: boolean };
/** Who makes the change, for the line and the history. `confirmedById`: the Owner, when it waited for one. */
type PayWriter = Pick<PayChanger, 'hasNewPayroll'> & { actor: HrActor; confirmedById?: string };
/** Pay for a person from a day on, as somebody typed it. */
export type SentPay = { employeeId: string; componentId: string; unit: PayLineUnit; amount: Prisma.Decimal; effectiveFrom: Date; reason?: string };
type CheckedPay = { component: SalaryComponent & { percentOf: SalaryComponent | null }; payType: PayType; lastDay: Date | null; firstMonth: Date | null };

/** With the new payroll nobody changes pay without a reason. An older page has no place for one, so the sentence says where. */
function assertPayReason(reason: string | undefined) {
  if (!reason) throw refused('reason', 'Write why the pay changes. HR on the website asks for it, on the tab Salary of the person.');
}

export async function requireEmployee(db: Tx, companyId: string, employeeId: string) {
  const employee = await db.employee.findUnique({ where: { id: employeeId }, select: { ...WHOSE, companyId: true, payType: true } });
  if (!employee || employee.companyId !== companyId) throw new NotFoundException('Employee not found');
  return employee;
}

export async function getComponent(db: Tx, companyId: string, id: string) {
  const component = await db.salaryComponent.findUnique({ where: { id }, include: { percentOf: true } });
  if (!component || component.companyId !== companyId) throw new NotFoundException('Salary component not found');
  return component;
}

/** Refuses pay that cannot be entered. Writes nothing. */
export async function checkPay(tx: Tx, { user, rules, hasNewPayroll }: PayChanger, { employeeId, componentId, unit, amount, effectiveFrom, reason }: SentPay): Promise<CheckedPay> {
  const companyId = requireCompanyId(user);
  const employee = await requireEmployee(tx, companyId, employeeId);
  assertPayShown(user, employee);
  rules.assertNotOwn(employee);
  if (hasNewPayroll) assertPayReason(reason);
  const component = await getComponent(tx, companyId, componentId);
  if (!component.isActive) throw new BadRequestException(`"${component.name}" is switched off; switch it on first`);
  if (!(component.type === 'EARNING' ? amount.gte(0) : amount.gt(0))) {
    throw new BadRequestException('The amount must be a positive number');
  }

  const firstMonth = await firstPayMonth(tx, companyId);
  const isDeduction = component.type === 'DEDUCTION';
  // The pages of the older payroll ask for an amount per hour then.
  if (isDeduction && employee.payType === 'HOURLY' && firstMonth && !hasNewPayroll) {
    throw new ConflictException({ message: 'Deductions are per month since the new payroll was started, and it is switched off at the moment.', code: 'PAYROLL_PAUSED' });
  }
  const percentage = component.calc !== 'PERCENT' ? null : await tx.employeeSalaryStructureLine.findFirst({
    where: { companyId, employeeId, componentId: component.id, ...PERCENTAGES }, orderBy: [{ effectiveFrom: 'asc' }, { createdAt: 'desc' }],
  });
  assertUnit(component, component.percentOf, { unit, amount: amount.toNumber(), effectiveFrom }, { firstMonth, percentage, isOn: hasNewPayroll });
  // The new payroll takes every deduction per month, however the person is paid.
  const payType = isDeduction && hasNewPayroll ? 'MONTHLY' : employee.payType;
  return { component, payType, lastDay: lastDayOfOldPart(component, effectiveFrom, firstMonth), firstMonth };
}

/** As assertKindIsSet, for pay that is not written yet because it waits. */
export function assertKindFits({ id, name, kind }: CheckedPay['component'], firstMonth: Date | null, lastDay: Date | null): void {
  if (firstMonth && !kind && !(lastDay && lastDay < firstMonth)) throw kindMissing({ id, name });
}

/** Stores pay that was checked, and answers the id of its line. */
export async function writePay(tx: Tx, { actor, hasNewPayroll, confirmedById }: PayWriter, { employeeId, unit, amount, effectiveFrom, reason }: SentPay, { component, payType, lastDay, firstMonth }: CheckedPay, timeZone: string): Promise<string> {
  const companyId = component.companyId;
  const id = await enterPayLine(tx, actor, employeeId, component, { unit, amount, payType, effectiveFrom, lastDay, reason, confirmedById }, timeZone);
  if (hasNewPayroll) await assertKindIsSet(tx, companyId, employeeId, component, firstMonth);
  if (lastDay) await noteEndedLine(tx, companyId, id);
  return id;
}

/** The last day of a pay line. One before its start says that the line was a mistake. */
export type SentEnd = { lineId: string; lastDay: Date; reason?: string };
type EndingLine = Awaited<ReturnType<typeof checkPayEnd>>;

/** Refuses a last day that a line cannot have, and answers the line as it is. Writes nothing. */
export async function checkPayEnd(tx: Tx, { user, rules, hasNewPayroll }: PayChanger, { lineId, lastDay, reason }: SentEnd) {
  const existing = await tx.employeeSalaryStructureLine.findUnique({
    where: { id: lineId },
    select: {
      companyId: true, employeeId: true, componentId: true, unit: true, amount: true, effectiveFrom: true, effectiveTo: true, endReason: true,
      employee: { select: WHOSE },
      component: { select: { id: true, code: true, name: true, kind: true, percentOf: { select: { code: true } } } },
    },
  });
  if (!existing || existing.companyId !== requireCompanyId(user)) throw new NotFoundException('Pay line not found');
  assertPayShown(user, existing.employee);
  rules.assertNotOwn(existing.employee);
  if (hasNewPayroll) assertPayReason(reason);
  if (existing.endReason === 'CORRECTED') throw new BadRequestException('That pay line was already taken out as a mistake');
  if (existing.effectiveTo && lastDay > existing.effectiveTo) {
    throw new BadRequestException(`That pay already ends on ${formatDay(existing.effectiveTo)}. Choose that day or an earlier one.`);
  }
  return existing;
}

/** Ends a line that was checked. */
export async function writePayEnd(tx: Tx, { actor, hasNewPayroll, confirmedById }: PayWriter, { lineId, lastDay, reason }: SentEnd, line: EndingLine): Promise<void> {
  const { companyId, employeeId, componentId } = line;
  const now = new Date();
  await tx.employeeSalaryStructureLine.update({
    where: { id: lineId },
    data: lastDay < line.effectiveFrom ? { voidedAt: now } : { endedOn: lastDay, endedAt: now },
  });
  await replayLines(tx, { companyId, employeeId, componentId });
  if (hasNewPayroll) await assertKindIsSet(tx, companyId, employeeId, line.component, await firstPayMonth(tx, companyId));
  await recordPayEnded(tx, actor, [line], lastDay, reason, confirmedById);
}
