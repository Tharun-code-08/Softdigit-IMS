import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AccountingPeriodStatus, AuditAction, Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import type { RequestUser } from '../../../common/types/request-user';
import { fiscalYearOf, toDateOnly } from '../../../common/utils/business-date';
import { AuditService } from '../../audit/audit.service';
import { assertBooksSetUp, lockBooksConfig } from '../core/books-guards';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** The twelve monthly periods of a fiscal year starting in `startMonth` of `startYear`. */
export function monthlyPeriods(startYear: number, startMonth: number) {
  return Array.from({ length: 12 }, (_, index) => {
    const monthIndex = (startMonth - 1 + index) % 12; // 0-11
    const year = startYear + Math.floor((startMonth - 1 + index) / 12);
    return {
      periodNumber: index + 1,
      name: `${MONTHS[monthIndex]} ${year}`,
      startDate: toDateOnly({ year, month: monthIndex + 1, day: 1 }),
      endDate: new Date(Date.UTC(year, monthIndex + 1, 0)),
    };
  });
}

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

@Injectable()
export class FiscalYearService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** Create the fiscal year starting in `startYear` with its twelve open monthly periods. */
  async createInTx(tx: Prisma.TransactionClient, companyId: string, startYear: number, startMonth: number, userId: string) {
    const fy = fiscalYearOf({ year: startYear, month: startMonth, day: 1 }, startMonth);
    try {
      return await tx.fiscalYear.create({
        data: {
          companyId,
          label: fy.label,
          startDate: fy.start,
          endDate: fy.end,
          createdById: userId,
          periods: {
            create: monthlyPeriods(fy.startYear, startMonth).map((period) => ({ ...period, companyId, createdById: userId })),
          },
        },
        include: { periods: { orderBy: { periodNumber: 'asc' } } },
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictException(`Fiscal year ${fy.label} already exists`);
      throw error;
    }
  }

  list(companyId: string) {
    return this.prisma.fiscalYear.findMany({
      where: { companyId },
      orderBy: { startDate: 'asc' },
      include: { periods: { orderBy: { periodNumber: 'asc' } } },
    });
  }

  /**
   * Add a fiscal year. Without a start year it adds the one after the latest,
   * so the next year exists before the current one ends (an audit finding).
   */
  async create(user: RequestUser, companyId: string, startYear?: number) {
    return this.prisma.$transaction(async (tx) => {
      await lockBooksConfig(tx, companyId);
      const settings = await assertBooksSetUp(tx, companyId);
      let year = startYear;
      if (year === undefined) {
        const latest = await tx.fiscalYear.findFirst({ where: { companyId }, orderBy: { startDate: 'desc' } });
        if (!latest) throw new BadRequestException('Give the start year of the first fiscal year');
        year = latest.startDate.getUTCFullYear() + 1;
      }
      const created = await this.createInTx(tx, companyId, year, settings.fiscalYearStartMonth, user.id);
      await this.audit.logTenant(
        user,
        { action: AuditAction.CREATE, entityType: 'FISCAL_YEAR', entityId: created.id, newValues: { label: created.label } },
        tx,
      );
      return created;
    });
  }

  /** Lock or reopen a period. A closed period (year end) cannot be changed here. */
  async setPeriodStatus(user: RequestUser, companyId: string, periodId: string, status: AccountingPeriodStatus) {
    if (status === AccountingPeriodStatus.CLOSED) {
      throw new BadRequestException('Periods are closed by the year-end closing, not set directly');
    }
    return this.prisma.$transaction(async (tx) => {
      await lockBooksConfig(tx, companyId);
      const period = await tx.accountingPeriod.findFirst({ where: { id: periodId, companyId } });
      if (!period) throw new NotFoundException('Accounting period not found');
      if (period.status === AccountingPeriodStatus.CLOSED) throw new ConflictException('A closed period cannot be changed');
      if (period.status === status) return period;
      const updated = await tx.accountingPeriod.update({ where: { id: periodId }, data: { status, updatedById: user.id } });
      await this.audit.logTenant(
        user,
        {
          action: AuditAction.UPDATE,
          entityType: 'ACCOUNTING_PERIOD',
          entityId: periodId,
          oldValues: { status: period.status },
          newValues: { status, name: period.name },
        },
        tx,
      );
      return updated;
    });
  }
}
