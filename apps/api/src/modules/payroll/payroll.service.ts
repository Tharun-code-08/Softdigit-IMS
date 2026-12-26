import { randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction, PayrollRunStatus, PayType, Prisma, RoleName, type SalaryPartCalc } from '@prisma/client';
import { AuditService, type AuditLogParams } from '../audit/audit.service';
import { throwDuplicateRecordConflict } from '../../common/errors/duplicate-conflict';
import { assertPayShown, isPayHiddenFrom, PayHidden } from '../../common/auth/hidden-pay';
import { HrOffice, type HrRules } from '../../common/auth/hr-office.service';
import { holdsPermission } from '../../common/auth/permission-catalog';
import { PrismaService } from '../../prisma/prisma.service';
import type { RequestUser } from '../../common/types/request-user';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { runSerializableTxWithRetry } from '../../common/utils/serializable-tx';
import { businessDate } from '../../common/utils/business-date';
import { companyTimeZone, companyToday } from '../../common/utils/tenant-today';
import type { ApproveRunDto } from './dto/approve-run.dto';
import { toCsv } from '../data-import/import-files';
import { changedFields, recordHrChange } from '../employees/hr-history';
import { assertSignedIn } from '../hr-setup/hr-attendance.guard';
import { refused } from '../hr-setup/refusals';
import type { CreateSalaryComponentDto } from './dto/create-salary-component.dto';
import type { UpdateSalaryComponentDto } from './dto/update-salary-component.dto';
import type { CreateStructureLineDto } from './dto/create-structure-line.dto';
import type { CreatePayrollRunDto } from './dto/create-payroll-run.dto';
import type { GeneratePayslipsResult } from './dto/generate-payslips.dto';
import type { PayRunDto } from './dto/pay-run.dto';
import type { PayslipLineDto } from './dto/payslip-line.dto';
import type { ReturnRunDto } from './dto/return-run.dto';
import type { ReviewRunDto } from './dto/review-run.dto';
import { calculateRun, fullRun } from './month/full-run';
import { inputMonth } from './month/typed-inputs';
import { payMonth, type PayMonth } from './month-pay';
import { assertKindIsSet, endComponent, enterPayLine, recordPayEnded, replayLines } from './pay-line-writes';
import { formatDay, NOT_CORRECTED, parseDay, payLineState, type PayLineSpan } from './pay-lines';
import { FIRST_PAY_MONTH, monthInWords, monthStart, monthText } from './pay-months';
import { assertMayCalculate, assertSimpleRun, methodOfNewRun, RUN_OF_A_MONTH } from './run-method';
import { groupBy, selectRunStaff, type NotCalculated, type RunStaff } from './run-staff';
import { addUpHidden, type HiddenInRun, withoutHidden } from './run-totals';
import { endOldPart, lastDayOfOldPart, noteEndedLine } from './setup/old-deductions';
import { partSettings, reducedSetting } from './setup/pay-parts';
import { payrollOff } from './setup/payroll-switch.guard';
import { assertPercentage, assertUnit, PERCENTAGES, percentOfIt, percentSettings } from './setup/percent-parts';
import { firstPayMonth } from './setup/setup.loader';

type Tx = Prisma.TransactionClient;
/** Whose pay it is: nobody changes their own, and only the Owner sees a hidden one. */
const WHOSE = { id: true, userId: true, payHiddenAt: true } satisfies Prisma.EmployeeSelect;
type RunPeriod = { periodYear: number; periodMonth: number };

const componentSelect = {
  id: true, code: true, name: true, type: true, isStatutory: true, kind: true, wageGroup: true, calc: true, percentOfId: true, reducedForUnpaid: true, isActive: true,
} satisfies Prisma.SalaryComponentSelect;

const structureLineSelect = {
  id: true,
  employeeId: true,
  componentId: true,
  unit: true,
  amount: true,
  payType: true,
  effectiveFrom: true,
  effectiveTo: true,
  endReason: true,
  reason: true,
  component: { select: { id: true, code: true, name: true, type: true, isStatutory: true, percentOf: { select: { name: true } } } },
} satisfies Prisma.EmployeeSalaryStructureLineSelect;

/**
 * The payslip lines Generate wrote. A line without a component counts as typed even if nothing marked it: Generate
 * always stores one, and the release before is_manual did not mark the lines people typed.
 */
const CALCULATED = { isManual: false, componentId: { not: null } } satisfies Prisma.PayslipLineWhereInput;
const isCalculated = (line: { isManual: boolean; componentId: string | null }) => !line.isManual && line.componentId !== null;

/** The part that another one is to be a percentage of. */
const percentBase = async (tx: Tx, companyId: string, id: string | null) => (id ? tx.salaryComponent.findFirst({ where: { id, companyId } }) : null);
/** What keeps a part as it is typed: percentages of it in the pay of people, and other parts that are a percentage of it. */
const percentUses = async (tx: Tx, companyId: string, id: string) => ({
  percentLines: await tx.employeeSalaryStructureLine.count({ where: { companyId, componentId: id, ...PERCENTAGES } }),
  asBase: await tx.salaryComponent.findMany({ where: { companyId, percentOfId: id }, orderBy: { name: 'asc' }, select: { id: true, name: true } }),
});
/** Before a part is switched off: a percentage of it would not be paid any more, and nobody would be told. */
async function assertNoPercentageOf(tx: Tx, companyId: string, id: string) {
  const where = { companyId, percentOfId: id, isActive: true };
  if (await tx.salaryComponent.findFirst({ where })) throw percentOfIt(await tx.salaryComponent.findMany({ where, orderBy: { name: 'asc' }, select: { id: true, name: true } }));
}
/** Before a part counts in another way on unpaid days: that changes the pay of everybody who has it from the first month on. Before a start that can be the earliest one. */
async function assertMayChangePay(tx: Tx, user: RequestUser, rules: HrRules, { id, name, companyId }: { id: string; name: string; companyId: string }, firstMonth: Date | null) {
  const lines = await tx.employeeSalaryStructureLine.findMany({
    where: { companyId, componentId: id, AND: [NOT_CORRECTED, { OR: [{ effectiveTo: null }, { effectiveTo: { gte: firstMonth ?? monthStart(FIRST_PAY_MONTH) } }] }] },
    select: { employee: { select: WHOSE } },
  });
  lines.forEach(({ employee }) => rules.assertNotOwn(employee));
  if (lines.some(({ employee }) => isPayHiddenFrom(user, employee))) throw new PayHidden(`"${name}" is in the pay of somebody whose pay only the Owner sees. Only the Owner can change this.`);
}
/** For the history, which names a part by its code. */
const percentFacts = (calc: SalaryPartCalc, base: { code: string } | null) => ({ calc, percentOf: base?.code });

const countOf = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** Adds CURRENT or UPCOMING and leaves out why a line ends, which only the pay rules need. */
function withState<T extends PayLineSpan>(line: T, today: Date) {
  const { endReason: _endReason, ...shown } = line;
  return { ...shown, state: payLineState(line, today) };
}

/** With the new payroll nobody changes pay without a reason. An older page has no place for one, so the sentence says where. */
function assertPayReason(reason: string | undefined) {
  if (!reason) throw refused('reason', 'Write why the pay changes. HR on the website asks for it, on the tab Salary of the person.');
}

const STATUS_WORDS: Record<PayrollRunStatus, string> = {
  DRAFT: 'a draft',
  REVIEW: 'in review',
  APPROVED: 'approved',
  PAID: 'paid',
};

function runStatusConflict(message: string, status?: PayrollRunStatus): ConflictException {
  return new ConflictException({ message, code: 'RUN_STATUS_CHANGED', ...(status ? { details: { status } } : {}) });
}

function assertRunIs(run: { status: PayrollRunStatus }, needed: PayrollRunStatus, action: string) {
  if (run.status !== needed) {
    throw runStatusConflict(`${action} only while the run is ${STATUS_WORDS[needed]}. This run is ${STATUS_WORDS[run.status]}.`, run.status);
  }
}

export type RunAction = 'generate' | 'review' | 'approve' | 'return' | 'pay';

/** What this person may do with a run now, so that the website offers nothing that would be refused. */
function runActions(user: RequestUser, rules: HrRules, status: PayrollRunStatus): RunAction[] {
  if (!holdsPermission(user.permissions ?? [], 'payroll:manage')) return [];
  switch (status) {
    case 'DRAFT':
      return ['generate', 'review'];
    case 'REVIEW':
      return rules.mayDoOwnerSteps ? ['approve', 'return'] : ['return'];
    case 'APPROVED':
      return rules.mayDoOwnerSteps ? ['return', 'pay'] : ['pay'];
    case 'PAID':
      return [];
  }
}

type PayslipLines = { componentId: string | null; name: string; type: string; amount: Prisma.Decimal }[];

/** Whether the stored payslips are what building them now would give, typed lines aside. */
function payslipsMatch(
  payslips: { employeeId: string; lines: (PayslipLines[number] & { isManual: boolean })[] }[],
  included: RunStaff['included'],
) {
  const describe = (lines: PayslipLines) =>
    lines.map((line) => JSON.stringify([line.componentId, line.name, line.type, line.amount.toFixed(2)])).sort().join('|');
  const stored = new Map(payslips.map((payslip) => [payslip.employeeId, describe(payslip.lines.filter(isCalculated))]));
  return stored.size === included.length && included.every(({ employee, lines }) => stored.get(employee.id) === describe(lines));
}

/** What the history says about a run at each step: its month and the total it had. */
const runChanges = (run: RunPeriod, netTotal: Prisma.Decimal) => [
  { field: 'period', to: periodLabel(run) },
  { field: 'netTotal', to: netTotal.toFixed(2) },
];

/** The totals as Generate answers them. */
const inTexts = ({ grossTotal, deductionsTotal, netTotal, employeeCount }: HiddenInRun & { netTotal: Prisma.Decimal }) =>
  ({ grossTotal: grossTotal.toFixed(2), deductionsTotal: deductionsTotal.toFixed(2), netTotal: netTotal.toFixed(2), employeeCount });

const periodLabel = (run: RunPeriod) => `${run.periodYear}-${String(run.periodMonth).padStart(2, '0')}`;

function periodOf(year: number, month: number) {
  if (!Number.isInteger(year) || year < 2000 || year > 2100) throw new BadRequestException('The payroll year must be a four-digit year');
  if (!Number.isInteger(month) || month < 1 || month > 12) throw new BadRequestException('The payroll month must be 1-12');
  return { year, month };
}

@Injectable()
export class PayrollService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly hrOffice: HrOffice,
  ) {}

  // ── Components ────────────────────────────────────────────────────────────────

  async listComponents(user: RequestUser) {
    const companyId = requireCompanyId(user);
    return this.prisma.salaryComponent.findMany({
      where: { companyId },
      orderBy: [{ type: 'asc' }, { name: 'asc' }],
      select: componentSelect,
    });
  }

  async createComponent(user: RequestUser, dto: CreateSalaryComponentDto) {
    const companyId = requireCompanyId(user);
    const code = dto.code.trim().toUpperCase();
    const hasNewPayroll = await this.hasNewPayroll(companyId, dto.kind, dto.wageGroup, dto.calc, dto.percentOfId, dto.reducedForUnpaid !== undefined);
    const component = await runSerializableTxWithRetry(this.prisma, async (tx) => {
      const existing = await tx.salaryComponent.findFirst({
        where: { companyId, code },
        select: { id: true },
      });
      if (existing) {
        throwDuplicateRecordConflict(
          `A salary component coded "${code}" already exists.`,
          { recordId: existing.id, recordCode: code, entity: 'SalaryComponent', listPath: '/payroll' },
          { userId: user.id, shopId: user.shopId, companyId: user.companyId },
        );
      }
      const [name, type] = [dto.name.trim(), dto.type ?? 'EARNING'];
      const settings = partSettings({ name, type, kind: null, wageGroup: null }, dto);
      const percent = percentSettings({ calc: 'FIXED', percentOfId: null }, dto);
      const base = await percentBase(tx, companyId, percent.percentOfId);
      assertPercentage({ id: null, type, kind: settings.kind, calc: percent.calc }, base, { percentLines: 0, asBase: [] });
      const reducedForUnpaid = reducedSetting({ type, kind: settings.kind, reducedForUnpaid: true }, dto.reducedForUnpaid);
      const added = await tx.salaryComponent.create({
        data: {
          companyId,
          code,
          name,
          type,
          ...settings,
          ...percent,
          reducedForUnpaid,
          isStatutory: dto.isStatutory ?? false,
          createdById: user.id,
        },
        select: componentSelect,
      });
      if (hasNewPayroll) {
        const changes = [...changedFields<typeof added>({}, added, ['name', 'type', 'kind', 'wageGroup']), ...(base ? changedFields({}, percentFacts(added.calc, base), ['calc', 'percentOf']) : []), ...(reducedForUnpaid ? [] : [{ field: 'reducedForUnpaid', to: 'false' }])];
        await recordHrChange(tx, user, { action: 'PAY_PART_ADDED', changes: [{ field: 'component', to: code }, ...changes] });
      }
      return added;
    });
    await this.audit.logTenant(user, {
      action: AuditAction.CREATE,
      entityType: 'SALARY_COMPONENT',
      entityId: component.id,
      newValues: { code, name: component.name, type: component.type },
    });
    return component;
  }

  /** Switching a component off needs the last day it is paid while anybody still has it. */
  async updateComponent(user: RequestUser, id: string, dto: UpdateSalaryComponentDto) {
    const companyId = requireCompanyId(user);
    if (dto.lastDay && dto.isActive !== false) {
      throw new BadRequestException('A last day is only used when you switch a component off');
    }
    await this.hasNewPayroll(companyId, dto.kind, dto.wageGroup, dto.calc, dto.percentOfId, dto.reducedForUnpaid !== undefined);
    const timeZone = await companyTimeZone(this.prisma, companyId);
    const rules = await this.hrOffice.rulesFor(user);
    const { existing, updated } = await runSerializableTxWithRetry(this.prisma, async (tx) => {
      const existing = await this.getComponent(tx, companyId, id);
      const settings = partSettings(existing, dto);
      const percent = percentSettings(existing, dto);
      const base = await percentBase(tx, companyId, percent.percentOfId);
      const next = { id, type: existing.type, kind: settings.kind, calc: percent.calc };
      if (percent.calc !== existing.calc || base?.id !== existing.percentOf?.id) assertPercentage(next, base, await percentUses(tx, companyId, id));
      else if (dto.isActive && !existing.isActive) assertPercentage(next, base, { percentLines: 0, asBase: [] });
      const reducedForUnpaid = reducedSetting({ ...existing, kind: settings.kind }, dto.reducedForUnpaid);
      if (reducedForUnpaid !== existing.reducedForUnpaid) await assertMayChangePay(tx, user, rules, existing, await firstPayMonth(tx, companyId));
      if (dto.isActive === false) await assertNoPercentageOf(tx, companyId, id);
      if (dto.isActive === false && (dto.lastDay || existing.isActive)) {
        const lines = await tx.employeeSalaryStructureLine.findMany({
          where: { companyId, componentId: id, ...NOT_CORRECTED },
          select: { employeeId: true, effectiveFrom: true, effectiveTo: true, endReason: true, employee: { select: WHOSE } },
        });
        lines.forEach((line) => rules.assertNotOwn(line.employee));
        // Before the refusals below, which count people. A line that ended by then stays as it is.
        const last = dto.lastDay ? parseDay(dto.lastDay) : businessDate(new Date(), timeZone);
        if (lines.some((line) => isPayHiddenFrom(user, line.employee) && !(line.effectiveTo && line.effectiveTo <= last))) {
          throw new PayHidden(`"${existing.name}" is in the pay of somebody whose pay only the Owner sees. Only the Owner can switch it off.`);
        }
        const staffWith = (counts: (line: (typeof lines)[number]) => boolean) => new Set(lines.filter(counts).map((line) => line.employeeId)).size;
        if (dto.lastDay) {
          const lastDay = parseDay(dto.lastDay);
          const employeeCount = staffWith((line) => line.effectiveFrom > lastDay);
          if (employeeCount && dto.confirmLaterLines !== true) {
            throw new ConflictException({
              message: `${countOf(employeeCount, 'employee has', 'employees have')} "${existing.name}" from a day after ${dto.lastDay}. That pay will never be paid. Confirm to go on.`,
              code: 'LATER_PAY_LINES',
              details: { employeeCount },
            });
          }
          await endComponent(tx, companyId, id, lastDay);
        } else {
          const today = businessDate(new Date(), timeZone);
          const employeeCount = staffWith((line) => payLineState(line, today) !== null);
          if (employeeCount) {
            throw new ConflictException({
              message: `"${existing.name}" is still in the pay of ${countOf(employeeCount, 'employee', 'employees')}. Choose the last day it is paid, then switch it off.`,
              code: 'COMPONENT_IN_USE',
              details: { employeeCount },
            });
          }
          // Nobody is paid it from today on, so this changes no pay. It is there for a mistake that is taken out later.
          await endComponent(tx, companyId, id, today);
        }
      }
      if (settings.kind === 'OLD_STATUTORY' && existing.kind !== 'OLD_STATUTORY') {
        const firstMonth = await firstPayMonth(tx, companyId);
        if (firstMonth) await endOldPart(tx, user, rules, existing, firstMonth);
      }
      const updated = await tx.salaryComponent.update({
        where: { id },
        data: {
          name: dto.name?.trim(),
          ...settings,
          ...percent,
          reducedForUnpaid,
          // The code is the component's identity; leave it alone so old payslips stay traceable.
          isStatutory: dto.isStatutory,
          isActive: dto.isActive,
        },
        select: componentSelect,
      });
      const changes = [
        ...changedFields<typeof updated>(existing, updated, ['name', 'kind', 'wageGroup', 'reducedForUnpaid', 'isStatutory', 'isActive']),
        ...changedFields(percentFacts(existing.calc, existing.percentOf), percentFacts(updated.calc, base), ['calc', 'percentOf']),
      ];
      if (dto.lastDay) changes.push({ field: 'lastDay', to: dto.lastDay });
      if (changes.length) await recordHrChange(tx, user, { action: 'COMPONENT_CHANGED', changes: [{ field: 'component', to: existing.code }, ...changes] });
      return { existing, updated };
    });
    await this.auditStrict(user, {
      action: AuditAction.UPDATE,
      entityType: 'SALARY_COMPONENT',
      entityId: id,
      oldValues: { name: existing.name, isActive: existing.isActive },
      newValues: { name: updated.name, isActive: updated.isActive, ...(dto.lastDay ? { lastDay: dto.lastDay } : {}) },
    });
    return updated;
  }

  /** Whether the company has the new payroll. Without it nothing is taken that came with it. */
  private async hasNewPayroll(companyId: string, ...cameWithIt: unknown[]): Promise<boolean> {
    const isOn = await this.hrOffice.has(companyId, 'hr-payroll');
    if (!isOn && cameWithIt.some(Boolean)) throw payrollOff();
    return isOn;
  }

  private async getComponent(db: Tx, companyId: string, id: string) {
    const component = await db.salaryComponent.findUnique({ where: { id }, include: { percentOf: true } });
    if (!component || component.companyId !== companyId) throw new NotFoundException('Salary component not found');
    return component;
  }

  // ── Employee structures ───────────────────────────────────────────────────────

  /**
   * The employee's pay from today on: what is paid now first, then what is planned. A component that is no longer paid
   * comes last, with the line that ended last, so nobody takes it for one that was never set.
   */
  async getEmployeeStructure(user: RequestUser, employeeId: string) {
    const companyId = requireCompanyId(user);
    assertPayShown(user, await this.requireEmployee(this.prisma, companyId, employeeId));
    const today = await companyToday(this.prisma, companyId);
    const lines = await this.prisma.employeeSalaryStructureLine.findMany({
      where: { companyId, employeeId, ...NOT_CORRECTED },
      // A current line starts on or before today and an upcoming one after it, so this puts current lines first.
      orderBy: [{ effectiveFrom: 'asc' }, { id: 'asc' }],
      select: structureLineSelect,
    });
    const all = lines.map((line) => withState(line, today));
    const shown = all.filter((line) => line.state);
    const paid = new Set(shown.map((line) => line.componentId));
    // Oldest first, so the last one kept per component is the one that ended last.
    const ended = new Map(all.filter((line) => !paid.has(line.componentId)).map((line) => [line.componentId, { ...line, state: 'ENDED' as const }]));
    return [...shown, ...ended.values()];
  }

  /**
   * Sets a component's amount or percentage from a day on (today by default). Amounts are never edited: this stores what
   * was typed, and replayPayLines says what it does to the other lines.
   */
  async addStructureLine(user: RequestUser, employeeId: string, dto: CreateStructureLineDto) {
    const companyId = requireCompanyId(user);
    const timeZone = await companyTimeZone(this.prisma, companyId);
    const today = businessDate(new Date(), timeZone);
    const effectiveFrom = dto.effectiveFrom ? parseDay(dto.effectiveFrom) : today;
    const rules = await this.hrOffice.rulesFor(user);
    const hasNewPayroll = await this.hasNewPayroll(companyId, dto.unit, dto.reason);
    const unit = dto.unit ?? 'AMOUNT';

    const line = await runSerializableTxWithRetry(this.prisma, async (tx) => {
      const employee = await this.requireEmployee(tx, companyId, employeeId);
      assertPayShown(user, employee);
      rules.assertNotOwn(employee);
      if (hasNewPayroll) assertPayReason(dto.reason);
      const component = await this.getComponent(tx, companyId, dto.componentId);
      if (!component.isActive) throw new BadRequestException(`"${component.name}" is switched off; switch it on first`);
      if (!(component.type === 'EARNING' ? dto.amount >= 0 : dto.amount > 0)) {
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
      assertUnit(component, component.percentOf, { unit, amount: dto.amount, effectiveFrom }, { firstMonth, percentage, isOn: hasNewPayroll });
      // The new payroll takes every deduction per month, however the person is paid.
      const payType = isDeduction && hasNewPayroll ? 'MONTHLY' : employee.payType;
      const lastDay = lastDayOfOldPart(component, effectiveFrom, firstMonth);
      const id = await enterPayLine(tx, user, employeeId, component, { unit, amount: new Prisma.Decimal(dto.amount), payType, effectiveFrom, lastDay, reason: dto.reason }, timeZone);
      if (hasNewPayroll) await assertKindIsSet(tx, companyId, employeeId, component, firstMonth);
      if (lastDay) await noteEndedLine(tx, companyId, id);
      return tx.employeeSalaryStructureLine.findUniqueOrThrow({ where: { id }, select: structureLineSelect });
    });

    // Amounts stay out of the audit log: people without access to pay can read it.
    await this.auditStrict(user, {
      action: AuditAction.UPDATE,
      entityType: 'EMPLOYEE_SALARY',
      entityId: employeeId,
      newValues: { change: 'SET', component: line.component.code, effectiveFrom: formatDay(effectiveFrom), lineId: line.id },
    });
    return withState(line, today);
  }

  /**
   * Takes a component off the employee's pay after `lastDay`. A last day before the start means the line was a mistake:
   * it is never paid, and the pay is again what it was without it.
   */
  async removeStructureLine(user: RequestUser, lineId: string, lastDay: string, reason?: string) {
    const companyId = requireCompanyId(user);
    const rules = await this.hrOffice.rulesFor(user);
    const hasNewPayroll = await this.hasNewPayroll(companyId, reason);
    const line = await runSerializableTxWithRetry(this.prisma, async (tx) => {
      const existing = await tx.employeeSalaryStructureLine.findUnique({
        where: { id: lineId },
        select: {
          companyId: true, employeeId: true, componentId: true, unit: true, amount: true, effectiveFrom: true, effectiveTo: true, endReason: true,
          employee: { select: WHOSE },
          component: { select: { id: true, code: true, name: true, kind: true, percentOf: { select: { code: true } } } },
        },
      });
      if (!existing || existing.companyId !== companyId) throw new NotFoundException('Pay line not found');
      assertPayShown(user, existing.employee);
      rules.assertNotOwn(existing.employee);
      if (hasNewPayroll) assertPayReason(reason);
      if (existing.endReason === 'CORRECTED') throw new BadRequestException('That pay line was already taken out as a mistake');
      const day = parseDay(lastDay);
      if (existing.effectiveTo && day > existing.effectiveTo) {
        throw new BadRequestException(`That pay already ends on ${formatDay(existing.effectiveTo)}. Choose that day or an earlier one.`);
      }
      const now = new Date();
      await tx.employeeSalaryStructureLine.update({
        where: { id: lineId },
        data: day < existing.effectiveFrom ? { voidedAt: now } : { endedOn: day, endedAt: now },
      });
      await replayLines(tx, { companyId, employeeId: existing.employeeId, componentId: existing.componentId });
      if (hasNewPayroll) await assertKindIsSet(tx, companyId, existing.employeeId, existing.component, await firstPayMonth(tx, companyId));
      await recordPayEnded(tx, user, [existing], day, reason);
      return tx.employeeSalaryStructureLine.findUniqueOrThrow({
        where: { id: lineId },
        select: {
          id: true, employeeId: true, effectiveFrom: true, effectiveTo: true, endReason: true, supersededAt: true,
          component: { select: { code: true } },
        },
      });
    });
    const { component, ...removed } = line;
    await this.auditStrict(user, {
      action: AuditAction.UPDATE,
      entityType: 'EMPLOYEE_SALARY',
      entityId: line.employeeId,
      newValues: { change: line.endReason, component: component.code, lastDay, lineId },
    });
    return removed;
  }

  private async requireEmployee(db: Tx, companyId: string, employeeId: string) {
    const employee = await db.employee.findUnique({ where: { id: employeeId }, select: { ...WHOSE, companyId: true, payType: true } });
    if (!employee || employee.companyId !== companyId) throw new NotFoundException('Employee not found');
    return employee;
  }

  // ── Runs ──────────────────────────────────────────────────────────────────────

  async listRuns(user: RequestUser, query: { status?: PayrollRunStatus } = {}) {
    const companyId = requireCompanyId(user);
    const runs = await this.prisma.payrollRun.findMany({
      where: { companyId, ...RUN_OF_A_MONTH, ...(query.status ? { status: query.status } : {}) },
      orderBy: [{ periodYear: 'desc' }, { periodMonth: 'desc' }],
      // Ten years: the website finds the run of a month in this list.
      take: 120,
      select: {
        id: true, periodYear: true, periodMonth: true, status: true,
        grossTotal: true, deductionsTotal: true, netTotal: true, employeeCount: true,
        reviewedAt: true, approvedAt: true, paidAt: true, paymentReference: true, paymentDate: true,
      },
    });
    if (user.role === RoleName.OWNER) return runs;
    const hidden = await this.hiddenPayIn(this.prisma, companyId, runs.map(({ id }) => id));
    return runs.map((run) => ({ ...run, ...withoutHidden(run, hidden.get(run.id)) }));
  }

  /** The people who work here on this day without any pay set for it, by the check of a run. Paid per hour counts as set once there is an amount. */
  async withoutPayOn(user: RequestUser, day: Date): Promise<{ id: string; name: string }[]> {
    const oneDay = { start: day, end: day, days: 1 };
    const { employees, payLines } = await this.loadRunFacts(this.prisma, requireCompanyId(user), oneDay);
    // A run says HOURLY of everybody who is marked as paid per hour, with an amount or without. Here only their lines count.
    const shown = employees.filter((employee) => !isPayHiddenFrom(user, employee)).map((employee) => ({ ...employee, payType: PayType.MONTHLY }));
    const { notCalculated } = selectRunStaff(shown, payLines, oneDay);
    return notCalculated.filter(({ reason }) => reason === 'NO_PAY_LINES').map(({ employeeId, name }) => ({ id: employeeId, name }));
  }

  async getRun(user: RequestUser, id: string) {
    const companyId = requireCompanyId(user);
    const found = await this.prisma.payrollRun.findUnique({
      where: { id },
      omit: { type: true, ownerOnly: true, rules: true, wageMethod: true, pfAdmin: true, entryNo: true, bookedOn: true, bookedPfAdmin: true, adminShopId: true },
      include: {
        payslips: {
          orderBy: { id: 'asc' },
          omit: { forYear: true, forMonth: true, calcHash: true, shopDays: true },
          include: {
            employee: { select: { id: true, name: true, employeeCode: true, payHiddenAt: true } },
            lines: { omit: { kind: true, source: true, inputId: true, owedId: true, wageGroup: true, detail: true }, orderBy: [{ type: 'asc' }, { id: 'asc' }] },
          },
        },
      },
    });
    if (!found || found.companyId !== companyId) throw new NotFoundException('Payroll run not found');
    const { method, ...run } = found;
    if (method === 'FULL') return fullRun(this.prisma, user, id, await this.hrOffice.has(companyId, 'hr-payroll'));
    const now = await this.loadRunStaff(this.prisma, companyId, run);
    const visible = run.payslips.filter((payslip) => !isPayHiddenFrom(user, payslip.employee));
    const isWhole = visible.length === run.payslips.length;
    const actions = runActions(user, await this.hrOffice.rulesFor(user), run.status);
    const paidHere = new Set(visible.map((payslip) => payslip.employeeId));
    const mayBeNamed = ({ employeeId }: NotCalculated) => user.role === RoleName.OWNER || !now.ownerOnly.has(employeeId);
    const shown = {
      ...run,
      ...(isWhole ? {} : withoutHidden(run, addUpHidden(run.payslips))),
      // A run that holds hidden pay goes on only with the Owner. Building it again takes that pay out.
      actions: isWhole ? actions : actions.filter((action) => action === 'generate'),
      /** People of this month whose pay only the Owner sees, and who are not in the payslips below. */
      ownerOnlyCount: [...now.ownerOnly].filter((employeeId) => !paidHere.has(employeeId)).length,
      payslips: visible.map(({ employee: { payHiddenAt: _payHiddenAt, ...employee }, ...payslip }) => ({
        ...payslip,
        employee,
        lines: payslip.lines.map((line) => ({ ...line, isManual: !isCalculated(line) })),
      })),
      // From review on: the people the payslips really leave out, whatever has changed since.
      notCalculated: ((run.notCalculated ?? []) as NotCalculated[]).filter(mayBeNamed),
    };
    if (run.status !== 'DRAFT' && run.status !== 'REVIEW') return { ...shown, payGaps: [], outOfDate: false };
    return {
      ...shown,
      notCalculated: run.status === 'DRAFT' ? now.notCalculated : shown.notCalculated,
      payGaps: now.payGaps,
      outOfDate: run.payslips.length > 0 && !payslipsMatch(run.payslips, now.included),
    };
  }

  /**
   * The salaries of a paid run as a file, with the people and totals this person sees on the page. The lines in the
   * history and the log come first: without them, no file.
   */
  async exportRun(user: RequestUser, id: string): Promise<{ filename: string; content: Buffer }> {
    const run = await this.getRun(user, id);
    assertRunIs(run, 'PAID', 'Salaries can be exported');
    const period = periodLabel(run);
    const { payslips } = run;
    const { ownerOnly, type } = await this.prisma.payrollRun.findUniqueOrThrow({ where: { id }, select: { ownerOnly: true, type: true } });
    // The Owner's file of a run of HR also has whoever was hidden since. Everybody else's leaves them out.
    const hasHidden = user.role === RoleName.OWNER && !ownerOnly && !!(await this.prisma.payslip.findFirst({ where: { runId: id, employee: { payHiddenAt: { not: null } } }, select: { id: true } }));
    await this.prisma.$transaction((tx) =>
      recordHrChange(tx, user, { action: 'RUN_EXPORTED', runId: id, ownerOnly, changes: [{ field: 'period', to: period }, { field: 'employeeCount', to: String(payslips.length) }] }),
    );
    // The audit log is read by others too, and for them there is no such run.
    if (!ownerOnly) await this.auditStrict(user, { action: AuditAction.EXPORT_REPORT, entityType: 'PAYROLL_RUN', entityId: id, newValues: { period, payslips: payslips.length } });
    const amount = (value: Prisma.Decimal | string) => Number(new Prisma.Decimal(value).toFixed(2));
    const rows = payslips.map(({ employee, gross, deductions, net }) => [employee.employeeCode, employee.name, amount(gross), amount(deductions), amount(net)]);
    // The exports of a month lie in one folder, and not each of them is for others.
    const mark = ownerOnly || hasHidden ? [['This file holds pay that only the Owner sees. Do not pass it on.']] : [];
    const kind = type === 'MONTHLY' ? '' : `-${type.toLowerCase()}-${id.slice(0, 4)}`;
    return { filename: `payroll-${period}${kind}${ownerOnly ? '-own' : hasHidden ? '-with-hidden-pay' : ''}.csv`, content: toCsv([...mark, ['Employee number', 'Name', 'Gross', 'Deductions', 'Net'], ...rows]) };
  }

  /** Opens a run for a month. One run per month per company. */
  async createRun(user: RequestUser, dto: CreatePayrollRunDto) {
    const companyId = requireCompanyId(user);
    const { year, month } = periodOf(dto.periodYear, dto.periodMonth);
    const { start } = payMonth(year, month);
    const hasNewPayroll = await this.hrOffice.has(companyId, 'hr-payroll');
    const run = await runSerializableTxWithRetry(this.prisma, async (tx) => {
      const firstMonth = await firstPayMonth(tx, companyId);
      const method = methodOfNewRun(start, firstMonth, hasNewPayroll);
      if (method === 'FULL') {
        assertSignedIn(user);
        inputMonth(monthText(start), firstMonth, await companyToday(tx, companyId));
      }
      const existing = await tx.payrollRun.findFirst({
        where: { companyId, periodYear: year, periodMonth: month, ...RUN_OF_A_MONTH },
        select: { id: true },
      });
      if (existing) {
        throwDuplicateRecordConflict(
          `${monthInWords(start)} already has a payroll run.`,
          { recordId: existing.id, entity: 'PayrollRun', listPath: '/payroll' },
          { userId: user.id, shopId: user.shopId, companyId: user.companyId },
        );
      }
      return tx.payrollRun.create({
        data: {
          companyId,
          periodYear: year,
          periodMonth: month,
          method,
          notes: dto.notes ?? null,
          createdById: user.id,
        },
        select: { id: true, periodYear: true, periodMonth: true, status: true },
      });
    });
    await this.audit.logTenant(user, {
      action: AuditAction.CREATE,
      entityType: 'PAYROLL_RUN',
      entityId: run.id,
      newValues: { period: periodLabel(run) },
    });
    return run;
  }

  /**
   * Builds the payslips of a draft from the pay of everyone employed in the month. Lines typed by hand stay; a payslip
   * of someone who no longer belongs in the run is deleted.
   */
  async generate(user: RequestUser, runId: string): Promise<GeneratePayslipsResult> {
    const companyId = requireCompanyId(user);
    const hasNewPayroll = await this.hrOffice.has(companyId, 'hr-payroll');
    const result = await runSerializableTxWithRetry(this.prisma, async (tx) => {
      // Whoever calculates the same run in this moment waits here, and does not write payslips beside these.
      await tx.$queryRaw`SELECT id FROM payroll_runs WHERE id = ${runId}::uuid AND company_id = ${companyId}::uuid FOR UPDATE`;
      const run = await this.requireRun(tx, companyId, runId);
      assertRunIs(run, 'DRAFT', 'Payslips can be built');
      if (run.method === 'FULL') {
        assertSignedIn(user);
        assertMayCalculate(hasNewPayroll);
        const built = await calculateRun(tx, user, companyId, run);
        return { ...built, ...inTexts(await this.recalculateTotals(tx, companyId, runId)) };
      }
      const { included, notCalculated, payGaps, ownerOnly } = await this.loadRunStaff(tx, companyId, run);

      const existing = await tx.payslip.findMany({
        where: { runId },
        select: {
          id: true,
          employeeId: true,
          employee: { select: { name: true, employeeCode: true, payHiddenAt: true } },
          _count: { select: { lines: { where: { NOT: CALCULATED } } } },
        },
      });
      const includedIds = new Set(included.map(({ employee }) => employee.id));
      const gone = existing.filter((payslip) => !includedIds.has(payslip.employeeId));
      if (gone.length) await tx.payslip.deleteMany({ where: { id: { in: gone.map((payslip) => payslip.id) } } });
      await this.hideOldTotals(tx, companyId, gone.filter(({ employee }) => employee.payHiddenAt));
      await tx.payslipLine.deleteMany({ where: { payslip: { runId }, ...CALCULATED } });

      const payslipIds = new Map(existing.map((payslip) => [payslip.employeeId, payslip.id]));
      const added = included
        .filter(({ employee }) => !payslipIds.has(employee.id))
        .map(({ employee }) => ({ id: randomUUID(), runId, companyId, employeeId: employee.id, forYear: run.periodYear, forMonth: run.periodMonth }));
      for (const payslip of added) payslipIds.set(payslip.employeeId, payslip.id);
      if (added.length) await tx.payslip.createMany({ data: added });
      const lines = included.flatMap(({ employee, lines }) =>
        lines.map((line) => ({ ...line, payslipId: payslipIds.get(employee.id)! })),
      );
      if (lines.length) await tx.payslipLine.createMany({ data: lines });

      const totals = await this.recalculateTotals(tx, companyId, runId);
      return {
        created: included.length,
        removed: gone.map(({ employeeId, employee: { name, employeeCode }, _count }) => ({ employeeId, name, employeeCode, manualLines: _count.lines })),
        notCalculated,
        payGaps,
        ownerOnlyCount: ownerOnly.size,
        ...inTexts(totals),
      };
    });

    await this.audit.logTenant(user, {
      action: AuditAction.UPDATE,
      entityType: 'PAYROLL_RUN_GENERATED',
      entityId: runId,
      newValues: { payslips: result.created, removed: result.removed.length, notCalculated: result.notCalculated.length },
    });
    return result;
  }

  /** Adds a line typed by hand to a draft's payslip: an active component, or a free name. */
  async addPayslipLine(user: RequestUser, payslipId: string, dto: PayslipLineDto) {
    const companyId = requireCompanyId(user);
    if (dto.amount <= 0) throw new BadRequestException('The line amount must be positive');
    const typedName = dto.name?.trim();
    if (!dto.componentId && !typedName) throw new BadRequestException('Choose a pay component or type a name for the line');
    const rules = await this.hrOffice.rulesFor(user);
    const line = await runSerializableTxWithRetry(this.prisma, async (tx) => {
      const payslip = await tx.payslip.findUnique({
        where: { id: payslipId },
        select: { companyId: true, runId: true, employeeId: true, employee: { select: WHOSE }, run: { select: { status: true, method: true } } },
      });
      if (!payslip || payslip.companyId !== companyId) throw new NotFoundException('Payslip not found');
      assertSimpleRun(payslip.run, 'LINES');
      assertPayShown(user, payslip.employee);
      rules.assertNotOwn(payslip.employee);
      assertRunIs(payslip.run, 'DRAFT', 'Payslips can be changed');
      const component = dto.componentId ? await this.getComponent(tx, companyId, dto.componentId) : null;
      if (component && !component.isActive) {
        throw new BadRequestException(`"${component.name}" is switched off; switch it on first`);
      }
      const created = await tx.payslipLine.create({
        data: {
          payslipId,
          componentId: component?.id ?? null,
          name: component?.name ?? typedName!,
          type: component?.type ?? dto.type ?? 'DEDUCTION',
          amount: new Prisma.Decimal(dto.amount),
          isManual: true,
        },
        select: { id: true, componentId: true, name: true, type: true, amount: true, isManual: true },
      });
      await this.recalculateTotals(tx, companyId, payslip.runId);
      await recordHrChange(tx, user, {
        action: 'PAYSLIP_LINE_ADDED', employeeId: payslip.employeeId, runId: payslip.runId, ownerOnly: false, changes: [{ field: created.name, to: `${created.type} ${created.amount.toFixed(2)}` }],
      });
      return created;
    });
    await this.audit.logTenant(user, {
      action: AuditAction.UPDATE,
      entityType: 'PAYSLIP_Line',
      entityId: payslipId,
      newValues: { change: 'ADDED', name: line.name, type: line.type, lineId: line.id },
    });
    return line;
  }

  /** Removes a line typed by hand. Calculated lines follow the employee's pay, so they change there. */
  async removePayslipLine(user: RequestUser, lineId: string) {
    const companyId = requireCompanyId(user);
    const rules = await this.hrOffice.rulesFor(user);
    const removed = await runSerializableTxWithRetry(this.prisma, async (tx) => {
      const line = await tx.payslipLine.findUnique({
        where: { id: lineId },
        select: {
          name: true, type: true, amount: true, isManual: true, componentId: true, payslipId: true,
          payslip: { select: { companyId: true, runId: true, employeeId: true, employee: { select: WHOSE }, run: { select: { status: true, method: true } } } },
        },
      });
      if (!line || line.payslip.companyId !== companyId) throw new NotFoundException('Payslip line not found');
      assertSimpleRun(line.payslip.run, 'LINES');
      assertPayShown(user, line.payslip.employee);
      rules.assertNotOwn(line.payslip.employee);
      assertRunIs(line.payslip.run, 'DRAFT', 'Payslips can be changed');
      if (isCalculated(line)) {
        throw new BadRequestException("This line comes from the employee's pay. Change the pay, then build the payslips again.");
      }
      await tx.payslipLine.delete({ where: { id: lineId } });
      await this.recalculateTotals(tx, companyId, line.payslip.runId);
      const { runId, employeeId } = line.payslip;
      await recordHrChange(tx, user, {
        action: 'PAYSLIP_LINE_REMOVED', employeeId, runId, ownerOnly: false, changes: [{ field: line.name, from: `${line.type} ${line.amount.toFixed(2)}` }],
      });
      return line;
    });
    await this.audit.logTenant(user, {
      action: AuditAction.UPDATE,
      entityType: 'PAYSLIP_Line',
      entityId: removed.payslipId,
      oldValues: { change: 'REMOVED', name: removed.name, type: removed.type, lineId },
    });
    return { removed: true };
  }

  /** DRAFT → REVIEW: freezes the numbers for the approver's eyes. */
  async review(user: RequestUser, runId: string, dto: ReviewRunDto = {}) {
    const companyId = requireCompanyId(user);
    const { run, notCalculated, updated } = await runSerializableTxWithRetry(this.prisma, async (tx) => {
      const run = await this.requireRun(tx, companyId, runId);
      assertSimpleRun(run, 'STEP');
      assertRunIs(run, 'DRAFT', 'A run can be sent for review');
      const totals = await this.recalculateTotals(tx, companyId, runId);
      if (totals.employeeCount === 0) throw new BadRequestException('Generate the payslips first: this run has none yet');
      const { included, notCalculated } = await this.loadRunStaff(tx, companyId, run);
      const payslips = await tx.payslip.findMany({
        where: { runId },
        select: { employeeId: true, lines: { select: { componentId: true, name: true, isManual: true, type: true, amount: true } } },
      });
      if (!payslipsMatch(payslips, included)) {
        throw new ConflictException({
          message: 'Staff or their pay changed after these payslips were built. Build the payslips again, then send the run for review.',
          code: 'RUN_OUT_OF_DATE',
        });
      }
      // By name, not with one yes for all: somebody may have been added since the list was shown.
      const confirmed = new Set(dto.confirmedEmployeeIds);
      if (notCalculated.some(({ employeeId }) => !confirmed.has(employeeId))) {
        throw new ConflictException({
          message: `${countOf(notCalculated.length, 'person is', 'people are')} not in this run. Check the list, then confirm to go on.`,
          code: 'STAFF_NOT_CALCULATED',
          details: { notCalculated },
        });
      }
      await this.moveRun(tx, companyId, runId, 'DRAFT', { status: 'REVIEW', reviewedById: user.id, reviewedAt: new Date(), notCalculated });
      const updated = await tx.payrollRun.findUniqueOrThrow({
        where: { id: runId },
        select: { id: true, status: true, reviewedById: true, netTotal: true, employeeCount: true },
      });
      await recordHrChange(tx, user, { action: 'RUN_REVIEW', runId, ownerOnly: run.ownerOnly, changes: runChanges(run, updated.netTotal) });
      return { run, notCalculated, updated };
    });
    await this.audit.logTenant(user, {
      action: AuditAction.UPDATE,
      entityType: 'PAYROLL_RUN_REVIEW',
      entityId: runId,
      newValues: { period: periodLabel(run), payslips: updated.employeeCount, notCalculated: notCalculated.length },
    });
    return updated;
  }

  /** REVIEW → APPROVED: an approver signs off the total they were shown. */
  async approve(user: RequestUser, runId: string, dto: ApproveRunDto) {
    const companyId = requireCompanyId(user);
    const rules = await this.hrOffice.rulesFor(user);
    rules.assertOwnerStep('Only the Owner can approve a payroll run.');
    const { run, updated } = await runSerializableTxWithRetry(this.prisma, async (tx) => {
      const run = await this.requireRun(tx, companyId, runId);
      assertSimpleRun(run, 'STEP');
      await this.assertNoHiddenPay(tx, user, run);
      assertRunIs(run, 'REVIEW', 'A run can be approved');
      // One person prepares and another approves: the total can be the same while the split between people is not.
      const isShown = dto.reviewedAt ? Date.parse(dto.reviewedAt) === run.reviewedAt?.getTime() : !rules.isOn;
      const { netTotal } = await this.addUpRun(tx, runId);
      if (netTotal.eq(run.netTotal) && !isShown) {
        throw new ConflictException({
          message: 'This run was sent for review again since you opened it. Open it again and check it.',
          code: 'RUN_TOTAL_CHANGED',
          details: { netTotal: netTotal.toFixed(2) },
        });
      }
      if (!netTotal.eq(run.netTotal) || !netTotal.eq(dto.expectedNetTotal)) {
        throw new ConflictException({
          message: netTotal.eq(run.netTotal)
            ? 'The total of this run has changed since you opened it. Open it again and check it.'
            : 'The payslips no longer add up to the total of this run. Send it back to draft and build the payslips again.',
          code: 'RUN_TOTAL_CHANGED',
          details: { netTotal: netTotal.toFixed(2) },
        });
      }
      await this.moveRun(tx, companyId, runId, 'REVIEW', { status: 'APPROVED', approvedById: user.id, approvedAt: new Date() });
      const updated = await tx.payrollRun.findUniqueOrThrow({
        where: { id: runId },
        select: { id: true, status: true, approvedById: true, netTotal: true },
      });
      await recordHrChange(tx, user, { action: 'RUN_APPROVED', runId, ownerOnly: run.ownerOnly, changes: runChanges(run, netTotal) });
      return { run, updated };
    });
    await this.auditStrict(user, {
      action: AuditAction.APPROVE,
      entityType: 'PAYROLL_RUN',
      entityId: runId,
      newValues: { period: periodLabel(run) },
    });
    return updated;
  }

  /** REVIEW or APPROVED → DRAFT, with a reason. A paid run never goes back. */
  async returnToDraft(user: RequestUser, runId: string, dto: ReturnRunDto) {
    const companyId = requireCompanyId(user);
    const rules = await this.hrOffice.rulesFor(user);
    const { run, updated } = await runSerializableTxWithRetry(this.prisma, async (tx) => {
      const run = await this.requireRun(tx, companyId, runId);
      assertSimpleRun(run, 'STEP');
      await this.assertNoHiddenPay(tx, user, run);
      if (run.status === 'PAID') throw runStatusConflict('This run is paid, so it can no longer go back to draft.', run.status);
      if (run.status === 'DRAFT') throw runStatusConflict('This run is already a draft.', run.status);
      if (run.status === 'APPROVED') rules.assertOwnerStep('Only the Owner can send back a run that is approved.');
      await this.moveRun(tx, companyId, runId, run.status, {
        status: 'DRAFT',
        reviewedById: null,
        reviewedAt: null,
        approvedById: null,
        approvedAt: null,
        notCalculated: Prisma.DbNull,
        returnedById: user.id,
        returnedAt: new Date(),
        returnReason: dto.reason,
      });
      await recordHrChange(tx, user, { action: 'RUN_RETURNED', runId, ownerOnly: run.ownerOnly, changes: [...runChanges(run, run.netTotal), { field: 'status', from: run.status, to: 'DRAFT' }], reason: dto.reason });
      const updated = await tx.payrollRun.findUniqueOrThrow({
        where: { id: runId },
        select: { id: true, status: true, returnedById: true, returnedAt: true, returnReason: true },
      });
      return { run, updated };
    });
    await this.auditStrict(user, {
      action: AuditAction.UPDATE,
      entityType: 'PAYROLL_RUN_RETURNED',
      entityId: runId,
      oldValues: { status: run.status },
      newValues: { status: updated.status, period: periodLabel(run), reason: dto.reason },
    });
    return updated;
  }

  /** APPROVED → PAID: the money has left the bank. Closes the run. */
  async pay(user: RequestUser, runId: string, dto: PayRunDto) {
    const companyId = requireCompanyId(user);
    const paymentReference = dto.paymentReference.trim();
    if (!paymentReference) throw new BadRequestException('Enter the payment reference (bank transaction or batch number)');
    const paymentDate = parseDay(dto.paymentDate);
    if (paymentDate > (await companyToday(this.prisma, companyId))) {
      throw new BadRequestException('The payment date cannot be after today');
    }
    const updated = await runSerializableTxWithRetry(this.prisma, async (tx) => {
      const run = await this.requireRun(tx, companyId, runId);
      assertSimpleRun(run, 'PAY');
      const { netTotal } = run;
      await this.assertNoHiddenPay(tx, user, run);
      assertRunIs(run, 'APPROVED', 'A run can be marked paid');
      if (!netTotal.eq(dto.expectedNetTotal)) {
        throw new ConflictException({
          message: 'The total of this run has changed since you opened it. Open it again and compare it with what you paid.',
          code: 'RUN_TOTAL_CHANGED',
          details: { netTotal: netTotal.toFixed(2) },
        });
      }
      await this.moveRun(tx, companyId, runId, 'APPROVED', {
        status: 'PAID', paidById: user.id, paidAt: new Date(), paymentReference, paymentDate,
      });
      await recordHrChange(tx, user, {
        action: 'RUN_PAID',
        runId,
        ownerOnly: run.ownerOnly,
        changes: [...runChanges(run, netTotal), { field: 'paymentReference', to: paymentReference }, { field: 'paymentDate', to: dto.paymentDate }],
      });
      return tx.payrollRun.findUniqueOrThrow({
        where: { id: runId },
        select: { id: true, status: true, paidAt: true, paymentReference: true, paymentDate: true, netTotal: true },
      });
    });
    await this.auditStrict(user, {
      action: AuditAction.UPDATE,
      entityType: 'PAYROLL_RUN_PAID',
      entityId: runId,
      newValues: { paymentReference, paymentDate: dto.paymentDate },
    });
    return updated;
  }

  /** Pay and sign-off changes must leave a trace: unlike logTenant, a failed write is reported, not only logged. */
  private auditStrict(user: RequestUser, entry: Omit<AuditLogParams, 'companyId' | 'userId'>) {
    return this.audit.logRequired({ ...entry, companyId: requireCompanyId(user), userId: user.id });
  }

  /** The run without its payslips, company-checked. */
  private async requireRun(db: Tx, companyId: string, runId: string) {
    const run = await db.payrollRun.findUnique({ where: { id: runId } });
    if (!run || run.companyId !== companyId) throw new NotFoundException('Payroll run not found');
    return run;
  }

  /** Changes a run only if it still has the status the caller saw, so two people cannot both do it. */
  private async moveRun(
    tx: Tx,
    companyId: string,
    runId: string,
    from: PayrollRunStatus,
    data: Prisma.PayrollRunUncheckedUpdateManyInput,
  ) {
    const { count } = await tx.payrollRun.updateMany({ where: { id: runId, companyId, status: from }, data });
    if (count !== 1) throw runStatusConflict('Someone else has just changed this run. Open it again.');
  }

  /** Who the run's month pays and who it leaves out, from two grouped reads. */
  private async loadRunStaff(db: Tx, companyId: string, run: RunPeriod) {
    const month = payMonth(run.periodYear, run.periodMonth);
    const { employees, payLines } = await this.loadRunFacts(db, companyId, month);
    // Hidden people are in no run, the Owner's view included: the Owner pays them outside the website. Taken out here, so
    // their names are not among the people left out either; only how many there are is told.
    const staff = selectRunStaff(employees.filter(({ payHiddenAt }) => !payHiddenAt), payLines, month);
    const hidden = selectRunStaff(employees.filter(({ payHiddenAt }) => payHiddenAt), payLines, month);
    const ownerOnly = new Set([...hidden.included.map(({ employee }) => employee.id), ...hidden.notCalculated.map(({ employeeId }) => employeeId)]);
    return { ...staff, ownerOnly };
  }

  /** Everybody who can belong in a run of these days, and every pay line that can count in it. */
  private async loadRunFacts(db: Tx, companyId: string, month: PayMonth) {
    const employees = await db.employee.findMany({
      where: {
        companyId,
        AND: [
          { OR: [{ joiningDate: null }, { joiningDate: { lte: month.end } }] },
          // At work with a last day in the past: selectRunStaff reports them, so they must not be missing here.
          { OR: [{ exitDate: null }, { exitDate: { gte: month.start } }, { isActive: true, status: 'ACTIVE' }] },
        ],
      },
      orderBy: { employeeCode: 'asc' },
      select: { id: true, name: true, employeeCode: true, status: true, isActive: true, payType: true, joiningDate: true, exitDate: true, payHiddenAt: true },
    });
    const payLines = await db.employeeSalaryStructureLine.findMany({
      where: {
        companyId,
        effectiveFrom: { lte: month.end },
        AND: [NOT_CORRECTED, { OR: [{ effectiveTo: null }, { effectiveTo: { gte: month.start } }] }],
      },
      orderBy: [{ componentId: 'asc' }, { effectiveFrom: 'asc' }],
      select: {
        employeeId: true, componentId: true, amount: true, payType: true, effectiveFrom: true, effectiveTo: true, endReason: true,
        component: { select: { name: true, type: true } },
      },
    });
    return { employees, payLines };
  }

  /** What hidden people have in these runs. Only a run from before the mark, or built by an older server, holds any. */
  private async hiddenPayIn(db: Tx, companyId: string, runIds: string[]): Promise<Map<string, HiddenInRun>> {
    const payslips = await db.payslip.findMany({
      where: { companyId, runId: { in: runIds }, employee: { payHiddenAt: { not: null } } },
      select: { runId: true, employee: { select: { payHiddenAt: true } }, lines: { select: { type: true, amount: true } } },
    });
    return new Map([...groupBy(payslips, ({ runId }) => runId)].map(([runId, ofRun]) => [runId, addUpHidden(ofRun)]));
  }

  /** For a step of a run: refuses it to everybody but the Owner while the run holds hidden pay, before any total is told. */
  private async assertNoHiddenPay(tx: Tx, user: RequestUser, run: { id: string; companyId: string }): Promise<void> {
    if (user.role === RoleName.OWNER) return;
    if ((await this.hiddenPayIn(tx, run.companyId, [run.id])).size) throw new PayHidden('This run holds pay that only the Owner sees. Only the Owner can go on with it.');
  }

  /**
   * When hidden pay leaves a run, or somebody's pay is hidden: a moment later than every total in the history, whatever the
   * clocks of two servers say. Others no longer see the totals from before it, as those may hold the pay.
   */
  async hiddenSince(tx: Tx, companyId: string): Promise<Date> {
    const { _max } = await tx.hrHistory.aggregate({ where: { companyId, runId: { not: null } }, _max: { createdAt: true } });
    return new Date(Math.max(Date.now(), (_max.createdAt?.getTime() ?? 0) + 1));
  }

  /** For payslips of hidden people that go, built in by an older server: then only the date says that the totals from before held them. */
  private async hideOldTotals(tx: Tx, companyId: string, payslips: { employeeId: string }[]) {
    if (!payslips.length) return;
    const hidden = { in: payslips.map(({ employeeId }) => employeeId) };
    await tx.employee.updateMany({ where: { companyId, id: hidden }, data: { payHiddenAt: await this.hiddenSince(tx, companyId) } });
  }

  /** Deletes drafts with everything typed into them, when the new payroll starts or its start is taken back. No other run goes. */
  async deleteDrafts(tx: Tx, user: RequestUser, which: Prisma.PayrollRunWhereInput) {
    const companyId = requireCompanyId(user);
    const drafts = await tx.payrollRun.findMany({
      where: { ...which, companyId, status: 'DRAFT' },
      orderBy: [{ periodYear: 'asc' }, { periodMonth: 'asc' }],
      select: { id: true, periodYear: true, periodMonth: true, ownerOnly: true, payslips: { where: { employee: { payHiddenAt: { not: null } } }, select: { employeeId: true } } },
    });
    // Somebody may have the file still and upload it, so the page has to go on warning of it. The database keeps such a run too.
    if (await tx.hrPaymentFile.findFirst({ where: { runId: { in: drafts.map(({ id }) => id) } }, select: { id: true } })) {
      throw new ConflictException({ message: 'A bank file was made for one of these runs, so they have to stay.', code: 'RUN_HAS_FILES' });
    }
    await this.hideOldTotals(tx, companyId, drafts.flatMap(({ payslips }) => payslips));
    await tx.payrollRun.deleteMany({ where: { id: { in: drafts.map(({ id }) => id) } } });
    for (const run of drafts) await recordHrChange(tx, user, { action: 'RUN_DELETED', runId: run.id, ownerOnly: run.ownerOnly, changes: [{ field: 'period', to: periodLabel(run) }] });
  }

  /**
   * Before somebody's pay is hidden: out of every draft, with the lines typed for them. A run in review or approved is
   * finished first, or its total would change under the person who approves or pays it.
   */
  async takeOutOfDrafts(tx: Tx, companyId: string, employeeId: string) {
    const payslips = await tx.payslip.findMany({
      where: { companyId, employeeId, run: { status: { not: 'PAID' } } },
      select: { id: true, runId: true, run: { select: { periodYear: true, periodMonth: true, status: true } }, _count: { select: { lines: { where: { source: null, NOT: CALCULATED } } } } },
    });
    const periods = payslips.filter(({ run }) => run.status !== 'DRAFT').map(({ run }) => periodLabel(run)).sort();
    if (periods.length) {
      throw new ConflictException({
        message: `This person is in ${periods.length === 1 ? 'a run that is' : 'runs that are'} not finished: ${periods.join(', ')}. Send ${periods.length === 1 ? 'it' : 'them'} back to draft or finish the payment first.`,
        code: 'RUN_NOT_FINISHED',
        details: { periods },
      });
    }
    await tx.payslip.deleteMany({ where: { id: { in: payslips.map(({ id }) => id) } } });
    for (const { runId } of payslips) await this.recalculateTotals(tx, companyId, runId);
    return payslips.map(({ runId, run, _count }) => ({ runId, period: periodLabel(run), manualLines: _count.lines }));
  }

  /** The run's totals, added up from the payslip lines themselves. */
  private async addUpRun(tx: Tx, runId: string) {
    const sums = await tx.payslipLine.groupBy({ by: ['type'], where: { payslip: { runId } }, _sum: { amount: true } });
    const sumOf = (type: 'EARNING' | 'DEDUCTION') => sums.find((sum) => sum.type === type)?._sum.amount ?? new Prisma.Decimal(0);
    const grossTotal = sumOf('EARNING');
    const deductionsTotal = sumOf('DEDUCTION');
    return { grossTotal, deductionsTotal, netTotal: grossTotal.minus(deductionsTotal) };
  }

  /**
   * Works out every payslip of a draft and the run's totals from the payslip lines, and stores them. Only through `tx`:
   * the base client is another connection, which cannot see lines this transaction has not saved yet.
   */
  private async recalculateTotals(tx: Tx, companyId: string, runId: string) {
    await tx.$executeRaw`
      UPDATE payslips p
      SET gross = sums.gross, deductions = sums.deductions, net = sums.gross - sums.deductions
      FROM (
        SELECT ps.id,
               COALESCE(SUM(l.amount) FILTER (WHERE l.type = 'EARNING'), 0) AS gross,
               COALESCE(SUM(l.amount) FILTER (WHERE l.type = 'DEDUCTION'), 0) AS deductions
        FROM payslips ps
        LEFT JOIN payslip_lines l ON l.payslip_id = ps.id
        WHERE ps.run_id = ${runId}::uuid
        GROUP BY ps.id
      ) sums
      WHERE p.id = sums.id`;
    const totals = { ...(await this.addUpRun(tx, runId)), employeeCount: await tx.payslip.count({ where: { runId } }) };
    await this.moveRun(tx, companyId, runId, 'DRAFT', totals);
    return totals;
  }
}
