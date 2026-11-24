import { priceLines, type EngineList, type EngineRule, type PricingInput } from './pricing-engine';

// B2.1: the precedence the plan writes down, one test each, before anything uses the engine.

const rule = (r: Partial<EngineRule> & { id: string }): EngineRule => ({
  kind: 'SELLING',
  priority: 0,
  stackable: false,
  stopFurther: false,
  scope: 'ALL',
  productId: null,
  category: null,
  brand: null,
  customerId: null,
  shopId: null,
  minQty: null,
  maxQty: null,
  minAmount: null,
  maxAmount: null,
  discountPercent: null,
  rate: null,
  freeQty: null,
  validFrom: null,
  validUpto: null,
  ...r,
});
const list = (l: Partial<EngineList> & { id: string }): EngineList => ({ kind: 'SELLING', isDefault: false, shopId: null, customerId: null, items: [], ...l });
const rice = { key: 'l1', productId: 'rice', category: 'Grocery', brand: 'Kaveri', uom: 'kg', quantity: 1, productPrice: 100 };
const run = (over: Partial<PricingInput>) => priceLines({ kind: 'SELLING', date: '2026-11-23', customerId: 'cust', shopId: 'shop', lists: [], rules: [], lines: [rice], ...over })[0];

describe('1. base rate', () => {
  const lists = [
    list({ id: 'default', isDefault: true, items: [{ productId: 'rice', uom: null, rate: 95, validFrom: null, validUpto: null }] }),
    list({ id: 'shop-list', shopId: 'shop', items: [{ productId: 'rice', uom: null, rate: 92, validFrom: null, validUpto: null }] }),
    list({ id: 'cust-list', customerId: 'cust', items: [{ productId: 'rice', uom: null, rate: 90, validFrom: null, validUpto: null }] }),
  ];

  it("takes the customer's list, then the shop's, then the company default", () => {
    expect(run({ lists })).toMatchObject({ baseRate: 90, baseSource: { type: 'PRICE_LIST', priceListId: 'cust-list' } });
    expect(run({ lists, customerId: 'other' })).toMatchObject({ baseRate: 92, baseSource: { priceListId: 'shop-list' } });
    expect(run({ lists, customerId: 'other', shopId: 'other-shop' })).toMatchObject({ baseRate: 95, baseSource: { priceListId: 'default' } });
  });

  it("falls through a list without the product, then to the product's selling price", () => {
    const partial = [list({ id: 'cust-list', customerId: 'cust', items: [{ productId: 'sugar', uom: null, rate: 50, validFrom: null, validUpto: null }] }), lists[0]];
    expect(run({ lists: partial })).toMatchObject({ baseRate: 95, baseSource: { priceListId: 'default' } });
    expect(run({ lists: [] })).toMatchObject({ baseRate: 100, baseSource: { type: 'PRODUCT' } });
  });

  it("prefers the line's unit, and the latest valid-from on or before the date", () => {
    const dated = [
      list({
        id: 'default',
        isDefault: true,
        items: [
          { productId: 'rice', uom: null, rate: 99, validFrom: null, validUpto: null },
          { productId: 'rice', uom: 'kg', rate: 94, validFrom: '2026-01-01', validUpto: null },
          { productId: 'rice', uom: 'kg', rate: 96, validFrom: '2026-11-01', validUpto: null },
          { productId: 'rice', uom: 'kg', rate: 80, validFrom: '2026-12-01', validUpto: null },
          { productId: 'rice', uom: 'bag', rate: 2400, validFrom: null, validUpto: null },
        ],
      }),
    ];
    expect(run({ lists: dated }).baseRate).toBe(96);
    expect(run({ lists: dated, lines: [{ ...rice, uom: 'bag' }] }).baseRate).toBe(2400);
    // No item price for the unit: the unit-less one applies.
    expect(run({ lists: dated, lines: [{ ...rice, uom: 'g' }] }).baseRate).toBe(99);
  });

  it('ignores a buying list for a sale', () => {
    expect(run({ lists: [list({ id: 'buy', kind: 'BUYING', isDefault: true, items: [{ productId: 'rice', uom: null, rate: 70, validFrom: null, validUpto: null }] })] }).baseRate).toBe(100);
  });
});

describe('2. rules that apply', () => {
  it('match on dates (inclusive), product, category, brand, customer, shop and slab', () => {
    expect(run({ rules: [rule({ id: 'r', discountPercent: 10, validFrom: '2026-11-23', validUpto: '2026-11-23' })] }).rate).toBe(90);
    expect(run({ rules: [rule({ id: 'r', discountPercent: 10, validUpto: '2026-11-22' })] }).rate).toBe(100);
    expect(run({ rules: [rule({ id: 'r', scope: 'CATEGORY', category: 'grocery', discountPercent: 10 })] }).rate).toBe(90);
    expect(run({ rules: [rule({ id: 'r', scope: 'BRAND', brand: 'Other', discountPercent: 10 })] }).rate).toBe(100);
    expect(run({ rules: [rule({ id: 'r', customerId: 'other', discountPercent: 10 })] }).rate).toBe(100);
    expect(run({ rules: [rule({ id: 'r', shopId: 'shop', discountPercent: 10 })] }).rate).toBe(90);
    expect(run({ rules: [rule({ id: 'r', minQty: 5, discountPercent: 10 })] }).rate).toBe(100);
    expect(run({ rules: [rule({ id: 'r', minAmount: 500, discountPercent: 10 })], lines: [{ ...rice, quantity: 5 }] }).rate).toBe(90);
  });
});

describe('3. order and 4. stacking', () => {
  it('applies only the first rule unless each is stackable', () => {
    const rules = [rule({ id: 'a', priority: 10, discountPercent: 10 }), rule({ id: 'b', priority: 5, discountPercent: 10 })];
    expect(run({ rules })).toMatchObject({ rate: 90, appliedRuleIds: ['a'] });
    const stack = rules.map((r) => ({ ...r, stackable: true }));
    expect(run({ rules: stack })).toMatchObject({ rate: 81, appliedRuleIds: ['a', 'b'] });
  });

  it('at equal priority prefers product over category over brand over all, then customer, then shop', () => {
    const rules = [
      rule({ id: 'all', discountPercent: 1 }),
      rule({ id: 'brand', scope: 'BRAND', brand: 'Kaveri', discountPercent: 2 }),
      rule({ id: 'category', scope: 'CATEGORY', category: 'Grocery', discountPercent: 3 }),
      rule({ id: 'product', scope: 'PRODUCT', productId: 'rice', discountPercent: 4 }),
    ];
    expect(run({ rules }).appliedRuleIds).toEqual(['product']);
    expect(run({ rules: [rule({ id: 'any', discountPercent: 1 }), rule({ id: 'mine', customerId: 'cust', discountPercent: 2 })] }).appliedRuleIds).toEqual(['mine']);
    expect(run({ rules: [rule({ id: 'any', discountPercent: 1 }), rule({ id: 'here', shopId: 'shop', discountPercent: 2 })] }).appliedRuleIds).toEqual(['here']);
  });

  it('stops the chain at a stop-further rule, and a fixed rate replaces the running price', () => {
    const rules = [
      rule({ id: 'a', priority: 3, stackable: true, rate: 80 }),
      rule({ id: 'b', priority: 2, stackable: true, stopFurther: true, discountPercent: 50 }),
      rule({ id: 'c', priority: 1, stackable: true, discountPercent: 50 }),
    ];
    expect(run({ rules })).toMatchObject({ rate: 40, appliedRuleIds: ['a', 'b'] });
  });
});

describe('5. free quantity', () => {
  it('adds free units and no discount follows; after a discount it is skipped', () => {
    const free = rule({ id: 'free', priority: 10, freeQty: 1, minQty: 10 });
    const off = rule({ id: 'off', priority: 5, stackable: true, discountPercent: 10 });
    expect(run({ rules: [free, off], lines: [{ ...rice, quantity: 10 }] })).toMatchObject({ rate: 100, freeQty: 1, appliedRuleIds: ['free'] });
    expect(run({ rules: [{ ...free, priority: 1 }, { ...off, priority: 9 }], lines: [{ ...rice, quantity: 10 }] })).toMatchObject({ rate: 90, freeQty: 0, appliedRuleIds: ['off'] });
  });
});

describe('6. rounding', () => {
  it('rounds the unit rate to 2 decimals after all rules', () => {
    const rules = [rule({ id: 'a', stackable: true, priority: 2, discountPercent: 3.333 }), rule({ id: 'b', stackable: true, priority: 1, discountPercent: 7.5 })];
    // 100 × 0.96667 × 0.925 = 89.4170 -> 89.42
    expect(run({ rules }).rate).toBe(89.42);
  });
});

describe('8. the plan example', () => {
  it("a wholesale customer buying 20: the 10% product rule for 20+ beats the 5% customer rule, on the wholesale price", () => {
    const lists = [list({ id: 'wholesale', customerId: 'cust', items: [{ productId: 'rice', uom: null, rate: 80, validFrom: null, validUpto: null }] })];
    const rules = [
      // Until customer groups (B2.2), the customer stands in for the wholesale group.
      rule({ id: 'group-5', priority: 10, customerId: 'cust', discountPercent: 5 }),
      rule({ id: 'product-10', priority: 20, scope: 'PRODUCT', productId: 'rice', minQty: 20, discountPercent: 10 }),
    ];
    expect(run({ lists, rules, lines: [{ ...rice, quantity: 20 }] })).toMatchObject({ baseRate: 80, rate: 72, appliedRuleIds: ['product-10'] });
  });
});

describe('B2.2 customer groups', () => {
  // The customer is in "Retail chains", under "Wholesale", under "All customers".
  const chain = ['retail-chains', 'wholesale', 'all'];
  const item = (rate: number) => [{ productId: 'rice', uom: null, rate, validFrom: null, validUpto: null }];

  it("takes the customer's list, then their group's (nearest first), then the shop's, then the default", () => {
    const lists = [
      list({ id: 'default', isDefault: true, items: item(95) }),
      list({ id: 'shop-list', shopId: 'shop', items: item(92) }),
      list({ id: 'all', customerGroupId: 'all', items: item(91) }),
      list({ id: 'wholesale', customerGroupId: 'wholesale', items: item(85) }),
      list({ id: 'cust-list', customerId: 'cust', items: item(80) }),
    ];
    expect(run({ lists, customerGroupIds: chain }).baseSource).toEqual({ type: 'PRICE_LIST', priceListId: 'cust-list' });
    expect(run({ lists, customerGroupIds: chain, customerId: 'other' }).baseSource).toEqual({ type: 'PRICE_LIST', priceListId: 'wholesale' });
    expect(run({ lists: lists.filter((l) => l.id !== 'wholesale'), customerGroupIds: chain, customerId: 'other' }).baseRate).toBe(91);
    // Without a group, a group's list never applies.
    expect(run({ lists, customerId: 'other' }).baseSource).toEqual({ type: 'PRICE_LIST', priceListId: 'shop-list' });
  });

  it('applies a group rule to customers in the groups under it; customer beats group beats all, the nearer group first', () => {
    expect(run({ rules: [rule({ id: 'g', customerGroupId: 'wholesale', discountPercent: 10 })], customerGroupIds: chain }).rate).toBe(90);
    expect(run({ rules: [rule({ id: 'g', customerGroupId: 'wholesale', discountPercent: 10 })], customerGroupIds: ['retail'] }).rate).toBe(100);
    const rules = [
      rule({ id: 'any', discountPercent: 1 }),
      rule({ id: 'far', customerGroupId: 'all', discountPercent: 2 }),
      rule({ id: 'near', customerGroupId: 'retail-chains', discountPercent: 3 }),
    ];
    expect(run({ rules, customerGroupIds: chain }).appliedRuleIds).toEqual(['near']);
    expect(run({ rules: [...rules, rule({ id: 'mine', customerId: 'cust', discountPercent: 4 })], customerGroupIds: chain }).appliedRuleIds).toEqual(['mine']);
  });

  it('the plan example, with the wholesale group: the 10% product rule for 20+ beats the 5% group rule', () => {
    const lists = [list({ id: 'wholesale', customerGroupId: 'wholesale', items: item(80) })];
    const rules = [
      rule({ id: 'group-5', priority: 10, customerGroupId: 'wholesale', discountPercent: 5 }),
      rule({ id: 'product-10', priority: 20, scope: 'PRODUCT', productId: 'rice', minQty: 20, discountPercent: 10 }),
    ];
    expect(run({ lists, rules, customerGroupIds: chain, customerId: 'other', lines: [{ ...rice, quantity: 20 }] })).toMatchObject({ baseRate: 80, rate: 72, appliedRuleIds: ['product-10'] });
    // Below the slab, the group's 5% applies on the wholesale price.
    expect(run({ lists, rules, customerGroupIds: chain, customerId: 'other', lines: [{ ...rice, quantity: 5 }] })).toMatchObject({ rate: 76, appliedRuleIds: ['group-5'] });
  });
});

describe('B3.1c-3: a list rate for the unit a line is entered in', () => {
  const lists = [
    list({
      id: 'default',
      isDefault: true,
      items: [
        { productId: 'rice', uom: null, rate: 100, validFrom: null, validUpto: null },
        { productId: 'rice', uom: 'BAG', rate: 2350, validFrom: null, validUpto: null },
      ],
    }),
  ];
  // 2 bags of 25 kg: 50 kg in the stock unit.
  const bags = { ...rice, quantity: 50, entryUom: 'bag', factor: 25 };

  it('uses the rate for a bag, per kilogram, and gives the bag rate rounded once', () => {
    expect(run({ lists, lines: [bags] })).toMatchObject({ baseRate: 94, rate: 94, entryRate: 2350, baseSource: { priceListId: 'default' } });
    const odd = [list({ id: 'default', isDefault: true, items: [{ productId: 'rice', uom: 'BOX', rate: 1900, validFrom: null, validUpto: null }] })];
    // 1,900 a box of 12: 158.33 a piece, but 1,900.00 a box (not 1,899.96).
    expect(run({ lists: odd, lines: [{ ...rice, quantity: 12, entryUom: 'BOX', factor: 12 }] })).toMatchObject({ rate: 158.33, entryRate: 1900 });
  });

  it('applies rules per kilogram on it, and falls back to the kilogram rate when no bag rate is set', () => {
    const tenOff = rule({ id: 'ten', discountPercent: 10 });
    expect(run({ lists, rules: [tenOff], lines: [bags] })).toMatchObject({ rate: 84.6, entryRate: 2115 });
    expect(run({ lists, lines: [{ ...bags, entryUom: 'sack' }] })).toMatchObject({ baseRate: 100, rate: 100, entryRate: 2500 });
    // A line in the stock unit has no entry rate.
    expect(run({ lists })).not.toHaveProperty('entryRate');
  });
});
