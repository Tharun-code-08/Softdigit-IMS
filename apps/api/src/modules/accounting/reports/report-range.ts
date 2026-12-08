import { BadRequestException } from '@nestjs/common';
import {
  businessDate,
  calendarDateIn,
  DEFAULT_FISCAL_YEAR_START_MONTH,
  DEFAULT_TIME_ZONE,
  fiscalYearOf,
  isValidTimeZone,
} from '../../../common/utils/business-date';
import type { PrismaService } from '../../../prisma/prisma.service';

/**
 * The date range a report covers: the given dates, or the current fiscal year to date. A plain function, so a
 * report outside the accounting module (the TDS computation, in Compliance) needs no accounting service for it.
 */
export async function reportRange(
  prisma: Pick<PrismaService, 'accountingSettings' | 'tenantRegionalSettings'>,
  companyId: string,
  from?: string,
  to?: string,
): Promise<{ from: Date; to: Date }> {
  const [settings, regional] = await Promise.all([
    prisma.accountingSettings.findUnique({ where: { companyId }, select: { fiscalYearStartMonth: true } }),
    prisma.tenantRegionalSettings.findUnique({ where: { companyId }, select: { timeZone: true } }),
  ]);
  const timeZone = isValidTimeZone(regional?.timeZone) ? regional!.timeZone : DEFAULT_TIME_ZONE;
  const today = businessDate(new Date(), timeZone);
  const fy = fiscalYearOf(calendarDateIn(new Date(), timeZone), settings?.fiscalYearStartMonth ?? DEFAULT_FISCAL_YEAR_START_MONTH);
  const start = from ? new Date(`${from}T00:00:00.000Z`) : fy.start;
  const end = to ? new Date(`${to}T00:00:00.000Z`) : today;
  if (end < start) throw new BadRequestException('The end date is before the start date');
  return { from: start, to: end };
}
