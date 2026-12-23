import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuditAction, PayrollRunStatus, Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { throwDuplicateRecordConflict } from '../../common/errors/duplicate-conflict';
import { PrismaService } from '../../prisma/prisma.service';
import type { RequestUser } from '../../common/types/request-user';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { runSerializableTxWithRetry } from '../../common/utils/serializable-tx';
import { holdsPermission } from '../../common/auth/permission-catalog';
import type { CreateSalaryComponentDto } from './dto/create-salary-component.dto';
import type { UpdateSalaryComponentDto } from './dto/update-salary-component.dto';
import type { CreateStructureLineDto } from './dto/create-structure-line.dto';
import type { CreatePayrollRunDto } from './dto/create-payroll-run.dto';
import type { GeneratePayslipsResult } from './dto/generate-payslips.dto';
import type { PayRunDto } from './dto/pay-run.dto';
import type { PayslipLineDto } from './dto/payslip-line.dto';

type Tx = Prisma.TransactionClient;

/** An accounting month, 1-12, with the amount fields rounded to the currency's 2 decimals for reports. */
const money = (value: Prisma.Decimal) => value.toDecimalPlaces(2);

function periodOf(year: number, month: number) {
  if (!Number.isInteger(year) || year < 2000 || year > 2100) throw new BadRequestException('The payroll year must be a four-digit year');
  if (!Number.isInteger(month) || month < 1 || month > 12) throw new BadRequestException('The payroll month must be 1-12');
  return { year, month };
}

/** The day after the period, inclusive search uses lt. */
function periodEndDate(year: number, month: number) {
  return new Date(Date.UTC(year, month, 1)); // the first day of the next month, at 00:00 UTC
}

function monthLabel(year: number, month: number) {
  return new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

@Injectable()
export class PayrollService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  // ── Components ────────────────────────────────────────────────────────────────

  async listComponents(user: RequestUser) {
    const companyId = requireCompanyId(user);
    return this.prisma.salaryComponent.findMany({
      where: { companyId },
      orderBy: [{ type: 'asc' }, { name: 'asc' }],
      select: { id: true, code: true, name: true, type: true, isStatutory: true, isActive: true },
    });
  }

  async createComponent(user: RequestUser, dto: CreateSalaryComponentDto) {
    const companyId = requireCompanyId(user);
    const code = dto.code.trim().toUpperCase();
    const existing = await this.prisma.salaryComponent.findFirst({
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
    const component = await this.prisma.salaryComponent.create({
      data: {
        companyId,
        code,
        name: dto.name.trim(),
        type: dto.type ?? 'EARNING',
        isStatutory: dto.isStatutory ?? false,
        createdById: user.id,
      },
      select: { id: true, code: true, name: true, type: true, isStatutory: true, isActive: true },
    });
    await this.audit.logTenant(user, {
      action: AuditAction.CREATE,
      entityType: 'SALARY_COMPONENT',
      entityId: component.id,
      newValues: { code, name: component.name, type: component.type },
    });
    return component;
  }

  async updateComponent(user: RequestUser, id: string, dto: UpdateSalaryComponentDto) {
    const companyId = requireCompanyId(user);
    const existing = await this.getComponent(companyId, id);
    const updated = await this.prisma.salaryComponent.update({
      where: { id },
      data: {
        name: dto.name?.trim(),
        // The code is the component's identity; leave it alone so old payslips stay traceable.
        isStatutory: dto.isStatutory,
        isActive: dto.isActive,
      },
      select: { id: true, code: true, name: true, type: true, isStatutory: true, isActive: true },
    });
    await this.audit.logTenant(user, {
      action: AuditAction.UPDATE,
      entityType: 'SALARY_COMPONENT',
      entityId: id,
      oldValues: { name: existing.name, isActive: existing.isActive },
      newValues: { name: updated.name, isActive: updated.isActive },
    });
    return updated;
  }

  private async getComponent(companyId: string, id: string) {
    const component = await this.prisma.salaryComponent.findUnique({ where: { id } });
    if (!component || component.companyId !== companyId) throw new NotFoundException('Salary component not found');
    return component;
  }

  // ── Employee structures ───────────────────────────────────────────────────────

  /** The employee's current pay lines: the latest effective row per component that has not been superseded. */
  async getEmployeeStructure(user: RequestUser, employeeId: string) {
    const companyId = requireCompanyId(user);
    const employee = await this.prisma.employee.findUnique({ where: { id: employeeId }, select: { companyId: true, name: true } });
    if (!employee || employee.companyId !== companyId) throw new NotFoundException('Employee not found');
    return this.prisma.employeeSalaryStructureLine.findMany({
      where: { companyId, employeeId, supersededAt: null },
      orderBy: { effectiveFrom: 'desc' },
      select: {
        id: true,
        employeeId: true,
        componentId: true,
        amount: true,
        effectiveFrom: true,
        component: { select: { id: true, code: true, name: true, type: true, isStatutory: true } },
      },
    });
  }

  /**
   * Puts a component on an employee's pay: the current row for the component is superseded,
   * and a new one takes over from `effectiveFrom`. The rows are never edited, so an older
   * payroll run still shows the values it was calculated with.
   */
  async addStructureLine(user: RequestUser, employeeId: string, dto: CreateStructureLineDto) {
    const companyId = requireCompanyId(user);
    const employee = await this.prisma.employee.findUnique({ where: { id: employeeId }, select: { companyId: true, name: true, status: true } });
    if (!employee || employee.companyId !== companyId) throw new NotFoundException('Employee not found');
    const component = await this.getComponent(companyId, dto.componentId);
    if (!component.isActive) throw new BadRequestException(`"${component.name}" is switched off; switch it on first`);
    if (!(component.type === 'EARNING' ? dto.amount >= 0 : dto.amount > 0)) {
      throw new BadRequestException('The amount must be a positive number');
    }
    const effectiveFrom = dto.effectiveFrom?.trim() ? new Date(dto.effectiveFrom) : new Date();
    if (Number.isNaN(effectiveFrom.getTime())) throw new BadRequestException('The effective date is not a valid date');

    // The rows are an append-only ledger: supersede whatever row is current, then insert.
    return runSerializableTxWithRetry(this.prisma, async (tx) => {
      const current = await tx.employeeSalaryStructureLine.findFirst({
        where: { employeeId, componentId: dto.componentId, supersededAt: null },
        select: { id: true, amount: true, effectiveFrom: true },
      });
      if (current) {
        await tx.employeeSalaryStructureLine.update({
          where: { id: current.id },
          data: { supersededAt: new Date() },
        });
      }
      const line = await tx.employeeSalaryStructureLine.create({
        data: {
          companyId,
          employeeId,
          componentId: dto.componentId,
          amount: new Prisma.Decimal(dto.amount),
          effectiveFrom,
          createdById: user.id,
        },
        select: {
          id: true,
          employeeId: true,
          componentId: true,
          amount: true,
          effectiveFrom: true,
          component: { select: { id: true, code: true, name: true, type: true, isStatutory: true } },
        },
      });
      await this.audit.logTenant(user, {
        action: AuditAction.UPDATE,
        entityType: 'EMPLOYEE_SALARY',
        entityId: employeeId,
        oldValues: {
          componentId: component.code,
          ...(current ? { amount: current.amount.toFixed(2) } : {}),
        },
        newValues: { componentId: component.code, amount: line.amount.toFixed(2), effectiveFrom: effectiveFrom.toISOString().slice(0, 10) },
      });
      return line;
    });
  }

  /** Takes a component off the employee's current pay (the rows stay in history). */
  async removeStructureLine(user: RequestUser, lineId: string) {
    const companyId = requireCompanyId(user);
    const line = await this.prisma.employeeSalaryStructureLine.findUnique({ where: { id: lineId }, select: { id: true, companyId: true, employeeId: true, supersededAt: true } });
    if (!line || line.companyId !== companyId) throw new NotFoundException('Pay line not found');
    if (line.supersededAt) throw new BadRequestException('That pay line has already been replaced');
    const updated = await this.prisma.employeeSalaryStructureLine.update({
      where: { id: lineId },
      data: { supersededAt: new Date() },
      select: { id: true, employeeId: true, supersededAt: true },
    });
    await this.audit.logTenant(user, {
      action: AuditAction.UPDATE,
      entityType: 'EMPLOYEE_SALARY',
      entityId: line.employeeId,
      newValues: { removedLineId: lineId },
    });
    return updated;
  }

  // ── Runs ──────────────────────────────────────────────────────────────────────

  async listRuns(user: RequestUser, query: { status?: PayrollRunStatus } = {}) {
    const companyId = requireCompanyId(user);
    return this.prisma.payrollRun.findMany({
      where: { companyId, ...(query.status ? { status: query.status } : {}) },
      orderBy: [{ periodYear: 'desc' }, { periodMonth: 'desc' }],
      take: 24,
      select: {
        id: true, periodYear: true, periodMonth: true, status: true,
        grossTotal: true, deductionsTotal: true, netTotal: true, employeeCount: true,
        approvedAt: true, paidAt: true, paymentReference: true,
      },
    });
  }

  async getRun(user: RequestUser, id: string) {
    const companyId = requireCompanyId(user);
    const run = await this.prisma.payrollRun.findUnique({
      where: { id },
      include: {
        payslips: {
          orderBy: { id: 'asc' },
          include: {
            employee: { select: { id: true, name: true, employeeCode: true } },
            lines: { orderBy: [{ type: 'asc' }, { id: 'asc' }] },
          },
        },
      },
    });
    if (!run || run.companyId !== companyId) throw new NotFoundException('Payroll run not found');
    return run;
  }

  /** Opens a run for a month. One run per month per company. */
  async createRun(user: RequestUser, dto: CreatePayrollRunDto) {
    const companyId = requireCompanyId(user);
    const { year, month } = periodOf(dto.periodYear, dto.periodMonth);
    const existing = await this.prisma.payrollRun.findUnique({
      where: { companyId_periodYear_periodMonth: { companyId, periodYear: year, periodMonth: month } },
      select: { id: true },
    });
    if (existing) {
      throwDuplicateRecordConflict(
        `${monthLabel(year, month)} already has a payroll run.`,
        { recordId: existing.id, entity: 'PayrollRun', listPath: '/payroll' },
        { userId: user.id, shopId: user.shopId, companyId: user.companyId },
      );
    }
    const run = await this.prisma.payrollRun.create({
      data: {
        companyId,
        periodYear: year,
        periodMonth: month,
        notes: dto.notes ?? null,
        createdById: user.id,
      },
      select: { id: true, periodYear: true, periodMonth: true, status: true },
    });
    await this.audit.logTenant(user, {
      action: AuditAction.CREATE,
      entityType: 'PAYROLL_RUN',
      entityId: run.id,
      newValues: { period: `${year}-${String(month).padStart(2, '0')}` },
    });
    return run;
  }

  /** Every employee's current pay value as of the period's last day, one payslip each. */
  async generate(user: RequestUser, runId: string): Promise<GeneratePayslipsResult> {
    const companyId = requireCompanyId(user);
    const run = await this.getRunForStatus(companyId, runId);
    if (run.status === 'APPROVED' || run.status === 'PAID') {
      throw new ForbiddenException('An approved or paid run cannot be regenerated. Reopen it by starting a new run for the remaining month.');
    }
    const year = run.periodYear;
    const month = run.periodMonth;
    const asOf = periodEndDate(year, month);

    const result = await runSerializableTxWithRetry(this.prisma, async (tx) => {
      const employees = await tx.employee.findMany({
        where: { companyId, isActive: true, status: { not: 'EXITED' } },
        select: { id: true, name: true, employeeCode: true },
        orderBy: { employeeCode: 'asc' },
      });

      const structure = await tx.employeeSalaryStructureLine.findMany({
        where: { companyId, employeeId: { in: employees.map((employee) => employee.id) }, effectiveFrom: { lt: asOf } },
        orderBy: [{ effectiveFrom: 'desc' }, { id: 'desc' }],
        select: {
          employeeId: true,
          componentId: true,
          amount: true,
          effectiveFrom: true,
          component: { select: { code: true, name: true, type: true, isStatutory: true } },
        },
      });
      const structureOf = new Map<string, typeof structure>();
      for (const row of structure) {
        const own = structureOf.get(row.employeeId);
        if (own) own.push(row);
        else structureOf.set(row.employeeId, [row]);
      }

      let created = 0;
      let skippedWithoutStructure = 0;
      for (const employee of employees) {
        const rows = structureOf.get(employee.id) ?? [];
        // The latest effective row per component wins; a component replaced mid-period pays the new value.
        const byComponent = new Map<string, (typeof rows)[number]>();
        for (const row of rows) {
          if (!byComponent.has(row.componentId)) byComponent.set(row.componentId, row);
        }
        const lines = [...byComponent.values()];
        if (!lines.length) {
          skippedWithoutStructure += 1;
          continue;
        }

        const gross = lines.filter((l) => l.component.type === 'EARNING').reduce((sum, l) => sum.add(l.amount), new Prisma.Decimal(0));
        const deductions = lines.filter((l) => l.component.type === 'DEDUCTION').reduce((sum, l) => sum.add(l.amount), new Prisma.Decimal(0));
        const net = money(gross.minus(deductions));

        await tx.payslipLine.deleteMany({
          where: { payslip: { runId, employeeId: employee.id } },
        });
        const payslip = await tx.payslip.upsert({
          where: { runId_employeeId: { runId, employeeId: employee.id } },
          create: { runId, companyId, employeeId: employee.id, gross: money(gross), deductions: money(deductions), net },
          update: { gross: money(gross), deductions: money(deductions), net },
          select: { id: true },
        });
        await tx.payslipLine.createMany({
          data: lines.map((l) => ({
            payslipId: payslip.id,
            componentId: l.componentId,
            name: l.component.name,
            type: l.component.type,
            amount: money(l.amount),
          })),
        });
        created += 1;
      }

      const totals = await this.recalculateTotals(runId);
      return {
        created,
        skippedWithoutStructure,
        grossTotal: totals.grossTotal.toFixed(2),
        deductionsTotal: totals.deductionsTotal.toFixed(2),
        netTotal: totals.netTotal.toFixed(2),
        employeeCount: totals.employeeCount,
      };
    });

    await this.audit.logTenant(user, {
      action: AuditAction.UPDATE,
      entityType: 'PAYROLL_RUN_GENERATED',
      entityId: runId,
      newValues: { payslips: result.created, skipped: result.skippedWithoutStructure, netTotal: result.netTotal },
    });
    return result;
  }

  /** Adds a manual line (with or without a component) to a payslip while the run is still editable. */
  async addPayslipLine(user: RequestUser, payslipId: string, dto: PayslipLineDto) {
    const companyId = requireCompanyId(user);
    if (dto.amount <= 0) throw new BadRequestException('The line amount must be positive');
    const line = await runSerializableTxWithRetry(this.prisma, async (tx) => {
      const payslip = await tx.payslip.findUnique({
        where: { id: payslipId },
        select: { id: true, companyId: true, runId: true, run: { select: { status: true, periodYear: true, periodMonth: true } } },
      });
      if (!payslip || payslip.companyId !== companyId) throw new NotFoundException('Payslip not found');
      if (payslip.run.status === 'APPROVED' || payslip.run.status === 'PAID') {
        throw new ForbiddenException('An approved or paid run is locked; its payslips cannot change');
      }
      const componentId = dto.componentId ?? null;
      if (componentId && !dto.name?.trim()) {
        throw new BadRequestException('A manual line needs either a component or a name');
      }
      const component = componentId ? await this.getComponent(companyId, componentId) : null;
      const created = await tx.payslipLine.create({
        data: {
          payslipId,
          componentId,
          name: component?.name ?? dto.name!.trim(),
          type: component?.type ?? (dto.type ?? 'DEDUCTION'),
          amount: new Prisma.Decimal(dto.amount),
        },
        select: { id: true, name: true, type: true, amount: true },
      });
      await this.recalculatePayslip(tx, payslipId);
      await this.recalculateTotals(payslip.runId);
      return created;
    });
    await this.audit.logTenant(user, {
      action: AuditAction.UPDATE,
      entityType: 'PAYSLIP_Line',
      entityId: payslipId,
      newValues: { name: line.name, amount: line.amount.toFixed(2), type: line.type },
    });
    return line;
  }

  async removePayslipLine(user: RequestUser, lineId: string) {
    const companyId = requireCompanyId(user);
    return runSerializableTxWithRetry(this.prisma, async (tx) => {
      const line = await tx.payslipLine.findUnique({
        where: { id: lineId },
        select: { id: true, payslipId: true, payslip: { select: { companyId: true, runId: true, run: { select: { status: true, periodYear: true, periodMonth: true } } } } },
      });
      if (!line || line.payslip.companyId !== companyId) throw new NotFoundException('Payslip line not found');
      if (line.payslip.run.status === 'APPROVED' || line.payslip.run.status === 'PAID') {
        throw new ForbiddenException('An approved or paid run is locked; its payslips cannot change');
      }
      await tx.payslipLine.delete({ where: { id: lineId } });
      await this.recalculatePayslip(tx, line.payslipId);
      await this.recalculateTotals(line.payslip.runId);
      return { removed: true };
    });
  }

  /** DRAFT → REVIEW: freeze the numbers for the approver's eyes. */
  async review(user: RequestUser, runId: string) {
    const companyId = requireCompanyId(user);
    const run = await this.getRunForStatus(companyId, runId);
    if (run.status !== 'DRAFT') throw new BadRequestException('Only a draft run can be sent for review');
    if (run.employeeCount === 0) throw new BadRequestException('Generate the payslips first: this run has none yet');
    return this.prisma.payrollRun.update({
      where: { id: runId },
      data: { status: 'REVIEW', reviewedById: user.id, reviewedAt: new Date() },
      select: { id: true, status: true, reviewedById: true },
    });
  }

  /** REVIEW → APPROVED: an approver signs the run off; the payslips lock here. */
  async approve(user: RequestUser, runId: string) {
    const companyId = requireCompanyId(user);
    if (!holdsPermission(user.permissions ?? [], 'accounting:approve')) {
      throw new ForbiddenException('Only an approver (the accounting:approve permission) can approve a payroll run');
    }
    const run = await this.getRunForStatus(companyId, runId);
    if (run.status !== 'REVIEW') throw new BadRequestException('Send the run for review before approving it');
    const updated = await this.prisma.payrollRun.update({
      where: { id: runId },
      data: { status: 'APPROVED', approvedById: user.id, approvedAt: new Date() },
      select: { id: true, status: true, approvedById: true, netTotal: true },
    });
    await this.audit.logTenant(user, {
      action: AuditAction.APPROVE,
      entityType: 'PAYROLL_RUN',
      entityId: runId,
      newValues: { netTotal: updated.netTotal?.toFixed?.() ?? null, period: `${run.periodYear}-${String(run.periodMonth).padStart(2, '0')}` },
    });
    return updated;
  }

  /** APPROVED → PAID: the money has left the bank. Pays the run out and closes it. */
  async pay(user: RequestUser, runId: string, dto: PayRunDto) {
    const companyId = requireCompanyId(user);
    if (!holdsPermission(user.permissions ?? [], 'accounting:post')) {
      throw new ForbiddenException('Only someone who may post to the books (accounting:post) can mark a payroll run paid');
    }
    const run = await this.getRunForStatus(companyId, runId);
    if (run.status !== 'APPROVED') throw new BadRequestException('Approve the run before paying it');
    if (!dto.paymentReference?.trim()) throw new BadRequestException('A payment reference (bank transaction or batch number) is required');
    const updated = await this.prisma.payrollRun.update({
      where: { id: runId },
      data: { status: 'PAID', paidById: user.id, paidAt: new Date(), paymentReference: dto.paymentReference.trim() },
      select: { id: true, status: true, paidAt: true, paymentReference: true, netTotal: true },
    });
    await this.audit.logTenant(user, {
      action: AuditAction.UPDATE,
      entityType: 'PAYROLL_RUN_PAID',
      entityId: runId,
      newValues: { netTotal: updated.netTotal?.toFixed?.() ?? null, paymentReference: updated.paymentReference },
    });
    return updated;
  }

  /** The run behind status changes, company-checked, without payslips. */
  private async getRunForStatus(companyId: string, runId: string) {
    const run = await this.prisma.payrollRun.findUnique({ where: { id: runId } });
    if (!run || run.companyId !== companyId) throw new NotFoundException('Payroll run not found');
    return run;
  }

  /** Runs the sums of a payslip over its lines. */
  private async recalculatePayslip(tx: Tx, payslipId: string) {
    const lines = await tx.payslipLine.findMany({
      where: { payslipId },
      select: { type: true, amount: true },
    });
    const gross = lines.filter((l) => l.type === 'EARNING').reduce((s, l) => s.add(l.amount), new Prisma.Decimal(0));
    const deductions = lines.filter((l) => l.type === 'DEDUCTION').reduce((s, l) => s.add(l.amount), new Prisma.Decimal(0));
    await tx.payslip.update({
      where: { id: payslipId },
      data: { gross: money(gross), deductions: money(deductions), net: money(gross.minus(deductions)) },
    });
  }

    /** Runs the totals of a run over its payslips and stores them. */
  private async recalculateTotals(runId: string) {
    const payslips = await this.prisma.payslip.findMany({
      where: { runId },
      select: { gross: true, deductions: true, net: true },
    });
    const grossTotal = payslips.reduce((s, p) => s.add(p.gross), new Prisma.Decimal(0));
    const deductionsTotal = payslips.reduce((s, p) => s.add(p.deductions), new Prisma.Decimal(0));
    const netTotal = payslips.reduce((s, p) => s.add(p.net), new Prisma.Decimal(0));
    return this.prisma.payrollRun.update({
      where: { id: runId },
      data: {
        grossTotal: money(grossTotal),
        deductionsTotal: money(deductionsTotal),
        netTotal: money(netTotal),
        employeeCount: payslips.length,
      },
      select: { grossTotal: true, deductionsTotal: true, netTotal: true, employeeCount: true },
    });
  }
}
