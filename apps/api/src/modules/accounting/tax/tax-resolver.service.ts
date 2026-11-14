import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { RequestUser } from '../../../common/types/request-user';
import { gstStateCodeFromTaxId } from '../../../common/utils/gst-supply-type';
import { assertShopScope } from '../../../common/utils/shop-scope';
import { PrismaService } from '../../../prisma/prisma.service';
import { componentsCharged, computeGst, type GstComponent } from './gst-engine';
import { matchHsn, pickRule, supplyBetween, type TaxKind } from './tax-rule-match';

type Db = Prisma.TransactionClient | PrismaService;

export type ItemTax = { gstRate: Prisma.Decimal; cessRate: Prisma.Decimal; cessPerUnit: Prisma.Decimal; source: 'LINE' | 'HSN' | 'PRODUCT' | 'NONE'; hsnCode: string | null; rateName: string | null };
export type PreviewLine = { productId?: string; hsnCode?: string; description?: string; quantity: number; unitPrice: number; discountAmount?: number; gstRate?: number };
export type PreviewInput = { kind: TaxKind; shopId: string; partyId?: string; partyGstin?: string; partyStateCode?: string; lines: PreviewLine[] };

/**
 * Works out how a document is taxed: the registration the shop sells under,
 * in-state or out-of-state against the party's state, the rule and so the
 * template (which components, posting to which accounts), and each item's rate
 * (the line's own, else its HSN code's, else the product's). Documents start
 * calling it in 4.1b; for now it backs the tax preview.
 */
@Injectable()
export class TaxResolverService {
  constructor(private readonly prisma: PrismaService) {}

  /** The registration, supply, rule and template for a document of this kind at this shop with this party. */
  async resolve(db: Db, companyId: string, input: { kind: TaxKind; shopId: string; partyGstin?: string | null; partyStateCode?: string | null }) {
    const shop = await db.shop.findFirst({
      where: { id: input.shopId, companyId },
      select: { id: true, taxId: true, gstRegistration: { select: { id: true, gstin: true, stateCode: true, isActive: true } } },
    });
    if (!shop) throw new NotFoundException('Shop not found');
    let registration = shop.gstRegistration?.isActive ? shop.gstRegistration : null;
    if (!registration && shop.taxId) {
      registration = await db.gstRegistration.findFirst({ where: { companyId, gstin: shop.taxId.trim().toUpperCase(), isActive: true }, select: { id: true, gstin: true, stateCode: true, isActive: true } });
    }
    const ownStateCode = registration?.stateCode ?? gstStateCodeFromTaxId(shop.taxId);
    const partyGstin = input.partyGstin?.trim().toUpperCase() || null;
    const partyStateCode = input.partyStateCode?.trim() || gstStateCodeFromTaxId(partyGstin);
    const supply = supplyBetween(ownStateCode, partyStateCode);
    const rules = await db.taxRule.findMany({
      where: { companyId, kind: input.kind, isActive: true },
      include: {
        category: { select: { id: true, name: true } },
        template: { include: { items: { include: { account: { select: { id: true, code: true, name: true } } } } } },
      },
    });
    // A rule whose template is switched off is passed over, so the next matching rule applies.
    const rule = pickRule(
      rules.filter((r) => r.template.isActive),
      { supply, partyRegistered: Boolean(partyGstin), registrationId: registration?.id ?? null, partyStateCode },
    );
    const template = rule?.template ?? null;
    return {
      registration: registration ? { id: registration.id, gstin: registration.gstin, stateCode: registration.stateCode } : null,
      ownStateCode,
      partyStateCode,
      partyRegistered: Boolean(partyGstin),
      supply,
      rule: rule ? { id: rule.id, priority: rule.priority } : null,
      category: rule?.category ?? null,
      template: template
        ? {
            id: template.id,
            name: template.name,
            components: template.items.map((i) => ({ component: i.component as GstComponent, accountId: i.account.id, accountName: `${i.account.code} ${i.account.name}` })),
          }
        : null,
    };
  }

  /** An item's GST: the rate given on the line, else its HSN code's rate, else the product's own GST rate. */
  async itemTaxes(db: Db, companyId: string, lines: { productId?: string; hsnCode?: string; gstRate?: number }[]): Promise<ItemTax[]> {
    const productIds = [...new Set(lines.map((l) => l.productId).filter((v): v is string => Boolean(v)))];
    const products = productIds.length ? await db.product.findMany({ where: { id: { in: productIds }, companyId }, select: { id: true, hsnCode: true, gstRate: true } }) : [];
    if (products.length !== productIds.length) throw new BadRequestException('A product is not in this company');
    const productOf = new Map(products.map((p) => [p.id, p]));
    const hsn = await db.hsnCode.findMany({ where: { companyId }, include: { itemTaxTemplate: true } });
    const zero = new Prisma.Decimal(0);
    return lines.map((line) => {
      const product = line.productId ? productOf.get(line.productId) : undefined;
      const hsnCode = line.hsnCode?.trim() || product?.hsnCode?.trim() || null;
      if (line.gstRate !== undefined) return { gstRate: new Prisma.Decimal(line.gstRate), cessRate: zero, cessPerUnit: zero, source: 'LINE', hsnCode, rateName: null };
      const entry = matchHsn(hsn, hsnCode);
      const template = entry?.itemTaxTemplate?.isActive ? entry.itemTaxTemplate : null;
      if (template) return { gstRate: template.gstRate, cessRate: template.cessRate, cessPerUnit: template.cessPerUnit, source: 'HSN', hsnCode, rateName: template.name };
      if (product) return { gstRate: product.gstRate, cessRate: zero, cessPerUnit: zero, source: 'PRODUCT', hsnCode, rateName: null };
      return { gstRate: zero, cessRate: zero, cessPerUnit: zero, source: 'NONE', hsnCode, rateName: null };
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
