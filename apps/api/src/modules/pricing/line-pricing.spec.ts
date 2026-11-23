import { BadRequestException, ForbiddenException } from '@nestjs/common';
import type { RequestUser } from '../../common/types/request-user';
import { decideLinePricing, type StoredLinePricing } from './line-pricing';
import { canOverridePrices } from './line-pricing.service';
import type { PricedLine } from './pricing-engine';

// B2.1c: how document lines take the suggested rate.

const engine = (over: Partial<PricedLine> = {}): PricedLine => ({
  key: '0',
  baseRate: 100,
  baseSource: { type: 'PRICE_LIST', priceListId: 'list-1' },
  rate: 90,
  appliedRuleIds: ['rule-10'],
  freeQty: 0,
  ...over,
});
const stored = (over: Partial<StoredLinePricing> = {}): StoredLinePricing => ({
  productId: 'rice',
  quantity: 1,
  unitPrice: 90,
  suggestedRate: 90,
  priceListId: 'list-1',
  pricingRuleIds: ['rule-10'],
  rateManual: false,
  isFree: false,
  ...over,
});

describe('decideLinePricing', () => {
  it('takes the suggestion for a line without a rate, and records where it came from', () => {
    const [line] = decideLinePricing([{ productId: 'rice', quantity: 2 }], new Map([[0, engine()]]), [], false);
    expect(line).toEqual({ unitPrice: 90, suggestedRate: 90, priceListId: 'list-1', pricingRuleIds: ['rule-10'], rateManual: false, isFree: false });
  });

  it('keeps a line without a product as sent', () => {
    expect(decideLinePricing([{ productId: null, quantity: 1, unitPrice: 50 }], new Map(), [], false)[0]).toMatchObject({ unitPrice: 50, suggestedRate: null, rateManual: false });
  });

  it('marks a changed rate manual, and needs pricing:override for it', () => {
    expect(decideLinePricing([{ productId: 'rice', quantity: 1, unitPrice: 85 }], new Map([[0, engine()]]), [], true)[0]).toMatchObject({ unitPrice: 85, suggestedRate: 90, rateManual: true });
    // The same rate (to the paisa) is not a change.
    expect(decideLinePricing([{ productId: 'rice', quantity: 1, unitPrice: 90.001 }], new Map([[0, engine()]]), [], false)[0].rateManual).toBe(false);
    expect(() => decideLinePricing([{ productId: 'rice', quantity: 1, unitPrice: 85 }], new Map([[0, engine()]]), [], false)).toThrow(ForbiddenException);
  });

  it('never reprices a line kept as it was, even when the suggestion moved, and keeping it needs no permission', () => {
    const before = [stored({ unitPrice: 85, suggestedRate: 90, rateManual: true })];
    // Today the lists suggest 95; the line still says 85, as it did.
    const [line] = decideLinePricing([{ productId: 'rice', quantity: 3, unitPrice: 85 }], new Map([[0, engine({ rate: 95 })]]), before, false);
    expect(line).toMatchObject({ unitPrice: 85, suggestedRate: 90, rateManual: true });
    // Each stored line is kept once: a second line at 85 is a new one, judged against today's suggestion.
    expect(() =>
      decideLinePricing(
        [
          { productId: 'rice', quantity: 1, unitPrice: 85 },
          { productId: 'rice', quantity: 1, unitPrice: 85 },
        ],
        new Map([
          [0, engine({ rate: 95 })],
          [1, engine({ rate: 95 })],
        ]),
        before,
        false,
      ),
    ).toThrow(ForbiddenException);
  });

  it('gives free lines only what the priced lines earn', () => {
    const earning = new Map([[0, engine({ rate: 100, appliedRuleIds: ['buy10get1'], freeQty: 1 })]]);
    const lines = [
      { productId: 'rice', quantity: 10, unitPrice: 100 },
      { productId: 'rice', quantity: 1, isFree: true },
    ];
    expect(decideLinePricing(lines, earning, [], false)[1]).toEqual({ unitPrice: 0, suggestedRate: 0, priceListId: null, pricingRuleIds: ['buy10get1'], rateManual: false, isFree: true });
    expect(() => decideLinePricing([lines[0], { ...lines[1], quantity: 2 }], earning, [], false)).toThrow(/earn 1 free, not 2/);
    expect(() => decideLinePricing([{ productId: 'rice', quantity: 1, isFree: true }], new Map(), [], false)).toThrow(/no pricing rule gives this product free/);
    expect(() => decideLinePricing([lines[0], { ...lines[1], unitPrice: 5 }], earning, [], false)).toThrow(BadRequestException);
    expect(() => decideLinePricing([{ productId: null, quantity: 1, isFree: true }], new Map(), [], false)).toThrow(/needs its product/);
  });

  it('keeps free units the document already gave when it is edited', () => {
    const before = [stored({ unitPrice: 100, suggestedRate: 100, pricingRuleIds: ['buy10get1'] }), stored({ quantity: 1, unitPrice: 0, suggestedRate: 0, isFree: true, pricingRuleIds: ['buy10get1'] })];
    // The rule has ended, so nothing is earned now; the free unit stays as it was.
    const out = decideLinePricing(
      [
        { productId: 'rice', quantity: 10, unitPrice: 100 },
        { productId: 'rice', quantity: 1, isFree: true },
      ],
      new Map([[0, engine({ rate: 100, appliedRuleIds: [], freeQty: 0 })]]),
      before,
      false,
    );
    expect(out[1]).toMatchObject({ isFree: true, unitPrice: 0, pricingRuleIds: ['buy10get1'] });
  });
});

describe('canOverridePrices', () => {
  const user = (over: Partial<RequestUser>): RequestUser => ({ id: 'u', email: 'u@x', role: 'SALES', permissions: [], ...over }) as RequestUser;
  it('reads the company role, narrowed by a role in the shop', () => {
    expect(canOverridePrices(user({ permissions: ['pricing:override'] }), 'shop-a')).toBe(true);
    expect(canOverridePrices(user({ permissions: ['*'] }), null)).toBe(true);
    expect(canOverridePrices(user({ permissions: ['shop:write'] }), 'shop-a')).toBe(false);
    expect(canOverridePrices(user({ permissions: ['pricing:override'], shopPermissions: { 'shop-b': ['shop:read'] } }), 'shop-b')).toBe(false);
  });
});
