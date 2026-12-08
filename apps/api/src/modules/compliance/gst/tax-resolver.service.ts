import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { RequestUser } from '../../../common/types/request-user';
import { assertShopScope } from '../../../common/utils/shop-scope';
import { PrismaService } from '../../../prisma/prisma.service';
import { componentsCharged, computeGst } from '../../../common/utils/gst-engine';
import { resolveDocumentTax } from '../../../common/tax/document-tax';
import { itemTaxFor, loadHsnRates, type ItemTax } from '../../../common/tax/item-tax';
import type { TaxKind } from '../../../common/tax/tax-rule-match';

type Db = Prisma.TransactionClient | PrismaService;
export type PreviewLine = { productId?: string; hsnCode?: string; description?: string; quantity: number; unitPrice: number; discountAmount?: number; gstRate?: number };
export type PreviewInput = { kind: TaxKind; shopId: string; partyId?: string; partyGstin?: string; partyStateCode?: string; lines: PreviewLine[] };

/**
 * Works out how a document is taxed: the registration the shop sells under,
 * in-state or out-of-state against the party's state, the rule and so the
 * template (which components, posting to which accounts), and each item's rate
 * (the line's own, else its HSN code's, else the product's: the same lookup
 * invoices, POS and supplier bills use, see item-tax.ts). It backs the tax preview.
 */
@Injectable()
export class TaxResolverService {
  constructor(private readonly prisma: PrismaService) {}

  /** The registration, supply, rule and template for a document of this kind at this shop with this party (as documents resolve it). */
  async resolve(db: Db, companyId: string, input: { kind: TaxKind; shopId: string; partyGstin?: string | null; partyStateCode?: string | null }) {
    return resolveDocumentTax(db, companyId, input);
  }

  /** An item's GST, as documents work it out: the rate given on the line, else its HSN code's rate, else the product's own. */
  async itemTaxes(db: Db, companyId: string, lines: { productId?: string; hsnCode?: string; gstRate?: number }[]): Promise<ItemTax[]> {
    const productIds = [...new Set(lines.map((l) => l.productId).filter((v): v is string => Boolean(v)))];
    const products = productIds.length ? await db.product.findMany({ where: { id: { in: productIds }, companyId }, select: { id: true, hsnCode: true, gstRate: true } }) : [];
    if (products.length !== productIds.length) throw new BadRequestException('A product is not in this company');
    const productOf = new Map(products.map((p) => [p.id, p]));
    const hsnRates = await loadHsnRates(db, companyId);
    return lines.map((line) => {
      const product = line.productId ? productOf.get(line.productId) : undefined;
      return itemTaxFor(hsnRates, { lineRate: line.gstRate, hsnCode: line.hsnCode?.trim() || product?.hsnCode, productRate: product?.gstRate });
    });
  }

  /** The whole picture for a would-be document: how it is taxed, each line's GST and cess, the totals, and any component with no account. */
  async preview(user: RequestUser, companyId: string, input: PreviewInput) {
    assertShopScope(user, input.shopId);
    if (!input.lines.length) throw new BadRequestException('Give at least one line');
    let partyGstin = input.partyGstin ?? null;
    let partyName: string | null = null;
    if (input.partyId) {
      const party =
        input.kind === 'SALES'
          ? await this.prisma.customer.findFirst({ where: { id: input.partyId, shop: { companyId } }, select: { customerName: true, taxId: true } }).then((c) => c && { name: c.customerName, taxId: c.taxId })
          : await this.prisma.supplier.findFirst({ where: { id: input.partyId, companyId }, select: { supplierName: true, taxId: true } }).then((s) => s && { name: s.supplierName, taxId: s.taxId });
      if (!party) throw new NotFoundException(input.kind === 'SALES' ? 'Customer not found' : 'Supplier not found');
      partyName = party.name;
      partyGstin ??= party.taxId;
    }
    const resolved = await this.resolve(this.prisma, companyId, { kind: input.kind, shopId: input.shopId, partyGstin, partyStateCode: input.partyStateCode });
    const taxes = await this.itemTaxes(this.prisma, companyId, input.lines);
    const { lines, totals } = computeGst(
      input.lines.map((l, i) => ({ quantity: l.quantity, unitPrice: l.unitPrice, discountAmount: l.discountAmount, gstRate: taxes[i].gstRate, cessRate: taxes[i].cessRate, cessPerUnit: taxes[i].cessPerUnit })),
      resolved.supply,
    );
    const charged = componentsCharged(resolved.supply, lines);
    const mapped = new Set(resolved.template?.components.map((c) => c.component) ?? []);
    const money = (d: Prisma.Decimal) => d.toFixed(2);
    return {
      ...resolved,
      partyName,
      missingComponents: lines.some((l) => l.tax.gt(0)) ? charged.filter((c) => !mapped.has(c)) : [],
      lines: lines.map((l, i) => ({
        description: input.lines[i].description ?? null,
        productId: input.lines[i].productId ?? null,
        hsnCode: taxes[i].hsnCode,
        rateSource: taxes[i].source,
        rateName: taxes[i].rateName,
        gstRate: l.gstRate.toString(),
        cessRate: l.cessRate.toString(),
        taxable: money(l.taxable),
        cgst: money(l.cgst),
        sgst: money(l.sgst),
        igst: money(l.igst),
        cess: money(l.cess),
        lineValue: money(l.lineValue),
      })),
      totals: Object.fromEntries(Object.entries(totals).map(([k, v]) => [k, money(v)])) as Record<keyof typeof totals, string>,
    };
  }
}
