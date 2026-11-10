import { ZohoError, zohoRequest, type ZohoAccess, type ZohoCall } from './zoho-books';

/**
 * Invoices out to Zoho Books (#195): the calls an invoice sync makes, as Zoho
 * Books' API reference (v3) and its OpenAPI document give them. Every line of a
 * Zoho invoice names an item, and its tax a tax of the organization.
 */

/** Send a SoftdigitIMS invoice to Zoho Books (an invoice sync). */
export const ZOHO_INVOICE_ACTION = 'zoho.invoice.sync';
/** The link entities: a customer's Zoho contact, and the item a sync of lines without products uses. */
export const ZOHO_CONTACT_LINK = 'customer';
export const ZOHO_GENERIC_ITEM_LINK = 'zoho-invoice-item';
/** What an invoice's reference number says, so an invoice made for it is known again. */
export const zohoInvoiceReference = (invoiceId: string) => `SoftdigitIMS:${invoiceId}`;
/** A GSTIN: two digits of state, ten of PAN, an entity number, Z, a check character. */
export const GSTIN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

/** The Zoho Books code of the state a GSTIN is registered in, if it is a GSTIN of a state Zoho has. */
export function gstinState(gstin: string | null | undefined): string | null {
  const g = gstin?.trim().toUpperCase() ?? '';
  return GSTIN.test(g) ? (GST_STATE_CODES[g.slice(0, 2)] ?? null) : null;
}

/** The scopes the invoice sync needs of the Self Client's grant. */
export const ZOHO_INVOICE_SCOPES = [
  'ZohoBooks.settings.READ',
  'ZohoBooks.settings.CREATE',
  'ZohoBooks.contacts.READ',
  'ZohoBooks.contacts.CREATE',
  'ZohoBooks.invoices.READ',
  'ZohoBooks.invoices.CREATE',
  'ZohoBooks.customerpayments.CREATE',
] as const;

export type ZohoTax = { readonly taxId: string; readonly name: string; readonly percentage: number; readonly type: string; readonly specificType: string | null };

const PAGE = 200;
const MAX_PAGES = 10;

/** The organization's taxes (GET /settings/taxes, paged), for the sync's tax map. */
export async function zohoTaxes(access: ZohoAccess, call: ZohoCall): Promise<ZohoTax[]> {
  type Raw = { tax_id?: unknown; tax_name?: unknown; tax_percentage?: unknown; tax_type?: unknown; tax_specific_type?: unknown };
  const taxes: ZohoTax[] = [];
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const { data } = await zohoRequest<{ taxes?: Raw[]; page_context?: { has_more_page?: unknown } }>(access, 'GET', '/settings/taxes', { query: { page, per_page: PAGE } }, call);
    if (!Array.isArray(data.taxes)) throw new ZohoError('Zoho did not answer a list of taxes', false);
    for (const t of data.taxes) {
      if (typeof t.tax_id !== 'string' && typeof t.tax_id !== 'number') continue;
      taxes.push({
        taxId: String(t.tax_id),
        name: typeof t.tax_name === 'string' ? t.tax_name : String(t.tax_id),
        percentage: Number(t.tax_percentage ?? 0),
        type: typeof t.tax_type === 'string' ? t.tax_type : 'tax',
        specificType: typeof t.tax_specific_type === 'string' && t.tax_specific_type ? t.tax_specific_type : null,
      });
    }
    if (data.page_context?.has_more_page !== true) break;
  }
  return taxes;
}

/** An id as Zoho answers it: a string, or a number in older responses. */
const zohoId = (v: unknown): string | null => (typeof v === 'string' && v !== '') || typeof v === 'number' ? String(v) : null;

export type ZohoContactRef = { readonly contactId: string; readonly placeOfContact: string | null };

const contactRef = (c: { contact_id?: unknown; place_of_contact?: unknown } | undefined): ZohoContactRef | null =>
  c && (typeof c.contact_id === 'string' || typeof c.contact_id === 'number')
    ? { contactId: String(c.contact_id), placeOfContact: typeof c.place_of_contact === 'string' && c.place_of_contact ? c.place_of_contact : null }
    : null;

/** The customer contact with exactly this name (contact names are unique in Zoho Books), if there is one. */
export async function findContact(access: ZohoAccess, name: string, call: ZohoCall): Promise<ZohoContactRef | null> {
  const { data } = await zohoRequest<{ contacts?: { contact_id?: unknown; contact_name?: unknown; place_of_contact?: unknown }[] }>(
    access,
    'GET',
    '/contacts',
    { query: { contact_name: name, contact_type: 'customer' } },
    call,
  );
  return contactRef((data.contacts ?? []).find((c) => c.contact_name === name));
}

export type ZohoContactInput = {
  readonly name: string;
  readonly gstin: string | null;
  readonly address: { readonly street: string | null; readonly city: string | null; readonly state: string | null; readonly zip: string | null; readonly country: string | null };
};

/**
 * Makes the customer's contact: GST registered with its GSTIN and the state the GSTIN names
 * (place_of_contact), or a consumer, whose place Zoho decides. No email or phone, so Zoho writes
 * nothing to the customer (its payment reminders go to a contact's email).
 */
export async function createContact(access: ZohoAccess, input: ZohoContactInput, call: ZohoCall): Promise<ZohoContactRef> {
  const a = input.address;
  const billing = Object.fromEntries(
    Object.entries({ address: a.street, city: a.city, state: a.state, zip: a.zip, country: a.country }).filter(([, v]) => typeof v === 'string' && v.trim()),
  );
  const { data } = await zohoRequest<{ contact?: { contact_id?: unknown; place_of_contact?: unknown } }>(
    access,
    'POST',
    '/contacts',
    {
      body: {
        contact_name: input.name,
        contact_type: 'customer',
        ...(input.gstin ? { gst_treatment: 'business_gst', gst_no: input.gstin } : { gst_treatment: 'consumer' }),
        ...(gstinState(input.gstin) ? { place_of_contact: gstinState(input.gstin) } : {}),
        ...(Object.keys(billing).length ? { billing_address: billing } : {}),
      },
    },
    call,
  );
  const ref = contactRef(data.contact);
  if (!ref) throw new ZohoError('Zoho did not answer with the new contact', false);
  return ref;
}

/** The item with exactly this name, if there is one. */
export async function findItem(access: ZohoAccess, name: string, call: ZohoCall): Promise<string | null> {
  const { data } = await zohoRequest<{ items?: { item_id?: unknown; name?: unknown }[] }>(access, 'GET', '/items', { query: { name } }, call);
  const item = (data.items ?? []).find((i) => i.name === name);
  return item && (typeof item.item_id === 'string' || typeof item.item_id === 'number') ? String(item.item_id) : null;
}

export type ZohoItemInput = { readonly name: string; readonly rate: number; readonly sku?: string; readonly hsnOrSac?: string | null; readonly productType: 'goods' | 'service' };

/** Makes an item to invoice: its name, rate, SKU and HSN/SAC code. */
export async function createItem(access: ZohoAccess, input: ZohoItemInput, call: ZohoCall): Promise<string> {
  const { data } = await zohoRequest<{ item?: { item_id?: unknown } }>(
    access,
    'POST',
    '/items',
    {
      body: {
        name: input.name,
        rate: input.rate,
        product_type: input.productType,
        ...(input.sku ? { sku: input.sku } : {}),
        ...(input.hsnOrSac ? { hsn_or_sac: input.hsnOrSac } : {}),
      },
    },
    call,
  );
  const id = data.item?.item_id;
  if (typeof id !== 'string' && typeof id !== 'number') throw new ZohoError('Zoho did not answer with the new item', false);
  return String(id);
}

export type ZohoInvoiceRef = {
  readonly invoiceId: string;
  readonly number: string;
  /** The invoice's contact: whose payments it takes. */
  readonly customerId: string | null;
  readonly status: string;
  readonly total: number;
  readonly balance: number;
  readonly paid: number;
  readonly reference: string | null;
};

type RawInvoice = {
  invoice_id?: unknown;
  invoice_number?: unknown;
  customer_id?: unknown;
  status?: unknown;
  total?: unknown;
  balance?: unknown;
  payment_made?: unknown;
  reference_number?: unknown;
};

const invoiceRef = (i: RawInvoice | undefined): ZohoInvoiceRef | null => {
  const invoiceId = zohoId(i?.invoice_id);
  if (!i || !invoiceId) return null;
  const total = Number(i.total ?? 0);
  const balance = Number(i.balance ?? total);
  return {
    invoiceId,
    number: typeof i.invoice_number === 'string' ? i.invoice_number : '',
    customerId: zohoId(i.customer_id),
    status: typeof i.status === 'string' ? i.status : '',
    total,
    balance,
    paid: i.payment_made !== undefined ? Number(i.payment_made) : Math.max(0, total - balance),
    reference: typeof i.reference_number === 'string' ? i.reference_number : null,
  };
};

/** The invoice with exactly this number (invoice numbers are unique in an organization), if there is one. */
export async function findInvoice(access: ZohoAccess, number: string, call: ZohoCall): Promise<ZohoInvoiceRef | null> {
  const { data } = await zohoRequest<{ invoices?: RawInvoice[] }>(access, 'GET', '/invoices', { query: { invoice_number: number } }, call);
  return invoiceRef((data.invoices ?? []).find((i) => i.invoice_number === number));
}

/** The invoice as Zoho has it now: its status, total, balance and what has been paid. */
export async function getInvoice(access: ZohoAccess, invoiceId: string, call: ZohoCall): Promise<ZohoInvoiceRef> {
  const { data } = await zohoRequest<{ invoice?: RawInvoice }>(access, 'GET', `/invoices/${encodeURIComponent(invoiceId)}`, {}, call);
  const ref = invoiceRef(data.invoice);
  if (!ref) throw new ZohoError('Zoho did not answer with the invoice', false);
  return ref;
}

export type ZohoInvoiceLine = {
  readonly itemId: string;
  readonly name?: string;
  readonly rate: number;
  readonly quantity: number;
  readonly discountAmount: number;
  readonly taxId: string | null;
  readonly hsnOrSac?: string | null;
  readonly unit?: string;
};

export type ZohoInvoiceInput = {
  readonly customerId: string;
  readonly number: string;
  readonly reference: string;
  /** yyyy-mm-dd */
  readonly date: string;
  readonly dueDate: string | null;
  /** A two-letter state code; when null, Zoho takes the contact's place of contact. */
  readonly placeOfSupply: string | null;
  readonly lines: readonly ZohoInvoiceLine[];
};

/**
 * Makes the invoice under SoftdigitIMS's own number (ignore_auto_number_generation), with the
 * invoice's id as its reference. Rates are before tax and discounts are per line, as the invoice
 * has them. It is not sent to anyone (send is false); the caller marks it sent.
 */
export async function createInvoice(access: ZohoAccess, input: ZohoInvoiceInput, call: ZohoCall): Promise<ZohoInvoiceRef> {
  const { data } = await zohoRequest<{ invoice?: RawInvoice }>(
    access,
    'POST',
    '/invoices',
    {
      query: { ignore_auto_number_generation: true, send: false },
      body: {
        customer_id: input.customerId,
        invoice_number: input.number,
        reference_number: input.reference,
        date: input.date,
        ...(input.dueDate ? { due_date: input.dueDate } : {}),
        ...(input.placeOfSupply ? { place_of_supply: input.placeOfSupply } : {}),
        is_inclusive_tax: false,
        line_items: input.lines.map((l) => ({
          item_id: l.itemId,
          ...(l.name ? { name: l.name } : {}),
          rate: l.rate,
          quantity: l.quantity,
          ...(l.discountAmount > 0 ? { discount_amount: l.discountAmount } : {}),
          ...(l.taxId ? { tax_id: l.taxId } : {}),
          ...(l.hsnOrSac ? { hsn_or_sac: l.hsnOrSac } : {}),
          ...(l.unit ? { unit: l.unit } : {}),
        })),
      },
    },
    call,
  );
  const ref = invoiceRef(data.invoice);
  if (!ref) throw new ZohoError('Zoho did not answer with the new invoice', false);
  return ref;
}

/** Marks a draft invoice sent (an open invoice that can take payments), without emailing it. */
export async function markInvoiceSent(access: ZohoAccess, invoiceId: string, call: ZohoCall): Promise<void> {
  await zohoRequest(access, 'POST', `/invoices/${encodeURIComponent(invoiceId)}/status/sent`, {}, call);
}

/** Voids the invoice of a voided SoftdigitIMS invoice. */
export async function voidInvoice(access: ZohoAccess, invoiceId: string, call: ZohoCall): Promise<void> {
  await zohoRequest(access, 'POST', `/invoices/${encodeURIComponent(invoiceId)}/status/void`, {}, call);
}

/** Records a payment against the invoice: the part paid in SoftdigitIMS that Zoho does not have yet. */
export async function recordPayment(
  access: ZohoAccess,
  payment: { readonly customerId: string; readonly invoiceId: string; readonly amount: number; readonly date: string; readonly reference: string },
  call: ZohoCall,
): Promise<void> {
  await zohoRequest(
    access,
    'POST',
    '/customerpayments',
    {
      body: {
        customer_id: payment.customerId,
        payment_mode: 'others',
        amount: payment.amount,
        date: payment.date,
        reference_number: payment.reference,
        description: 'Recorded by SoftdigitIMS',
        invoices: [{ invoice_id: payment.invoiceId, amount_applied: payment.amount }],
      },
    },
    call,
  );
}

/**
 * GSTIN state codes (a GSTIN's first two digits) to the two-letter codes Zoho Books takes for a
 * contact's place and an invoice's place of supply, as Zoho Books India lists them ("What are the
 * valid codes for states and union territories?", zoho.com/in/books/kb/gst/valid-state-codes-list).
 * Zoho's own codes differ from common ones in places: Andhra Pradesh is AD, Odisha OD, Telangana TS.
 * 25 (Daman and Diu) and 28 (undivided Andhra Pradesh) are no longer issued, and Zoho has neither.
 */
export const GST_STATE_CODES: Readonly<Record<string, string>> = {
  '01': 'JK',
  '02': 'HP',
  '03': 'PB',
  '04': 'CH',
  '05': 'UK',
  '06': 'HR',
  '07': 'DL',
  '08': 'RJ',
  '09': 'UP',
  '10': 'BR',
  '11': 'SK',
  '12': 'AR',
  '13': 'NL',
  '14': 'MN',
  '15': 'MZ',
  '16': 'TR',
  '17': 'ML',
  '18': 'AS',
  '19': 'WB',
  '20': 'JH',
  '21': 'OD',
  '22': 'CG',
  '23': 'MP',
  '24': 'GJ',
  '26': 'DN',
  '27': 'MH',
  '29': 'KA',
  '30': 'GA',
  '31': 'LD',
  '32': 'KL',
  '33': 'TN',
  '34': 'PY',
  '35': 'AN',
  '36': 'TS',
  '37': 'AD',
  '38': 'LA',
  '97': 'OT',
};
