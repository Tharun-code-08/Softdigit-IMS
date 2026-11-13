import { shopifyGraphql, type ShopifyAccess, type ShopifyCall } from './shopify-admin';

/**
 * Orders in (#195): the store's orders, oldest change first, for the import to
 * turn into SoftdigitIMS sales orders. Written against SHOPIFY_API_VERSION.
 */

/** Orders one page reads. With up to LINES_PER_ORDER lines each, a page stays well under the 1,000-point query cost limit. */
export const ORDERS_PER_PAGE = 4;
/** Lines read per order; an order with more is refused, not cut short. */
export const LINES_PER_ORDER = 50;
/** Import the store's new orders as sales orders (an order sync). */
export const SHOPIFY_ORDERS_ACTION = 'shopify.orders.import';
/** The link entity an imported order is stored under: externalId the Shopify order, localId the sales order. */
export const ORDER_LINK = 'shopify-order';
/** The tag the orders SoftdigitIMS itself creates in Shopify carry, so they are never imported back. */
export const SOFTDIGIT_TAG = 'softdigit-ims';

export type ShopifyOrderLine = {
  readonly sku: string | null;
  readonly title: string;
  /** After edits and removals. */
  readonly currentQuantity: number;
  /** Per unit, after every discount, in the shop's currency. */
  readonly unitPrice: string;
  /** Each tax's rate as a fraction (0.09 is 9%). */
  readonly taxRates: readonly number[];
};

export type ShopifyOrder = {
  readonly id: string;
  readonly name: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly cancelledAt: string | null;
  readonly test: boolean;
  readonly email: string | null;
  readonly phone: string | null;
  readonly currencyCode: string;
  readonly taxesIncluded: boolean;
  readonly tags: readonly string[];
  readonly customer: { id: string; email: string | null; firstName: string | null; lastName: string | null; phone: string | null } | null;
  readonly lines: readonly ShopifyOrderLine[];
  /** More lines than LINES_PER_ORDER: the order cannot be imported whole. */
  readonly moreLines: boolean;
};

const ORDERS_SINCE = `query OrdersSince($first: Int!, $query: String) {
  orders(first: $first, sortKey: UPDATED_AT, query: $query) {
    nodes {
      id name createdAt updatedAt cancelledAt test email phone currencyCode taxesIncluded tags
      customer { id email firstName lastName phone }
      lineItems(first: ${LINES_PER_ORDER}) {
        nodes { sku title currentQuantity discountedUnitPriceAfterAllDiscountsSet { shopMoney { amount } } taxLines { rate } }
        pageInfo { hasNextPage }
      }
    }
    pageInfo { hasNextPage }
  }
}`;

type OrderNode = Omit<ShopifyOrder, 'lines' | 'moreLines'> & {
  lineItems: {
    nodes: { sku: string | null; title: string; currentQuantity: number; discountedUnitPriceAfterAllDiscountsSet: { shopMoney: { amount: string } }; taxLines: { rate: number | null }[] }[];
    pageInfo: { hasNextPage: boolean };
  };
};

/** The orders changed at or after `since` (every order the token can read when null), oldest change first. */
export async function ordersChangedSince(access: ShopifyAccess, since: Date | null, call: ShopifyCall): Promise<{ orders: ShopifyOrder[]; more: boolean }> {
  type Answer = { orders: { nodes: OrderNode[]; pageInfo: { hasNextPage: boolean } } };
  const query = since ? `updated_at:>='${since.toISOString()}'` : null;
  const data = await shopifyGraphql<Answer>(access, ORDERS_SINCE, { first: ORDERS_PER_PAGE, query }, call);
  const orders = data.orders.nodes.map(({ lineItems, ...order }) => ({
    ...order,
    lines: lineItems.nodes.map((l) => ({
      sku: l.sku?.trim() || null,
      title: l.title,
      currentQuantity: l.currentQuantity,
      unitPrice: l.discountedUnitPriceAfterAllDiscountsSet.shopMoney.amount,
      taxRates: l.taxLines.map((t) => Number(t.rate ?? 0)),
    })),
    moreLines: lineItems.pageInfo.hasNextPage,
  }));
  return { orders, more: data.orders.pageInfo.hasNextPage };
}

/** Why an order is not imported at all, or null when it should be. */
export function skipReason(order: ShopifyOrder): string | null {
  if (order.test) return 'a test order';
  if (order.cancelledAt) return 'cancelled';
  if (order.tags.includes(SOFTDIGIT_TAG)) return 'made by SoftdigitIMS';
  if (!order.lines.some((l) => l.sku && l.currentQuantity > 0)) return 'no line with a SKU';
  return null;
}

/**
 * A sales order line's price before tax, and its tax rate, from a Shopify line.
 * The rate is a fraction (0.18 is 18%), as Shopify gives it and as a sales
 * order line's taxRate takes it.
 */
export function lineAmounts(line: ShopifyOrderLine, taxesIncluded: boolean): { unitPrice: number; taxRate: number } {
  const rate = line.taxRates.reduce((sum, r) => sum + r, 0);
  const price = Number(line.unitPrice);
  // A store that shows prices with tax: SoftdigitIMS prices are before tax.
  const unitPrice = taxesIncluded && rate > 0 ? price / (1 + rate) : price;
  return { unitPrice: Math.round(unitPrice * 100) / 100, taxRate: Math.round(rate * 1_000_000) / 1_000_000 };
}
