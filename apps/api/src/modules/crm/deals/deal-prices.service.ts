import { Injectable, NotFoundException } from '@nestjs/common';
import { ModuleAccessService } from '../../../common/config/module-access.service';
import type { RequestUser } from '../../../common/types/request-user';
import { PrismaService } from '../../../prisma/prisma.service';
import { PricingService } from '../../pricing/pricing.service';
import { assertCrmShop, visibleContacts } from '../access/crm-access';
import { LeadsService } from '../leads/leads.service';
import type { DealPricesDto } from './deals.dto';

type Line = { productId: string; quantity: number };

/** What the price lists ask for the products of a deal (#1176): the same engine as quotations and invoices. */
@Injectable()
export class DealPricesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly pricing: PricingService,
    private readonly modules: ModuleAccessService,
    private readonly leads: LeadsService,
  ) {}

  /** For the form, while the products are chosen. */
  async forForm(user: RequestUser, { shopId, contactId, items }: DealPricesDto) {
    const { scope } = await this.leads.open(user);
    assertCrmShop(scope, shopId);
    const contact = await this.prisma.crmContact.findFirst({ where: { AND: [visibleContacts(scope), { id: contactId, shopId }] }, select: { customerId: true } });
    if (!contact) throw new NotFoundException('Person not found');
    const prices = await this.of(scope.companyId, { shopId, customerId: contact.customerId }, items);
    return items.map((one, i) => ({ productId: one.productId, quantity: one.quantity, listPrice: prices[i] ?? null }));
  }

  /** One price for each line, in the same order: the customer's own list and rules first, else the product's selling price. Null for a product that is gone. */
  async of(companyId: string, who: { shopId: string; customerId: string | null }, lines: Line[]): Promise<(number | null)[]> {
    if (lines.length === 0) return [];
    const products = await this.prisma.product.findMany({ where: { companyId, id: { in: lines.map((one) => one.productId) } }, select: { id: true, sellingPrice: true } });
    const selling = new Map(products.map((one) => [one.id, Number(one.sellingPrice)]));
    const known = lines.flatMap((one, i) => (selling.has(one.productId) ? [{ key: String(i), productId: one.productId, quantity: one.quantity }] : []));
    const listed = (await this.modules.isEnabled(companyId, who.shopId, 'pricing'))
      ? new Map((await this.pricing.resolve(companyId, { ...who, date: null, lines: known })).lines.map((one) => [Number(one.key), one.rate]))
      : new Map<number, number>();
    return lines.map((one, i) => listed.get(i) ?? selling.get(one.productId) ?? null);
  }
}
