import { randomUUID } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

/** Columns of `companies` that are for Softdigit's own staff (Control Center release 4). */
const STAFF_ONLY = ['suspendedAt', 'suspendedById', 'suspendedReason', 'complimentary'];
/** What a shop says about its company, in every shop response (SHOP_COMPANY_SELECT in shops.service.ts). */
const SHOP_COMPANY_FIELDS = ['address', 'brandingProfileId', 'companyCode', 'companyName', 'id', 'isActive', 'subscriptionPlan', 'subscriptionStatus'];

type Row = Record<string, unknown> & { id: string };

/** Every property name in a response body, at any depth. */
function keysOf(value: unknown, found = new Set<string>()): Set<string> {
  if (Array.isArray(value)) {
    for (const item of value) keysOf(item, found);
  } else if (value && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      found.add(key);
      keysOf(item, found);
    }
  }
  return found;
}

/**
 * Supplier and shop responses once carried the whole companies row (`include: { company: true }`), so every column
 * added to that row went out to each tenant's users: first the plan and payment columns, then the platform
 * suspension and the plan granted without payment. A supplier now carries no company, and a shop names its company
 * with a fixed set of fields.
 */
describe('the company row in supplier and shop responses (e2e)', () => {
  let app: INestApplication;
  let ctx: WorkflowContext;
  const reason = `staff-only note ${randomUUID()}`;
  const suspendedBy = randomUUID();
  jest.setTimeout(120_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    ctx = await seedWorkflowMasterData(app);
    // Values a leak would show. suspendedAt stays empty: a suspended company cannot use the API at all.
    await app.get(PrismaService).company.update({
      where: { id: ctx.companyId },
      data: { complimentary: true, suspendedReason: reason, suspendedById: suspendedBy },
    });
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  /** The response's data, once it is shown to hold no staff-only column and none of the values set above. */
  const checked = <T>(res: Response): T => {
    const call = `${res.request.method} ${res.request.url}`;
    if (res.status >= 300) throw new Error(`${call} → ${res.status}: ${JSON.stringify(res.body)}`);
    const names = keysOf(res.body);
    expect({ call, staffOnly: STAFF_ONLY.filter((name) => names.has(name)) }).toEqual({ call, staffOnly: [] });
    const text = JSON.stringify(res.body);
    expect({ call, reason: text.includes(reason), suspendedBy: text.includes(suspendedBy) }).toEqual({ call, reason: false, suspendedBy: false });
    return unwrap<T>(res.body);
  };

  it('a supplier is returned without its company: detail, list, add, a repeated add and a change', async () => {
    if (!E2E_DB_ENABLED) return;
    const api = authed(app, ctx.token);

    const detail = checked<Row>(await api.get(`/api/v1/suppliers/${ctx.supplierId}`));
    expect(detail).toMatchObject({ id: ctx.supplierId, companyId: ctx.companyId });

    const list = checked<Row[]>(await api.get('/api/v1/suppliers'));
    expect(list.map((row) => row.id)).toContain(ctx.supplierId);

    // The same key twice: the second answer is the supplier the first one made, read back.
    const key = randomUUID();
    const body = { supplierName: `Company row ${key.slice(0, 8)}` };
    const added = checked<Row>(await api.post('/api/v1/suppliers').set('x-idempotency-key', key).send(body));
    const again = checked<Row>(await api.post('/api/v1/suppliers').set('x-idempotency-key', key).send(body));
    expect(again.id).toBe(added.id);
    const changed = checked<Row>(await api.patch(`/api/v1/suppliers/${added.id}`).send({ contactPerson: 'Asha' }));
    expect(changed).toMatchObject({ id: added.id, contactPerson: 'Asha' });

    for (const supplier of [detail, ...list, added, again, changed]) expect(supplier).not.toHaveProperty('company');
  });

  it('a shop names its company with the same few fields: detail, list, add and a change', async () => {
    if (!E2E_DB_ENABLED) return;
    const api = authed(app, ctx.token);

    const detail = checked<Row>(await api.get(`/api/v1/shops/${ctx.shopId}`));
    const list = checked<Row[]>(await api.get('/api/v1/shops'));
    expect(list.map((row) => row.id)).toContain(ctx.shopId);

    const tag = randomUUID().slice(0, 8).toUpperCase();
    const added = checked<Row>(
      await api.post('/api/v1/shops').send({
        shopNumber: `CR-${tag}`,
        shopName: `Company row ${tag}`,
        address: '3 Depot Road',
        contactPerson: 'Ops Lead',
        mobile: '+919876543210',
        email: `company-row-${tag.toLowerCase()}@e2e.local`,
      }),
    );
    const changed = checked<Row>(await api.patch(`/api/v1/shops/${added.id}`).send({ contactPerson: 'Asha' }));
    expect(changed).toMatchObject({ id: added.id, contactPerson: 'Asha' });

    for (const shop of [detail, ...list, added, changed]) {
      expect({ shop: shop.id, company: Object.keys(shop.company as object).sort() }).toEqual({ shop: shop.id, company: SHOP_COMPANY_FIELDS });
      expect(shop.company).toMatchObject({ id: ctx.companyId, companyName: expect.stringContaining('E2E Company') });
    }
  });
});
