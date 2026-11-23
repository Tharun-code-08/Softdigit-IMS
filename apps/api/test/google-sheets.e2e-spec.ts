import { createVerify, generateKeyPairSync, randomBytes } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import { fakeGoogleSheets, SPREADSHEET_ID } from '../src/common/integrations/google-sheets/google-sheets-test-kit';
import type { SheetCell } from '../src/common/integrations/google-sheets/google-sheets-api';
import { IntegrationSyncDispatcher } from '../src/common/workflow-engine/connectors/integration-sync.dispatcher';
import { FeatureFlagsService } from '../src/common/workflow-engine/ops/feature-flags.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { ConnectionsService } from '../src/modules/integrations/connections.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, unwrap } from './helpers/e2e-http';
import { settleRelay } from './helpers/relay';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

const EMAIL = 'ims-sync@acme-books.iam.gserviceaccount.com';
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const KEY_FILE = JSON.stringify({ type: 'service_account', client_email: EMAIL, private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString() });
const SHEET_URL = `https://docs.google.com/spreadsheets/d/${SPREADSHEET_ID}/edit#gid=0`;
type Test = { ok: boolean; status: number | null; detail: string };

/** Google: its token endpoint (which checks the assertion's signature) and one spreadsheet. */
function fakeGoogle(initial: Record<string, SheetCell[][]> = {}) {
  const sheets = fakeGoogleSheets(initial);
  const hosts: string[] = [];
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
  const fetch = async (url: URL, init: { method: string; headers: Record<string, string>; body?: string }) => {
    const u = new URL(String(url));
    hosts.push(u.host);
    if (u.host === 'oauth2.googleapis.com') {
      const form = new URLSearchParams(init.body);
      const [header, claims, signature] = String(form.get('assertion')).split('.');
      const signed = createVerify('RSA-SHA256').update(`${header}.${claims}`).verify(publicKey, signature, 'base64url');
      if (form.get('grant_type') !== 'urn:ietf:params:oauth:grant-type:jwt-bearer' || !signed) return json(400, { error: 'invalid_grant' });
      return json(200, { access_token: 'ya29.e2e', token_type: 'Bearer', expires_in: 3599 });
    }
    if (init.headers.Authorization !== 'Bearer ya29.e2e') return json(401, { error: { code: 401, message: 'Request had invalid authentication credentials.' } });
    return (sheets.deps.fetch as unknown as typeof fetch)(url, init);
  };
  return { sheets, hosts, deps: { resolve: async () => [{ address: '142.250.183.10', family: 4 }], fetch: fetch as never } };
}

/**
 * Google Sheets (#195): a connection is a service account whose key is in the vault; its syncs keep tabs
 * of a spreadsheet shared with it (invoices out, one shop's stock out, products in), through the same
 * dispatcher, outbox and connector runner as every other sync.
 */
describe('Google Sheets (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const saved = { hosts: process.env.WEBHOOK_EGRESS_ALLOWED_HOSTS, keys: process.env.SECRET_VAULT_KEYS };
  jest.setTimeout(120_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.SECRET_VAULT_KEYS = `g1:${randomBytes(32).toString('base64')}`;
    process.env.WEBHOOK_EGRESS_ALLOWED_HOSTS = 'sheets.googleapis.com,oauth2.googleapis.com';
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
  const account = { type: 'google_service_account', clientEmail: EMAIL, privateKey: '{{secret:GOOGLE_KEY}}' };

  it('connects a service account with its key from the vault, tests it, and checks each sync names a spreadsheet and a free tab', async () => {
    if (!E2E_DB_ENABLED) return;
    const t = await seedWorkflowMasterData(app);
    const api = authed(app, t.token);
    await api.put('/api/v1/integrations/secrets/GOOGLE_KEY').send({ value: KEY_FILE }).expect(200);
    const put = (name: string, body: Record<string, unknown>) =>
      api.put(`/api/v1/integrations/connections/${name}`).send({ kind: 'GOOGLE_SHEETS', baseUrl: 'https://sheets.googleapis.com', auth: account, ...body });
    const code = async (name: string, body: Record<string, unknown>) => {
      const res = await put(name, body);
      expect(res.status).toBe(400);
      return (res.body.error?.code ?? res.body.error?.message) as string;
    };
    expect(await code('g1', { baseUrl: 'https://evil.example.com' })).toBe('BAD_CONNECTION');
    expect(await code('g2', { headers: { 'X-Extra': 'a' } })).toBe('BAD_CONNECTION');
    expect(await code('g3', { auth: null })).toBe('BAD_CONNECTION');
    expect(await code('g4', { auth: { ...account, privateKey: KEY_FILE } })).toBe('PLAINTEXT_CREDENTIAL');
    const onRest = await api.put('/api/v1/integrations/connections/g5').send({ baseUrl: 'https://sheets.googleapis.com', auth: account });
    expect(onRest.body.error.code).toBe('BAD_AUTH');
    expect(unwrap<Record<string, unknown>>((await put('books', {}).expect(200)).body)).toMatchObject({ kind: 'GOOGLE_SHEETS', auth: account, headers: {} });

    const google = fakeGoogle();
    const svc = app.get(ConnectionsService);
    svc.deps = google.deps;
    try {
      const tested = unwrap<Test>((await api.post('/api/v1/integrations/connections/books/test').expect(200)).body);
      expect(tested).toMatchObject({ ok: true, status: 200, detail: `Google Sheets: signed in as ${EMAIL}; share each spreadsheet with it as an editor` });
      expect(google.hosts).toEqual(['oauth2.googleapis.com']);
      const listed = unwrap<unknown[]>((await api.get('/api/v1/integrations/connections').expect(200)).body);
      expect(JSON.stringify(listed)).not.toContain('PRIVATE KEY');
    } finally {
      svc.deps = {};
    }

    const sync = (name: string, body: Record<string, unknown>) => api.put(`/api/v1/integrations/syncs/${name}`).send({ connection: 'books', intervalMinutes: 15, ...body });
    expect((await sync('s1', { entity: 'order' })).body.error).toMatchObject({ code: 'BAD_SYNC', message: 'entity must be one of invoice, stock, product for a GOOGLE_SHEETS connection' });
    expect((await sync('s2', { entity: 'invoice' })).body.error.code).toBe('BAD_SYNC');
    expect((await sync('s3', { entity: 'invoice', options: { spreadsheet: 'https://evil.example/spreadsheets/d/x' } })).body.error.code).toBe('BAD_SYNC');
    expect((await sync('s4', { entity: 'stock', options: { spreadsheet: SHEET_URL } })).body.error.code).toBe('BAD_SYNC');
    expect(unwrap<Record<string, unknown>>((await sync('sheet-invoices', { entity: 'invoice', options: { spreadsheet: SHEET_URL } }).expect(200)).body)).toMatchObject({
      entity: 'invoice',
      options: { spreadsheetId: SPREADSHEET_ID, sheet: 'Invoices' },
    });
    // Switched off in the app (a PATCH of `enabled` alone): the spreadsheet stays.
    const off = await api.patch('/api/v1/integrations/syncs/sheet-invoices').send({ enabled: false }).expect(200);
    expect(unwrap<{ options: unknown }>(off.body).options).toEqual({ spreadsheetId: SPREADSHEET_ID, sheet: 'Invoices' });
    const clash = await sync('s5', { entity: 'stock', options: { spreadsheet: SPREADSHEET_ID, sheet: 'invoices', shopId: t.shopId } });
    expect(clash.body.error).toMatchObject({ code: 'BAD_SYNC', message: 'Sync sheet-invoices already keeps the tab "invoices" of this spreadsheet: choose another tab' });
  });

  it('writes invoices and a shop\'s stock to their tabs, and makes products from theirs, as the sync\'s creator', async () => {
    if (!E2E_DB_ENABLED) return;
    const t = await seedWorkflowMasterData(app);
    await TenantContext.run({ companyId: t.companyId, inRLSTx: false, systemAccess: false }, () => app.get(FeatureFlagsService).setEnabled(t.companyId, 'connectors', true));
    const api = authed(app, t.token);
    await api.put('/api/v1/integrations/secrets/GOOGLE_KEY').send({ value: KEY_FILE }).expect(200);
    await api.put('/api/v1/integrations/connections/books').send({ kind: 'GOOGLE_SHEETS', baseUrl: 'https://sheets.googleapis.com', auth: account }).expect(200);
    const sku = `GS-${Date.now().toString(36).toUpperCase()}`;
    const google = fakeGoogle({
      Products: [
        ['SKU', 'Name', 'Category', 'UOM', 'Purchase price', 'Selling price', 'GST rate'],
        [sku, 'Sheet pen', 'Stationery', 'PCS', '8', '₹10', '18%'],
        [`${sku}-X`, 'No price'],
      ],
    });
    const svc = app.get(ConnectionsService);
    svc.deps = google.deps;
    try {
      const invoice = unwrap<{ id: string; invoiceNumber: string }>(
        (await api.post('/api/v1/invoices').send({ shopId: t.shopId, customerId: t.customerId, totalValue: 100, dueDate: '2026-12-01' }).expect(201)).body,
      );
      // Written once its transaction has surely committed: a minute old.
      await TenantContext.runWithSystemAccess(() => prisma.invoiceHeader.update({ where: { id: invoice.id }, data: { updatedAt: new Date(Date.now() - 5 * 60_000) } }));
      const options = (sheet: string, shop = true) => ({ spreadsheet: SPREADSHEET_ID, sheet, ...(shop ? { shopId: t.shopId } : {}) });
      await api.put('/api/v1/integrations/syncs/sheet-invoices').send({ connection: 'books', entity: 'invoice', intervalMinutes: 15, startFrom: 'all', options: options('Invoices', false) }).expect(200);
      await api.put('/api/v1/integrations/syncs/sheet-products').send({ connection: 'books', entity: 'product', intervalMinutes: 15, options: options('Products') }).expect(200);
      await dispatch();
      await settleRelay(app, t.companyId);

      const invoices = google.sheets.tab('Invoices')!;
      expect(invoices[0].slice(0, 2)).toEqual(['Invoice ID', 'Invoice number']);
      expect(invoices.find((r) => r[0] === invoice.id)).toEqual(expect.arrayContaining([invoice.invoiceNumber, 100]));

      // The product row made a product in the sync's shop, with no stock; the other row says why it was refused.
      const made = await TenantContext.runWithSystemAccess(() =>
        prisma.product.findFirst({ where: { companyId: t.companyId, productCode: sku }, include: { plants: true, stockSummaries: true } }),
      );
      // Units are stored lower case (#563): the sheet's PCS is kept as pcs.
      expect(made).toMatchObject({ description: 'Sheet pen', category: 'Stationery', uom: 'pcs', createdById: t.user.id });
      expect(Number(made!.sellingPrice)).toBe(10);
      expect(made!.plants.map((p) => p.shopId)).toEqual([t.shopId]);
      expect(made!.stockSummaries).toEqual([]);
      const products = google.sheets.tab('Products')!;
      expect(products[0][7]).toBe('Import status');
      expect(products[1][7]).toMatch(/^Created \d{4}-\d{2}-\d{2}$/);
      expect(products[2][7]).toBe('Error: a new product needs category, uom, purchase price, selling price');

      // The shop's stock, with the new product in it.
      await api.put('/api/v1/integrations/syncs/sheet-stock').send({ connection: 'books', entity: 'stock', intervalMinutes: 15, startFrom: 'all', options: options('Stock') }).expect(200);
      await dispatch();
      await settleRelay(app, t.companyId);
      const stock = google.sheets.tab('Stock')!;
      expect(stock[0]).toEqual(['SKU', 'Product', 'Category', 'UOM', 'HSN', 'On hand', 'Average cost', 'Stock value', 'Last movement']);
      // No movement yet: its last cell is empty, which Google leaves out.
      expect(stock.find((r) => r[0] === sku)).toEqual([sku, 'Sheet pen', 'Stationery', 'pcs', '', 0, 0, 0]);

      const runs = unwrap<{ items: { status: string; actionType: string; detail: string }[] }>((await api.get('/api/v1/integrations/executions?take=100').expect(200)).body);
      const sheetRuns = runs.items.filter((r) => r.actionType.startsWith('google-sheets.'));
      expect(new Set(sheetRuns.map((r) => r.actionType))).toEqual(new Set(['google-sheets.invoices.sync', 'google-sheets.products.import', 'google-sheets.stock.sync']));
      expect(sheetRuns.every((r) => r.status === 'SUCCEEDED')).toBe(true);
      expect(sheetRuns.map((r) => r.detail)).toEqual(expect.arrayContaining([expect.stringMatching(/^google sheets: "Products": created 1, updated 0, 0 unchanged, 1 row\(s\) refused/)]));
      expect(JSON.stringify(runs)).not.toContain('PRIVATE KEY');

      // No lease is left behind.
      const leases = await TenantContext.runWithSystemAccess(() => prisma.integrationLink.count({ where: { companyId: t.companyId, entity: 'google-sheets:lease' } }));
      expect(leases).toBe(0);
    } finally {
      svc.deps = {};
    }
  });
});
