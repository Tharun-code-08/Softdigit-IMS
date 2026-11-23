import { describe, expect, it } from 'vitest';
import type { PricingRule } from '@/hooks/use-pricing';
import { emptyRuleDraft, listScope, ruleDraftFrom, ruleEffect, ruleInput, ruleParty, ruleProblem, ruleSlab, ruleTarget, validity } from './pricing-format';

const rule = (over: Partial<PricingRule> = {}): PricingRule => ({
  id: 'r1',
  name: 'Bulk',
  kind: 'SELLING',
  isActive: true,
  priority: 5,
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
  discountPercent: '10.0000',
  rate: null,
  freeQty: null,
  validFrom: null,
  validUpto: null,
  ...over,
});

describe('pricing words', () => {
  it('says who a list is for', () => {
    expect(listScope({ isDefault: true, shopId: null, customerId: null })).toBe('Company default');
    expect(listScope({ isDefault: false, shopId: 's', customerId: null, shop: { id: 's', shopName: 'MG Road' } })).toBe('Shop: MG Road');
    expect(listScope({ isDefault: false, shopId: null, customerId: 'c', customer: { id: 'c', customerName: 'Ravi Traders' } })).toBe('Customer: Ravi Traders');
    expect(listScope({ isDefault: false, shopId: null, customerId: null })).toBe('Not used yet');
    expect(listScope({ isDefault: false, shopId: null, customerId: null, customerGroupId: 'g', customerGroup: { id: 'g', name: 'Wholesale' } })).toBe('Customer group: Wholesale');
  });

  it('describes what a rule applies to, when, and what it gives', () => {
    expect(ruleTarget(rule())).toBe('All products');
    expect(ruleTarget(rule({ scope: 'PRODUCT', product: { id: 'p', productCode: 'RICE-5', description: 'Rice 5 kg' } }))).toBe('RICE-5 Rice 5 kg');
    expect(ruleTarget(rule({ scope: 'CATEGORY', category: 'Grocery' }))).toBe('Category: Grocery');
    expect(ruleParty(rule())).toBe('Every customer and shop');
    expect(ruleParty(rule({ customerId: 'c', customer: { id: 'c', customerName: 'Ravi' }, shopId: 's', shop: { id: 's', shopName: 'MG Road' } }))).toBe('Ravi at MG Road');
    expect(ruleSlab(rule())).toBe('Any quantity');
    expect(ruleSlab(rule({ minQty: '20.000' }))).toBe('Quantity 20 or more');
    expect(ruleSlab(rule({ minQty: '5', maxQty: '10' }))).toBe('Quantity 5 to 10');
    expect(ruleSlab(rule({ maxAmount: '500' }))).toMatch(/^Line amount up to .*500\.00$/);
    expect(ruleEffect(rule())).toBe('10% off');
    expect(ruleEffect(rule({ discountPercent: null, rate: '80.00' }))).toMatch(/80\.00 each$/);
    expect(ruleEffect(rule({ discountPercent: null, freeQty: '1.000' }))).toBe('1 free');
    expect(validity(null, null)).toBe('Always');
    expect(validity('2026-12-01', null)).toBe('From 1 Dec 2026');
    expect(validity('2026-12-01T00:00:00.000Z', '2027-03-31')).toBe('1 Dec 2026 to 31 Mar 2027');
  });
});

describe('rule draft', () => {
  it('refuses what the API would refuse, in words', () => {
    const d = { ...emptyRuleDraft(), name: 'R', value: '10' };
    expect(ruleProblem({ ...d, name: ' ' })).toBe('Name the rule.');
    expect(ruleProblem({ ...d, scope: 'PRODUCT' })).toBe('Choose the product.');
    expect(ruleProblem({ ...d, minQty: '10', maxQty: '2' })).toBe('The smallest quantity is above the largest.');
    expect(ruleProblem({ ...d, value: '' })).toBe('Give the discount %.');
    expect(ruleProblem({ ...d, value: '120' })).toBe('A discount is at most 100%.');
    expect(ruleProblem({ ...d, effect: 'FREE', value: '0' })).toBe('Give the free quantity.');
    expect(ruleProblem({ ...d, validFrom: '2026-12-01', validUpto: '2026-11-01' })).toBe('Valid from is after valid until.');
    expect(ruleProblem({ ...d, priority: '2.5' })).toBe('Priority is a whole number from -1000 to 1000.');
    expect(ruleProblem({ ...d, customerId: 'c', customerGroupId: 'g' })).toBe('A rule is for a customer or a customer group, not both.');
    expect(ruleProblem(d)).toBeNull();
  });

  it('sends only the scope’s target and the chosen effect, and reads a saved rule back', () => {
    const input = ruleInput({ ...emptyRuleDraft(), name: ' Bulk ', scope: 'CATEGORY', category: 'Grocery', brand: 'stale', productId: 'p', effect: 'RATE', value: '80', minQty: '20', priority: '5' });
    expect(input).toMatchObject({ name: 'Bulk', scope: 'CATEGORY', category: 'Grocery', brand: null, productId: null, rate: 80, discountPercent: null, freeQty: null, minQty: 20, maxQty: null, priority: 5 });
    const saved = rule({ scope: 'BRAND', brand: 'Kaveri', discountPercent: null, freeQty: '2.000', minQty: '10.000', validFrom: '2026-12-01T00:00:00.000Z' });
    expect(ruleDraftFrom(saved)).toMatchObject({ scope: 'BRAND', brand: 'Kaveri', effect: 'FREE', value: '2', minQty: '10', validFrom: '2026-12-01', priority: '5' });
  });
});
