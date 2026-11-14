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

/** Where a company's books stand. Only NOT_SET_UP exists until the books can be activated (slice 1.5). */
export type BooksStatus = 'NOT_SET_UP';

export type AccountingStatus = {
  books: BooksStatus;
  baseCurrency: string;
  timeZone: string;
  fiscalYearStartMonth: number;
  currentFiscalYear: { label: string; start: string; end: string };
};

@Injectable()
export class AccountingStatusService {
  constructor(private readonly prisma: PrismaService) {}

  async status(companyId: string, now: Date = new Date()): Promise<AccountingStatus> {
    const [baseCurrency, regional] = await Promise.all([
      baseCurrencyFor(this.prisma, companyId),
      this.prisma.tenantRegionalSettings.findUnique({ where: { companyId }, select: { timeZone: true } }),
    ]);
    const timeZone = isValidTimeZone(regional?.timeZone) ? regional!.timeZone : DEFAULT_TIME_ZONE;
    const fiscalYearStartMonth = DEFAULT_FISCAL_YEAR_START_MONTH;
    const fy = fiscalYearOf(calendarDateIn(now, timeZone), fiscalYearStartMonth);
    return {
      books: 'NOT_SET_UP',
      baseCurrency,
      timeZone,
      fiscalYearStartMonth,
      currentFiscalYear: {
        label: fy.label,
        start: fy.start.toISOString().slice(0, 10),
        end: fy.end.toISOString().slice(0, 10),
      },
    };
  }
}
