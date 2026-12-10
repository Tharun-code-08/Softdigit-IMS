import type { INestApplication } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { gstinCheckChar } from '../src/common/utils/gstin';
import { PrismaService } from '../src/prisma/prisma.service';
import { activateBooks } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, grLineItem, login, todayDateString, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

type Api = ReturnType<typeof authed>;
type ProductTaxList = {
  items: { id: string; hsnCode: string | null; gstRate: number; taxPreference: string; effectiveGstRate: string; gstRateSource: string }[];
  meta: { total: number };
  summary: { missingHsn: number };
};
type PartyTaxList = {
  items: { partyType: string; partyId: string; taxId: string | null; pan: string | null; state: string; tdsSection: unknown }[];
  summary: { parties: number; missingGstin: number; problems: number };
};

const GSTIN = `27AAPFU0939F1Z${gstinCheckChar('27AAPFU0939F1Z')}`;
const PASSWORD = 'E2eUser@123';

/**
 * "Accounting only in Accounting" (PR 1): tax and payment details left the Inventory screens. Compliance now keeps a
 * product's HSN code and GST rate and a party's GSTIN, PAN and TDS section, and an accountant can post landed costs.
 * The Inventory forms stop sending those fields, so an edit from them must leave what Compliance set alone.
 */
describe('Accounting only in Accounting: screens (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  jest.setTimeout(240_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  const ok = <T>(res: Response): T => {
    if (res.status >= 300) throw new Error(`${res.request.method} ${res.request.url} → ${res.status}: ${JSON.stringify(res.body)}`);
    return unwrap<T>(res.body);
  };

  async function addUser(ctx: WorkflowContext, role: RoleName): Promise<Api> {
    const user = await TenantContext.runWithSystemAccess(async () => {
      const found = await prisma.role.findFirstOrThrow({ where: { name: role } });
      return prisma.user.create({
        data: { name: role, email: `aio-${role.toLowerCase()}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@e2e.local`, passwordHash: await bcrypt.hash(PASSWORD, 4), roleId: found.id, shopId: ctx.shopId, isActive: true },
      });
    });
    return authed(app, (await login(app, user.email, PASSWORD)).accessToken);
  }

  it('lets an accountant create and post a landed cost; a salesperson cannot', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const owner = authed(app, ctx.token);
    await activateBooks(app, ctx);
    const gr = ok<{ id: string }>(
      await owner.post('/api/v1/goods-receipts').send({ grDate: todayDateString(), shopId: ctx.shopId, supplierName: 'LC Supplier', items: [grLineItem({ productId: ctx.productId, storageLocationId: ctx.storageLocationId, quantity: 10, purchaseRate: 20 })] }),
    ).id;
    ok(await owner.post(`/api/v1/goods-receipts/${gr}/post`));

    const sales = await addUser(ctx, RoleName.SALES);
    const body = { shopId: ctx.shopId, voucherDate: todayDateString(), receiptIds: [gr], charges: [{ description: 'Freight', amount: 100 }] };
    expect((await sales.post('/api/v1/landed-costs').send(body)).status).toBe(403);

    const accountant = await addUser(ctx, RoleName.ACCOUNTANT);
    const draft = ok<{ id: string; status: string }>(await accountant.post('/api/v1/landed-costs').send(body));
    expect(draft.status).toBe('DRAFT');
    expect(ok<{ status: string }>(await accountant.get(`/api/v1/landed-costs/${draft.id}`)).status).toBe('DRAFT');
    expect(ok<{ status: string }>(await accountant.post(`/api/v1/landed-costs/${draft.id}/post`)).status).toBe('POSTED');
  });

  it("keeps a product's HSN code and GST rate in Compliance: listed when missing, edited, audited, and scoped to the company", async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const other = await seedWorkflowMasterData(app);
    const accountant = await addUser(ctx, RoleName.ACCOUNTANT);

    // The fixture's product was made with no HSN code: it shows under "No HSN code".
    const missing = ok<ProductTaxList>(await accountant.get('/api/v1/accounting/tax/product-tax').query({ missingHsn: 'true' }));
    expect(missing.items.map((i) => i.id)).toEqual([ctx.productId]);
    expect(missing.summary.missingHsn).toBe(1);

    const saved = ok<ProductTaxList['items'][number]>(await accountant.patch(`/api/v1/accounting/tax/product-tax/${ctx.productId}`).send({ hsnCode: '7113', gstRate: 3, taxPreference: 'TAXABLE' }));
    expect(saved).toMatchObject({ hsnCode: '7113', gstRate: 3, taxPreference: 'TAXABLE' });
    expect(ok<ProductTaxList>(await accountant.get('/api/v1/accounting/tax/product-tax').query({ missingHsn: 'true' })).items).toHaveLength(0);
    const row = await TenantContext.runWithSystemAccess(() => prisma.product.findUniqueOrThrow({ where: { id: ctx.productId }, select: { hsnCode: true, gstRate: true } }));
    expect({ hsn: row.hsnCode, rate: Number(row.gstRate) }).toEqual({ hsn: '7113', rate: 3 });

    // A malformed HSN code is refused, and blank clears it.
    expect((await accountant.patch(`/api/v1/accounting/tax/product-tax/${ctx.productId}`).send({ hsnCode: '71' })).status).toBe(400);
    expect(ok<ProductTaxList['items'][number]>(await accountant.patch(`/api/v1/accounting/tax/product-tax/${ctx.productId}`).send({ hsnCode: '' })).hsnCode).toBeNull();

    // The Inventory product form no longer sends these: an edit from it leaves them alone.
    ok(await accountant.patch(`/api/v1/accounting/tax/product-tax/${ctx.productId}`).send({ hsnCode: '7113', gstRate: 3 }));
    const owner = authed(app, ctx.token);
    ok(await owner.patch(`/api/v1/products/${ctx.productId}`).send({ description: 'Renamed widget' }));
    const after = await TenantContext.runWithSystemAccess(() => prisma.product.findUniqueOrThrow({ where: { id: ctx.productId }, select: { hsnCode: true, gstRate: true, description: true } }));
    expect({ hsn: after.hsnCode, rate: Number(after.gstRate), description: after.description }).toEqual({ hsn: '7113', rate: 3, description: 'Renamed widget' });

    // A salesperson holds no compliance:write; another company's product is not found.
    const sales = await addUser(ctx, RoleName.SALES);
    expect((await sales.patch(`/api/v1/accounting/tax/product-tax/${ctx.productId}`).send({ hsnCode: '7113' })).status).toBe(403);
    expect((await authed(app, other.token).patch(`/api/v1/accounting/tax/product-tax/${ctx.productId}`).send({ hsnCode: '7113' })).status).toBe(404);
  });

  it("keeps a party's GSTIN, PAN and TDS section in Compliance: counted when missing, edited, and not wiped by an Inventory edit", async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const other = await seedWorkflowMasterData(app);
    const accountant = await addUser(ctx, RoleName.ACCOUNTANT);

    // Both fixture parties have no GSTIN: listed under "no GSTIN" and counted on the Compliance home.
    const missing = ok<PartyTaxList>(await accountant.get('/api/v1/accounting/tax/parties').query({ filter: 'missing' }));
    expect(missing.items.map((i) => i.partyId).sort()).toEqual([ctx.customerId, ctx.supplierId].sort());
    expect(missing.summary).toMatchObject({ parties: 2, missingGstin: 2 });
    expect(ok<{ parties: { missingGstin: number } | null }>(await accountant.get('/api/v1/compliance/summary')).parties).toEqual({ missingGstin: 2 });

    // The customer sits in a customer group: fixing its GSTIN from Compliance must not touch that.
    const group = await TenantContext.runWithSystemAccess(async () => {
      const g = await prisma.customerGroup.create({ data: { companyId: ctx.companyId, name: `Group ${ctx.customerId.slice(0, 8)}` } });
      await prisma.customer.update({ where: { id: ctx.customerId }, data: { customerGroupId: g.id } });
      return g;
    });

    const customer = ok<PartyTaxList['items'][number]>(await accountant.patch(`/api/v1/accounting/tax/parties/customers/${ctx.customerId}/tax-identity`).send({ taxId: GSTIN.toLowerCase(), pan: 'aapfu0939f' }));
    expect(customer).toMatchObject({ partyType: 'CUSTOMER', taxId: GSTIN, pan: 'AAPFU0939F', state: 'UNCHECKED' });
    const supplier = ok<PartyTaxList['items'][number]>(await accountant.patch(`/api/v1/accounting/tax/parties/suppliers/${ctx.supplierId}/tax-identity`).send({ taxId: GSTIN, pan: 'AAPFU0939F' }));
    expect(supplier).toMatchObject({ partyType: 'SUPPLIER', taxId: GSTIN, pan: 'AAPFU0939F' });
    // A supplier's PAN is stored as its vatNumber.
    const stored = await TenantContext.runWithSystemAccess(() => prisma.supplier.findUniqueOrThrow({ where: { id: ctx.supplierId }, select: { taxId: true, vatNumber: true } }));
    expect(stored).toEqual({ taxId: GSTIN, vatNumber: 'AAPFU0939F' });
    expect(ok<{ parties: { missingGstin: number } | null }>(await accountant.get('/api/v1/compliance/summary')).parties).toEqual({ missingGstin: 0 });
    expect((await TenantContext.runWithSystemAccess(() => prisma.customer.findUniqueOrThrow({ where: { id: ctx.customerId }, select: { customerGroupId: true } }))).customerGroupId).toBe(group.id);
    // The change is in the audit log, with what it was and what it became.
    const audited = await TenantContext.runWithSystemAccess(() => prisma.auditLog.findMany({ where: { entityType: 'CUSTOMER_TAX_IDENTITY', entityId: ctx.customerId } }));
    expect(audited).toHaveLength(1);
    expect(audited[0].newValues).toMatchObject({ taxId: GSTIN, pan: 'AAPFU0939F' });

    // The customer and supplier forms no longer send these fields: an edit from them leaves them alone.
    const owner = authed(app, ctx.token);
    ok(await owner.patch(`/api/v1/customers/${ctx.customerId}`).send({ customerName: 'Renamed customer', email: null }));
    ok(await owner.patch(`/api/v1/suppliers/${ctx.supplierId}`).send({ supplierName: 'Renamed supplier', contactPerson: null }));
    const kept = await TenantContext.runWithSystemAccess(async () => ({
      customer: await prisma.customer.findUniqueOrThrow({ where: { id: ctx.customerId }, select: { taxId: true, pan: true } }),
      supplier: await prisma.supplier.findUniqueOrThrow({ where: { id: ctx.supplierId }, select: { taxId: true, vatNumber: true } }),
    }));
    expect(kept).toEqual({ customer: { taxId: GSTIN, pan: 'AAPFU0939F' }, supplier: { taxId: GSTIN, vatNumber: 'AAPFU0939F' } });

    // A blank GSTIN clears it; a malformed PAN, a TDS section on a customer or an unknown one on a supplier is refused.
    expect(ok<PartyTaxList['items'][number]>(await accountant.patch(`/api/v1/accounting/tax/parties/customers/${ctx.customerId}/tax-identity`).send({ taxId: '' })).taxId).toBeNull();
    expect((await accountant.patch(`/api/v1/accounting/tax/parties/customers/${ctx.customerId}/tax-identity`).send({ pan: 'ABC' })).status).toBe(400);
    expect((await accountant.patch(`/api/v1/accounting/tax/parties/customers/${ctx.customerId}/tax-identity`).send({ tdsSectionId: '11111111-1111-4111-8111-111111111111' })).status).toBe(400);
    expect((await accountant.patch(`/api/v1/accounting/tax/parties/suppliers/${ctx.supplierId}/tax-identity`).send({ tdsSectionId: '11111111-1111-4111-8111-111111111111' })).status).toBe(400);

    // A salesperson holds no compliance:write; another company's parties are not found and not listed.
    const sales = await addUser(ctx, RoleName.SALES);
    expect((await sales.patch(`/api/v1/accounting/tax/parties/customers/${ctx.customerId}/tax-identity`).send({ taxId: GSTIN })).status).toBe(403);
    const outsider = authed(app, other.token);
    expect((await outsider.patch(`/api/v1/accounting/tax/parties/customers/${ctx.customerId}/tax-identity`).send({ taxId: GSTIN })).status).toBe(404);
    expect((await outsider.patch(`/api/v1/accounting/tax/parties/suppliers/${ctx.supplierId}/tax-identity`).send({ taxId: GSTIN })).status).toBe(404);
    expect(ok<PartyTaxList>(await outsider.get('/api/v1/accounting/tax/parties')).items.map((i) => i.partyId)).not.toContain(ctx.customerId);
  });
});
