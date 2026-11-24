/**
 * The pricing engine (B2.1): base rate from price lists, then pricing rules. Pure, with no database
 * access, so its precedence is pinned by golden tests (pricing-engine.spec.ts). Amounts are numbers in
 * the document's currency; the unit rate is rounded to 2 decimals (half up) after all rules.
 *
 * 1. Base rate: the most specific active list for the document (the customer's own, then their customer
 *    group's, nearest group first up the tree (B2.2), then the shop's, then the company default). Within a list, the item price for the line's unit (an item price with
 *    no unit matches any) valid on the document date, the latest valid-from winning. A list without
 *    one for the product falls through to the next list, then to the product's selling price.
 * 2. Rules: active on the date, matching the product (or its category or brand), the customer (or a
 *    customer group they are in, B2.2) and the shop, and the slab the quantity or amount (base rate ×
 *    quantity) falls in.
 * 3. Order: higher priority first; at equal priority the more specific match (product > category >
 *    brand > all; then customer > customer group (the nearer group first) > none; then shop over none).
 * 4. Stacking: the first rule always applies; each later one only while every rule applied so far, and
 *    it, are stackable. A rule with stop-further ends the chain.
 * 5. Free quantity: a first free-quantity rule adds free units and no discounts follow; once a discount
 *    applied, free-quantity rules are skipped.
 */

export type ListKind = 'SELLING' | 'BUYING';

export type EngineItemPrice = { productId: string; uom: string | null; rate: number; validFrom: string | null; validUpto: string | null };
export type EngineList = { id: string; kind: ListKind; isDefault: boolean; shopId: string | null; customerId: string | null; customerGroupId?: string | null; items: EngineItemPrice[] };
export type EngineRule = {
  id: string;
  kind: ListKind;
  priority: number;
  stackable: boolean;
  stopFurther: boolean;
  scope: 'ALL' | 'PRODUCT' | 'CATEGORY' | 'BRAND';
  productId: string | null;
  category: string | null;
  brand: string | null;
  customerId: string | null;
  /** B2.2: customers in this group or a group under it. */
  customerGroupId?: string | null;
  shopId: string | null;
  minQty: number | null;
  maxQty: number | null;
  minAmount: number | null;
  maxAmount: number | null;
  discountPercent: number | null;
  rate: number | null;
  freeQty: number | null;
  validFrom: string | null;
  validUpto: string | null;
};
/**
 * `uom` and `quantity` are the stock unit's. B3.1c-3: a line entered in another unit of its product names it in
 * `entryUom`, with `factor` stock units to one: a list rate set for that unit is used for it (per stock unit).
 */
export type EngineLine = { key: string; productId: string; category: string | null; brand: string | null; uom: string; quantity: number; productPrice: number; entryUom?: string | null; factor?: number | null };
export type PricingInput = {
  kind: ListKind;
  date: string;
  customerId?: string | null;
  /** B2.2: the customer's group and the groups above it, nearest first. */
  customerGroupIds?: string[];
  shopId?: string | null;
  lists: EngineList[];
  rules: EngineRule[];
  lines: EngineLine[];
};

export type BaseSource = { type: 'PRICE_LIST'; priceListId: string } | { type: 'PRODUCT' };
export type PricedLine = {
  key: string;
  baseRate: number;
  baseSource: BaseSource;
  /** The suggested unit rate after rules, rounded to 2 decimals. */
  rate: number;
  /** B3.1c-3: for a line entered in another unit, the suggested rate for one of that unit, rounded once (1,900 a box, not 12 × 158.33). */
  entryRate?: number;
  appliedRuleIds: string[];
  freeQty: number;
};

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const onDate = (date: string, from: string | null, upto: string | null) => (!from || from <= date) && (!upto || date <= upto);
const same = (a: string | null | undefined, b: string | null | undefined) => (a ?? '').trim().toLowerCase() === (b ?? '').trim().toLowerCase();

/** The lists to try, most specific first: the customer's, their groups' (nearest first), the shop's, the company default. */
export function candidateLists(input: Pick<PricingInput, 'kind' | 'customerId' | 'customerGroupIds' | 'shopId' | 'lists'>): EngineList[] {
  const lists = input.lists.filter((l) => l.kind === input.kind);
  const customer = input.customerId ? lists.filter((l) => l.customerId === input.customerId) : [];
  const groups = (input.customerGroupIds ?? []).flatMap((g) => lists.filter((l) => l.customerGroupId === g));
  const shop = input.shopId ? lists.filter((l) => !l.customerId && !l.customerGroupId && l.shopId === input.shopId) : [];
  const fallback = lists.filter((l) => l.isDefault && !l.customerId && !l.customerGroupId && !l.shopId);
  return [...customer, ...groups, ...shop, ...fallback];
}

/** A line's base rate and where it came from. */
export function baseRate(line: EngineLine, lists: EngineList[], date: string): { rate: number; source: BaseSource } {
  const factor = line.entryUom && line.factor && line.factor > 0 ? line.factor : null;
  for (const list of lists) {
    const valid = list.items.filter((i) => i.productId === line.productId && onDate(date, i.validFrom, i.validUpto));
    // B3.1c-3: a rate this list sets for the unit the line is in (a box), per stock unit.
    const forEntry = factor ? valid.filter((i) => i.uom && same(i.uom, line.entryUom)) : [];
    if (forEntry.length) {
      const best = [...forEntry].sort((a, b) => (b.validFrom ?? '').localeCompare(a.validFrom ?? ''))[0];
      return { rate: best.rate / factor!, source: { type: 'PRICE_LIST', priceListId: list.id } };
    }
    const exact = valid.filter((i) => i.uom && same(i.uom, line.uom));
    const pool = exact.length ? exact : valid.filter((i) => !i.uom);
    if (!pool.length) continue;
    const best = [...pool].sort((a, b) => (b.validFrom ?? '').localeCompare(a.validFrom ?? ''))[0];
    return { rate: best.rate, source: { type: 'PRICE_LIST', priceListId: list.id } };
  }
  return { rate: line.productPrice, source: { type: 'PRODUCT' } };
}

const SCOPE_WEIGHT = { PRODUCT: 3, CATEGORY: 2, BRAND: 1, ALL: 0 } as const;

/** The rules that match a line, in the order they are tried. */
export function matchingRules(line: EngineLine, base: number, input: Pick<PricingInput, 'kind' | 'date' | 'customerId' | 'customerGroupIds' | 'shopId' | 'rules'>): EngineRule[] {
  const amount = base * line.quantity;
  const groups = input.customerGroupIds ?? [];
  // A customer-group rule: nearer groups first (a lower index); rules for no group come after them.
  const groupRank = (r: EngineRule) => (r.customerGroupId ? groups.length - groups.indexOf(r.customerGroupId) : 0);
  return input.rules
    .filter((r) => r.kind === input.kind && onDate(input.date, r.validFrom, r.validUpto))
    .filter((r) => {
      if (r.scope === 'PRODUCT') return r.productId === line.productId;
      if (r.scope === 'CATEGORY') return same(r.category, line.category);
      if (r.scope === 'BRAND') return Boolean(line.brand) && same(r.brand, line.brand);
      return true;
    })
    .filter((r) => !r.customerId || r.customerId === input.customerId)
    .filter((r) => !r.customerGroupId || groups.includes(r.customerGroupId))
    .filter((r) => !r.shopId || r.shopId === input.shopId)
    .filter((r) => (r.minQty === null || line.quantity >= r.minQty) && (r.maxQty === null || line.quantity <= r.maxQty))
    .filter((r) => (r.minAmount === null || amount >= r.minAmount) && (r.maxAmount === null || amount <= r.maxAmount))
    .sort(
      (a, b) =>
        b.priority - a.priority ||
        SCOPE_WEIGHT[b.scope] - SCOPE_WEIGHT[a.scope] ||
        Number(Boolean(b.customerId)) - Number(Boolean(a.customerId)) ||
        groupRank(b) - groupRank(a) ||
        Number(Boolean(b.shopId)) - Number(Boolean(a.shopId)) ||
        a.id.localeCompare(b.id),
    );
}

export function priceLines(input: PricingInput): PricedLine[] {
  const lists = candidateLists(input);
  return input.lines.map((line) => {
    const base = baseRate(line, lists, input.date);
    let price = base.rate;
    let freeQty = 0;
    const applied: EngineRule[] = [];
    for (const rule of matchingRules(line, base.rate, input)) {
      const isFree = rule.freeQty !== null;
      if (applied.length === 0) {
        applied.push(rule);
        if (isFree) {
          freeQty = rule.freeQty ?? 0;
          break; // Free quantity never stacks with discounts on the same line.
        }
        price = applyEffect(price, rule);
        if (rule.stopFurther) break;
        continue;
      }
      if (isFree) continue; // A discount already applied.
      if (!rule.stackable || !applied.every((r) => r.stackable)) break;
      applied.push(rule);
      price = applyEffect(price, rule);
      if (rule.stopFurther) break;
    }
    const factor = line.entryUom && line.factor && line.factor > 0 ? line.factor : null;
    return {
      key: line.key,
      baseRate: base.rate,
      baseSource: base.source,
      rate: round2(Math.max(0, price)),
      ...(factor ? { entryRate: round2(Math.max(0, price) * factor) } : {}),
      appliedRuleIds: applied.map((r) => r.id),
      freeQty,
    };
  });
}

function applyEffect(price: number, rule: EngineRule): number {
  if (rule.rate !== null) return rule.rate;
  if (rule.discountPercent !== null) return price * (1 - rule.discountPercent / 100);
  return price;
}
