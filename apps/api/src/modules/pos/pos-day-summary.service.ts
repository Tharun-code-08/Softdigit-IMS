import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { CreditNoteStatus, InvoiceKind, InvoiceStatus } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { asMoney, roundMoney } from '../../common/utils/money';
import { verifyShopInTenant } from '../../common/utils/shop-access';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { shopToday } from '../../common/utils/tenant-today';
import { BILLING_PORT, type BillingPort } from '../../common/ledger-port/billing-port';
import { tally } from '../../common/finance/takings';
import { PrismaService } from '../../prisma/prisma.service';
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
 * section's totals), the money taken and handed back by method with the cash among it, the till shifts and the
 * store closing.
 */
@Injectable()
export class PosDaySummaryService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(BILLING_PORT) private readonly billing: BillingPort,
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
    const takings = await this.billing.shopTakings(this.prisma, companyId, shopId, date, next);
    const refunds = await this.prisma.customerRefund.findMany({ where: { shopId, refundDate: date }, select: { method: true, amount: true } });
    const handedBack = tally(refunds, await this.billing.cashPaymentMethods(this.prisma, companyId));
    const gstr1 = await this.billing.gstr1ForDay(companyId, { shopId, date: iso });
    const shifts = await this.shifts.list(user, { shopId, date: iso });
    const closing = await this.prisma.storeClosingSession.findUnique({
      where: { shopId_closingDate: { shopId, closingDate: date } },
      // With everything the expected cash is made of, as it was counted.
      select: { id: true, status: true, openingCash: true, cashSales: true, cashRefunds: true, cashExpenses: true, expectedCash: true, actualCash: true, variance: true, varianceReason: true },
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
      handedBack,
      shifts,
      closing,
    };
  }
}
