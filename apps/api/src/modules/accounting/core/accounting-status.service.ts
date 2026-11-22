import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { baseCurrencyFor } from '../../../common/utils/base-currency';
import {
  calendarDateIn,
  DEFAULT_FISCAL_YEAR_START_MONTH,
  DEFAULT_TIME_ZONE,
  fiscalYearOf,
  isValidTimeZone,
} from '../../../common/utils/business-date';

/** Where a company's books stand: not set up, being set up (nothing posts), or active. */
export type BooksStatus = 'NOT_SET_UP' | 'SETTING_UP' | 'ACTIVE';

export type AccountingStatus = {
  books: BooksStatus;
  baseCurrency: string;
  timeZone: string;
  fiscalYearStartMonth: number;
  currentFiscalYear: { label: string; start: string; end: string };
  chartTemplate: string | null;
  /** Journal entries totalling at least this need approval by someone else; null means none do. */
  journalApprovalThreshold: string | null;
  /** Payment entries of at least this need approval by someone else; null means none do. */
  paymentApprovalThreshold: string | null;
  /** Payment terms documents get when neither they nor their party name any. */
  defaultCustomerTermsId: string | null;
  defaultSupplierTermsId: string | null;
  /** A bill from a goods receipt may come to at most this % more than the receipt. */
  overBillingPercent: string;
  /** Default aging report buckets, in days. */
  agingBuckets: number[];
  /** Late fee: fixed charge, yearly interest %, grace days after the due date, GST %. */
  lateFee: { fixed: string; annualPercent: string; graceDays: number; gstRate: string };
  /** The first day the books cover, once they are active. */
  booksStartDate: string | null;
  pan: string | null;
  /** The company's TAN, for TDS challans and Form 26Q (slice 9.5). */
  tan: string | null;
  counts: { accounts: number; fiscalYears: number; costCenters: number };
};

@Injectable()
export class AccountingStatusService {
  constructor(private readonly prisma: PrismaService) {}

  async status(companyId: string, now: Date = new Date()): Promise<AccountingStatus> {
    const [settings, fallbackCurrency, regional, accounts, fiscalYears, costCenters] = await Promise.all([
      this.prisma.accountingSettings.findUnique({ where: { companyId } }),
      baseCurrencyFor(this.prisma, companyId),
      this.prisma.tenantRegionalSettings.findUnique({ where: { companyId }, select: { timeZone: true } }),
      this.prisma.glAccount.count({ where: { companyId } }),
      this.prisma.fiscalYear.count({ where: { companyId } }),
      this.prisma.costCenter.count({ where: { companyId } }),
    ]);
    const timeZone = isValidTimeZone(regional?.timeZone) ? regional!.timeZone : DEFAULT_TIME_ZONE;
    const fiscalYearStartMonth = settings?.fiscalYearStartMonth ?? DEFAULT_FISCAL_YEAR_START_MONTH;
    const fy = fiscalYearOf(calendarDateIn(now, timeZone), fiscalYearStartMonth);
    return {
      books: settings?.status ?? 'NOT_SET_UP',
      // Once set up, the books keep the currency they were set up in.
      baseCurrency: settings?.baseCurrency ?? fallbackCurrency,
      timeZone,
      fiscalYearStartMonth,
      currentFiscalYear: {
        label: fy.label,
        start: fy.start.toISOString().slice(0, 10),
        end: fy.end.toISOString().slice(0, 10),
      },
      chartTemplate: settings?.chartTemplate ?? null,
      journalApprovalThreshold: settings?.journalApprovalThreshold?.toFixed(2) ?? null,
      paymentApprovalThreshold: settings?.paymentApprovalThreshold?.toFixed(2) ?? null,
      defaultCustomerTermsId: settings?.defaultCustomerTermsId ?? null,
      defaultSupplierTermsId: settings?.defaultSupplierTermsId ?? null,
      overBillingPercent: settings?.overBillingPercent?.toFixed(2) ?? '0.00',
      agingBuckets: settings?.agingBuckets?.length ? settings.agingBuckets : [30, 60, 90, 120],
      lateFee: {
        fixed: settings?.lateFeeFixed?.toFixed(2) ?? '0.00',
        annualPercent: settings?.lateFeeAnnualPercent?.toFixed(2) ?? '0.00',
        graceDays: settings?.lateFeeGraceDays ?? 0,
        gstRate: settings?.lateFeeGstRate?.toFixed(2) ?? '18.00',
      },
      booksStartDate: settings?.booksStartDate ? settings.booksStartDate.toISOString().slice(0, 10) : null,
      pan: settings?.pan ?? null,
      tan: settings?.tan ?? null,
      counts: { accounts, fiscalYears, costCenters },
    };
  }
}
