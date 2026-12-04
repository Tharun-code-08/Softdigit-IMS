import { BadRequestException, Injectable } from '@nestjs/common';
import { CreditNoteStatus, InvoiceKind, InvoiceStatus } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { asMoney, roundMoney } from '../../common/utils/money';
import { verifyShopInTenant } from '../../common/utils/shop-access';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { shopToday } from '../../common/utils/tenant-today';
import { PrismaService } from '../../prisma/prisma.service';
import { GstRegistersService } from '../accounting/tax/gst-registers.service';
import { shopTakings } from '../store-closing/day-takings';
import { closingWithoutTotals, readsTillTotals } from '../store-closing/till-totals-access';
import { PosShiftsService } from './pos-shifts.service';

function day(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}/.test(value)) throw new BadRequestException('date must be a date (YYYY-MM-DD)');
  const date = new Date(`${value.slice(0, 10)}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime())) throw new BadRequestException('date must be a date (YYYY-MM-DD)');
  return date;
}

/**
 * B4c: a shop's day in one place (the counter's end-of-day report): its sales and credit notes, the GST as
 * GSTR-1 reports it for that shop and day (the B2C small supplies by place of supply and rate, and each
 * section's totals), the money taken by method with the cash among it, the till shifts and the store closing.
 */
@Injectable()
export class PosDaySummaryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly gst: GstRegistersService,
    private readonly shifts: PosShiftsService,
  ) {}

  async summary(user: RequestUser, query: { shopId?: string; date?: string }) {
    const companyId = requireCompanyId(user);
    const shopId = query.shopId || user.shopId;
    if (!shopId) throw new BadRequestException('shopId is required');
    await verifyShopInTenant(this.prisma, user, shopId);
    const date = query.date ? day(query.date) : await shopToday(this.prisma, shopId);
    const next = new Date(date);
    next.setUTCDate(next.getUTCDate() + 1);
    const iso = date.toISOString().slice(0, 10);

    const shop = await this.prisma.shop.findUniqueOrThrow({ where: { id: shopId }, select: { id: true, shopName: true } });
    const invoices = await this.prisma.invoiceHeader.aggregate({
      where: { shopId, invoiceDate: date, kind: InvoiceKind.INVOICE, status: { notIn: [InvoiceStatus.VOID, InvoiceStatus.DRAFT] }, isOpening: false },
      _count: { _all: true },
      _sum: { totalValue: true, taxAmount: true },
    });
    const credits = await this.prisma.creditNote.aggregate({
      where: { shopId, creditDate: date, status: { notIn: [CreditNoteStatus.DRAFT, CreditNoteStatus.VOID] } },
      _count: { _all: true },
      _sum: { amount: true },
    });
    // The money taken by method and the store day's counts need customer_payment:read (ASVS V8.2.1); the shifts
    // come back without their money from the shifts service.
    const readsTotals = readsTillTotals(user, shopId);
    const takings = readsTotals ? await shopTakings(this.prisma, companyId, shopId, date, next) : null;
    const gstr1 = await this.gst.gstr1(companyId, { from: iso, to: iso, shopId });
    const shifts = await this.shifts.list(user, { shopId, date: iso });
    const closing = await this.prisma.storeClosingSession.findUnique({
      where: { shopId_closingDate: { shopId, closingDate: date } },
      select: { id: true, status: true, openingCash: true, expectedCash: true, actualCash: true, variance: true, varianceReason: true },
    });

    const sold = roundMoney(asMoney(invoices._sum.totalValue ?? 0));
    const credited = roundMoney(asMoney(credits._sum.amount ?? 0));
    return {
      shop,
      gstin: gstr1.gstin,
      date: iso,
      sales: {
        invoices: invoices._count._all,
        total: sold,
        tax: roundMoney(asMoney(invoices._sum.taxAmount ?? 0)),
        creditNotes: credits._count._all,
        credited,
        net: roundMoney(sold.sub(credited)),
      },
      gst: { sections: gstr1.summary, b2cs: gstr1.b2cs, warnings: gstr1.warnings },
      takings,
      shifts,
      closing: closing && !readsTotals ? closingWithoutTotals(closing) : closing,
    };
  }
}
