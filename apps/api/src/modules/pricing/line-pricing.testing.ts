import { NO_PRICING, type LinePricing, type PricingLineIn } from './line-pricing';
import type { LinePricingService } from './line-pricing.service';

/** For unit specs of document services: LinePricingService with the pricing module off. */
export const pricingOff = {
  priceDocumentLines: async (_user: unknown, _ctx: unknown, lines: PricingLineIn[]): Promise<LinePricing[]> => lines.map((l) => ({ unitPrice: l.unitPrice ?? null, ...NO_PRICING })),
} as unknown as LinePricingService;
