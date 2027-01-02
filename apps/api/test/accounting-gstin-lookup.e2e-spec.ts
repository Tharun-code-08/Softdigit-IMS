import { randomBytes } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { gstinCheckChar } from '../src/common/utils/gstin';
import { PrismaService } from '../src/prisma/prisma.service';
import { activateBooks } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, todayDateString, uniqueCode, unwrap } from './helpers/e2e-http';
import { settleRelay } from './helpers/relay';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

type Lookup = {
  gstin: string;
  legalName: string;
  tradeName: string | null;
  status: string;
  registrationType: string | null;
  constitution: string | null;
  city: string | null;
  stateCode: string | null;
  pincode: string | null;
  cancelledOn: string | null;
  cached: boolean;
};

const gstin = (stateAndPan: string) => `${stateAndPan}${gstinCheckChar(stateAndPan)}`;

/**
 * GSTIN lookups through the mock GST portal provider (accounting roadmap slice 4.5c): only with verified credentials;
 * the portal's details (names, status, constitution, principal place); a week's cache unless a fresh check is asked
 * for; a cancelled GSTIN refused by the portal on an e-invoice, and flagged in GSTR-1.
 */
describe('GSTIN lookups through the GST portal (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  jest.setTimeout(300_000);
  const saved = { keys: process.env.SECRET_VAULT_KEYS, active: process.env.SECRET_VAULT_ACTIVE_KEY };

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.SECRET_VAULT_KEYS = `e2e1:${randomBytes(32).toString('base64')}`;
    process.env.SECRET_VAULT_ACTIVE_KEY = 'e2e1';
    app = await createE2eApp();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    if (app) await app.close();
    process.env.SECRET_VAULT_KEYS = saved.keys;
    process.env.SECRET_VAULT_ACTIVE_KEY = saved.active;
  });

  const ok = <T>(res: Response): T => {
    if (res.status >= 300) throw new Error(`${res.request.method} ${res.request.url} → ${res.status}: ${JSON.stringify(res.body)}`);
    return unwrap<T>(res.body);
  };
  const asSystem = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);
  const messageOf = (res: Response) => String(res.body?.error?.message ?? res.body?.message ?? '');

  it('checks GSTINs on the portal, caches them a week, and catches a cancelled buyer on e-invoices and in GSTR-1', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    await activateBooks(app, ctx);
    const ownGstin = gstin('29AAACW1234K1Z');
    const registration = ok<{ id: string }>(
      await api.post('/api/v1/accounting/tax/registrations').send({ gstin: ownGstin, legalName: 'Welsolved Retail Pvt Ltd', address: '12 MG Road', location: 'Bengaluru', pincode: '560001' }),
    );
    ok(await api.patch(`/api/v1/accounting/tax/shops/${ctx.shopId}/registration`).send({ gstRegistrationId: registration.id }));
    const portal = `/api/v1/accounting/gst-portal/registrations/${registration.id}`;
    const lookup = (body: { gstin: string; refresh?: boolean }) => api.post('/api/v1/accounting/gst-portal/gstin/lookup').send(body);
    const lookups = () => asSystem(() => prisma.gspRequest.count({ where: { companyId: ctx.companyId, operation: 'LOOKUP_GSTIN' } }));
    const buyerGstin = gstin('27AAPFU0939F1Z');

    // What the phone app is told of it, so that it offers the look-up only where it answers.
    const settings = async (headers: Record<string, string> = { 'X-Client': 'mobile-app', 'X-Device-Id': 'gstin-phone-1', 'X-App-Version': '1.1.0' }) =>
      ok<{ gstPortal?: boolean; plan?: { has: string[] } }>(await api.get('/api/v1/me/config').set(headers));
    expect(await settings()).not.toHaveProperty('gstPortal');
    // The growth plan has the enterprise reports.
    expect((await settings()).plan?.has).toEqual(['enterprise_reports']);

    // Only through verified credentials.
    const early = await lookup({ gstin: buyerGstin });
    expect(early.status).toBe(400);
    expect(messageOf(early)).toContain('save and verify them on GST setup first');
    ok(await api.put(`${portal}/credentials`).send({ provider: 'MOCK', username: 'welsolved_api', password: `mock-${randomBytes(6).toString('hex')}` }));
    expect((await lookup({ gstin: 'NOTAGSTIN' })).status).toBe(400);
    expect((await settings()).gstPortal).toBe(true);
    expect(await settings({})).not.toHaveProperty('gstPortal');

    // The portal's details: a partnership in Mumbai.
    const first = ok<Lookup>(await lookup({ gstin: buyerGstin.toLowerCase() }));
    expect(first).toMatchObject({ gstin: buyerGstin, status: 'ACTIVE', registrationType: 'Regular', constitution: 'Partnership', city: 'Mumbai', stateCode: '27', pincode: '400001', cancelledOn: null, cached: false });
    expect(first.legalName).toMatch(/ & Co$/);
    expect(await lookups()).toBe(1);

    // Within a week the last check answers; a fresh one asks the portal again.
    expect(ok<Lookup>(await lookup({ gstin: buyerGstin }))).toMatchObject({ legalName: first.legalName, cached: true });
    expect(await lookups()).toBe(1);
    expect(ok<Lookup>(await lookup({ gstin: buyerGstin, refresh: true }))).toMatchObject({ cached: false });
    expect(await lookups()).toBe(2);

    // A cancelled GSTIN (entity number 9 on the mock portal).
    const cancelledGstin = gstin('27AAPFU0939F9Z');
    const cancelled = ok<Lookup>(await lookup({ gstin: cancelledGstin }));
    expect(cancelled.status).toBe('CANCELLED');
    expect(cancelled.cancelledOn).toBeTruthy();

    // With e-invoicing on, an invoice to it fails: the portal refuses a cancelled buyer.
    ok(await api.patch(`${portal}/einvoicing`).send({ enabled: true }));
    const customer = await asSystem(() =>
      prisma.customer.create({ data: { shopId: ctx.shopId, customerCode: uniqueCode('C'), customerName: `Closed Traders ${uniqueCode('')}`, taxId: cancelledGstin, street: '1 Old Road', city: 'Pune', postalCode: '411001', state: 'Maharashtra' } }),
    );
    const invoice = ok<{ id: string; invoiceNumber: string }>(
      await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: customer.id, invoiceDate: todayDateString(), items: [{ description: 'Silk saree', quantity: 1, unitPrice: 10000, gstRate: 5, hsnCode: '500710' }] }),
    );
    await settleRelay(app, ctx.companyId);
    const deadline = Date.now() + 20_000;
    let einvoice = await asSystem(() => prisma.einvoiceDocument.findFirst({ where: { documentId: invoice.id } }));
    while (einvoice?.status !== 'FAILED' && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 200));
      einvoice = await asSystem(() => prisma.einvoiceDocument.findFirst({ where: { documentId: invoice.id } }));
    }
    expect(einvoice).toMatchObject({ status: 'FAILED', errorCode: '3029' });

    // GSTR-1 flags the B2B document to it.
    const gstr1 = ok<{ warnings: string[] }>(await api.get('/api/v1/accounting/gst-reports/gstr1'));
    expect(gstr1.warnings).toEqual(expect.arrayContaining([expect.stringContaining(`${cancelledGstin} (cancelled)`)]));

    // Without the credentials it is gone again.
    ok(await api.delete(`${portal}/credentials`));
    expect(await settings()).not.toHaveProperty('gstPortal');
  });
});
