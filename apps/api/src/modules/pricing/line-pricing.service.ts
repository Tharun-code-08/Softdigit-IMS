import { BadRequestException, Injectable } from '@nestjs/common';
import { holdsPermission } from '../../common/auth/permission-catalog';
import { ModuleAccessService } from '../../common/config/module-access.service';
import type { RequestUser } from '../../common/types/request-user';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { decideLinePricing, NO_PRICING, type LinePricing, type PricingLineIn, type StoredLinePricing } from './line-pricing';
import { PricingService } from './pricing.service';

export const PRICING_OVERRIDE = 'pricing:override';

/**
 * B2.1c: the one way quotations, sales orders, invoices and POS price their lines (line-pricing.ts).
 * With the pricing module off, lines keep the rate they were given and record no suggestion.
 */
@Injectable()
export class LinePricingService {
  constructor(
    private readonly pricing: PricingService,
    private readonly modules: ModuleAccessService,
  ) {}

  async priceDocumentLines(
    user: RequestUser,
    ctx: { shopId: string | null; customerId: string | null; date: string | Date | null; priceListId?: string | null },
    lines: PricingLineIn[],
    previous: StoredLinePricing[] = [],
  ): Promise<LinePricing[]> {
    const companyId = requireCompanyId(user);
    if (!(await this.modules.isEnabled(companyId, ctx.shopId, 'pricing'))) {
      if (lines.some((l) => l.isFree)) throw new BadRequestException('Free lines come from pricing rules, and pricing is not turned on');
      return lines.map((l) => ({ unitPrice: l.unitPrice ?? null, ...NO_PRICING }));
    }
    const pricedIndexes = lines.flatMap((l, i) => (!l.isFree && l.productId ? [i] : []));
    const resolved = await this.pricing.resolve(companyId, {
      customerId: ctx.customerId,
      shopId: ctx.shopId,
      date: ctx.date,
      priceListId: ctx.priceListId ?? null,
      lines: pricedIndexes.map((i) => ({ key: String(i), productId: lines[i].productId!, quantity: lines[i].quantity, uom: lines[i].uom, entryUom: lines[i].pricingUom ?? null, factor: lines[i].pricingFactor ?? null })),
    });
    const priced = new Map(resolved.lines.map((r) => [Number(r.key), r]));
    return decideLinePricing(lines, priced, previous, canOverridePrices(user, ctx.shopId));
  }
}

/** Whether the user may change a suggested rate in this shop (a role-in-shop narrows it, B6.1a-2). */
export function canOverridePrices(user: RequestUser, shopId: string | null): boolean {
  const held = (shopId ? user.shopPermissions?.[shopId] : undefined) ?? user.permissions ?? [];
  return holdsPermission(held, PRICING_OVERRIDE);
}
