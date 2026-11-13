import { randomBytes } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import { IntegrationSyncDispatcher } from '../src/common/workflow-engine/connectors/integration-sync.dispatcher';
import { FeatureFlagsService } from '../src/common/workflow-engine/ops/feature-flags.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { ConnectionsService } from '../src/modules/integrations/connections.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, todayDateString, unwrap } from './helpers/e2e-http';
import { settleRelay } from './helpers/relay';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

const ORG = '60012345';
const TN_SHOP = '33AAAPL1234C1ZV';
const KA_SHOP = '29AAAPL1234C1ZX';
const KA_CUSTOMER = '29ABCDE1234F1Z5';
const TAX_PERCENT: Record<string, number> = { '9001': 18, '9002': 18 };
type Execution = { id: string; status: string; actionType: string; detail: string };

/**
 * A fake Zoho Books organization in the India data centre: its Accounts server hands out access
 * tokens for the refresh token, and its API keeps contacts, items, invoices and payments as Zoho
 * does: one invoice per number, a total worked out from the lines and their taxes, a contact's place
 * as given, else the organization's state.
 */
function fakeZoho() {
  const contacts: Record<string, any>[] = [];
  const items: Record<string, any>[] = [];
  const invoices: Record<string, any>[] = [];
  const payments: Record<string, any>[] = [];
  const requests: string[] = [];
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
  const fetch = jest.fn(async (url: URL, init: { method: string; headers: Record<string, string>; body?: string }) => {
    const u = new URL(String(url));
    if (u.host === 'accounts.zoho.in') {
      const form = Object.fromEntries(new URLSearchParams(init.body ?? ''));
      const ok = form.grant_type === 'refresh_token' && form.refresh_token === '1000.refresh.e2e' && form.client_secret === 'zoho_client_s3cr3t';
      return json(200, ok ? { access_token: '1000.access.e2e', api_domain: 'https://www.zohoapis.in', token_type: 'Bearer', expires_in: 3600 } : { error: 'invalid_code' });
    }
    if (init.headers.Authorization !== 'Zoho-oauthtoken 1000.access.e2e') return json(401, { code: 57, message: 'You are not authorized to perform this operation' });
    if (u.searchParams.get('organization_id') !== ORG) return json(400, { code: 6041, message: 'This user is not associated with the CompanyID/CompanyName:.' });
    const path = u.pathname.replace('/books/v3', '');
    requests.push(`${init.method} ${path}`);
    const body = init.body ? (JSON.parse(init.body) as Record<string, any>) : {};
    if (path === '/settings/taxes') {
      return json(200, {
        code: 0,
        taxes: [
          { tax_id: '9001', tax_name: 'GST18', tax_percentage: 18, tax_type: 'tax_group' },
          { tax_id: '9002', tax_name: 'IGST18', tax_percentage: 18, tax_type: 'tax', tax_specific_type: 'igst' },
        ],
        page_context: { page: 1, per_page: 200, has_more_page: false },
      });
    }
    if (path === '/contacts' && init.method === 'GET') return json(200, { code: 0, contacts: contacts.filter((c) => c.contact_name === u.searchParams.get('contact_name')) });
    if (path === '/contacts' && init.method === 'POST') {
      // A contact's place is what it is given, else the organization's own state, as Zoho decides.
      const contact = { contact_id: `46000000000${contacts.length + 1}`, place_of_contact: 'TN', ...body };
      contacts.push(contact);
      return json(201, { code: 0, message: 'The contact has been added.', contact });
    }
    if (path === '/items' && init.method === 'GET') return json(200, { code: 0, items: items.filter((i) => i.name === u.searchParams.get('name')) });
    if (path === '/items' && init.method === 'POST') {
      const item = { item_id: `46000000100${items.length + 1}`, ...body };
      items.push(item);
      return json(201, { code: 0, message: 'The item has been added.', item });
    }
    if (path === '/invoices' && init.method === 'GET') return json(200, { code: 0, invoices: invoices.filter((i) => i.invoice_number === u.searchParams.get('invoice_number')) });
    if (path === '/invoices' && init.method === 'POST') {
      if (u.searchParams.get('ignore_auto_number_generation') !== 'true') return json(400, { code: 4097, message: 'Invoice number is auto-generated' });
      if (invoices.some((i) => i.invoice_number === body.invoice_number)) return json(400, { code: 1001, message: `Invoice "${body.invoice_number}" already exists.` });
      const total = (body.line_items as Record<string, any>[]).reduce((sum, l) => sum + (l.rate * l.quantity - (l.discount_amount ?? 0)) * (1 + (TAX_PERCENT[l.tax_id] ?? 0) / 100), 0);
      const invoice = { invoice_id: `46000000200${invoices.length + 1}`, status: 'draft', total: Math.round(total * 100) / 100, balance: Math.round(total * 100) / 100, payment_made: 0, ...body, sent: u.searchParams.get('send') };
      invoices.push(invoice);
      return json(201, { code: 0, message: 'The invoice has been created.', invoice });
    }
    const one = /^\/invoices\/(\d+)(\/status\/(sent|void))?$/.exec(path);
    const invoice = one ? invoices.find((i) => i.invoice_id === one[1]) : undefined;
    if (one && !invoice) return json(404, { code: 1002, message: 'Invoice does not exist.' });
    if (invoice && one![3]) return (invoice.status = one![3]), json(200, { code: 0, message: `Invoice status has been changed to ${one![3]}.` });
    if (invoice && init.method === 'GET') return json(200, { code: 0, invoice });
    if (path === '/customerpayments' && init.method === 'POST') {
      for (const applied of body.invoices as { invoice_id: string; amount_applied: number }[]) {
        const target = invoices.find((i) => i.invoice_id === applied.invoice_id)!;
        target.payment_made = Math.round((target.payment_made + applied.amount_applied) * 100) / 100;
        target.balance = Math.round((target.total - target.payment_made) * 100) / 100;
        target.status = target.balance <= 0 ? 'paid' : 'partially_paid';
      }
      payments.push(body);
      return json(201, { code: 0, message: 'The payment has been recorded.', payment: { payment_id: `46000000300${payments.length}` } });
    }
    return json(404, { code: 5, message: 'Invalid URL Passed' });
  });
  return { fetch, contacts, items, invoices, payments, requests };
}

/**
 * Invoices out to Zoho Books (#195): an issued invoice of a GST-taxed sales order goes once, under
 * its own number, with its customer's GSTIN and each line's tax as the sync's tax map names it; a
 * rate the map lacks fails it until the map has one; its payments follow as they are made.
 */
describe('Zoho Books invoices out (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const saved = { hosts: process.env.WEBHOOK_EGRESS_ALLOWED_HOSTS, keys: process.env.SECRET_VAULT_KEYS };
  jest.setTimeout(120_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.SECRET_VAULT_KEYS = `z3:${randomBytes(32).toString('base64')}`;
    process.env.WEBHOOK_EGRESS_ALLOWED_HOSTS = 'accounts.zoho.in,www.zohoapis.in';
    app = await createE2eApp();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    if (!E2E_DB_ENABLED) return;
    for (const [key, value] of [['WEBHOOK_EGRESS_ALLOWED_HOSTS', saved.hosts], ['SECRET_VAULT_KEYS', saved.keys]] as const) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await app.close();
  });

  const dispatch = () => app.get(IntegrationSyncDispatcher).dispatchDue(new Date(Date.now() + 24 * 3600_000));

  /** A company with connectors on, its Zoho Books connection "books", and its Tamil Nadu shop's GSTIN. */
  async function connected() {
    const t = await seedWorkflowMasterData(app);
    await TenantContext.run({ companyId: t.companyId, inRLSTx: false, systemAccess: false }, () => app.get(FeatureFlagsService).setEnabled(t.companyId, 'connectors', true));
    const api = authed(app, t.token);
    await api.put('/api/v1/integrations/secrets/ZOHO_SECRET').send({ value: 'zoho_client_s3cr3t' }).expect(200);
    await api.put('/api/v1/integrations/secrets/ZOHO_REFRESH').send({ value: '1000.refresh.e2e' }).expect(200);
    await api
      .put('/api/v1/integrations/connections/books')
      .send({
        kind: 'ZOHO_BOOKS',
        baseUrl: 'https://www.zohoapis.in/books/v3',
        auth: { type: 'zoho_oauth', organizationId: ORG, clientId: '1000.CLIENTE2E', clientSecret: '{{secret:ZOHO_SECRET}}', refreshToken: '{{secret:ZOHO_REFRESH}}' },
      })
      .expect(200);
    await TenantContext.runWithSystemAccess(() => prisma.shop.update({ where: { id: t.shopId }, data: { taxId: TN_SHOP } }));
    return { t, api };
  }

  it("sends a taxed invoice once with its customer's GSTIN and the mapped taxes, waits for a missing rate, and records its payments", async () => {
    if (!E2E_DB_ENABLED) return;
    const { t, api } = await connected();
    // A Tamil Nadu shop selling to a Karnataka business: an inter-state supply.
    await api.patch(`/api/v1/customers/${t.customerId}`).send({ taxId: KA_CUSTOMER }).expect(200);

    const zoho = fakeZoho();
    const svc = app.get(ConnectionsService);
    svc.deps = { resolve: async () => [{ address: '136.143.190.10', family: 4 }], fetch: zoho.fetch as never };
    try {
      // The organization's taxes, to map each rate to.
      const taxes = unwrap<{ taxId: string; name: string; percentage: number }[]>((await api.get('/api/v1/integrations/connections/books/zoho-taxes').expect(200)).body);
      expect(taxes.map((x) => `${x.taxId} ${x.name} ${x.percentage}`)).toEqual(['9001 GST18 18', '9002 IGST18 18']);

      // An order of 2 at 50 under 18% IGST, confirmed and invoiced: 118 with 18 of tax.
      const so = unwrap<{ id: string; gstSupplyType: string; totalValue: string }>(
        (await api.post('/api/v1/sales-orders').send({ shopId: t.shopId, customerId: t.customerId, currency: 'INR', items: [{ productId: t.productId, quantity: 2, uom: 'PCS', unitPrice: 50, igstRate: 18 }] }).expect(201)).body,
      );
      expect(so).toMatchObject({ gstSupplyType: 'INTER_STATE' });
      await api.post(`/api/v1/sales-orders/${so.id}/confirm`).expect(201);
      const invoice = unwrap<{ id: string; invoiceNumber: string }>(
        (await api.post('/api/v1/invoices').send({ shopId: t.shopId, customerId: t.customerId, salesOrderId: so.id, totalValue: 118, dueDate: '2026-12-01' }).expect(201)).body,
      );

      // A tax map with the intra-state rate only: the invoice fails, and nothing is made in Zoho.
      await api.put('/api/v1/integrations/syncs/books-invoices').send({ connection: 'books', entity: 'invoice', intervalMinutes: 15, startFrom: 'all', options: { taxes: { 'intra:18': '9001' } } }).expect(200);
      await dispatch();
      await settleRelay(app, t.companyId);
      const runs = async () => unwrap<{ items: Execution[] }>((await api.get('/api/v1/integrations/executions?workflowKey=sync:books-invoices&take=100').expect(200)).body).items;
      const [failed] = await runs();
      expect(failed).toMatchObject({ status: 'FAILED', actionType: 'zoho.invoice.sync', detail: `zoho: ${invoice.invoiceNumber}: no Zoho Books tax is mapped for inter-state 18%: add it to the sync's tax map` });
      expect(zoho.requests.filter((r) => r.startsWith('POST'))).toEqual([]);

      // The rate is added, and the failed run is run again: it reads the map as it is now.
      await api.patch('/api/v1/integrations/syncs/books-invoices').send({ options: { taxes: { 'intra:18': '9001', 'inter:18': '9002' } } }).expect(200);
      await api.post(`/api/v1/integrations/executions/${failed.id}/retry`).expect(200);
      await settleRelay(app, t.companyId);
      expect((await runs()).find((r) => r.id === failed.id)).toMatchObject({ status: 'SUCCEEDED', detail: `zoho: created ${invoice.invoiceNumber}, marked it sent` });

      // One contact with the GSTIN and no email to write to; one item; one invoice under the number, sent to no one.
      expect(zoho.contacts).toEqual([expect.objectContaining({ contact_type: 'customer', gst_treatment: 'business_gst', gst_no: KA_CUSTOMER, place_of_contact: 'KA' })]);
      expect(zoho.contacts[0]).not.toHaveProperty('email');
      expect(zoho.items).toEqual([expect.objectContaining({ rate: 19.99, product_type: 'goods' })]);
      expect(zoho.invoices).toHaveLength(1);
      expect(zoho.invoices[0]).toMatchObject({
        invoice_number: invoice.invoiceNumber,
        reference_number: `SoftdigitIMS:${invoice.id}`,
        customer_id: zoho.contacts[0].contact_id,
        place_of_supply: 'KA',
        is_inclusive_tax: false,
        due_date: '2026-12-01',
        sent: 'false',
        status: 'sent',
        total: 118,
        line_items: [{ item_id: zoho.items[0].item_id, rate: 50, quantity: 2, tax_id: '9002', unit: 'PCS' }],
      });

      // Paid in two parts: each goes to Zoho once, against the invoice.
      const pay = async (amount: number) => {
        await api.post('/api/v1/payments').send({ invoiceId: invoice.id, amount, receiptDate: todayDateString(), method: 'CASH' }).expect(201);
        await api.post('/api/v1/integrations/syncs/books-invoices/run').expect(200);
        await dispatch();
        await settleRelay(app, t.companyId);
      };
      await pay(50);
      await pay(68);
      expect(zoho.payments.map((p) => [p.amount, p.customer_id, p.payment_mode, p.invoices])).toEqual([
        [50, zoho.contacts[0].contact_id, 'others', [{ invoice_id: zoho.invoices[0].invoice_id, amount_applied: 50 }]],
        [68, zoho.contacts[0].contact_id, 'others', [{ invoice_id: zoho.invoices[0].invoice_id, amount_applied: 68 }]],
      ]);
      expect(zoho.invoices[0]).toMatchObject({ status: 'paid', balance: 0 });
      // Sent again from the start: it is level, so nothing more is made or recorded.
      await api.post('/api/v1/integrations/syncs/books-invoices/reset').send({ from: 'all' }).expect(200);
      await api.post('/api/v1/integrations/syncs/books-invoices/run').expect(200);
      await dispatch();
      await settleRelay(app, t.companyId);
      expect(zoho.requests.filter((r) => r === 'POST /invoices' || r === 'POST /customerpayments')).toHaveLength(3);
      const details = (await runs()).map((r) => r.detail);
      expect(details).toContain(`zoho: ${invoice.invoiceNumber} is in Zoho Books, recorded 68.00 paid`);
      expect(details[0]).toBe(`zoho: ${invoice.invoiceNumber} is in Zoho Books`);

      // Nothing returned or recorded holds the client secret, the refresh token or an access token.
      const listed = unwrap<unknown[]>((await api.get('/api/v1/integrations/connections').expect(200)).body);
      expect(JSON.stringify([listed, await runs()])).not.toMatch(/zoho_client_s3cr3t|1000\.refresh\.e2e|1000\.access\./);
    } finally {
      svc.deps = {};
    }
  });
  it("sends only the shops' invoices it names, and never one organization two GSTINs' invoices", async () => {
    if (!E2E_DB_ENABLED) return;
    const { t, api } = await connected();
    const taxes = { 'intra:18': '9001', 'inter:18': '9002' };
    // While every shop is under the Tamil Nadu GSTIN, a sync for every shop is fine.
    await api.put('/api/v1/integrations/syncs/books-all').send({ connection: 'books', entity: 'invoice', intervalMinutes: 15, startFrom: 'all', options: { taxes } }).expect(200);

    // A second shop opens in Karnataka: another GST registration, with its own customer.
    const tag = randomBytes(4).toString('hex').toUpperCase();
    const ka = await TenantContext.runWithSystemAccess(() =>
      prisma.shop.create({
        data: { companyId: t.companyId, shopNumber: `KA-${tag}`, shopName: `Bengaluru ${tag}`, address: '1 MG Road', contactPerson: 'n/a', mobile: '0000000000', email: `ka-${tag.toLowerCase()}@e2e.local`, isActive: true, taxId: KA_SHOP },
      }),
    );
    const kaCustomer = unwrap<{ id: string }>((await api.post('/api/v1/customers').send({ customerCode: `KAC-${tag}`, customerName: `Karnataka buyer ${tag}`, shopId: ka.id }).expect(201)).body);

    // The sync can still be switched off and on; its definition cannot be saved again without naming one GSTIN's shops.
    await api.patch('/api/v1/integrations/syncs/books-all').send({ enabled: false }).expect(200);
    await api.patch('/api/v1/integrations/syncs/books-all').send({ enabled: true }).expect(200);
    const mixed = `This company's shops are under more than one GSTIN (${KA_SHOP}, ${TN_SHOP}): name the shops of one in options.shopIds, as a Zoho Books organization keeps one GSTIN's books`;
    expect((await api.patch('/api/v1/integrations/syncs/books-all').send({ options: { taxes } })).body.error).toMatchObject({ code: 'BAD_SYNC', message: mixed });
    const another = (options: Record<string, unknown>) => api.put('/api/v1/integrations/syncs/books-other').send({ connection: 'books', entity: 'invoice', intervalMinutes: 15, options });
    expect((await another({ taxes })).body.error.message).toBe(mixed);
    expect((await another({ taxes, shopIds: [t.shopId, ka.id] })).body.error.message).toMatch(/^options.shopIds names shops under more than one GSTIN/);
    expect((await another({ taxes, shopIds: ['00000000-0000-4000-8000-000000000000'] })).body.error.message).toMatch(/not one of this company's shops$/);

    // An invoice in each shop. The sync names no shops: nothing new goes, and each run says why.
    const tn = unwrap<{ invoiceNumber: string }>((await api.post('/api/v1/invoices').send({ shopId: t.shopId, customerId: t.customerId, totalValue: 100, invoiceNumber: `TN-${tag}` }).expect(201)).body);
    const kaInvoice = unwrap<{ invoiceNumber: string }>((await api.post('/api/v1/invoices').send({ shopId: ka.id, customerId: kaCustomer.id, totalValue: 100, invoiceNumber: `KA-${tag}` }).expect(201)).body);
    const zoho = fakeZoho();
    const svc = app.get(ConnectionsService);
    svc.deps = { resolve: async () => [{ address: '136.143.190.10', family: 4 }], fetch: zoho.fetch as never };
    try {
      await dispatch();
      await settleRelay(app, t.companyId);
      const runs = async () => unwrap<{ items: Execution[] }>((await api.get('/api/v1/integrations/executions?workflowKey=sync:books-all&take=10').expect(200)).body).items;
      const failed = await runs();
      expect(failed.map((r) => r.status)).toEqual(['FAILED', 'FAILED']);
      expect(failed.map((r) => r.detail).sort()).toEqual(
        [kaInvoice.invoiceNumber, tn.invoiceNumber].sort().map((n) => `zoho: ${n}: this company's shops are under more than one GSTIN (${KA_SHOP}, ${TN_SHOP}): name the shops of one in the sync, as a Zoho Books organization keeps one GSTIN's books`),
      );
      expect(zoho.requests.filter((r) => r.startsWith('POST'))).toEqual([]);

      // The sync names the Tamil Nadu shop, and both runs are retried: its invoice goes, the other is not sent.
      await api.patch('/api/v1/integrations/syncs/books-all').send({ options: { taxes, shopIds: [t.shopId] } }).expect(200);
      for (const run of failed) await api.post(`/api/v1/integrations/executions/${run.id}/retry`).expect(200);
      await settleRelay(app, t.companyId);
      expect((await runs()).map((r) => [r.status, r.detail]).sort()).toEqual([
        ['SUCCEEDED', `zoho: ${kaInvoice.invoiceNumber} is of a shop this sync does not send; not sent`],
        ['SUCCEEDED', `zoho: created ${tn.invoiceNumber}, marked it sent`],
      ]);
      expect(zoho.invoices.map((i) => [i.invoice_number, i.place_of_supply])).toEqual([[tn.invoiceNumber, 'TN']]);
    } finally {
      svc.deps = {};
    }
  });
});
