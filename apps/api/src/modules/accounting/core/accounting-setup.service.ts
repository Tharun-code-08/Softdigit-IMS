import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { seedTdsSectionsInTx } from '../../compliance/tds/tds.service';
import { AccountingBooksStatus, AuditAction, Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import type { RequestUser } from '../../../common/types/request-user';
import { baseCurrencyFor } from '../../../common/utils/base-currency';
import {
  calendarDateIn,
  DEFAULT_FISCAL_YEAR_START_MONTH,
  DEFAULT_TIME_ZONE,
  fiscalYearOf,
  isValidTimeZone,
} from '../../../common/utils/business-date';
import { AuditService } from '../../audit/audit.service';
import { CHART_TEMPLATES, ChartOfAccountsService } from '../chart/chart-of-accounts.service';
import { CostCenterService } from '../chart/cost-center.service';
import { makePayrollAccounts } from '../chart/payroll-accounts';
import { FiscalYearService } from '../periods/fiscal-year.service';
import { TermsService } from '../terms/terms.service';
import { TaxMastersService } from '../../compliance/gst/tax-masters.service';
import { parseBuckets } from '../reports/aging-rules';
import { assertBooksSetUp, lockBooksConfig } from './books-guards';
import type { SetUpBooksDto, UpdateBooksSettingsDto } from './dto/set-up-books.dto';

export type SetUpBooksResult = {
  status: AccountingBooksStatus;
  chartTemplate: string;
  accounts: number;
  fiscalYear: string;
  costCenters: number;
};

/**
 * Set up a company's books in one step: settings, the chart of accounts from a
 * template, the current fiscal year with its monthly periods, and a cost
 * center per shop. Nothing posts until the books are activated (slice 1.5).
 */
@Injectable()
export class AccountingSetupService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly chart: ChartOfAccountsService,
    private readonly fiscalYears: FiscalYearService,
    private readonly costCenters: CostCenterService,
    private readonly terms: TermsService,
    private readonly tax: TaxMastersService,
  ) {}

  /** Change the books' settings: the journal approval threshold and the company PAN. Omitted fields stay. */
  async updateSettings(user: RequestUser, companyId: string, dto: UpdateBooksSettingsDto) {
    return this.prisma.$transaction(async (tx) => {
      await lockBooksConfig(tx, companyId);
      const before = await assertBooksSetUp(tx, companyId);
      const data: Prisma.AccountingSettingsUpdateInput = { updatedById: user.id };
      if (dto.journalApprovalThreshold !== undefined) {
        data.journalApprovalThreshold = dto.journalApprovalThreshold === null ? null : new Prisma.Decimal(dto.journalApprovalThreshold);
      }
      if (dto.paymentApprovalThreshold !== undefined) {
        data.paymentApprovalThreshold = dto.paymentApprovalThreshold === null ? null : new Prisma.Decimal(dto.paymentApprovalThreshold);
      }
      if (dto.overBillingPercent !== undefined) data.overBillingPercent = new Prisma.Decimal(dto.overBillingPercent);
      if (dto.agingBuckets !== undefined) data.agingBuckets = parseBuckets(dto.agingBuckets);
      if (dto.lateFeeFixed !== undefined) data.lateFeeFixed = new Prisma.Decimal(dto.lateFeeFixed);
      if (dto.lateFeeAnnualPercent !== undefined) data.lateFeeAnnualPercent = new Prisma.Decimal(dto.lateFeeAnnualPercent);
      if (dto.lateFeeGraceDays !== undefined) data.lateFeeGraceDays = dto.lateFeeGraceDays;
      if (dto.lateFeeGstRate !== undefined) data.lateFeeGstRate = new Prisma.Decimal(dto.lateFeeGstRate);
      if (dto.staleRateDays !== undefined) data.staleRateDays = dto.staleRateDays;
      if (dto.allowStaleRates !== undefined) data.allowStaleRates = dto.allowStaleRates;
      for (const field of ['defaultCustomerTermsId', 'defaultSupplierTermsId'] as const) {
        const value = dto[field];
        if (value === undefined) continue;
        if (value !== null) await this.terms.activeTemplate(tx, companyId, value);
        const relation = field === 'defaultCustomerTermsId' ? 'defaultCustomerTerms' : 'defaultSupplierTerms';
        data[relation] = value === null ? { disconnect: true } : { connect: { id: value } };
      }
      if (dto.pan !== undefined) data.pan = dto.pan === null ? null : dto.pan.trim().toUpperCase();
      if (dto.tan !== undefined) data.tan = dto.tan === null ? null : dto.tan.trim().toUpperCase();
      const updated = await tx.accountingSettings.update({ where: { companyId }, data });
      const audited = (s: typeof before) => ({
        journalApprovalThreshold: s.journalApprovalThreshold?.toString() ?? null,
        paymentApprovalThreshold: s.paymentApprovalThreshold?.toString() ?? null,
        defaultCustomerTermsId: s.defaultCustomerTermsId,
        defaultSupplierTermsId: s.defaultSupplierTermsId,
        overBillingPercent: s.overBillingPercent.toString(),
        lateFee: [s.lateFeeFixed.toString(), s.lateFeeAnnualPercent.toString(), s.lateFeeGraceDays, s.lateFeeGstRate.toString()].join(' / '),
        pan: s.pan,
        tan: s.tan,
      });
      await this.audit.logTenant(
        user,
        {
          action: AuditAction.UPDATE,
          entityType: 'ACCOUNTING_SETTINGS',
          entityId: companyId,
          oldValues: audited(before),
          newValues: audited(updated),
        },
        tx,
      );
      return updated;
    });
  }

  async setUp(user: RequestUser, companyId: string, dto: SetUpBooksDto, now: Date = new Date()): Promise<SetUpBooksResult> {
    const templateKey = dto.chartTemplate ?? 'INDIA_STANDARD';
    const template = CHART_TEMPLATES[templateKey];
    if (!template) throw new BadRequestException(`Unknown chart template ${templateKey}`);
    const fiscalYearStartMonth = dto.fiscalYearStartMonth ?? DEFAULT_FISCAL_YEAR_START_MONTH;

    return this.prisma.$transaction(
      async (tx) => {
        // Two concurrent set-ups: the second waits here, then finds the books set up.
        await lockBooksConfig(tx, companyId);
        if (await tx.accountingSettings.findUnique({ where: { companyId } })) {
          throw new ConflictException('The books are already set up');
        }

        const [baseCurrency, regional] = await Promise.all([
          baseCurrencyFor(tx, companyId),
          tx.tenantRegionalSettings.findUnique({ where: { companyId }, select: { timeZone: true } }),
        ]);
        const timeZone = isValidTimeZone(regional?.timeZone) ? regional!.timeZone : DEFAULT_TIME_ZONE;

        await tx.accountingSettings.create({
          data: {
            companyId,
            status: AccountingBooksStatus.SETTING_UP,
            chartTemplate: template.key,
            baseCurrency,
            fiscalYearStartMonth,
            createdById: user.id,
          },
        });
        const accounts = await this.chart.seedFromTemplate(tx, companyId, template, user.id);
        // Only a company that has started the new payroll gets its accounts.
        const payroll = await tx.hrPayroll.findUnique({ where: { companyId }, select: { firstMonth: true } });
        if (payroll?.firstMonth) await makePayrollAccounts(tx, companyId, user.id);
        const current = fiscalYearOf(calendarDateIn(now, timeZone), fiscalYearStartMonth);
        const fiscalYear = await this.fiscalYears.createInTx(tx, companyId, current.startYear, fiscalYearStartMonth, user.id);
        const costCenters = await this.costCenters.seedForShops(tx, companyId, user.id);
        // Starting payment terms (Net 15/30/45, …) and a Cash mode of payment.
        await this.terms.seedDefaults(tx, companyId, user.id);
        // GST masters: registrations from the shops' GSTINs, the notified rates, in-state and out-of-state templates and rules.
        await this.tax.seedInTx(tx, companyId, user.id);
        // TDS: the standard sections (194C contractors, 194J fees, 194H, 194I rent, 194Q goods).
        await seedTdsSectionsInTx(tx, companyId, user.id);

        await this.audit.logTenant(
          user,
          {
            action: AuditAction.CREATE,
            entityType: 'ACCOUNTING_BOOKS',
            entityId: companyId,
            newValues: { chartTemplate: template.key, accounts, fiscalYear: fiscalYear.label, costCenters, baseCurrency },
          },
          tx,
        );
        return { status: AccountingBooksStatus.SETTING_UP, chartTemplate: template.key, accounts, fiscalYear: fiscalYear.label, costCenters };
      },
      // Seeding ~100 accounts plus periods takes longer than Prisma's 5s default on a busy database.
      { timeout: 30_000, maxWait: 10_000 },
    );
  }
}
