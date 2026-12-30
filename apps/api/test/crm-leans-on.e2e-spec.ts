import type { INestApplication } from '@nestjs/common';
import { crmCompany, type CrmCompany, type Json } from './helpers/crm-fixture';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';

/** What the CRM takes for granted about customers, quotations and shops. When one of these changes, the CRM has to. */
describe('what the CRM leans on (e2e)', () => {
  let app: INestApplication;
  let crm: CrmCompany;
  let inB: Json;
  jest.setTimeout(240_000);
  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    crm = await crmCompany(app);
    inB = await crm.call(crm.owner.token, 'post', '/customers', 201, { customerName: 'Only in B', shopId: crm.shopB });
  });
  afterAll(async () => { if (app) await app.close(); });
  const quotation = (customerId: string, shopId: string) => ({ customerId, shopId, items: [{ productId: crm.owner.productId, quantity: 1, unitPrice: 5 }] });

  it('a customer belongs to one shop, and the same name may exist in another', async () => {
    if (!E2E_DB_ENABLED) return;
    expect(inB.shopId).toBe(crm.shopB);
    await crm.call(crm.owner.token, 'post', '/customers', 409, { customerName: 'only in b', shopId: crm.shopB });
    await crm.call(crm.owner.token, 'post', '/customers', 201, { customerName: 'Only in B', shopId: crm.shopA });
  });

  it('a quotation needs a customer of its own shop', async () => {
    if (!E2E_DB_ENABLED) return;
    await crm.call(crm.owner.token, 'post', '/sales-quotations', 400, quotation(inB.id, crm.shopA));
    await crm.call(crm.owner.token, 'post', '/sales-quotations', 201, quotation(inB.id, crm.shopB));
  });

  it('the Sales role reads customers of its shop, and changes neither customers nor quotations by the usual pages', async () => {
    if (!E2E_DB_ENABLED) return;
    const sales = await crm.person('Sam');
    const seen: Json[] = await crm.call(sales.token, 'get', '/customers?take=100', 200);
    expect(seen.some((one) => one.id === crm.owner.customerId)).toBe(true);
    expect(seen.some((one) => one.id === inB.id)).toBe(false);
    await crm.call(sales.token, 'post', '/customers', 403, { customerName: 'New', shopId: crm.shopA });
    await crm.call(sales.token, 'post', '/sales-quotations', 403, quotation(crm.owner.customerId, crm.shopA));
  });
});
