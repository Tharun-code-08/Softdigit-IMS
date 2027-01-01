import type { INestApplication } from '@nestjs/common';
import { type Prisma, RoleName } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { readFileSync } from 'fs';
import { join } from 'path';
import type { Response } from 'supertest';
import { rolePermissionsKey } from '../src/common/auth/role-permissions';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, login, todayDateString, uniqueCode, unwrap } from './helpers/e2e-http';
import { receive } from './helpers/report-fixture';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

type Sale = { id: string; invoiceNumber: string; totalValue: string; creditedValue: string; status: string; buyer: string; methods: string[]; till: { id: string; name: string } | null; createdAt: string };
type Page = { data: Sale[]; meta: { nextCursor: string | null; hasMore: boolean; date: string } };

const MIGRATION = join(__dirname, '..', 'prisma', 'migrations', '20270826002600_invoice_from_till', 'migration.sql');
/** Ends the test's transaction without keeping anything it changed. */
class Undo extends Error {}

/** The till lists its own bills of a day, so that one can be printed again: sales with and without a shift, and nothing else. */
describe('Phone: the bills of the till (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  jest.setTimeout(300_000);
  const asSystem = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);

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
  type Api = ReturnType<typeof authed>;

  /** Somebody of the shop whose role holds exactly these permissions in this company. */
  async function person(ctx: WorkflowContext, name: 'SALES' | 'WAREHOUSE_STAFF', permissions: string[]) {
    const email = `${uniqueCode('till').toLowerCase()}@e2e.local`;
    await asSystem(async () => {
      const key = rolePermissionsKey(ctx.companyId);
      const lists = ((await prisma.systemSetting.findUnique({ where: { key } }))?.value ?? {}) as Prisma.JsonObject;
      const value = { ...lists, [name]: permissions };
      await prisma.systemSetting.upsert({ where: { key }, create: { key, value }, update: { value } });
      const role = await prisma.role.findFirstOrThrow({ where: { name: RoleName[name] } });
      await prisma.user.create({ data: { name: 'Till', email, passwordHash: await bcrypt.hash('E2eUser@123', 4), roleId: role.id, shopId: ctx.shopId, isActive: true } });
    });
    return authed(app, (await login(app, email, 'E2eUser@123')).accessToken);
  }

  it('lists the sales of a day with the buyer and how they paid, for one shop and one till', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    await asSystem(() => prisma.product.update({ where: { id: ctx.productId }, data: { sellingPrice: 50 } }));
    await receive(app, ctx, ctx.productId, 20, 10);
    const sell = async (body: object, payments: object[] = [{ method: 'CASH', amount: 50 }]) =>
      ok<{ invoice: { id: string } }>(await api.post('/api/v1/pos/sales').send({ shopId: ctx.shopId, lines: [{ productId: ctx.productId, quantity: 1 }], payments, ...body })).invoice.id;
    const sales = async (query: object = {}, as: Api = api) => {
      const res = await as.get('/api/v1/pos/sales').query({ shopId: ctx.shopId, ...query });
      if (res.status !== 200) throw new Error(`${res.status}: ${JSON.stringify(res.body)}`);
      return res.body as Page;
    };
    const till = async (name: string) => ok<{ id: string }>(await api.post('/api/v1/pos/profiles').send({ name, shopId: ctx.shopId, paymentMethods: [], requiresShift: true })).id;
    expect((await sales()).data).toEqual([]);

    // One without a shift, one in the shift of each till, and a bill that is not from the till.
    const loose = await sell({ walkIn: true, walkInName: 'Ravi' }, [{ method: 'UPI', amount: 30 }, { method: 'CASH', amount: 20 }]);
    const [front, back] = [await till('Front'), await till('Back')];
    for (const posProfileId of [front, back]) ok(await api.post('/api/v1/pos/shifts').send({ shopId: ctx.shopId, posProfileId, openingCash: 0 }));
    const atFront = await sell({ posProfileId: front, customerId: ctx.customerId });
    const atBack = await sell({ posProfileId: back });
    const invoice = ok<{ id: string; fromTill: boolean }>(await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, totalValue: 75 }));
    expect(invoice.fromTill).toBe(false);

    const all = await sales();
    expect(all.data.map((sale) => sale.id)).toEqual([atBack, atFront, loose]);
    expect(all.meta).toMatchObject({ date: todayDateString(), hasMore: false, nextCursor: null });
    const customer = await asSystem(() => prisma.customer.findUniqueOrThrow({ where: { id: ctx.customerId } }));
    expect(all.data[1]).toMatchObject({ buyer: customer.customerName, methods: ['CASH'], till: { id: front, name: 'Front' }, status: 'PAID' });
    expect(Number(all.data[1].totalValue)).toBe(50);
    expect(all.data[2]).toMatchObject({ buyer: 'Ravi', till: null });
    expect([...all.data[2].methods].sort()).toEqual(['CASH', 'UPI']);

    // One till: its own, and the sale that names no till.
    expect((await sales({ posProfileId: front })).data.map((sale) => sale.id)).toEqual([atFront, loose]);
    const first = await sales({ take: 2 });
    expect([first.data.length, first.meta.hasMore]).toEqual([2, true]);
    expect((await sales({ take: 2, cursor: first.meta.nextCursor! })).data.map((sale) => sale.id)).toEqual([loose]);
    expect((await sales({ date: '2020-01-31' })).data).toEqual([]);
    expect((await api.get('/api/v1/pos/sales').query({ shopId: ctx.shopId, date: '31-01-2020' })).status).toBe(400);

    // Any of them is opened by its id, as a bill.
    expect(ok<{ id: string; fromTill: boolean }>(await api.get(`/api/v1/invoices/${loose}`))).toMatchObject({ id: loose, fromTill: true });
  });

  it('shows past bills to those who may sell and see them, not to one who only sells, nor to another shop or company', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const seller = await person(ctx, 'SALES', ['shop:read', 'shop:write', 'company:read', 'product:read']);
    // Selling for somebody like a guest house supervisor opens no past bill.
    const onlySells = await person(ctx, 'WAREHOUSE_STAFF', ['store:read', 'company:read', 'product:read', 'pos:sell']);
    expect((await seller.get('/api/v1/pos/sales')).status).toBe(200);
    expect((await onlySells.get('/api/v1/pos/sales')).status).toBe(403);

    const other = await asSystem(() =>
      prisma.shop.create({ data: { companyId: ctx.companyId, shopNumber: uniqueCode('S2').slice(0, 20), shopName: 'Second shop', address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `${uniqueCode('s2').toLowerCase()}@e2e.local` } }),
    );
    expect((await seller.get('/api/v1/pos/sales').query({ shopId: other.id })).status).toBe(403);
    expect((await authed(app, ctx.token).get('/api/v1/pos/sales').query({ shopId: other.id })).status).toBe(200);
    const stranger = await seedWorkflowMasterData(app);
    expect((await authed(app, stranger.token).get('/api/v1/pos/sales').query({ shopId: ctx.shopId })).status).toBe(403);
  });

  it('marks the sales made before, each by what it left behind, and no other bill', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const day = new Date(todayDateString());
    // Run as `prisma migrate deploy` runs it, without the column it adds, and undone again.
    const statements = readFileSync(MIGRATION, 'utf8')
      .split(/\r?\n/)
      .filter((line) => !line.trimStart().startsWith('--'))
      .join('\n')
      .split(/;\s*(?:\n|$)/)
      .map((statement) => statement.trim())
      .filter(Boolean);
    expect(statements.map((s) => s.match(/^(SELECT set_config|ALTER TABLE|UPDATE "\w+")/)?.[0])).toEqual(['ALTER TABLE', 'SELECT set_config', 'UPDATE "invoice_header"', 'SELECT set_config']);

    const run = asSystem(() =>
      prisma.$transaction(
        async (tx) => {
          const order = (n: string) => tx.salesOrderHeader.create({ data: { soNumber: `SO-${n}`, orderDate: day, customerId: ctx.customerId, shopId: ctx.shopId, currency: 'INR' } });
          const bill = (n: string, more: object = {}) => tx.invoiceHeader.create({ data: { invoiceNumber: `OLD-${n}`, invoiceDate: day, customerId: ctx.customerId, shopId: ctx.shopId, status: 'PAID', currency: 'INR', totalValue: 10, ...more } });
          const shift = await tx.posShift.create({ data: { companyId: ctx.companyId, shopId: ctx.shopId, businessDate: day, openTill: null, status: 'CLOSED', openedById: ctx.user.id } });
          const inShift = await bill('1', { posShiftId: shift.id });
          const audited = await bill('2');
          await tx.auditLog.create({ data: { companyId: ctx.companyId, action: 'POST', entityType: 'POS_SALE', entityId: audited.id } });
          const [sold, ordered] = [await order('A'), await order('B')];
          const fromStock = await bill('3', { salesOrderId: sold.id });
          const fromOrder = await bill('4', { salesOrderId: ordered.id });
          const movement = (ref: string, key: string) => tx.stockLedger.create({ data: { transactionType: 'GOODS_RECEIPT', transactionRef: ref, transactionDate: day, shopId: ctx.shopId, productId: ctx.productId, inQty: 1, balanceQty: 1, idempotencyKey: key } });
          await movement('SO-A', `pos:${sold.id}:${ordered.id}`);
          await movement('SO-B', `so-fulfill:${ordered.id}:${sold.id}:0`);
          const plain = await bill('5');
          await tx.auditLog.create({ data: { companyId: ctx.companyId, action: 'CREATE', entityType: 'INVOICE', entityId: plain.id } });

          for (const statement of statements.slice(1)) await tx.$executeRawUnsafe(statement);

          await tx.$executeRaw`SELECT set_config('app.allow_unscoped_access', 'true', true)`;
          const marked = await tx.invoiceHeader.findMany({ where: { shopId: ctx.shopId, fromTill: true }, select: { id: true } });
          expect(marked.map((row) => row.id).sort()).toEqual([inShift.id, audited.id, fromStock.id].sort());
          expect(await tx.invoiceHeader.count({ where: { id: { in: [fromOrder.id, plain.id] }, fromTill: false } })).toBe(2);
          throw new Undo();
        },
        { timeout: 60_000, maxWait: 20_000 },
      ),
    );
    await expect(run).rejects.toBeInstanceOf(Undo);
  });
});
