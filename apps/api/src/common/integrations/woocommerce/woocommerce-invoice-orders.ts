import { WOO_CREATED_VIA, WOO_PAYMENT_METHOD, wooDate } from './woocommerce-orders';
import { WOO_MAX_PER_PAGE, WooError, wooRequest, type WooAccess, type WooCall } from './woocommerce-rest';

/**
 * Invoices out (#195): a SoftdigitIMS invoice as a WooCommerce order, made
 * once, then completed or cancelled as the invoice is.
 */

/** Send a SoftdigitIMS invoice to WooCommerce as an order (an invoice sync). */
export const WOO_INVOICE_ACTION = 'woocommerce.invoice.sync';
/** The order meta that holds the invoice's id, so an order made for it is found again. */
export const WOO_INVOICE_META = 'softdigit_ims_invoice';
/** How far before a claim the search for an order made for it reaches: the store's clock may differ from ours. */
export const WOO_CLOCK_MARGIN_MS = 15 * 60_000;
/** Pages the search reads (of WOO_MAX_PER_PAGE orders made since the claim) before it concludes there is none. */
export const WOO_SEARCH_PAGES = 5;

export type WooOrderRef = { readonly id: number; readonly number: string; readonly status: string };

/** A line of an invoice's order: a product of the store (stock is its business), or a fee for anything else. */
export type WooInvoiceLine =
  | { readonly kind: 'product'; readonly productId: number; readonly variationId?: number; readonly quantity: number; readonly subtotal: string; readonly total: string }
  | { readonly kind: 'fee'; readonly name: string; readonly total: string };

export type WooInvoiceOrder = {
  readonly invoiceId: string;
  readonly invoiceNumber: string;
  /** YYYY-MM-DD */
  readonly invoiceDate: string;
  readonly currency: string;
  readonly customerName: string;
  /** Paid in full: the order is completed; otherwise it waits on hold for payment. */
  readonly paid: boolean;
  readonly lines: readonly WooInvoiceLine[];
  /** The invoice's tax, as one fee line: a decimal string, '0.00' when none. */
  readonly tax: string;
  /** The store calculates taxes: product lines go under its Zero rate class, so the invoice's tax is not added twice. */
  readonly storeTaxes: boolean;
};

const ref = (data: { id?: unknown; number?: unknown; status?: unknown } | null): WooOrderRef => {
  if (typeof data?.id !== 'number') throw new WooError('the store did not answer with the order', false);
  return { id: data.id, number: typeof data.number === 'string' && data.number ? data.number : String(data.id), status: typeof data.status === 'string' ? data.status : '' };
};

/**
 * Whether the store calculates taxes (WooCommerce → Settings → General → Enable taxes). A key whose
 * user may not read settings is taken to say yes, the safe side: the product lines then go under
 * the Zero rate class.
 */
export async function storeCalculatesTaxes(access: WooAccess, call: WooCall): Promise<boolean> {
  try {
    const { data } = await wooRequest<{ value?: unknown }>(access, 'GET', '/settings/general/woocommerce_calc_taxes', {}, call);
    return data?.value !== 'no';
  } catch (err) {
    if (err instanceof WooError && (err.status === 401 || err.status === 403)) return true;
    throw err;
  }
}

/**
 * The order SoftdigitIMS made for this invoice since the claim, if a run made one and lost the
 * answer: orders made since then (less a margin for the store's clock), with the invoice's id in
 * their meta and SoftdigitIMS as their payment method. WooCommerce 9.9+ narrows the list by
 * created_via; an older store answers every order made since, so the search reads a few pages.
 */
export async function findOwnOrder(access: WooAccess, invoiceId: string, since: Date, call: WooCall): Promise<WooOrderRef | null> {
  for (let page = 1; page <= WOO_SEARCH_PAGES; page += 1) {
    const res = await wooRequest<unknown>(
      access,
      'GET',
      '/orders',
      {
        query: {
          created_via: WOO_CREATED_VIA,
          after: wooDate(new Date(since.getTime() - WOO_CLOCK_MARGIN_MS)),
          dates_are_gmt: true,
          orderby: 'date',
          order: 'asc',
          per_page: WOO_MAX_PER_PAGE,
          page,
          _fields: ['id', 'number', 'status', 'payment_method', 'meta_data'],
        },
      },
      call,
    );
    if (!Array.isArray(res.data)) throw new WooError('the store did not answer a list of orders', false);
    const found = (res.data as { payment_method?: unknown; meta_data?: { key?: unknown; value?: unknown }[] }[]).find(
      (o) => o.payment_method === WOO_PAYMENT_METHOD && (o.meta_data ?? []).some((m) => m.key === WOO_INVOICE_META && String(m.value) === invoiceId),
    );
    if (found) return ref(found as never);
    if (res.data.length < WOO_MAX_PER_PAGE || (res.totalPages !== null && page >= res.totalPages)) return null;
  }
  return null;
}

/**
 * Makes the invoice's order: on hold until it is paid, completed when it is. It carries the
 * invoice's id in its meta, SoftdigitIMS as its payment method and created_via, and the invoice
 * number as its transaction, so the order import never brings it back.
 *
 * - No billing email: WooCommerce emails a customer about an order only at that address, and the
 *   goods left through SoftdigitIMS, which gave its own invoice. The store's admin still gets
 *   WooCommerce's New order email, if it is on.
 * - The total is the invoice's: lines at their price after discount and before tax, under the Zero
 *   rate class where the store calculates taxes, and the invoice's tax as a fee.
 * - WooCommerce applies its own stock rules to the order (an order on hold or completed takes
 *   stock of the products that manage it); the caller sets the stock again where it syncs it.
 */
export async function createInvoiceOrder(access: WooAccess, invoice: WooInvoiceOrder, call: WooCall): Promise<WooOrderRef & { total: number }> {
  const products = invoice.lines.filter((l): l is Extract<WooInvoiceLine, { kind: 'product' }> => l.kind === 'product');
  const fees = invoice.lines.filter((l): l is Extract<WooInvoiceLine, { kind: 'fee' }> => l.kind === 'fee');
  const body = {
    status: invoice.paid ? 'completed' : 'on-hold',
    created_via: WOO_CREATED_VIA,
    currency: invoice.currency,
    payment_method: WOO_PAYMENT_METHOD,
    payment_method_title: 'SoftdigitIMS invoice',
    transaction_id: invoice.invoiceNumber,
    billing: { first_name: invoice.customerName },
    line_items: products.map((l) => ({
      product_id: l.productId,
      ...(l.variationId ? { variation_id: l.variationId } : {}),
      quantity: l.quantity,
      subtotal: l.subtotal,
      total: l.total,
      ...(invoice.storeTaxes ? { tax_class: 'zero-rate' } : {}),
    })),
    fee_lines: [
      ...fees.map((l) => ({ name: l.name, total: l.total, tax_status: 'none' })),
      ...(Number(invoice.tax) > 0 ? [{ name: 'Tax', total: invoice.tax, tax_status: 'none' }] : []),
    ],
    meta_data: [
      { key: WOO_INVOICE_META, value: invoice.invoiceId },
      { key: 'softdigit_ims_invoice_number', value: invoice.invoiceNumber },
      { key: 'softdigit_ims_invoice_date', value: invoice.invoiceDate },
    ],
  };
  const { data } = await wooRequest<{ id?: unknown; number?: unknown; status?: unknown; total?: unknown }>(access, 'POST', '/orders', { body }, call);
  return { ...ref(data), total: Number(data?.total ?? NaN) };
}

/** Moves the order on: completed when the invoice is paid, cancelled when it is voided. */
export async function setOrderStatus(access: WooAccess, orderId: number, status: 'completed' | 'cancelled', call: WooCall): Promise<WooOrderRef> {
  const { data } = await wooRequest<{ id?: unknown; number?: unknown; status?: unknown }>(access, 'POST', `/orders/${orderId}`, { body: { status } }, call);
  return ref(data);
}
