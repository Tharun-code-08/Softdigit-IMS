import { DEFAULT_EGRESS_LIMITS, type EgressPolicy } from '@/common/net/safe-egress';
import type { ZohoAccess } from './zoho-books';
import {
  createContact,
  createInvoice,
  createItem,
  findContact,
  findInvoice,
  findItem,
  getInvoice,
  GST_STATE_CODES,
  GSTIN,
  gstinState,
  markInvoiceSent,
  recordPayment,
  voidInvoice,
  zohoTaxes,
} from './zoho-invoices';

const policy: EgressPolicy = { ...DEFAULT_EGRESS_LIMITS, allowedHosts: ['www.zohoapis.in'] };
const access: ZohoAccess = { apiRoot: 'https://www.zohoapis.in/books/v3', organizationId: '600', token: async () => '1000.t' };

function setup(replies: unknown[]) {
  const queue = [...replies];
  const fetch = jest.fn(async (_url: unknown, _init?: unknown) => new Response(JSON.stringify(queue.length > 1 ? queue.shift() : queue[0]), { status: 200 }));
  const call = { policy, deps: { resolve: async () => [{ address: '136.143.190.10', family: 4 }], fetch: fetch as never }, purpose: 'test' };
  const sent = (n = 0) => {
    const [url, init] = fetch.mock.calls[n] as unknown as [string, { method: string; body?: string }];
    const u = new URL(String(url));
    return { method: init.method, path: u.pathname.replace('/books/v3', ''), query: Object.fromEntries(u.searchParams), body: init.body ? JSON.parse(init.body) : null };
  };
  return { fetch, call, sent };
}

describe('Zoho Books invoice calls', () => {
  it("reads the organization's taxes, page by page", async () => {
    const t = setup([
      { code: 0, taxes: [{ tax_id: '9001', tax_name: 'GST18', tax_percentage: 18, tax_type: 'tax_group' }], page_context: { has_more_page: true } },
      { code: 0, taxes: [{ tax_id: 9002, tax_name: 'IGST18', tax_percentage: 18, tax_type: 'tax', tax_specific_type: 'igst' }], page_context: { has_more_page: false } },
    ]);
    await expect(zohoTaxes(access, t.call)).resolves.toEqual([
      { taxId: '9001', name: 'GST18', percentage: 18, type: 'tax_group', specificType: null },
      { taxId: '9002', name: 'IGST18', percentage: 18, type: 'tax', specificType: 'igst' },
    ]);
    expect(t.sent(0)).toMatchObject({ method: 'GET', path: '/settings/taxes', query: { organization_id: '600', page: '1', per_page: '200' } });
    expect(t.sent(1).query.page).toBe('2');
  });

  it('finds a contact by its exact name, and makes one with its GSTIN, or as a consumer, never with an email', async () => {
    const found = setup([{ code: 0, contacts: [{ contact_id: '1', contact_name: 'Asha Rao (C1) Jr' }, { contact_id: '2', contact_name: 'Asha Rao (C1)', place_of_contact: 'KA' }] }]);
    await expect(findContact(access, 'Asha Rao (C1)', found.call)).resolves.toEqual({ contactId: '2', placeOfContact: 'KA' });
    expect(found.sent().query).toMatchObject({ contact_name: 'Asha Rao (C1)', contact_type: 'customer' });

    const b2b = setup([{ code: 0, contact: { contact_id: '7', place_of_contact: 'TN' } }]);
    await expect(createContact(access, { name: 'Rao Traders (C2)', gstin: '33AAAPL1234C1ZV', address: { street: '1 Main St', city: 'Chennai', state: 'Tamil Nadu', zip: null, country: 'India' } }, b2b.call)).resolves.toEqual({
      contactId: '7',
      placeOfContact: 'TN',
    });
    expect(b2b.sent().body).toEqual({
      contact_name: 'Rao Traders (C2)',
      contact_type: 'customer',
      gst_treatment: 'business_gst',
      gst_no: '33AAAPL1234C1ZV',
      place_of_contact: 'TN',
      billing_address: { address: '1 Main St', city: 'Chennai', state: 'Tamil Nadu', country: 'India' },
    });
    const consumer = setup([{ code: 0, contact: { contact_id: '8' } }]);
    await createContact(access, { name: 'Walk-in (C3)', gstin: null, address: { street: null, city: null, state: null, zip: null, country: null } }, consumer.call);
    expect(consumer.sent().body).toEqual({ contact_name: 'Walk-in (C3)', contact_type: 'customer', gst_treatment: 'consumer' });
  });

  it('finds an item by its exact name, and makes one with its SKU and HSN code', async () => {
    const found = setup([{ code: 0, items: [{ item_id: '31', name: 'ELEC-0001 LED Bulb' }] }]);
    await expect(findItem(access, 'ELEC-0001 LED Bulb', found.call)).resolves.toBe('31');
    await expect(findItem(access, 'ELEC-0001', setup([{ code: 0, items: [{ item_id: '31', name: 'ELEC-0001 LED Bulb' }] }]).call)).resolves.toBeNull();
    const made = setup([{ code: 0, item: { item_id: 44 } }]);
    await expect(createItem(access, { name: 'ELEC-0001 LED Bulb', rate: 199.5, sku: 'ELEC-0001', hsnOrSac: '8539', productType: 'goods' }, made.call)).resolves.toBe('44');
    expect(made.sent()).toMatchObject({ method: 'POST', path: '/items', body: { name: 'ELEC-0001 LED Bulb', rate: 199.5, product_type: 'goods', sku: 'ELEC-0001', hsn_or_sac: '8539' } });
  });

  it("makes an invoice under SoftdigitIMS's number, not sent to anyone, and reads it back", async () => {
    const t = setup([{ code: 0, invoice: { invoice_id: '501', invoice_number: 'INV-1', customer_id: 7, status: 'draft', total: 236, balance: 236, reference_number: 'SoftdigitIMS:abc' } }]);
    await expect(
      createInvoice(
        access,
        {
          customerId: '7',
          number: 'INV-1',
          reference: 'SoftdigitIMS:abc',
          date: '2026-11-10',
          dueDate: null,
          placeOfSupply: 'TN',
          lines: [{ itemId: '31', rate: 100, quantity: 2, discountAmount: 0, taxId: '9001', hsnOrSac: '8539', unit: 'PCS' }],
        },
        t.call,
      ),
    ).resolves.toEqual({ invoiceId: '501', number: 'INV-1', customerId: '7', status: 'draft', total: 236, balance: 236, paid: 0, reference: 'SoftdigitIMS:abc' });
    expect(t.sent()).toEqual({
      method: 'POST',
      path: '/invoices',
      query: { organization_id: '600', ignore_auto_number_generation: 'true', send: 'false' },
      body: {
        customer_id: '7',
        invoice_number: 'INV-1',
        reference_number: 'SoftdigitIMS:abc',
        date: '2026-11-10',
        place_of_supply: 'TN',
        is_inclusive_tax: false,
        line_items: [{ item_id: '31', rate: 100, quantity: 2, tax_id: '9001', hsn_or_sac: '8539', unit: 'PCS' }],
      },
    });
    const found = setup([{ code: 0, invoices: [{ invoice_id: '9', invoice_number: 'INV-10' }, { invoice_id: '501', invoice_number: 'INV-1', status: 'sent', total: 236, balance: 36, payment_made: 200 }] }]);
    await expect(findInvoice(access, 'INV-1', found.call)).resolves.toMatchObject({ invoiceId: '501', paid: 200, balance: 36 });
    expect(found.sent().query).toMatchObject({ invoice_number: 'INV-1' });
    await expect(getInvoice(access, '501', setup([{ code: 0, invoice: { invoice_id: '501', status: 'paid', total: 236, balance: 0 } }]).call)).resolves.toMatchObject({ status: 'paid', paid: 236, customerId: null });
  });

  it('marks sent, voids, and records a payment applied to the invoice', async () => {
    const t = setup([{ code: 0, message: 'ok' }]);
    await markInvoiceSent(access, '501', t.call);
    await voidInvoice(access, '501', t.call);
    await recordPayment(access, { customerId: '7', invoiceId: '501', amount: 136, date: '2026-11-10', reference: 'SoftdigitIMS:abc' }, t.call);
    expect([t.sent(0), t.sent(1)].map((s) => `${s.method} ${s.path}`)).toEqual(['POST /invoices/501/status/sent', 'POST /invoices/501/status/void']);
    expect(t.sent(2)).toMatchObject({
      method: 'POST',
      path: '/customerpayments',
      body: { customer_id: '7', payment_mode: 'others', amount: 136, date: '2026-11-10', reference_number: 'SoftdigitIMS:abc', invoices: [{ invoice_id: '501', amount_applied: 136 }] },
    });
  });

  it("reads a GSTIN and the state its first two digits name, in Zoho's codes", () => {
    expect(GSTIN.test('33AAAPL1234C1ZV')).toBe(true);
    expect(GSTIN.test('33AAAPL1234C1Z')).toBe(false);
    // Zoho Books India's list: its codes differ from common ones for Andhra Pradesh, Odisha and Telangana.
    expect([GST_STATE_CODES['33'], GST_STATE_CODES['29'], GST_STATE_CODES['37'], GST_STATE_CODES['21'], GST_STATE_CODES['36'], GST_STATE_CODES['05']]).toEqual(['TN', 'KA', 'AD', 'OD', 'TS', 'UK']);
    expect(Object.keys(GST_STATE_CODES)).toHaveLength(37);
    expect([gstinState(' 37abcde1234f1z5 '), gstinState('25ABCDE1234F1Z5'), gstinState('37ABCDE1234F1Z'), gstinState(null)]).toEqual(['AD', null, null, null]);
  });
});
