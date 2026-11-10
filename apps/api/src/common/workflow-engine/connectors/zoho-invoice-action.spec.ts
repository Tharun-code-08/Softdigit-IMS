import { Prisma } from '@prisma/client';
import type { ZohoAccess } from '@/common/integrations/zoho/zoho-books';
import type { PrismaService } from '@/prisma/prisma.service';
import { policyFor, runConnector } from './connector-test-kit';
import { GENERIC_ITEM, ZohoInvoiceSyncAction } from './zoho-invoice-action';

const COMPANY = '00000000-0000-4000-8000-000000000001';
const CONNECTION = '00000000-0000-4000-8000-0000000000aa';
const INVOICE = '00000000-0000-4000-8000-0000000000f1';
const CUSTOMER = '00000000-0000-4000-8000-0000000000d1';
const SHOP = '00000000-0000-4000-8000-0000000000c1';
const OTHER_SHOP = '00000000-0000-4000-8000-0000000000c2';
const SYNC = '00000000-0000-4000-8000-0000000000e1';
const P1 = '00000000-0000-4000-8000-0000000000b1';
const P2 = '00000000-0000-4000-8000-0000000000b2';
const NOW = new Date('2026-11-10T10:00:00Z');
const REFERENCE = `SoftdigitIMS:${INVOICE}`;
const TN = '33AAAPL1234C1ZV';
const TN_CUSTOMER = '33ABCDE1234F1Z5';
const KA_CUSTOMER = '29ABCDE1234F1Z5';

type Row = { entity: string; localId: string; externalId: string; detail: Record<string, unknown> };
type ZohoInvoice = { invoice_id: string; invoice_number: string; customer_id: string; status: string; total: number; balance: number; payment_made: number; reference_number: string };

/**
 * A fake Zoho Books organization (contacts, items, one invoice, kept as Zoho would) and a fake
 * database: the invoice, its whole sales order (intra-state 18% and 0%) unless told otherwise, and links.
 */
function setup(
  opts: {
    status?: string;
    paid?: number;
    taxes?: Record<string, string>;
    salesOrder?: 'intra' | 'inter' | null;
    customerGstin?: string | null;
    total?: number;
    tax?: number;
    contacts?: { contact_id: string; contact_name: string; place_of_contact?: string }[];
    placeOfContact?: string | null;
    zoho?: Partial<ZohoInvoice>;
    zohoTotal?: number;
    race?: boolean;
    links?: Row[];
    busy?: boolean;
    sync?: { connectionId: string; entity: string; options: unknown } | null;
    shops?: { taxId: string | null }[];
  } = {},
) {
  const rows: Row[] = [...(opts.links ?? [])];
  const requests: { method: string; path: string; query: Record<string, string>; body: Record<string, unknown> | null }[] = [];
  let zinv: ZohoInvoice | null = opts.zoho
    ? { invoice_id: '501', invoice_number: 'INV-0042', customer_id: '7', status: 'sent', total: 115.3, balance: 115.3, payment_made: 0, reference_number: REFERENCE, ...opts.zoho }
    : null;
  let nextItem = 30;
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
  const fetch = jest.fn(async (url: unknown, init?: unknown) => {
    const u = new URL(String(url));
    const { method, body } = init as { method: string; body?: string };
    const path = u.pathname.replace('/books/v3', '');
    const sent = body ? (JSON.parse(body) as Record<string, unknown>) : null;
    requests.push({ method, path, query: Object.fromEntries(u.searchParams), body: sent });
    if (opts.busy) return json(429, { code: 44, message: 'For security reasons your organization has been blocked as it have exceeded the maximum number of requests per minute.' });
    if (path === '/invoices' && method === 'GET') return json(200, { code: 0, invoices: zinv ? [zinv] : [] });
    if (path === '/invoices' && method === 'POST') {
      const total = opts.zohoTotal ?? Number(opts.total ?? 115.3);
      const made = { invoice_id: '501', invoice_number: String(sent!.invoice_number), customer_id: String(sent!.customer_id), status: 'draft', total, balance: total, payment_made: 0, reference_number: String(sent!.reference_number) };
      zinv = made;
      // Another run's request made it first: this one is refused, as Zoho refuses a number twice.
      if (opts.race) return json(400, { code: 1001, message: 'Invoice "INV-0042" already exists.' });
      return json(201, { code: 0, invoice: made });
    }
    if (path === '/invoices/501' && method === 'GET') return json(200, { code: 0, invoice: zinv });
    if (path === '/invoices/501/status/sent') return (zinv!.status = 'sent'), json(200, { code: 0, message: 'Invoice status has been changed to Sent.' });
    if (path === '/invoices/501/status/void') return (zinv!.status = 'void'), json(200, { code: 0, message: 'Invoice status has been changed to Void.' });
    if (path === '/customerpayments') {
      const amount = Number(sent!.amount);
      zinv!.payment_made = Math.round((zinv!.payment_made + amount) * 100) / 100;
      zinv!.balance = Math.round((zinv!.balance - amount) * 100) / 100;
      zinv!.status = zinv!.balance <= 0 ? 'paid' : 'partially_paid';
      return json(201, { code: 0, payment: { payment_id: '900' } });
    }
    if (path === '/contacts' && method === 'GET') return json(200, { code: 0, contacts: opts.contacts ?? [] });
    if (path === '/contacts' && method === 'POST') {
      return json(201, { code: 0, contact: { contact_id: '7', ...(opts.placeOfContact === null ? {} : { place_of_contact: opts.placeOfContact ?? 'TN' }) } });
    }
    if (path === '/items' && method === 'GET') return json(200, { code: 0, items: [] });
    if (path === '/items' && method === 'POST') return json(201, { code: 0, item: { item_id: String((nextItem += 1)) } });
    return json(404, { code: 5, message: 'Invalid URL Passed' });
  });

  const line = (productId: string, code: string, description: string, qty: number, uom: string, price: number, discount: number, rate: number, hsn: string) => ({
    productId,
    quantity: new Prisma.Decimal(qty),
    uom,
    unitPrice: new Prisma.Decimal(price),
    discountAmount: new Prisma.Decimal(discount),
    cgstRate: new Prisma.Decimal(opts.salesOrder === 'inter' ? 0 : rate / 2),
    sgstRate: new Prisma.Decimal(opts.salesOrder === 'inter' ? 0 : rate / 2),
    igstRate: new Prisma.Decimal(opts.salesOrder === 'inter' ? rate : 0),
    product: { productCode: code, description, hsnCode: hsn, sellingPrice: new Prisma.Decimal(price) },
  });
  const salesOrder = opts.salesOrder === undefined ? 'intra' : opts.salesOrder;
  const prisma = {
    invoiceHeader: {
      findFirst: jest.fn(async () => ({
        id: INVOICE,
        shopId: SHOP,
        invoiceNumber: 'INV-0042',
        invoiceDate: new Date('2026-11-09T00:00:00Z'),
        dueDate: null,
        status: opts.status ?? 'ISSUED',
        totalValue: new Prisma.Decimal(opts.total ?? 115.3),
        taxAmount: new Prisma.Decimal(opts.tax ?? 15.3),
        paidValue: new Prisma.Decimal(opts.paid ?? 0),
        shop: { taxId: TN },
        customer: {
          id: CUSTOMER,
          customerCode: 'C1',
          customerName: 'Asha Rao',
          taxId: opts.customerGstin === undefined ? TN_CUSTOMER : opts.customerGstin,
          street: '1 Main St',
          city: 'Chennai',
          state: 'Tamil Nadu',
          postalCode: null,
          country: 'India',
        },
        salesOrder: salesOrder
          ? {
              totalValue: new Prisma.Decimal(115.3),
              gstSupplyType: salesOrder === 'inter' ? 'INTER_STATE' : 'INTRA_STATE',
              items: [line(P1, 'ELEC-0001', 'LED Bulb', 2, 'PCS', 45, 5, 18, '8539'), line(P2, 'RICE-1', 'Rice', 1.5, 'KG', 10, 0, 0, '1006')],
            }
          : null,
      })),
    },
    integrationLink: {
      findUnique: jest.fn(async ({ where }: { where: { connectionId_entity_localId: { entity: string; localId: string } } }) => {
        const { entity, localId } = where.connectionId_entity_localId;
        return rows.find((r) => r.entity === entity && r.localId === localId) ?? null;
      }),
      upsert: jest.fn(async ({ create }: { create: Row }) => {
        rows.push({ entity: create.entity, localId: create.localId, externalId: create.externalId, detail: create.detail });
        return create;
      }),
    },
    integrationSync: { findFirst: jest.fn(async () => opts.sync ?? null) },
    shop: { findMany: jest.fn(async () => opts.shops ?? [{ taxId: TN }]) },
  };
  const access: ZohoAccess = { apiRoot: 'https://www.zohoapis.in/books/v3', organizationId: '600', token: async () => '1000.t' };
  const action = new ZohoInvoiceSyncAction(
    {
      prisma: prisma as unknown as PrismaService,
      connections: async () => ({ id: CONNECTION, kind: 'ZOHO_BOOKS', baseUrl: access.apiRoot, headers: {}, zohoBooks: access }),
      policy: policyFor('www.zohoapis.in'),
      http: () => ({ resolve: async () => [{ address: '136.143.190.10', family: 4 }], fetch: fetch as never }),
    },
    () => NOW,
  );
  const run = (ctx: { syncId?: string } = {}) => runConnector(action, { connection: 'books', taxes: opts.taxes ?? { 'intra:18': '9001' } }, { companyId: COMPANY, invoiceId: INVOICE, ...ctx });
  const calls = () => requests.map((r) => `${r.method} ${r.path}`);
  const made = () => requests.find((r) => r.method === 'POST' && r.path === '/invoices')!;
  const link = (entity: string, localId: string) => rows.find((r) => r.entity === entity && r.localId === localId) ?? null;
  return { run, requests, calls, made, rows, link, zoho: () => zinv };
}

const linked = (detail: Record<string, unknown> = { number: 'INV-0042', customerId: '7' }): Row => ({ entity: 'invoice', localId: INVOICE, externalId: '501', detail });

describe('ZohoInvoiceSyncAction', () => {
  it("makes an issued invoice once, under its number: its customer's contact with the GSTIN, an item per product, each line's tax from the map", async () => {
    const t = setup();
    expect(await t.run()).toEqual({ performed: true, detail: 'zoho: created INV-0042, marked it sent' });
    expect(t.calls()).toEqual([
      'GET /invoices',
      'GET /contacts',
      'POST /contacts',
      'GET /items',
      'POST /items',
      'GET /items',
      'POST /items',
      'POST /invoices',
      'POST /invoices/501/status/sent',
    ]);
    expect(t.requests[0].query).toMatchObject({ invoice_number: 'INV-0042' });
    expect(t.requests[2].body).toEqual({
      contact_name: 'Asha Rao (C1)',
      contact_type: 'customer',
      gst_treatment: 'business_gst',
      gst_no: TN_CUSTOMER,
      place_of_contact: 'TN',
      billing_address: { address: '1 Main St', city: 'Chennai', state: 'Tamil Nadu', country: 'India' },
    });
    expect(t.requests[4].body).toEqual({ name: 'ELEC-0001 LED Bulb', rate: 45, product_type: 'goods', sku: 'ELEC-0001', hsn_or_sac: '8539' });
    expect(t.made().query).toMatchObject({ ignore_auto_number_generation: 'true', send: 'false' });
    expect(t.made().body).toEqual({
      customer_id: '7',
      invoice_number: 'INV-0042',
      reference_number: REFERENCE,
      date: '2026-11-09',
      place_of_supply: 'TN',
      is_inclusive_tax: false,
      line_items: [
        // Before tax, its discount on the line; a 0% line the map has no tax for goes without one.
        { item_id: '31', rate: 45, quantity: 2, discount_amount: 5, tax_id: '9001', hsn_or_sac: '8539', unit: 'PCS' },
        { item_id: '32', rate: 10, quantity: 1.5, hsn_or_sac: '1006', unit: 'KG' },
      ],
    });
    expect(t.link('invoice', INVOICE)).toMatchObject({ externalId: '501', detail: { number: 'INV-0042', customerId: '7' } });
    expect(t.link('customer', CUSTOMER)).toMatchObject({ externalId: '7', detail: { placeOfContact: 'TN' } });
    expect([t.link('product', P1)?.externalId, t.link('product', P2)?.externalId]).toEqual(['31', '32']);

    // Run again: it is in Zoho Books, sent; nothing more is made.
    const before = t.requests.length;
    expect((await t.run()).detail).toBe('zoho: INV-0042 is in Zoho Books');
    expect(t.calls().slice(before)).toEqual(['GET /invoices/501']);
  });

  it('stops at a rate the tax map lacks, having made nothing in Zoho, and never sends a guessed tax', async () => {
    const t = setup({ taxes: { 'inter:18': '9002' } });
    expect(await t.run()).toEqual({ performed: false, detail: "zoho: INV-0042: no Zoho Books tax is mapped for intra-state 18%: add it to the sync's tax map", retryable: false });
    expect(t.calls()).toEqual(['GET /invoices']);
    expect(t.rows).toEqual([]);
  });

  it("uses the sync's tax map as it is when it runs, so a run retried after a missing rate is added goes", async () => {
    const fixed = setup({ taxes: {}, sync: { connectionId: CONNECTION, entity: 'invoice', options: { taxes: { 'intra:18': '9001' } } } });
    expect((await fixed.run({ syncId: SYNC })).detail).toBe('zoho: created INV-0042, marked it sent');
    expect(fixed.made().body).toMatchObject({ line_items: [expect.objectContaining({ tax_id: '9001' }), expect.anything()] });
    // A sync moved to another connection since: its map names another organization's taxes, so the queued one stands.
    const moved = setup({ taxes: {}, sync: { connectionId: '00000000-0000-4000-8000-0000000000ab', entity: 'invoice', options: { taxes: { 'intra:18': '7777' } } } });
    expect((await moved.run({ syncId: SYNC })).performed).toBe(false);
    expect(moved.calls()).toEqual(['GET /invoices']);
  });

  it("sends only the shops the sync names, and nothing new while the company's shops are under more than one GSTIN", async () => {
    const taxes = { 'intra:18': '9001' };
    const other = setup({ sync: { connectionId: CONNECTION, entity: 'invoice', options: { taxes, shopIds: [OTHER_SHOP] } } });
    expect(await other.run({ syncId: SYNC })).toEqual({ performed: true, detail: 'zoho: INV-0042 is of a shop this sync does not send; not sent' });
    expect(other.calls()).toEqual(['GET /invoices']);

    // A sync naming no shops, for a company with shops in Tamil Nadu and Karnataka: one organization would mix two GSTINs.
    const twoStates = [{ taxId: TN }, { taxId: ' 29abcde1234f1z5 ' }, { taxId: null }];
    const mixed = setup({ shops: twoStates });
    expect(await mixed.run()).toEqual({
      performed: false,
      retryable: false,
      detail: "zoho: INV-0042: this company's shops are under more than one GSTIN (29ABCDE1234F1Z5, 33AAAPL1234C1ZV): name the shops of one in the sync, as a Zoho Books organization keeps one GSTIN's books",
    });
    expect(mixed.calls()).toEqual(['GET /invoices']);

    // Naming its shop, it goes; and an invoice already in Zoho is followed whatever the shops.
    const named = setup({ shops: twoStates, sync: { connectionId: CONNECTION, entity: 'invoice', options: { taxes, shopIds: [SHOP] } } });
    expect((await named.run({ syncId: SYNC })).detail).toBe('zoho: created INV-0042, marked it sent');
    const followed = setup({ shops: twoStates, status: 'PARTIALLY_PAID', paid: 50, links: [linked()], zoho: {} });
    expect((await followed.run()).detail).toBe('zoho: INV-0042 is in Zoho Books, recorded 50.00 paid');
  });

  it("sends an inter-state invoice under the inter-state taxes to the customer's state, and an intra-state one to the shop's", async () => {
    const t = setup({ salesOrder: 'inter', customerGstin: KA_CUSTOMER, placeOfContact: null, taxes: { 'inter:18': '9002', 'inter:0': '9100' } });
    expect((await t.run()).performed).toBe(true);
    expect(t.requests.find((r) => r.method === 'POST' && r.path === '/contacts')!.body).toMatchObject({ gst_no: KA_CUSTOMER, place_of_contact: 'KA' });
    expect(t.made().body).toMatchObject({
      place_of_supply: 'KA',
      line_items: [expect.objectContaining({ tax_id: '9002' }), expect.objectContaining({ item_id: '32', tax_id: '9100' })],
    });

    // Sold over the counter to a Karnataka business, intra-state as the sales order says: the shop's state, whatever the contact's.
    const counter = setup({ customerGstin: KA_CUSTOMER, contacts: [{ contact_id: '9', contact_name: 'Asha Rao (C1)', place_of_contact: 'KA' }] });
    expect((await counter.run()).performed).toBe(true);
    expect(counter.made().body).toMatchObject({ customer_id: '9', place_of_supply: 'TN', line_items: [expect.objectContaining({ tax_id: '9001' }), expect.anything()] });

    // Inter-state to a customer with no GSTIN: the place Zoho keeps for the contact.
    const shipped = setup({ salesOrder: 'inter', customerGstin: null, contacts: [{ contact_id: '9', contact_name: 'Asha Rao (C1)', place_of_contact: 'MH' }], taxes: { 'inter:18': '9002' } });
    expect((await shipped.run()).performed).toBe(true);
    expect(shipped.made().body).toMatchObject({ place_of_supply: 'MH' });
  });

  it('sends an invoice that is not all of a sales order as one line of the SoftdigitIMS item, at the rate its tax makes', async () => {
    const t = setup({
      salesOrder: null,
      total: 118,
      tax: 18,
      customerGstin: KA_CUSTOMER,
      contacts: [{ contact_id: '8', contact_name: 'Asha Rao (C1) Jr' }, { contact_id: '9', contact_name: 'Asha Rao (C1)', place_of_contact: 'KA' }],
      taxes: { 'inter:18': '9002' },
    });
    expect((await t.run()).detail).toBe('zoho: created INV-0042, marked it sent');
    // The contact Zoho has by that name, and its place.
    expect(t.calls()).not.toContain('POST /contacts');
    expect(t.requests.find((r) => r.method === 'POST' && r.path === '/items')!.body).toEqual({ name: GENERIC_ITEM, rate: 0, product_type: 'service' });
    expect(t.made().body).toMatchObject({ customer_id: '9', place_of_supply: 'KA', line_items: [{ item_id: '31', name: 'Invoice INV-0042', rate: 100, quantity: 1, tax_id: '9002' }] });
    expect(t.link('zoho-invoice-item', CONNECTION)).toMatchObject({ externalId: '31' });
    // A consumer without a GSTIN is an intra-state supply.
    const consumer = setup({ salesOrder: null, total: 118, tax: 18, customerGstin: null, taxes: { 'intra:18': '9001' } });
    expect((await consumer.run()).performed).toBe(true);
    expect(consumer.requests.find((r) => r.method === 'POST' && r.path === '/contacts')!.body).toMatchObject({ gst_treatment: 'consumer' });
    expect(consumer.made().body).toMatchObject({ line_items: [expect.objectContaining({ tax_id: '9001' })] });
  });

  it('takes an invoice made for it earlier, and refuses its number when another invoice has it', async () => {
    const earlier = setup({ zoho: { status: 'draft' } });
    expect((await earlier.run()).detail).toBe('zoho: found INV-0042, made for it earlier, marked it sent');
    expect(earlier.calls()).toEqual(['GET /invoices', 'POST /invoices/501/status/sent']);
    expect(earlier.link('invoice', INVOICE)).toMatchObject({ externalId: '501', detail: { number: 'INV-0042', customerId: '7' } });

    const taken = setup({ zoho: { reference_number: 'imported from Tally' } });
    expect(await taken.run()).toEqual({ performed: false, detail: 'zoho: invoice number INV-0042 is taken in Zoho Books by another invoice', retryable: false });
    expect(taken.calls()).toEqual(['GET /invoices']);

    // Zoho refused the number because another run of ours made it a moment ago: that one is taken.
    const race = setup({ race: true });
    expect((await race.run()).detail).toBe('zoho: created INV-0042, marked it sent');
    expect(race.calls().slice(-3)).toEqual(['POST /invoices', 'GET /invoices', 'POST /invoices/501/status/sent']);
    expect(race.link('invoice', INVOICE)).toMatchObject({ externalId: '501' });
  });

  it("records what is paid that Zoho does not have yet, from Zoho's own figure, so a retry never records it twice", async () => {
    const t = setup({ status: 'PARTIALLY_PAID', paid: 50, links: [linked()], zoho: {} });
    expect((await t.run()).detail).toBe('zoho: INV-0042 is in Zoho Books, recorded 50.00 paid');
    expect(t.requests.at(-1)).toMatchObject({
      method: 'POST',
      path: '/customerpayments',
      body: { customer_id: '7', payment_mode: 'others', amount: 50, date: '2026-11-10', reference_number: REFERENCE, invoices: [{ invoice_id: '501', amount_applied: 50 }] },
    });
    // Again: Zoho has the 50 now.
    expect((await t.run()).detail).toBe('zoho: INV-0042 is in Zoho Books');
    expect(t.calls().filter((c) => c === 'POST /customerpayments')).toHaveLength(1);

    // Paid in full: the rest, never more than Zoho's balance.
    const paid = setup({ status: 'PAID', paid: 120, links: [linked()], zoho: { payment_made: 50, balance: 65.3, status: 'partially_paid' } });
    expect((await paid.run()).detail).toBe('zoho: INV-0042 is in Zoho Books, recorded 65.30 paid');
    expect(paid.zoho()).toMatchObject({ status: 'paid', balance: 0 });
  });

  it('voids the Zoho invoice of a voided invoice once, and sends no draft or invoice voided before it went', async () => {
    const t = setup({ status: 'VOID', links: [linked()], zoho: {} });
    expect((await t.run()).detail).toBe('zoho: INV-0042 is in Zoho Books, voided it');
    expect((await t.run()).detail).toBe('zoho: INV-0042 is in Zoho Books');
    expect(t.calls().filter((c) => c.endsWith('/status/void'))).toHaveLength(1);

    expect((await setup({ status: 'DRAFT' }).run()).detail).toBe('zoho: INV-0042 is a draft; not sent');
    const voided = setup({ status: 'VOID' });
    expect((await voided.run()).detail).toBe('zoho: INV-0042 is void; not sent');
    expect(voided.requests).toEqual([]);
  });

  it("says when Zoho's total differs from the invoice's, and retries when Zoho is busy", async () => {
    const differs = setup({ zohoTotal: 115.35 });
    expect((await differs.run()).detail).toBe("zoho: created INV-0042, Zoho's total 115.35 differs from the invoice's 115.30, marked it sent");
    const busy = setup({ busy: true });
    expect(await busy.run()).toMatchObject({ performed: false, retryable: true, detail: expect.stringMatching(/^zoho: 44: /) });
  });

  it('refuses a connection that is not Zoho Books', async () => {
    const t = setup();
    const other = new ZohoInvoiceSyncAction({
      prisma: {} as PrismaService,
      connections: async () => ({ id: CONNECTION, kind: 'SHOPIFY', baseUrl: 'https://acme.myshopify.com', headers: {} }),
    });
    expect(await runConnector(other, { connection: 'shop', taxes: {} }, { companyId: COMPANY, invoiceId: INVOICE })).toEqual({
      performed: false,
      detail: 'zoho: shop is a SHOPIFY connection, not a Zoho Books one',
      retryable: false,
    });
    expect(t.requests).toEqual([]);
  });
});
