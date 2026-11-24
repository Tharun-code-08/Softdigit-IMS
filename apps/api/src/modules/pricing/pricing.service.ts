import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PriceListKind, Prisma, PricingRuleScope } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { businessDate, DEFAULT_TIME_ZONE, isValidTimeZone } from '../../common/utils/business-date';
import { verifyShopInTenant } from '../../common/utils/shop-access';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { PrismaService } from '../../prisma/prisma.service';
import type {
  CreatePriceListDto,
  CreatePricingRuleDto,
  ItemPriceDto,
  ResolvePricesDto,
  UpdateItemPriceDto,
  UpdatePriceListDto,
  UpdatePricingRuleDto,
} from './dto/pricing.dto';
import { selfAndAncestors } from '../crm-groups/tree';
import { priceLines, type EngineList, type EngineRule, type PricedLine } from './pricing-engine';

const iso = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
const day = (s: string | null | undefined) => (s ? new Date(`${s.slice(0, 10)}T00:00:00.000Z`) : null);
const num = (d: Prisma.Decimal | null | undefined) => (d === null || d === undefined ? null : Number(d));

/**
 * Pricing (B2.1): price lists and their item prices, pricing rules, and the resolver that prices
 * document lines through the engine (pricing-engine.ts). Everything is the company's; shops and
 * customers named on a list or rule must be the company's too.
 */
@Injectable()
export class PricingService {
  constructor(private readonly prisma: PrismaService) {}

  // ─── Price lists ────────────────────────────────────────────────────────────

  listPriceLists(user: RequestUser, kind?: PriceListKind) {
    return this.prisma.priceList.findMany({
      where: { companyId: requireCompanyId(user), ...(kind ? { kind } : {}) },
      include: { shop: { select: { id: true, shopName: true } }, customer: { select: { id: true, customerName: true } }, customerGroup: { select: { id: true, name: true } }, _count: { select: { items: true } } },
      orderBy: [{ isDefault: 'desc' }, { name: 'asc' }],
    });
  }

  async createPriceList(user: RequestUser, dto: CreatePriceListDto) {
    const companyId = requireCompanyId(user);
    await this.assertScope(user, dto.shopId, dto.customerId, dto.customerGroupId);
    assertListScope({ isDefault: dto.isDefault ?? false, shopId: dto.shopId, customerId: dto.customerId, customerGroupId: dto.customerGroupId });
    return this.prisma.$transaction(async (tx) => {
      if (dto.isDefault) await tx.priceList.updateMany({ where: { companyId, kind: dto.kind ?? PriceListKind.SELLING, isDefault: true }, data: { isDefault: false } });
      return tx.priceList.create({
        data: { companyId, name: dto.name.trim(), kind: dto.kind ?? PriceListKind.SELLING, currency: dto.currency || null, isDefault: dto.isDefault ?? false, shopId: dto.shopId ?? null, customerId: dto.customerId ?? null, customerGroupId: dto.customerGroupId ?? null, isActive: dto.isActive ?? true, createdById: user.id },
      });
    }).catch(duplicateName);
  }

  async updatePriceList(user: RequestUser, id: string, dto: UpdatePriceListDto) {
    const current = await this.priceList(user, id);
    const next = {
      shopId: dto.shopId !== undefined ? dto.shopId : current.shopId,
      customerId: dto.customerId !== undefined ? dto.customerId : current.customerId,
      customerGroupId: dto.customerGroupId !== undefined ? dto.customerGroupId : current.customerGroupId,
      isDefault: dto.isDefault ?? current.isDefault,
    };
    await this.assertScope(user, dto.shopId, dto.customerId, dto.customerGroupId);
    assertListScope(next);
    return this.prisma.$transaction(async (tx) => {
      if (dto.isDefault) await tx.priceList.updateMany({ where: { companyId: current.companyId, kind: dto.kind ?? current.kind, isDefault: true, id: { not: id } }, data: { isDefault: false } });
      return tx.priceList.update({
        where: { id },
        data: {
          name: dto.name?.trim(),
          kind: dto.kind,
          currency: dto.currency === undefined ? undefined : dto.currency || null,
          isDefault: dto.isDefault,
          shopId: dto.shopId,
          customerId: dto.customerId,
          customerGroupId: dto.customerGroupId,
          isActive: dto.isActive,
        },
      });
    }).catch(duplicateName);
  }

  async removePriceList(user: RequestUser, id: string) {
    await this.priceList(user, id);
    await this.prisma.priceList.delete({ where: { id } });
    return { id, deleted: true };
  }

  // ─── Item prices ────────────────────────────────────────────────────────────

  async listItems(user: RequestUser, priceListId: string) {
    await this.priceList(user, priceListId);
    return this.prisma.itemPrice.findMany({
      where: { priceListId },
      include: { product: { select: { id: true, productCode: true, description: true, uom: true, sellingPrice: true } } },
      orderBy: [{ product: { productCode: 'asc' } }, { validFrom: 'desc' }],
    });
  }

  async createItem(user: RequestUser, priceListId: string, dto: ItemPriceDto) {
    const list = await this.priceList(user, priceListId);
    await this.assertProducts(list.companyId, [dto.productId]);
    assertRange(dto.validFrom, dto.validUpto);
    return this.prisma.itemPrice.create({ data: { companyId: list.companyId, priceListId, ...itemData(dto) } });
  }

  async updateItem(user: RequestUser, itemId: string, dto: UpdateItemPriceDto) {
    const item = await this.prisma.itemPrice.findFirst({ where: { id: itemId, companyId: requireCompanyId(user) } });
    if (!item) throw new NotFoundException('Item price not found');
    if (dto.productId) await this.assertProducts(item.companyId, [dto.productId]);
    assertRange(dto.validFrom !== undefined ? dto.validFrom : iso(item.validFrom), dto.validUpto !== undefined ? dto.validUpto : iso(item.validUpto));
    return this.prisma.itemPrice.update({
      where: { id: itemId },
      data: {
        productId: dto.productId,
        uom: dto.uom === undefined ? undefined : dto.uom?.trim() || null,
        rate: dto.rate === undefined ? undefined : new Prisma.Decimal(dto.rate),
        validFrom: dto.validFrom === undefined ? undefined : day(dto.validFrom),
        validUpto: dto.validUpto === undefined ? undefined : day(dto.validUpto),
      },
    });
  }

  async removeItem(user: RequestUser, itemId: string) {
    const deleted = await this.prisma.itemPrice.deleteMany({ where: { id: itemId, companyId: requireCompanyId(user) } });
    if (!deleted.count) throw new NotFoundException('Item price not found');
    return { id: itemId, deleted: true };
  }

  /** Replaces a list's item prices in one go (an import). */
  async replaceItems(user: RequestUser, priceListId: string, items: ItemPriceDto[]) {
    const list = await this.priceList(user, priceListId);
    await this.assertProducts(list.companyId, [...new Set(items.map((i) => i.productId))]);
    for (const i of items) assertRange(i.validFrom, i.validUpto);
    await this.prisma.$transaction([
      this.prisma.itemPrice.deleteMany({ where: { priceListId } }),
      this.prisma.itemPrice.createMany({ data: items.map((i) => ({ companyId: list.companyId, priceListId, ...itemData(i) })) }),
    ]);
    return { priceListId, items: items.length };
  }

  // ─── Pricing rules ──────────────────────────────────────────────────────────

  listRules(user: RequestUser, kind?: PriceListKind) {
    return this.prisma.pricingRule.findMany({
      where: { companyId: requireCompanyId(user), ...(kind ? { kind } : {}) },
      include: { product: { select: { id: true, productCode: true, description: true } }, customer: { select: { id: true, customerName: true } }, customerGroup: { select: { id: true, name: true } }, shop: { select: { id: true, shopName: true } } },
      orderBy: [{ isActive: 'desc' }, { priority: 'desc' }, { name: 'asc' }],
    });
  }

  async createRule(user: RequestUser, dto: CreatePricingRuleDto) {
    const companyId = requireCompanyId(user);
    const data = await this.ruleData(user, companyId, dto, null);
    return this.prisma.pricingRule.create({ data: { ...data, companyId, name: dto.name.trim(), createdById: user.id } as Prisma.PricingRuleUncheckedCreateInput });
  }

  async updateRule(user: RequestUser, id: string, dto: UpdatePricingRuleDto) {
    const current = await this.prisma.pricingRule.findFirst({ where: { id, companyId: requireCompanyId(user) } });
    if (!current) throw new NotFoundException('Pricing rule not found');
    const data = await this.ruleData(user, current.companyId, dto, current);
    return this.prisma.pricingRule.update({ where: { id }, data: { ...data, name: dto.name?.trim() } });
  }

  async removeRule(user: RequestUser, id: string) {
    const deleted = await this.prisma.pricingRule.deleteMany({ where: { id, companyId: requireCompanyId(user) } });
    if (!deleted.count) throw new NotFoundException('Pricing rule not found');
    return { id, deleted: true };
  }

  // ─── Resolver ───────────────────────────────────────────────────────────────

  /** Prices document lines: base rate from price lists, then rules (pricing-engine.ts). */
  async priceLines(user: RequestUser, dto: ResolvePricesDto): Promise<{ date: string; lines: (PricedLine & { productId: string; quantity: number })[] }> {
    const companyId = requireCompanyId(user);
    const shopId = dto.shopId ?? user.shopId ?? null;
    if (shopId) await verifyShopInTenant(this.prisma, user, shopId);
    if (dto.customerId) await this.assertScope(user, null, dto.customerId);
    if (dto.priceListId) await this.priceList(user, dto.priceListId);
    return this.resolve(companyId, { kind: dto.kind, customerId: dto.customerId ?? null, shopId, date: dto.date ?? null, priceListId: dto.priceListId ?? null, lines: dto.lines });
  }

  /**
   * The engine run for a company, without the request checks of `priceLines`: callers (document
   * services, B2.1c) have already checked the shop and customer. A missing date is today in the
   * company's time zone.
   */
  async resolve(
    companyId: string,
    input: {
      kind?: PriceListKind;
      customerId: string | null;
      shopId: string | null;
      date: string | Date | null;
      /** B4a: a till's price list, used in place of the shop's. */
      priceListId?: string | null;
      lines: { key?: string; productId: string; quantity: number; uom?: string | null; entryUom?: string | null; factor?: number | null }[];
    },
  ): Promise<{ date: string; lines: (PricedLine & { productId: string; quantity: number })[] }> {
    const kind = input.kind ?? PriceListKind.SELLING;
    const { shopId, customerId } = input;
    const customerGroupIds = customerId ? await this.groupChain(companyId, customerId) : [];
    const date = input.date instanceof Date ? iso(input.date)! : (input.date?.slice(0, 10) ?? (await this.today(companyId)));
    if (!input.lines.length) return { date, lines: [] };
    const productIds = [...new Set(input.lines.map((l) => l.productId))];
    const products = await this.prisma.product.findMany({ where: { id: { in: productIds }, companyId }, select: { id: true, category: true, brand: true, uom: true, sellingPrice: true, purchasePrice: true } });
    const byId = new Map(products.map((p) => [p.id, p]));
    if (byId.size !== productIds.length) throw new BadRequestException('Every product must belong to this company');

    const [lists, rules] = await Promise.all([
      this.prisma.priceList.findMany({
        where: {
          companyId,
          kind,
          isActive: true,
          OR: [
            { isDefault: true },
            ...(input.priceListId ? [{ id: input.priceListId }] : shopId ? [{ shopId }] : []),
            ...(customerId ? [{ customerId }] : []),
            ...(customerGroupIds.length ? [{ customerGroupId: { in: customerGroupIds } }] : []),
          ],
        },
        include: { items: { where: { productId: { in: productIds } } } },
      }),
      this.prisma.pricingRule.findMany({ where: { companyId, kind, isActive: true } }),
    ]);
    // A till's list stands in the shop's place (B4a).
    const engineLists: EngineList[] = lists.map((l) => ({
      id: l.id,
      kind: l.kind,
      isDefault: l.id === input.priceListId ? false : l.isDefault,
      shopId: l.id === input.priceListId ? shopId : l.shopId,
      customerId: l.id === input.priceListId ? null : l.customerId,
      customerGroupId: l.id === input.priceListId ? null : l.customerGroupId,
      items: l.items.map((i) => ({ productId: i.productId, uom: i.uom, rate: Number(i.rate), validFrom: iso(i.validFrom), validUpto: iso(i.validUpto) })),
    }));
    const tillList = lists.find((l) => l.id === input.priceListId && l.isDefault);
    if (tillList) engineLists.push({ ...engineLists.find((l) => l.id === tillList.id)!, shopId: null, isDefault: true });
    const engineRules: EngineRule[] = rules.map((r) => ({
      id: r.id,
      kind: r.kind,
      priority: r.priority,
      stackable: r.stackable,
      stopFurther: r.stopFurther,
      scope: r.scope,
      productId: r.productId,
      category: r.category,
      brand: r.brand,
      customerId: r.customerId,
      customerGroupId: r.customerGroupId,
      shopId: r.shopId,
      minQty: num(r.minQty),
      maxQty: num(r.maxQty),
      minAmount: num(r.minAmount),
      maxAmount: num(r.maxAmount),
      discountPercent: num(r.discountPercent),
      rate: num(r.rate),
      freeQty: num(r.freeQty),
      validFrom: iso(r.validFrom),
      validUpto: iso(r.validUpto),
    }));
    const lines = input.lines.map((l, index) => {
      const p = byId.get(l.productId)!;
      return { key: l.key ?? String(index), productId: l.productId, category: p.category, brand: p.brand, uom: l.uom?.trim() || p.uom, entryUom: l.entryUom?.trim() || null, factor: l.factor ?? null, quantity: l.quantity, productPrice: Number(kind === PriceListKind.BUYING ? p.purchasePrice : p.sellingPrice) };
    });
    const priced = priceLines({ kind, date, customerId, customerGroupIds, shopId, lists: engineLists, rules: engineRules, lines });
    return { date, lines: priced.map((p, i) => ({ ...p, productId: lines[i].productId, quantity: lines[i].quantity })) };
  }

  // ─── Helpers ────────────────────────────────────────────────────────────────

  private async priceList(user: RequestUser, id: string) {
    const list = await this.prisma.priceList.findFirst({ where: { id, companyId: requireCompanyId(user) } });
    if (!list) throw new NotFoundException('Price list not found');
    return list;
  }

  private async assertScope(user: RequestUser, shopId: string | null | undefined, customerId: string | null | undefined, customerGroupId?: string | null) {
    if (shopId) await verifyShopInTenant(this.prisma, user, shopId);
    if (customerGroupId) {
      const group = await this.prisma.customerGroup.findFirst({ where: { id: customerGroupId, companyId: requireCompanyId(user) }, select: { id: true } });
      if (!group) throw new BadRequestException('The customer group must belong to this company');
    }
    if (customerId) {
      const customer = await this.prisma.customer.findFirst({ where: { id: customerId, shop: { companyId: requireCompanyId(user) } }, select: { id: true } });
      if (!customer) throw new BadRequestException('The customer must belong to this company');
    }
  }

  private async assertProducts(companyId: string, productIds: string[]) {
    if (!productIds.length) return;
    const found = await this.prisma.product.count({ where: { id: { in: productIds }, companyId } });
    if (found !== productIds.length) throw new BadRequestException('Every product must belong to this company');
  }

  /** A rule's columns, checked as a whole (the stored rule after this change). */
  private async ruleData(user: RequestUser, companyId: string, dto: UpdatePricingRuleDto, current: Prisma.PricingRuleGetPayload<object> | null) {
    const pick = <K extends keyof UpdatePricingRuleDto>(k: K, fallback: unknown) => (dto[k] !== undefined ? dto[k] : fallback);
    const merged = {
      scope: (pick('scope', current?.scope ?? PricingRuleScope.ALL) as PricingRuleScope),
      productId: pick('productId', current?.productId ?? null) as string | null,
      category: (pick('category', current?.category ?? null) as string | null)?.trim() || null,
      brand: (pick('brand', current?.brand ?? null) as string | null)?.trim() || null,
      customerId: pick('customerId', current?.customerId ?? null) as string | null,
      customerGroupId: pick('customerGroupId', current?.customerGroupId ?? null) as string | null,
      shopId: pick('shopId', current?.shopId ?? null) as string | null,
      discountPercent: pick('discountPercent', num(current?.discountPercent)) as number | null,
      rate: pick('rate', num(current?.rate)) as number | null,
      freeQty: pick('freeQty', num(current?.freeQty)) as number | null,
      minQty: pick('minQty', num(current?.minQty)) as number | null,
      maxQty: pick('maxQty', num(current?.maxQty)) as number | null,
      minAmount: pick('minAmount', num(current?.minAmount)) as number | null,
      maxAmount: pick('maxAmount', num(current?.maxAmount)) as number | null,
      validFrom: pick('validFrom', iso(current?.validFrom)) as string | null,
      validUpto: pick('validUpto', iso(current?.validUpto)) as string | null,
    };
    const effects = [merged.discountPercent, merged.rate, merged.freeQty].filter((v) => v !== null && v !== undefined).length;
    if (effects !== 1) throw new BadRequestException('A rule gives exactly one of: a discount %, a fixed rate or free quantity');
    if (merged.scope === PricingRuleScope.PRODUCT && !merged.productId) throw new BadRequestException('Choose the product the rule applies to');
    if (merged.scope === PricingRuleScope.CATEGORY && !merged.category) throw new BadRequestException('Choose the category the rule applies to');
    if (merged.scope === PricingRuleScope.BRAND && !merged.brand) throw new BadRequestException('Choose the brand the rule applies to');
    if (merged.minQty !== null && merged.maxQty !== null && merged.minQty > merged.maxQty) throw new BadRequestException('The smallest quantity is above the largest');
    if (merged.minAmount !== null && merged.maxAmount !== null && merged.minAmount > merged.maxAmount) throw new BadRequestException('The smallest amount is above the largest');
    assertRange(merged.validFrom, merged.validUpto);
    if (merged.productId) await this.assertProducts(companyId, [merged.productId]);
    if (merged.customerId && merged.customerGroupId) throw new BadRequestException('A rule is for a customer or a customer group, not both');
    await this.assertScope(user, merged.shopId, merged.customerId, merged.customerGroupId);
    const dec = (n: number | null) => (n === null || n === undefined ? null : new Prisma.Decimal(n));
    return {
      kind: dto.kind,
      isActive: dto.isActive,
      priority: dto.priority,
      stackable: dto.stackable,
      stopFurther: dto.stopFurther,
      scope: merged.scope,
      // Targets other than the scope's are cleared, so a rule never matches on a stale field.
      productId: merged.scope === PricingRuleScope.PRODUCT ? merged.productId : null,
      category: merged.scope === PricingRuleScope.CATEGORY ? merged.category : null,
      brand: merged.scope === PricingRuleScope.BRAND ? merged.brand : null,
      customerId: merged.customerId,
      customerGroupId: merged.customerGroupId,
      shopId: merged.shopId,
      minQty: dec(merged.minQty),
      maxQty: dec(merged.maxQty),
      minAmount: dec(merged.minAmount),
      maxAmount: dec(merged.maxAmount),
      discountPercent: dec(merged.discountPercent),
      rate: dec(merged.rate),
      freeQty: dec(merged.freeQty),
      validFrom: day(merged.validFrom),
      validUpto: day(merged.validUpto),
    };
  }

  /** The customer's group and the groups above it, nearest first; switched-off groups drop out (B2.2). */
  private async groupChain(companyId: string, customerId: string): Promise<string[]> {
    const customer = await this.prisma.customer.findFirst({ where: { id: customerId, shop: { companyId } }, select: { customerGroupId: true } });
    if (!customer?.customerGroupId) return [];
    const groups = await this.prisma.customerGroup.findMany({ where: { companyId }, select: { id: true, parentId: true, isActive: true } });
    const active = new Set(groups.filter((g) => g.isActive).map((g) => g.id));
    return selfAndAncestors(customer.customerGroupId, groups).filter((id) => active.has(id));
  }

  private async today(companyId: string): Promise<string> {
    const regional = await this.prisma.tenantRegionalSettings.findUnique({ where: { companyId }, select: { timeZone: true } });
    return iso(businessDate(new Date(), isValidTimeZone(regional?.timeZone) ? regional!.timeZone : DEFAULT_TIME_ZONE))!;
  }
}

function itemData(dto: ItemPriceDto) {
  return { productId: dto.productId, uom: dto.uom?.trim() || null, rate: new Prisma.Decimal(dto.rate), validFrom: day(dto.validFrom), validUpto: day(dto.validUpto) };
}

/** A list is for at most one of a shop, a customer or a customer group; the default is for none. */
function assertListScope(l: { isDefault: boolean; shopId?: string | null; customerId?: string | null; customerGroupId?: string | null }) {
  const scopes = [l.shopId, l.customerId, l.customerGroupId].filter(Boolean).length;
  if (l.isDefault && scopes) throw new BadRequestException('The company default list is for every shop and customer');
  if (scopes > 1) throw new BadRequestException('A list is for one shop, one customer or one customer group');
}

function assertRange(from: string | null | undefined, upto: string | null | undefined) {
  if (from && upto && from.slice(0, 10) > upto.slice(0, 10)) throw new BadRequestException('Valid from is after valid up to');
}

function duplicateName(error: unknown): never {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new BadRequestException('A price list with that name already exists');
  throw error;
}
