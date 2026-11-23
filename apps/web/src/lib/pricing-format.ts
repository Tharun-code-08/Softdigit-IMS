import type { PriceList, PricingRule, PricingRuleInput, PricingRuleScope } from '@/hooks/use-pricing';
import { getRegionalFormat } from './regional-format';

/** B2.1 pricing screens: lists and rules in words, and the rule form's draft. */

type Dec = number | string | null | undefined;
const n = (v: Dec) => (v === null || v === undefined || v === '' ? null : Number(v));

/** A unit rate, always with 2 decimals ("₹1,250.00"). */
export function price(value: Dec): string {
  const format = getRegionalFormat();
  return new Intl.NumberFormat(format.locale, { style: 'currency', currency: format.currency, minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n(value) ?? 0);
}

const qty = (v: number) => (Number.isInteger(v) ? String(v) : String(Number(v.toFixed(3))));

/** Who a list prices for: the company default, a shop or one customer. */
export function listScope(list: Pick<PriceList, 'isDefault' | 'shop' | 'customer' | 'shopId' | 'customerId' | 'customerGroupId' | 'customerGroup'>): string {
  if (list.isDefault) return 'Company default';
  if (list.customerId) return `Customer: ${list.customer?.customerName ?? 'one customer'}`;
  if (list.customerGroupId) return `Customer group: ${list.customerGroup?.name ?? 'one group'}`;
  if (list.shopId) return `Shop: ${list.shop?.shopName ?? 'one shop'}`;
  return 'Not used yet';
}

/** What a rule applies to: "All products", "Category: Grocery"… */
export function ruleTarget(rule: Pick<PricingRule, 'scope' | 'product' | 'category' | 'brand'>): string {
  switch (rule.scope) {
    case 'PRODUCT':
      return rule.product ? `${rule.product.productCode} ${rule.product.description}` : 'One product';
    case 'CATEGORY':
      return `Category: ${rule.category ?? ''}`;
    case 'BRAND':
      return `Brand: ${rule.brand ?? ''}`;
    default:
      return 'All products';
  }
}

/** Who it is for: a customer, a shop, both or everyone. */
export function ruleParty(rule: Pick<PricingRule, 'customer' | 'shop' | 'customerId' | 'shopId' | 'customerGroupId' | 'customerGroup'>): string {
  const who = rule.customerId ? (rule.customer?.customerName ?? 'one customer') : rule.customerGroupId ? `Group: ${rule.customerGroup?.name ?? 'one group'}` : null;
  const parts = [who, rule.shopId ? `at ${rule.shop?.shopName ?? 'one shop'}` : null].filter(Boolean);
  return parts.length ? parts.join(' ') : 'Every customer and shop';
}

/** The slab a line must fall in: "20 or more", "5 to 10", "₹500.00 or more"… */
export function ruleSlab(rule: Pick<PricingRule, 'minQty' | 'maxQty' | 'minAmount' | 'maxAmount'>): string {
  const range = (min: number | null, max: number | null, fmt: (v: number) => string, noun: string) =>
    min !== null && max !== null ? `${noun} ${fmt(min)} to ${fmt(max)}` : min !== null ? `${noun} ${fmt(min)} or more` : max !== null ? `${noun} up to ${fmt(max)}` : null;
  const parts = [range(n(rule.minQty), n(rule.maxQty), qty, 'Quantity'), range(n(rule.minAmount), n(rule.maxAmount), price, 'Line amount')].filter(Boolean);
  return parts.length ? parts.join(', ') : 'Any quantity';
}

/** What it gives: "10% off", "₹80.00 each", "1 free". */
export function ruleEffect(rule: Pick<PricingRule, 'discountPercent' | 'rate' | 'freeQty'>): string {
  const pct = n(rule.discountPercent);
  if (pct !== null) return `${qty(pct)}% off`;
  const rate = n(rule.rate);
  if (rate !== null) return `${price(rate)} each`;
  const free = n(rule.freeQty);
  return free !== null ? `${qty(free)} free` : '—';
}

/** "From 1 Dec 2026", "Until 31 Mar 2027", "1 Dec 2026 to 31 Mar 2027" or "Always". */
export function validity(from: string | null | undefined, upto: string | null | undefined): string {
  const d = (s: string) => new Intl.DateTimeFormat(getRegionalFormat().locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(`${s.slice(0, 10)}T00:00:00Z`));
  if (from && upto) return `${d(from)} to ${d(upto)}`;
  if (from) return `From ${d(from)}`;
  if (upto) return `Until ${d(upto)}`;
  return 'Always';
}

export type RuleEffectKind = 'DISCOUNT' | 'RATE' | 'FREE';
export type RuleDraft = {
  name: string;
  scope: PricingRuleScope;
  productId: string;
  category: string;
  brand: string;
  customerId: string;
  customerGroupId: string;
  shopId: string;
  minQty: string;
  maxQty: string;
  minAmount: string;
  maxAmount: string;
  effect: RuleEffectKind;
  value: string;
  validFrom: string;
  validUpto: string;
  priority: string;
  stackable: boolean;
  stopFurther: boolean;
  isActive: boolean;
};

export const emptyRuleDraft = (): RuleDraft => ({
  name: '',
  scope: 'ALL',
  productId: '',
  category: '',
  brand: '',
  customerId: '',
  customerGroupId: '',
  shopId: '',
  minQty: '',
  maxQty: '',
  minAmount: '',
  maxAmount: '',
  effect: 'DISCOUNT',
  value: '',
  validFrom: '',
  validUpto: '',
  priority: '0',
  stackable: false,
  stopFurther: false,
  isActive: true,
});

const text = (v: Dec) => (v === null || v === undefined ? '' : String(Number(v)));

export function ruleDraftFrom(rule: PricingRule): RuleDraft {
  const effect: RuleEffectKind = rule.discountPercent !== null ? 'DISCOUNT' : rule.rate !== null ? 'RATE' : 'FREE';
  return {
    name: rule.name,
    scope: rule.scope,
    productId: rule.productId ?? '',
    category: rule.category ?? '',
    brand: rule.brand ?? '',
    customerId: rule.customerId ?? '',
    customerGroupId: rule.customerGroupId ?? '',
    shopId: rule.shopId ?? '',
    minQty: text(rule.minQty),
    maxQty: text(rule.maxQty),
    minAmount: text(rule.minAmount),
    maxAmount: text(rule.maxAmount),
    effect,
    value: text(effect === 'DISCOUNT' ? rule.discountPercent : effect === 'RATE' ? rule.rate : rule.freeQty),
    validFrom: rule.validFrom?.slice(0, 10) ?? '',
    validUpto: rule.validUpto?.slice(0, 10) ?? '',
    priority: String(rule.priority),
    stackable: rule.stackable,
    stopFurther: rule.stopFurther,
    isActive: rule.isActive,
  };
}

const num = (v: string) => (v.trim() === '' ? null : Number(v));

/** The first thing stopping the draft from saving, in words, or null. Mirrors the API's checks. */
export function ruleProblem(d: RuleDraft): string | null {
  const numbers = [d.minQty, d.maxQty, d.minAmount, d.maxAmount, d.value].map(num);
  const priority = num(d.priority);
  if (!d.name.trim()) return 'Name the rule.';
  if (numbers.some((v) => v !== null && (!Number.isFinite(v) || v < 0))) return 'Quantities, amounts and the value must be 0 or more.';
  if (priority !== null && (!Number.isInteger(priority) || priority < -1000 || priority > 1000)) return 'Priority is a whole number from -1000 to 1000.';
  if (d.scope === 'PRODUCT' && !d.productId) return 'Choose the product.';
  if (d.scope === 'CATEGORY' && !d.category.trim()) return 'Choose the category.';
  if (d.scope === 'BRAND' && !d.brand.trim()) return 'Give the brand.';
  if (d.customerId && d.customerGroupId) return 'A rule is for a customer or a customer group, not both.';
  const [minQty, maxQty, minAmount, maxAmount, value] = numbers;
  if (minQty !== null && maxQty !== null && minQty > maxQty) return 'The smallest quantity is above the largest.';
  if (minAmount !== null && maxAmount !== null && minAmount > maxAmount) return 'The smallest amount is above the largest.';
  if (value === null || value <= 0) return d.effect === 'DISCOUNT' ? 'Give the discount %.' : d.effect === 'RATE' ? 'Give the rate.' : 'Give the free quantity.';
  if (d.effect === 'DISCOUNT' && value > 100) return 'A discount is at most 100%.';
  if (d.validFrom && d.validUpto && d.validFrom > d.validUpto) return 'Valid from is after valid until.';
  return null;
}

export function ruleInput(d: RuleDraft): PricingRuleInput {
  const value = num(d.value);
  return {
    name: d.name.trim(),
    scope: d.scope,
    productId: d.scope === 'PRODUCT' ? d.productId : null,
    category: d.scope === 'CATEGORY' ? d.category.trim() : null,
    brand: d.scope === 'BRAND' ? d.brand.trim() : null,
    customerId: d.customerId || null,
    customerGroupId: d.customerGroupId || null,
    shopId: d.shopId || null,
    minQty: num(d.minQty),
    maxQty: num(d.maxQty),
    minAmount: num(d.minAmount),
    maxAmount: num(d.maxAmount),
    discountPercent: d.effect === 'DISCOUNT' ? value : null,
    rate: d.effect === 'RATE' ? value : null,
    freeQty: d.effect === 'FREE' ? value : null,
    validFrom: d.validFrom || null,
    validUpto: d.validUpto || null,
    priority: Math.trunc(num(d.priority) ?? 0),
    stackable: d.stackable,
    stopFurther: d.stopFurther,
    isActive: d.isActive,
  };
}
