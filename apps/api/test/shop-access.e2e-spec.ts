import type { INestApplication } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, grLineItem, login, todayDateString, uniqueCode, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

/**
 * B6.1a: a shop-scoped role acts in and lists only the shops it may act in (its home shop and the
 * shops granted in user_shop_access), never every shop of its company; grants stay inside their
 * company. B6.1a-2: a role in a granted shop narrows what the person may do there.
 * B6.1a-3: other shops' details, tax ids and approvals stay out of reach too.
 * B6.1b: Admin grants shops from Users, the session lists them, and X-Shop-Id picks a working shop.
 */
describe('shop access across two shops (e2e)', () => {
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
  const rows = <T>(res: Response): T[] => {
    const body = ok<T[] | { data: T[] }>(res);
    return Array.isArray(body) ? body : body.data;
  };

  const PASSWORD = 'E2eUser@123';
  async function addUser(ctx: WorkflowContext, role: RoleName, tag: string) {
    const user = await TenantContext.runWithSystemAccess(async () => {
      const row = await prisma.role.findFirstOrThrow({ where: { name: role } });
      return prisma.user.create({
        data: { name: `${role} ${tag}`, email: `sa-${tag}-${Date.now()}@e2e.local`, passwordHash: await bcrypt.hash(PASSWORD, 4), roleId: row.id, shopId: ctx.shopId, isActive: true },
      });
    });
    return { user, api: authed(app, (await login(app, user.email, PASSWORD)).accessToken) };
  }

  it("keeps a sales user to their own shop's records until another shop is granted", async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const owner = authed(app, ctx.token);
    const tag = uniqueCode('SA');
    const today = todayDateString();

    const shopB = ok<{ id: string }>(
      await owner.post('/api/v1/shops').send({ shopNumber: `B-${tag}`.slice(0, 20), shopName: `Store B ${tag}`, address: 'B Market Street', contactPerson: 'Store B lead', mobile: '+919000000002', email: `store-b-${tag.toLowerCase()}@e2e.local` }),
    ).id;
    const customerB = ok<{ id: string }>(await owner.post('/api/v1/customers').send({ customerName: `Shop B buyer ${tag}`, shopId: shopB })).id;
    const invoiceB = ok<{ id: string; invoiceNumber: string }>(await owner.post('/api/v1/invoices').send({ shopId: shopB, customerId: customerB, totalValue: 300, invoiceDate: today, dueDate: today }));

    const sales = await addUser(ctx, RoleName.SALES, 'sales');
    const customerIds = async () => rows<{ id: string }>(await sales.api.get('/api/v1/customers').query({ take: 100 })).map((c) => c.id);
    const invoiceIds = async () => rows<{ id: string }>(await sales.api.get('/api/v1/invoices').query({ take: 100 })).map((i) => i.id);

    // Before B6.1a these lists covered every shop of the company.
    expect(await customerIds()).toContain(ctx.customerId);
    expect(await customerIds()).not.toContain(customerB);
    expect(await invoiceIds()).not.toContain(invoiceB.id);
    expect((await sales.api.get(`/api/v1/customers/${customerB}`)).status).toBe(403);
    // The shop list itself stays company-wide: pickers such as a transfer's destination need every shop.
    expect(rows<{ id: string }>(await sales.api.get('/api/v1/shops')).map((s) => s.id)).toEqual(expect.arrayContaining([ctx.shopId, shopB]));

    // Granting shop B (B6.1b will do this from Admin → Users) opens it on the next request.
    await TenantContext.run({ companyId: ctx.companyId, inRLSTx: false, systemAccess: false }, async () =>
      await prisma.userShopAccess.create({ data: { userId: sales.user.id, companyId: ctx.companyId, shopId: shopB } }),
    );
    expect(await customerIds()).toEqual(expect.arrayContaining([ctx.customerId, customerB]));
    expect(await invoiceIds()).toContain(invoiceB.id);
    expect((await sales.api.get(`/api/v1/customers/${customerB}`)).status).toBe(200);
  });

  it("refuses a grant on another company's shop and hides each company's grants from the other", async () => {
    if (!E2E_DB_ENABLED) return;
    const a = await seedWorkflowMasterData(app);
    const b = await seedWorkflowMasterData(app);
    // Prisma queries are lazy: await inside the context, or they run after it under the test's system access.
    const asA = <T>(fn: () => Promise<T>) => TenantContext.run({ companyId: a.companyId, inRLSTx: false, systemAccess: false }, async () => await fn());
    const asB = <T>(fn: () => Promise<T>) => TenantContext.run({ companyId: b.companyId, inRLSTx: false, systemAccess: false }, async () => await fn());

    // Company A cannot grant its user company B's shop, whatever company it names.
    await expect(asA(() => prisma.userShopAccess.create({ data: { userId: a.user.id, companyId: a.companyId, shopId: b.shopId } }))).rejects.toThrow();
    await expect(asA(() => prisma.userShopAccess.create({ data: { userId: a.user.id, companyId: b.companyId, shopId: b.shopId } }))).rejects.toThrow();

    // The home-shop grant the migration backfills (or the next one) is visible to its company only.
    const grant = await TenantContext.runWithSystemAccess(() => prisma.userShopAccess.upsert({
      where: { userId_shopId: { userId: a.user.id, shopId: a.shopId } },
      update: {},
      create: { userId: a.user.id, companyId: a.companyId, shopId: a.shopId },
    }));
    expect(await asA(() => prisma.userShopAccess.findUnique({ where: { id: grant.id } }))).not.toBeNull();
    expect(await asB(() => prisma.userShopAccess.findUnique({ where: { id: grant.id } }))).toBeNull();
    // The company comes from the shop, never from the writer.
    expect(grant.companyId).toBe(a.companyId);

    const [row] = await prisma.$queryRaw<{ protected: boolean }[]>`SELECT (relrowsecurity AND relforcerowsecurity) AS protected FROM pg_class WHERE relname = 'user_shop_access'`;
    expect(row.protected).toBe(true);
  });

  it('narrows a warehouse user to viewing in a shop granted with the Viewer role, and nowhere else', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const owner = authed(app, ctx.token);
    const tag = uniqueCode('SR');
    const today = todayDateString();
    const shopB = ok<{ id: string }>(
      await owner.post('/api/v1/shops').send({ shopNumber: `R-${tag}`.slice(0, 20), shopName: `Store R ${tag}`, address: 'R Market Street', contactPerson: 'Store R lead', mobile: '+919000000003', email: `store-r-${tag.toLowerCase()}@e2e.local` }),
    ).id;
    // A draft receipt in shop B.
    const draftB = await TenantContext.runWithSystemAccess(() =>
      prisma.goodsReceiptHeader.create({ data: { grNumber: `GR-${tag}`, grDate: new Date(), shopId: shopB, supplierName: 'Shop B supplier' }, select: { id: true } }),
    );

    const staff = await addUser(ctx, RoleName.WAREHOUSE_STAFF, 'staff');
    const viewer = await TenantContext.runWithSystemAccess(() => prisma.role.findFirstOrThrow({ where: { name: RoleName.VIEWER } }));
    // Shop B granted with the Viewer role there (B6.1b will do this from Admin -> Users).
    await TenantContext.run({ companyId: ctx.companyId, inRLSTx: false, systemAccess: false }, async () =>
      await prisma.userShopAccess.create({ data: { userId: staff.user.id, companyId: ctx.companyId, shopId: shopB, roleId: viewer.id } }),
    );

    // Viewing in B is allowed: the Viewer role reads goods receipts too.
    expect(rows<{ id: string }>(await staff.api.get('/api/v1/goods-receipts').query({ take: 100 })).map((r) => r.id)).toContain(draftB.id);
    expect((await staff.api.get(`/api/v1/goods-receipts/${draftB.id}`)).status).toBe(200);

    // Creating or posting in B is not: the Viewer role can't, though the warehouse role could.
    const createB = await staff.api.post('/api/v1/goods-receipts').send({ grDate: today, shopId: shopB, supplierName: 'Shop B supplier', items: [] });
    expect(createB.status).toBe(403);
    expect(JSON.stringify(createB.body)).toContain('Your role in this shop does not allow this');
    const postB = await staff.api.post(`/api/v1/goods-receipts/${draftB.id}/post`).send({});
    expect(postB.status).toBe(403);
    expect(JSON.stringify(postB.body)).toContain('Your role in this shop does not allow this');

    // In the home shop the company role applies in full.
    const createA = await staff.api.post('/api/v1/goods-receipts').send({
      grDate: today,
      shopId: ctx.shopId,
      supplierName: 'Home supplier',
      items: [grLineItem({ productId: ctx.productId, storageLocationId: ctx.storageLocationId, quantity: 2, purchaseRate: 10 })],
    });
    expect(createA.status).toBe(201);
  });

  it("keeps other shops' details, tax ids and approvals away from a sales user", async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const owner = authed(app, ctx.token);
    const tag = uniqueCode('RP');
    const newShop = async (letter: string) =>
      ok<{ id: string }>(
        await owner.post('/api/v1/shops').send({ shopNumber: `${letter}-${tag}`.slice(0, 20), shopName: `Store ${letter} ${tag}`, address: `${letter} Street`, contactPerson: `${letter} lead`, mobile: '+919000000004', email: `store-${letter.toLowerCase()}-${tag.toLowerCase()}@e2e.local` }),
      ).id;
    const shopB = await newShop('B');
    const shopC = await newShop('C');
    // Shop C has a GSTIN of its own; it must not show to someone who can't act there.
    const otherGstin = '29ABCDE1234F1ZW';
    await TenantContext.runWithSystemAccess(() => prisma.shop.update({ where: { id: shopC }, data: { taxId: otherGstin } }));

    const sales = await addUser(ctx, RoleName.SALES, 'reader');
    await TenantContext.run({ companyId: ctx.companyId, inRLSTx: false, systemAccess: false }, async () =>
      await prisma.userShopAccess.create({ data: { userId: sales.user.id, companyId: ctx.companyId, shopId: shopB } }),
    );

    // Another shop's details: only the shops they may act in.
    expect((await sales.api.get(`/api/v1/shops/${shopB}`)).status).toBe(200);
    expect((await sales.api.get(`/api/v1/shops/${shopC}`)).status).toBe(403);
    expect((await owner.get(`/api/v1/shops/${shopC}`)).status).toBe(200);

    // The compliance tax identity leaves out shops they can't act in.
    expect(JSON.stringify(ok(await sales.api.get('/api/v1/compliance/tax-identity')))).not.toContain(otherGstin);
    expect(JSON.stringify(ok(await owner.get('/api/v1/compliance/tax-identity')))).toContain(otherGstin);

    // An approval between other people: not theirs to open, comment on or count.
    const approval = await TenantContext.runWithSystemAccess(() =>
      prisma.approvalRequest.create({
        data: { companyId: ctx.companyId, requestedBy: ctx.user.id, assignedTo: ctx.user.id, approvalType: 'JOURNAL_ENTRY', referenceId: ctx.shopId, documentNumber: `JE-${tag}`, amount: 5000 },
        select: { id: true },
      }),
    );
    expect((await sales.api.get(`/api/v1/approvals/${approval.id}`)).status).toBe(404);
    expect((await sales.api.get(`/api/v1/approvals/${approval.id}/comments`)).status).toBe(404);
    expect((await sales.api.post(`/api/v1/approvals/${approval.id}/comments`).send({ comment: 'peek' })).status).toBe(404);
    expect(ok<{ count: number }>(await sales.api.get('/api/v1/approvals/count/pending')).count).toBe(0);
    expect((await owner.get(`/api/v1/approvals/${approval.id}`)).status).toBe(200);
    expect(ok<{ count: number }>(await owner.get('/api/v1/approvals/count/pending')).count).toBeGreaterThan(0);
  });

  it('grants shops from Admin -> Users, lists them on the session, and lets X-Shop-Id pick the working shop', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const owner = authed(app, ctx.token);
    const tag = uniqueCode('WS');
    const shopB = ok<{ id: string }>(
      await owner.post('/api/v1/shops').send({ shopNumber: `W-${tag}`.slice(0, 20), shopName: `Store W ${tag}`, address: 'W Street', contactPerson: 'W lead', mobile: '+919000000005', email: `store-w-${tag.toLowerCase()}@e2e.local` }),
    ).id;

    const sales = await addUser(ctx, RoleName.SALES, 'granted');
    // Admin -> Users: shop B, viewer there.
    const saved = ok<{ shopScoped: boolean; homeShopId: string; grants: { shopId: string; role: string | null }[] }>(
      await owner.put(`/api/v1/users/${sales.user.id}/shop-access`).send({ grants: [{ shopId: shopB, role: 'VIEWER' }] }),
    );
    expect(saved).toMatchObject({ shopScoped: true, homeShopId: ctx.shopId, grants: [{ shopId: shopB, role: 'VIEWER' }] });
    expect(ok<{ grants: unknown[] }>(await owner.get(`/api/v1/users/${sales.user.id}/shop-access`)).grants).toHaveLength(1);

    // The session lists both shops and the home shop, for the switcher.
    const me = ok<{ homeShopId: string; shops: { id: string }[] }>(await sales.api.get('/api/v1/auth/me'));
    expect(me.homeShopId).toBe(ctx.shopId);
    expect(me.shops.map((s) => s.id).sort()).toEqual([ctx.shopId, shopB].sort());

    // A company-wide role already works everywhere: nothing to grant.
    const accountant = await addUser(ctx, RoleName.ACCOUNTANT, 'acct');
    expect((await owner.put(`/api/v1/users/${accountant.user.id}/shop-access`).send({ grants: [{ shopId: shopB }] })).status).toBe(400);

    // X-Shop-Id makes shop B the working shop: a customer made without a shop lands there.
    const inB = ok<{ shopId: string }>(await owner.post('/api/v1/customers').set('X-Shop-Id', shopB).send({ customerName: `Working shop buyer ${tag}` }));
    expect(inB.shopId).toBe(shopB);
    const inHome = ok<{ shopId: string }>(await owner.post('/api/v1/customers').send({ customerName: `Home shop buyer ${tag}` }));
    expect(inHome.shopId).toBe(ctx.shopId);
  });
});
