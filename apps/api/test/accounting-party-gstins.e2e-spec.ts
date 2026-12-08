import { randomBytes } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import type { Job } from 'bullmq';
import type Redis from 'ioredis';
import type { Response } from 'supertest';
import { REDIS_CLIENT } from '../src/common/cache/redis.provider';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { gstinCheckChar } from '../src/common/utils/gstin';
import { PartyGstinProcessor } from '../src/modules/compliance/gsp/party-gstins.jobs';
import { PrismaService } from '../src/prisma/prisma.service';
import { activateBooks } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, uniqueCode, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

type Row = { partyType: string; partyId: string; gstin: string; state: string; stale: boolean; legalName: string | null; cancelledOn: string | null; checkedAt: string | null; error: string | null };
type Report = { summary: Record<string, number>; canCheck: boolean; rows: Row[] };
type Check = { due: number; checked: number; refused: number; failed: number; remaining: number; stopped: string | null };
type Usage = {
  totals: { calls: number; failed: number; successRate: number | null };
  operations: { operation: string; calls: number; failed: number }[];
  byDay: { day: string; calls: number; failed: number }[];
  recentFailures: { operation: string }[];
};

const gstin = (stateAndPan: string) => `${stateAndPan}${gstinCheckChar(stateAndPan)}`;

/**
 * B5.3: every customer's and supplier's GSTIN checked on the (mock) GST portal through the week's lookup cache, on
 * demand and nightly; the report of cancelled, suspended and invalid ones; and GST portal usage over gsp_requests.
 */
describe('Party GSTIN status and GST portal usage (e2e)', () => {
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

  it('reports party GSTINs, checks the due ones on demand and nightly, and shows portal usage', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    await activateBooks(app, ctx);
    const registration = ok<{ id: string }>(
      await api.post('/api/v1/accounting/tax/registrations').send({ gstin: gstin('29AAACW1234K1Z'), legalName: 'Welsolved Retail Pvt Ltd', address: '12 MG Road', location: 'Bengaluru', pincode: '560001' }),
    );
    ok(await api.patch(`/api/v1/accounting/tax/shops/${ctx.shopId}/registration`).send({ gstRegistrationId: registration.id }));

    const active = gstin('27AAPFU0939F1Z');
    const cancelled = gstin('27AAPFU0939F9Z');
    const suspended = gstin('33AABCT1332L8Z');
    const shared = gstin('24AAACR5055K1Z');
    // Entity character X: the mock portal has no record of it.
    const unregistered = gstin('27AAPFU0939FXZ');
    const customer = (name: string, taxId: string | null, extra: Record<string, unknown> = {}) =>
      asSystem(() => prisma.customer.create({ data: { shopId: ctx.shopId, customerCode: uniqueCode('C'), customerName: `${name} ${uniqueCode('')}`, taxId, ...extra } }));
    const supplier = (name: string, taxId: string | null, extra: Record<string, unknown> = {}) =>
      asSystem(() => prisma.supplier.create({ data: { companyId: ctx.companyId, supplierCode: uniqueCode('S'), supplierName: `${name} ${uniqueCode('')}`, taxId, ...extra } }));
    const buyer = await customer('Active Buyer', ` ${active.toLowerCase()} `);
    const closed = await customer('Closed Traders', cancelled);
    await customer('Retail Walk-in', null);
    const typo = await customer('Typo Stores', '27AAPFU0939F1ZX');
    const paused = await supplier('Paused Mills', suspended);
    const ghost = await customer('Ghost Traders', unregistered);
    await supplier('Hamburg Imports', 'DE123456789');
    await supplier('Shared Supply', shared);
    await customer('Shared Buyer', shared);
    await customer('Dormant Buyer', gstin('27AAPFU0939F2Z'), { isActive: false });
    await supplier('Deleted Supplier', gstin('27AAPFU0939F3Z'), { deletedAt: new Date() });

    const getReport = async (filter = 'all') => ok<Report>(await api.get('/api/v1/accounting/gst-portal/party-gstins').query({ filter }));

    // Before any check: every valid GSTIN unchecked, the typo invalid; inactive and deleted parties, and a foreign tax id, left out.
    const before = await getReport();
    expect(before.canCheck).toBe(false);
    expect(before.rows).toHaveLength(7);
    expect(before.summary).toMatchObject({ parties: 7, gstins: 5, due: 5, UNCHECKED: 6, INVALID: 1, ACTIVE: 0 });
    expect(before.rows.find((r) => r.partyId === buyer.id)).toMatchObject({ gstin: active, state: 'UNCHECKED', checkedAt: null });
    expect(before.rows.find((r) => r.partyId === typo.id)).toMatchObject({ state: 'INVALID' });

    // Without verified credentials the check stops at once, asking the portal nothing.
    const early = ok<Check>(await api.post('/api/v1/accounting/gst-portal/party-gstins/check').send({}));
    expect(early).toMatchObject({ due: 5, checked: 0, failed: 0, remaining: 5 });
    expect(early.stopped).toContain('save and verify them on GST setup first');
    expect(await asSystem(() => prisma.gspRequest.count({ where: { companyId: ctx.companyId, operation: 'LOOKUP_GSTIN' } }))).toBe(0);

    ok(await api.put(`/api/v1/accounting/gst-portal/registrations/${registration.id}/credentials`).send({ provider: 'MOCK', username: 'welsolved_api', password: `mock-${randomBytes(6).toString('hex')}` }));

    // One check per company at a time.
    const redis = app.get<Redis>(REDIS_CLIENT);
    const lockKey = `party-gstin-check:lock:${ctx.companyId}`;
    await redis.set(lockKey, 'someone-else', 'PX', 60_000);
    expect((await api.post('/api/v1/accounting/gst-portal/party-gstins/check').send({})).status).toBe(409);
    await redis.del(lockKey);

    // A limited check asks about two; the rest stay due.
    const partial = ok<Check>(await api.post('/api/v1/accounting/gst-portal/party-gstins/check').send({ limit: 2 }));
    expect(partial).toMatchObject({ due: 5, checked: 2, refused: 0, failed: 0, remaining: 3, stopped: null });
    expect(await redis.get(lockKey)).toBeNull();
    expect((await api.post('/api/v1/accounting/gst-portal/party-gstins/check').send({ limit: 0 })).status).toBe(400);

    // The nightly run checks the rest, once per distinct GSTIN; the portal refuses the unregistered one, which is recorded.
    const nightly = await app.get(PartyGstinProcessor).process({} as Job);
    expect(nightly.checked).toBeGreaterThanOrEqual(2);
    expect(nightly.refused).toBeGreaterThanOrEqual(1);
    expect(await asSystem(() => prisma.gspRequest.count({ where: { companyId: ctx.companyId, operation: 'LOOKUP_GSTIN' } }))).toBe(5);
    expect(await asSystem(() => prisma.gstinCheckFailure.findMany({ where: { companyId: ctx.companyId } }))).toEqual([expect.objectContaining({ gstin: unregistered, errorCode: '3001' })]);

    const after = await getReport();
    expect(after.canCheck).toBe(true);
    expect(after.summary).toMatchObject({ due: 0, UNCHECKED: 0, ACTIVE: 3, CANCELLED: 1, SUSPENDED: 1, REFUSED: 1, INVALID: 1, stale: 0 });
    expect(after.rows.find((r) => r.partyId === ghost.id)).toMatchObject({ state: 'REFUSED', stale: false });
    expect(after.rows.find((r) => r.partyId === ghost.id)?.error).toContain('not registered');
    expect(after.rows.find((r) => r.partyId === closed.id)).toMatchObject({ state: 'CANCELLED' });
    expect(after.rows.find((r) => r.partyId === closed.id)?.cancelledOn).toBeTruthy();
    expect(after.rows.find((r) => r.partyId === paused.id)).toMatchObject({ partyType: 'SUPPLIER', state: 'SUSPENDED' });
    expect(after.rows.find((r) => r.partyId === buyer.id)?.legalName).toBeTruthy();

    // Nothing due: a check asks the portal nothing.
    expect(ok<Check>(await api.post('/api/v1/accounting/gst-portal/party-gstins/check').send({}))).toMatchObject({ due: 0, checked: 0 });

    // Filters: what needs attention, and what is due.
    const problems = await getReport('problems');
    expect(problems.rows.map((r) => r.state).sort()).toEqual(['CANCELLED', 'INVALID', 'REFUSED', 'SUSPENDED']);
    expect((await getReport('unchecked')).rows).toHaveLength(0);
    expect((await api.get('/api/v1/accounting/gst-portal/party-gstins').query({ filter: 'bogus' })).status).toBe(400);

    // A check over a week old is due again.
    await asSystem(() => prisma.gstinLookup.update({ where: { companyId_gstin: { companyId: ctx.companyId, gstin: active } }, data: { checkedAt: new Date(Date.now() - 8 * 24 * 60 * 60 * 1000) } }));
    const stale = await getReport('unchecked');
    expect(stale.rows.map((r) => r.partyId)).toEqual([buyer.id]);
    expect(stale.rows[0].stale).toBe(true);
    expect(ok<Check>(await api.post('/api/v1/accounting/gst-portal/party-gstins/check').send({}))).toMatchObject({ due: 1, checked: 1, remaining: 0 });

    // Usage over the call log: sign-ins and lookups, by day, with a failure.
    await asSystem(() =>
      prisma.gspRequest.create({ data: { companyId: ctx.companyId, registrationId: registration.id, provider: 'MOCK', operation: 'GENERATE_IRN', success: false, errorCode: '2150', errorMessage: 'Duplicate IRN', durationMs: 40 } }),
    );
    const usage = ok<Usage>(await api.get('/api/v1/accounting/gst-portal/usage').query({ days: 7 }));
    const lookups = usage.operations.find((o) => o.operation === 'LOOKUP_GSTIN');
    expect(lookups).toMatchObject({ calls: 6, failed: 1 });
    expect(usage.operations.find((o) => o.operation === 'GENERATE_IRN')).toMatchObject({ calls: 1, failed: 1 });
    expect(usage.totals.calls).toBe(usage.operations.reduce((a, o) => a + o.calls, 0));
    expect(usage.totals.failed).toBe(2);
    expect(usage.byDay.reduce((a, d) => a + d.calls, 0)).toBe(usage.totals.calls);
    expect(usage.recentFailures.map((f) => f.operation)).toEqual(['GENERATE_IRN', 'LOOKUP_GSTIN']);
    expect((await api.get('/api/v1/accounting/gst-portal/usage').query({ days: 0 })).status).toBe(400);
  });
});
