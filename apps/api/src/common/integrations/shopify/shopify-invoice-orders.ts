import { ShopifyError, shopifyGraphql, userErrorsDetail, type ShopifyAccess, type ShopifyCall, type ShopifyUserError } from './shopify-admin';
import { SOFTDIGIT_TAG } from './shopify-orders';

/**
 * Invoices out (#195): a SoftdigitIMS invoice as a Shopify order, created once,
 * then marked paid or cancelled as the invoice is. Written against
 * SHOPIFY_API_VERSION.
 */

/** Send a SoftdigitIMS invoice to Shopify as an order (an invoice sync). */
export const SHOPIFY_INVOICE_ACTION = 'shopify.invoice.sync';
/** The link entity an invoice's Shopify order is stored under. */
export const INVOICE_LINK = 'invoice';

export type ShopifyOrderRef = { readonly id: string; readonly name: string; readonly financialStatus: string | null; readonly cancelled: boolean };

const money = (amount: string, currencyCode: string) => ({ shopMoney: { amount, currencyCode } });

/** The search term for the order SoftdigitIMS made for an invoice: its number as the source, and our tag. */
export const ownOrderQuery = (invoiceNumber: string) => `source_identifier:"${invoiceNumber.replace(/[\\"]/g, (c) => `\\${c}`)}" AND tag:"${SOFTDIGIT_TAG}"`;

const OWN_ORDER = `query OwnOrder($query: String!) {
  orders(first: 1, query: $query) { nodes { id name displayFinancialStatus cancelledAt } }
}`;

/** The order made for this invoice earlier, so a lost answer never makes a second one. */
export async function findOwnOrder(access: ShopifyAccess, invoiceNumber: string, call: ShopifyCall): Promise<ShopifyOrderRef | null> {
  type Answer = { orders: { nodes: { id: string; name: string; displayFinancialStatus: string | null; cancelledAt: string | null }[] } };
  const data = await shopifyGraphql<Answer>(access, OWN_ORDER, { query: ownOrderQuery(invoiceNumber) }, call);
  const order = data.orders.nodes[0];
  return order ? { id: order.id, name: order.name, financialStatus: order.displayFinancialStatus, cancelled: Boolean(order.cancelledAt) } : null;
}

export type InvoiceOrderLine = {
  readonly title: string;
  readonly sku?: string;
  /** The product's Shopify variant, when it is linked. */
  readonly variantId?: string;
  readonly quantity: number;
  /** Per unit, before tax, after discounts: a decimal string. */
  readonly unitPrice: string;
  /** As a fraction (0.18 is 18%), with the line's tax amount. */
  readonly tax?: { readonly rate: number; readonly amount: string };
};

export type InvoiceOrder = {
  readonly invoiceNumber: string;
  readonly invoiceDate: string;
  readonly currency: string;
  readonly lines: readonly InvoiceOrderLine[];
  readonly financialStatus: 'PAID' | 'PARTIALLY_PAID' | 'PENDING';
  readonly customer?: { readonly email: string; readonly name: string } | null;
};

const ORDER_CREATE = `mutation CreateInvoiceOrder($order: OrderCreateOrderInput!, $options: OrderCreateOptionsInput) {
  orderCreate(order: $order, options: $options) {
    order { id name displayFinancialStatus }
    userErrors { field message code }
  }
}`;

/**
 * Creates the invoice's order: already fulfilled (the goods left through
 * SoftdigitIMS), with no receipt to the customer and stock left alone (the
 * stock sync owns it). It carries the invoice number as its source and the
 * softdigit-ims tag, so the order import never brings it back.
 */
export async function createInvoiceOrder(access: ShopifyAccess, invoice: InvoiceOrder, call: ShopifyCall): Promise<ShopifyOrderRef> {
  type Answer = { orderCreate: { order: { id: string; name: string; displayFinancialStatus: string | null } | null; userErrors: ShopifyUserError[] } };
  const order = {
    sourceIdentifier: invoice.invoiceNumber,
    tags: [SOFTDIGIT_TAG, 'invoice'],
    note: `SoftdigitIMS invoice ${invoice.invoiceNumber}`,
    processedAt: invoice.invoiceDate,
    currency: invoice.currency,
    taxesIncluded: false,
    financialStatus: invoice.financialStatus,
    fulfillmentStatus: 'FULFILLED',
    lineItems: invoice.lines.map((line) => ({
      ...(line.variantId ? { variantId: line.variantId } : { title: line.title, ...(line.sku ? { sku: line.sku } : {}) }),
      quantity: line.quantity,
      priceSet: money(line.unitPrice, invoice.currency),
      requiresShipping: false,
      taxLines: line.tax ? [{ title: 'Tax', rate: line.tax.rate, priceSet: money(line.tax.amount, invoice.currency) }] : [],
    })),
    ...(invoice.customer ? { customer: { toUpsert: { email: invoice.customer.email, firstName: invoice.customer.name } } } : {}),
  };
  const data = await shopifyGraphql<Answer>(access, ORDER_CREATE, { order, options: { sendReceipt: false, sendFulfillmentReceipt: false, inventoryBehaviour: 'BYPASS' } }, call);
  const { order: made, userErrors } = data.orderCreate;
  if (userErrors.length || !made) throw new ShopifyError(userErrorsDetail(userErrors) ?? 'Shopify refused the order', false, userErrors[0]?.code ?? undefined);
  return { id: made.id, name: made.name, financialStatus: made.displayFinancialStatus, cancelled: false };
}

const MARK_PAID = `mutation MarkInvoiceOrderPaid($input: OrderMarkAsPaidInput!) {
  orderMarkAsPaid(input: $input) { order { id displayFinancialStatus } userErrors { field message } }
}`;

/** Records the outstanding balance as paid, when the invoice is paid in full. */
export async function markOrderPaid(access: ShopifyAccess, orderId: string, call: ShopifyCall): Promise<void> {
  type Answer = { orderMarkAsPaid: { userErrors: ShopifyUserError[] } };
  const data = await shopifyGraphql<Answer>(access, MARK_PAID, { input: { id: orderId } }, call);
  const errors = data.orderMarkAsPaid.userErrors;
  if (errors.length) throw new ShopifyError(userErrorsDetail(errors)!, false);
}

const CANCEL = `mutation CancelInvoiceOrder($orderId: ID!) {
  orderCancel(orderId: $orderId, reason: OTHER, restock: false, notifyCustomer: false, staffNote: "Voided in SoftdigitIMS") {
    orderCancelUserErrors { field message code }
  }
}`;

/** Cancels the order of a voided invoice: no restock (the stock sync owns stock), no refund, no message to the customer. */
export async function cancelOrder(access: ShopifyAccess, orderId: string, call: ShopifyCall): Promise<void> {
  type Answer = { orderCancel: { orderCancelUserErrors: ShopifyUserError[] } };
  const data = await shopifyGraphql<Answer>(access, CANCEL, { orderId }, call);
  const errors = data.orderCancel.orderCancelUserErrors;
  if (errors.length) throw new ShopifyError(userErrorsDetail(errors)!, false, errors[0]?.code ?? undefined);
}
