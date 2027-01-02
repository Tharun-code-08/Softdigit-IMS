import type { INestApplication } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { randomUUID } from 'crypto';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { AlertChecksProcessor } from '../src/modules/alerts/alert-checks.jobs';
import { AlertChecksService } from '../src/modules/alerts/alert-checks.service';
import { EMAIL_NOTIFICATIONS_CONFIG_PREFIX } from '../src/modules/email-notifications/email-notifications.constants';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, grLineItem, login, todayDateString, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

type Api = ReturnType<typeof authed>;
type Row = { id: string };
type Alert = Row & { alertType: string; title: string; message: string; shopId: string; isRead: boolean };

const PASSWORD = 'E2eUser@123';
const DAY_MS = 86_400_000;
const daysFromNow = (days: number) => new Date(Date.now() + days * DAY_MS);

/** The alerts fill without a button, and staff get one email a day at most, and none on the first day of a company. */
describe('Daily alert checks (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  jest.setTimeout(300_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  const asSystem = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);
  const ok = <T>(res: Response): T => {
    if (res.status >= 300) throw new Error(`${res.request.method} ${res.request.url} → ${res.status}: ${JSON.stringify(res.body)}`);
    return unwrap<T>(res.body);
  };

  /** A company that has saved its email settings, unless `isSilent`. The product of the fixture is low from the start. */
  async function company({ isSilent = false } = {}) {
    const ctx: WorkflowContext = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    if (!isSilent) await asSystem(() => prisma.systemSetting.create({ data: { key: `${EMAIL_NOTIFICATIONS_CONFIG_PREFIX}:company:${ctx.companyId}`, value: { version: '1.0' } } }));
    const lowProduct = async (name: string, shopId = ctx.shopId) =>
      ok<Row>(
        await api.post('/api/v1/products').send({
          productCode: `ALC-${randomUUID().slice(0, 12).toUpperCase()}`, description: name, uom: 'KG', category: 'e2e', purchasePrice: 10, sellingPrice: 15, gstRate: 0, plants: [{ shopId, openingStock: 2, minStockLevel: 5 }],
        }),
      ).id;
    const shopIds = () => asSystem(async () => (await prisma.shop.findMany({ where: { companyId: ctx.companyId } })).map(({ id }) => id));
    /** What the job does for this company, `days` from today. */
    const checkOn = async (days: number) => {
      const shops = await shopIds();
      return TenantContext.run({ companyId: ctx.companyId, inRLSTx: false, systemAccess: false }, async () => await app.get(AlertChecksService).checkCompany(ctx.companyId, shops, { now: daysFromNow(days) }));
    };
    const alerts = async (as: Api = api) => ok<Alert[]>(await as.get('/api/v1/alerts')).filter(({ shopId }) => shopId);
    /** The subjects of the low-stock emails for each address. */
    const emails = async () => {
      const rows = await asSystem(() => prisma.documentEmailOutbox.findMany({ where: { companyId: ctx.companyId, templateId: 'internal_alert_lowStock' }, orderBy: { createdAt: 'asc' } }));
      const byAddress: Record<string, string[]> = {};
      for (const row of rows) (byAddress[row.recipient] ??= []).push(row.subject ?? '');
      return Object.values(byAddress);
    };
    return { ctx, api, lowProduct, checkOn, alerts, emails };
  }

  it('fills the alerts of every company, as read on the first day, and closes what is over', async () => {
    if (!E2E_DB_ENABLED) return;
    const { ctx, api, lowProduct, checkOn, alerts, emails } = await company();
    await lowProduct('Rice');
    const oldDay = daysFromNow(-20).toISOString().slice(0, 10);
    const order = async () => {
      const { id } = ok<Row>(await api.post('/api/v1/purchase-orders').send({ poDate: oldDay, shopId: ctx.shopId, supplier: 'Sri Traders', items: [{ productId: ctx.productId, orderQty: 3, rate: 10 }] }));
      ok(await api.post(`/api/v1/purchase-orders/${id}/confirm`));
      return id;
    };
    const receiveAll = async (purchaseOrderId: string) => {
      const receipt = ok<Row>(
        await api.post('/api/v1/goods-receipts').send({
          grDate: todayDateString(), shopId: ctx.shopId, purchaseOrderId, supplierName: 'Sri Traders', items: [grLineItem({ productId: ctx.productId, storageLocationId: ctx.storageLocationId, quantity: 3, purchaseRate: 10 })],
        }),
      );
      ok(await api.post(`/api/v1/goods-receipts/${receipt.id}/post`));
    };
    const [waiting, received] = [await order(), await order()];
    await receiveAll(received);

    await app.get(AlertChecksProcessor).runAll();
    const first = await alerts();
    expect(first.map(({ alertType }) => alertType).sort()).toEqual(['LOW_STOCK', 'LOW_STOCK', 'PO_OVERDUE']);
    expect(first.every(({ isRead }) => isRead)).toBe(true);
    expect(first.find(({ alertType }) => alertType === 'PO_OVERDUE')!.message).toMatch(/^PO-.+ from Sri Traders has waited (19|20|21) days for its goods\.$/);
    expect(await emails()).toEqual([]);

    await receiveAll(waiting);
    // Six are there now, above the minimum of five.
    await checkOn(1);
    const open = await asSystem(() => prisma.alertEvent.findMany({ where: { shopId: ctx.shopId, resolvedAt: null } }));
    expect(open.map(({ alertType, message }) => [alertType, message])).toEqual([['LOW_STOCK', 'Rice is below minimum stock level (2 / 5).']]);
  });

  it('sends one email a day to each person, with everything that is low, and only when something is new', async () => {
    if (!E2E_DB_ENABLED) return;
    const { lowProduct, checkOn, emails } = await company();
    await checkOn(0);
    for (const name of ['Rice', 'Dal', 'Salt']) await lowProduct(name);
    await checkOn(1);
    const mailed = await emails();
    // The owner, and the address of the shop.
    expect(mailed).toHaveLength(2);
    for (const subjects of mailed) expect(subjects).toEqual([expect.stringMatching(/^Low stock: 4 products in E2E Plant/)]);

    await lowProduct('Tea');
    await checkOn(1);
    expect(await emails()).toEqual(mailed);
    await checkOn(2);
    await checkOn(3);
    for (const subjects of await emails()) expect(subjects.slice(1)).toEqual([expect.stringMatching(/^Low stock: 5 products in E2E Plant/)]);
  });

  it('sends nothing to a company that has never saved its email settings', async () => {
    if (!E2E_DB_ENABLED) return;
    const { lowProduct, checkOn, emails, alerts } = await company({ isSilent: true });
    await checkOn(0);
    await lowProduct('Rice');
    await checkOn(1);
    expect(await emails()).toEqual([]);
    expect((await alerts()).filter(({ isRead }) => !isRead)).toHaveLength(1);
  });

  it('keeps the button to the shops of the person, and the first daily check then still mails nobody', async () => {
    if (!E2E_DB_ENABLED) return;
    const { ctx, api, lowProduct, checkOn, alerts, emails } = await company();
    const second = ok<Row>(
      await api.post('/api/v1/shops').send({ shopNumber: `A${randomUUID().slice(0, 8)}`, shopName: 'Second', address: 'B Street', contactPerson: 'Lead', mobile: '+919000000008', email: `alc-${randomUUID().slice(0, 8)}@e2e.local` }),
    );
    await lowProduct('Rice', second.id);
    const email = `alc-${randomUUID().slice(0, 8)}@e2e.local`;
    await asSystem(async () => {
      const { id: roleId } = await prisma.role.findFirstOrThrow({ where: { name: RoleName.WAREHOUSE_STAFF } });
      await prisma.user.create({ data: { name: 'Keeper', email, passwordHash: await bcrypt.hash(PASSWORD, 4), roleId, shopId: ctx.shopId, isActive: true } });
    });
    const keeper = authed(app, (await login(app, email, PASSWORD)).accessToken);

    expect(ok<{ generated: number }>(await keeper.post('/api/v1/alerts/run-checks'))).toEqual({ generated: 1 });
    // Pressed twice within the hour, it answers the same and raises nothing twice.
    expect(ok<{ generated: number }>(await keeper.post('/api/v1/alerts/run-checks'))).toEqual({ generated: 1 });
    expect((await alerts()).map(({ shopId, isRead }) => [shopId, isRead])).toEqual([[ctx.shopId, false]]);

    await checkOn(1);
    expect((await alerts()).map(({ shopId, isRead }) => [shopId === ctx.shopId ? 'home' : 'second', isRead]).sort()).toEqual([['home', false], ['second', true]]);
    expect(await emails()).toEqual([]);
  });

  it('deletes notices past their time, and only alerts that are read and over', async () => {
    if (!E2E_DB_ENABLED) return;
    const { ctx } = await company();
    const notice = (title: string, expiresAt: Date) => ({ userId: ctx.user.id, companyId: ctx.companyId, title, message: title, type: 'LOW_STOCK' as const, module: 'INVENTORY' as const, expiresAt });
    const longAgo = daysFromNow(-100);
    const alert = (title: string, more: object) => ({ alertType: 'CONTRACT_EXPIRY' as const, title, message: title, shopId: ctx.shopId, triggeredAt: longAgo, ...more });
    await asSystem(async () => {
      await prisma.notification.createMany({ data: [notice('old', daysFromNow(-1)), notice('fresh', daysFromNow(5))] });
      // Without a record they are left out of the checks.
      await prisma.alertEvent.createMany({ data: [alert('over', { isRead: true, resolvedAt: longAgo }), alert('read and open', { isRead: true }), alert('over and unread', { resolvedAt: longAgo })] });
    });
    // Without the checks: nothing is raised and nobody is emailed, and the product of the fixture is low.
    await app.get(AlertChecksProcessor).cleanUp();
    expect(await asSystem(() => prisma.alertEvent.count({ where: { shopId: ctx.shopId, alertType: 'LOW_STOCK' } }))).toBe(0);
    const titles = await asSystem(async () => ({
      notices: (await prisma.notification.findMany({ where: { companyId: ctx.companyId } })).map(({ title }) => title),
      alerts: (await prisma.alertEvent.findMany({ where: { shopId: ctx.shopId, alertType: 'CONTRACT_EXPIRY' } })).map(({ title }) => title).sort(),
    }));
    expect(titles).toEqual({ notices: ['fresh'], alerts: ['over and unread', 'read and open'] });
  });
});
