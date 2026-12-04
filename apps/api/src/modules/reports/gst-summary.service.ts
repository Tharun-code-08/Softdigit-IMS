import { BadRequestException, Injectable } from '@nestjs/common';
import { CreditNoteStatus, InvoiceStatus, Prisma } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { isValidGstin } from '../../common/utils/gstin';
import { roundMoney } from '../../common/utils/money';
import { assertShopScope, isShopScopedRole, shopListWhere } from '../../common/utils/shop-scope';
import { PrismaService } from '../../prisma/prisma.service';
import { companyToday } from '../../common/utils/tenant-today';

type Tax = { taxable: number; cgst: number; sgst: number; igst: number; cess: number };
const zero = (): Tax => ({ taxable: 0, cgst: 0, sgst: 0, igst: 0, cess: 0 });
const add = (into: Tax, t: Tax) => {
  into.taxable += t.taxable;
  into.cgst += t.cgst;
  into.sgst += t.sgst;
  into.igst += t.igst;
  into.cess += t.cess;
};
/** Rounded figures; `tax` is the GST (CGST + SGST + IGST), cess is reported beside it. */
const round = (t: Tax): Tax & { tax: number } => {
  const r = (n: number) => Number(roundMoney(new Prisma.Decimal(n)));
  const out = { taxable: r(t.taxable), cgst: r(t.cgst), sgst: r(t.sgst), igst: r(t.igst), cess: r(t.cess) };
  return { ...out, tax: r(out.cgst + out.sgst + out.igst) };
};

/**
 * Split a stored sales line into taxable value, CGST/SGST/IGST and cess the way
 * computeSalesOrderLineTotals did when the line was priced: the line's tax is
 * its GST plus its cess; the GST was rounded once and CGST rounded from the
 * taxable value, SGST taking the rest.
 */
export function splitLineTax(line: {
  lineValue: Prisma.Decimal.Value;
  taxAmount: Prisma.Decimal.Value;
  cgstRate: Prisma.Decimal.Value;
  igstRate: Prisma.Decimal.Value;
  cessAmount?: Prisma.Decimal.Value;
}): Tax {
  const cess = new Prisma.Decimal(line.cessAmount ?? 0);
  const tax = new Prisma.Decimal(line.taxAmount);
  const gst = tax.sub(cess);
  const taxable = new Prisma.Decimal(line.lineValue).sub(tax);
  if (new Prisma.Decimal(line.igstRate).gt(0)) {
    return { taxable: Number(taxable), cgst: 0, sgst: 0, igst: Number(gst), cess: Number(cess) };
  }
  let cgst = roundMoney(taxable.mul(line.cgstRate).div(100));
  if (cgst.gt(gst)) cgst = gst;
  return { taxable: Number(taxable), cgst: Number(cgst), sgst: Number(gst.sub(cgst)), igst: 0, cess: Number(cess) };
}

/**
 * GST summary for a period (RET-04, #208): outward supplies from invoices by rate,
 * HSN and B2B/B2C, the GST reversed by credit notes, and the net. It reconciles
 * itself: every invoice's header tax must equal the tax of its lines, and any that
 * don't are listed. A basis for GSTR-1/3B preparation, not a filing.
 */
@Injectable()
export class GstSummaryService {
  constructor(private readonly prisma: PrismaService) {}

  /** The 30 days up to the company's today (its time zone, not the server's UTC date), as YYYY-MM-DD. */
  async defaultRange(user: RequestUser): Promise<{ from: string; to: string }> {
    const today = await companyToday(this.prisma, user.companyId);
    const iso = (d: Date) => d.toISOString().slice(0, 10);
    return { from: iso(new Date(today.getTime() - 29 * 86_400_000)), to: iso(today) };
  }

  async summary(user: RequestUser, from: string, to: string, shopId?: string) {
    // Calendar dates only: `new Date('2026-02-30')` silently rolls into March.
    const isDate = (value: string) =>
      /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
    if (!from || !to || !isDate(from) || !isDate(to) || to < from) {
      throw new BadRequestException('from and to must be dates (YYYY-MM-DD) with from on or before to');
    }
    const start = new Date(`${from}T00:00:00Z`);
    const end = new Date(`${to}T00:00:00Z`);
    if (shopId) assertShopScope(user, shopId);
    // Enterprise report selection narrows tenantShopIds.  `shopListWhere` starts
    // with the company-wide scope for tenant admins, so retain the selected set
    // explicitly instead of accidentally widening a consolidated request.
    const selectedShopIds = !isShopScopedRole(user.role) ? user.tenantShopIds : undefined;
    const shopWhere = shopId
      ? { shopId }
      : selectedShopIds?.length
        ? { shop: { AND: [shopListWhere(user), { id: { in: selectedShopIds } }] } }
        : { shop: shopListWhere(user) };

    // Issued documents only, as the GST registers and every sales report count them: a draft
    // invoice or credit note has not been issued, so it carries no tax liability (or reversal) yet.
    const invoices = await this.prisma.invoiceHeader.findMany({
      where: { ...shopWhere, invoiceDate: { gte: start, lte: end }, status: { notIn: [InvoiceStatus.VOID, InvoiceStatus.DRAFT] }, isOpening: false },
      select: {
        invoiceNumber: true,
        taxAmount: true,
        customer: { select: { taxId: true } },
        // The invoice's own lines (invoices keep them since slice 2.4b); else its sales order's (POS sales, older invoices).
        items: { select: { hsnCode: true, quantity: true, gstRate: true, taxableValue: true, cgstAmount: true, sgstAmount: true, igstAmount: true, cessAmount: true } },
        salesOrder: {
          select: {
            items: {
              select: {
                quantity: true,
                lineValue: true,
                taxAmount: true,
                cessAmount: true,
                cgstRate: true,
                sgstRate: true,
                igstRate: true,
                product: { select: { hsnCode: true } },
              },
            },
          },
        },
      },
    });
    const credits = await this.prisma.creditNote.findMany({
      where: { ...shopWhere, creditDate: { gte: start, lte: end }, status: { notIn: [CreditNoteStatus.VOID, CreditNoteStatus.DRAFT] } },
      select: { amount: true, taxableValue: true, cgstAmount: true, sgstAmount: true, igstAmount: true, cessAmount: true },
    });

    const outward = zero();
    const b2b = zero();
    const b2c = zero();
    const byRate = new Map<number, Tax>();
    const byHsn = new Map<string, Tax & { quantity: number }>();
    const unreconciled: { invoiceNumber: string; headerTax: number; lineTax: number }[] = [];
    const withoutLines: string[] = [];
    const invalidGstins: { invoiceNumber: string; taxId: string }[] = [];
    let b2bCount = 0;

    for (const invoice of invoices) {
      const lines = invoice.items.length
        ? invoice.items.map((line) => ({
            tax: { taxable: Number(line.taxableValue), cgst: Number(line.cgstAmount), sgst: Number(line.sgstAmount), igst: Number(line.igstAmount), cess: Number(line.cessAmount) },
            rate: Number(line.gstRate),
            hsn: line.hsnCode?.trim() || 'UNSPECIFIED',
            quantity: Number(line.quantity),
          }))
        : (invoice.salesOrder?.items ?? []).map((line) => ({
            tax: splitLineTax(line),
            rate: Number(new Prisma.Decimal(line.cgstRate).add(line.sgstRate).add(line.igstRate)),
            hsn: line.product.hsnCode?.trim() || 'UNSPECIFIED',
            quantity: Number(line.quantity),
          }));
      if (lines.length === 0) {
        // A manual invoice has a header total but no lines to report GST from.
        withoutLines.push(invoice.invoiceNumber);
        continue;
      }
      // B2B needs the buyer's valid GSTIN; a tax ID that isn't one is reported as B2C and listed.
      const taxId = invoice.customer?.taxId?.trim() ?? '';
      const isB2b = isValidGstin(taxId);
      if (taxId && !isB2b) invalidGstins.push({ invoiceNumber: invoice.invoiceNumber, taxId });
      if (isB2b) b2bCount += 1;
      let lineTax = 0;
      for (const line of lines) {
        const t = line.tax;
        // The header's tax amount is GST plus cess, so the lines' must be too.
        lineTax += t.cgst + t.sgst + t.igst + t.cess;
        add(outward, t);
        add(isB2b ? b2b : b2c, t);
        add(byRate.get(line.rate) ?? byRate.set(line.rate, zero()).get(line.rate)!, t);
        const h = byHsn.get(line.hsn) ?? byHsn.set(line.hsn, { ...zero(), quantity: 0 }).get(line.hsn)!;
        add(h, t);
        h.quantity += line.quantity;
      }
      const headerTax = Number(invoice.taxAmount);
      if (Math.abs(headerTax - lineTax) > 0.005) {
        unreconciled.push({ invoiceNumber: invoice.invoiceNumber, headerTax, lineTax: Number(roundMoney(new Prisma.Decimal(lineTax))) });
      }
    }

    const reversed = zero();
    for (const c of credits) {
      add(reversed, { taxable: Number(c.taxableValue), cgst: Number(c.cgstAmount), sgst: Number(c.sgstAmount), igst: Number(c.igstAmount), cess: Number(c.cessAmount) });
    }
    const net: Tax = {
      taxable: outward.taxable - reversed.taxable,
      cgst: outward.cgst - reversed.cgst,
      sgst: outward.sgst - reversed.sgst,
      igst: outward.igst - reversed.igst,
      cess: outward.cess - reversed.cess,
    };

    return {
      period: { from, to },
      shopId: shopId ?? null,
      outward: { invoices: invoices.length - withoutLines.length, ...round(outward) },
      b2b: { invoices: b2bCount, ...round(b2b) },
      b2c: { invoices: invoices.length - withoutLines.length - b2bCount, ...round(b2c) },
      byRate: [...byRate.entries()].sort(([a], [b]) => a - b).map(([rate, t]) => ({ rate, ...round(t) })),
      hsn: [...byHsn.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([hsnCode, t]) => ({ hsnCode, quantity: t.quantity, ...round(t) })),
      creditNotes: { count: credits.length, ...round(reversed) },
      net: round(net),
      reconciliation: { unreconciledInvoices: unreconciled, invoicesWithoutLines: withoutLines, invalidCustomerGstins: invalidGstins },
    };
  }
}
