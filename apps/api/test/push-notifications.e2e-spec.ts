import { randomUUID } from 'crypto';
import { createServer, type Server } from 'http';
import type { AddressInfo } from 'net';
import type { INestApplication } from '@nestjs/common';
import { BillingCycle, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import request = require('supertest');
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { deleteTestCompanies } from './helpers/delete-test-companies';
import { unwrap } from './helpers/e2e-http';
import { setModule } from './helpers/module-config';

type SignedIn = { accessToken: string; user: { id: string } };
type Sent = { to: string; title: string; body: string; data: Record<string, string> };
const PASSWORD = 'Push-Pass-2026!';

/** A time zone in which it is noon now, whenever the test runs: low stock does not ring at night. */
function zoneOfNoon(): string {
  const ahead = 12 - new Date().getUTCHours();
  return ahead === 0 ? 'UTC' : `Etc/GMT${ahead > 0 ? '-' : '+'}${Math.abs(ahead)}`;
}

/**
 * Mobile roadmap A12 over real HTTP and the real queue: a saved notification is pushed through
 * Expo's push service (a local stand-in here) to the person's phones that are still signed in,
 * with a fixed lock-screen phrase, following their settings; tokens Expo reports gone are cleared.
 * What HR is told comes only to a build that says it has the HR pages, and only to an Owner or HR.
 */
describe('Phone app: pushes (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let expo: Server;
  const received: Sent[] = [];
  const tag = randomUUID().slice(0, 6).toLowerCase();
  const created: string[] = [];
  const emails: string[] = [];
  const saved: Record<string, string | undefined> = {};
  const token = (name: string) => `ExponentPushToken[${name}-${tag}-0000000000]`;
  const LIVE = token('live');
  const SIGNED_OUT = token('signedout');
  const GONE = token('gone');
  let shopId: string;
  jest.setTimeout(120_000);

  const http = () => request(app.getHttpServer());
  const data = <T>(res: request.Response) => unwrap<T>(res.body) as T;
  const WITH_HR = 'onboarding,stocktake-reasons,hr';
  /** `capabilities`: what the build says it can handle; one from before the HR pages does not name them. */
  const phoneHeaders = (deviceId: string, capabilities = 'onboarding,stocktake-reasons') => ({ 'X-Client': 'mobile-app', 'X-Device-Id': deviceId, 'X-Client-Capabilities': capabilities });

  async function waitFor<T>(check: () => Promise<T | undefined> | T | undefined, what: string): Promise<T> {
    const until = Date.now() + 20_000;
    while (Date.now() < until) {
      const value = await check();
      if (value !== undefined) return value;
      await new Promise((r) => setTimeout(r, 200));
    }
    throw new Error(`Timed out waiting for ${what}`);
  }

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    expo = createServer((req, res) => {
      let raw = '';
      req.on('data', (c) => (raw += c));
      req.on('end', () => {
        const batch = JSON.parse(raw) as Sent[];
        received.push(...batch);
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ data: batch.map((m) => (m.to === GONE ? { status: 'error', message: 'not registered', details: { error: 'DeviceNotRegistered' } } : { status: 'ok', id: randomUUID() })) }));
      });
    });
    await new Promise<void>((r) => expo.listen(0, '127.0.0.1', r));
    const port = (expo.address() as AddressInfo).port;
    for (const [key, value] of Object.entries({ PUSH_PROVIDER: 'expo', EXPO_PUSH_URL: `http://127.0.0.1:${port}/push`, MFA_REQUIRED_ROLES: '' })) {
      saved[key] = process.env[key];
      process.env[key] = value;
    }
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    const company = await prisma.company.create({ data: { companyCode: `PU${tag.toUpperCase()}`, companyName: `Push ${tag}`, subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY, subscriptionEndsAt: new Date(Date.now() + 30 * 864e5) } });
    created.push(company.id);
    await prisma.tenantRegionalSettings.create({ data: { companyId: company.id, timeZone: zoneOfNoon() } });
    shopId = (await prisma.shop.create({ data: { companyId: company.id, shopNumber: `PU-${tag}`, shopName: `Shop ${tag}`, address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `pu-shop-${tag}@e2e.local` } })).id;
  });

  afterAll(async () => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    if (app) {
      await prisma.user.deleteMany({ where: { email: { in: emails } } }).catch(() => undefined);
      await deleteTestCompanies(prisma, created);
      await app.close();
    }
    if (expo) await new Promise((r) => expo.close(r));
  });

  async function person(name: string, role: RoleName, { isHr = false } = {}) {
    const { id: roleId } = await prisma.role.findFirstOrThrow({ where: { name: role } });
    const email = `pu-${name}-${tag}@e2e.local`;
    emails.push(email);
    const user = await prisma.user.create({ data: { name: `Push ${name}`, email, passwordHash: await bcrypt.hash(PASSWORD, 4), roleId, shopId } });
    if (isHr) await prisma.companyMembership.updateMany({ where: { userId: user.id }, data: { isHr } });
    return user;
  }
  async function phone(email: string, deviceId: string, pushToken: string, capabilities?: string) {
    const headers = phoneHeaders(deviceId, capabilities);
    const signedIn = data<SignedIn>(await http().post('/api/v1/auth/mobile/login').set(headers).send({ email, password: PASSWORD }).expect(201));
    const auth = { ...headers, Authorization: `Bearer ${signedIn.accessToken}` };
    await http().post('/api/v1/devices/register').set(auth).send({ deviceId, deviceName: 'Pixel 8', platform: 'ANDROID', pushToken }).expect(201);
    return { ...signedIn, auth, deviceId };
  }
  const notify = (auth: Record<string, string>, userId: string, type: string, module: string, title: string) =>
    http().post('/api/v1/notifications').set(auth).send({ userId, title, message: `${title} (details)`, type, module, deepLink: '/goods-receipts/abc' }).expect(201);

  it('pushes to signed-in phones only, with a fixed phrase, and clears gone tokens', async () => {
    if (!E2E_DB_ENABLED) return;
    const user = await person('owner', RoleName.OWNER);
    const live = await phone(user.email, `pu-live-${tag}`, LIVE);
    const out = await phone(user.email, `pu-out-${tag}`, SIGNED_OUT);
    await phone(user.email, `pu-gone-${tag}`, GONE);
    // The second phone signs out: it must get no more pushes.
    await prisma.session.updateMany({ where: { userId: user.id, deviceId: out.deviceId }, data: { revokedAt: new Date() } });

    const n = data<{ id: string }>(await notify(live.auth, user.id, 'LOW_STOCK', 'INVENTORY', 'Low stock: Widget 42 at Main Shop'));
    const mine = await waitFor(() => {
      const got = received.filter((m) => m.data.notificationId === n.id);
      return got.length >= 2 ? got : undefined;
    }, 'the pushes');
    expect(mine.map((m) => m.to).sort()).toEqual([GONE, LIVE].sort());
    for (const m of mine) {
      expect(m.title).toBe('Stock is running low');
      expect(m.body).toBe('Open SoftdigitIMS to see it.');
      expect(JSON.stringify(m)).not.toContain('Widget');
      expect(m.data).toMatchObject({ notificationId: n.id, deepLink: '/goods-receipts/abc' });
    }
    expect(received.some((m) => m.to === SIGNED_OUT)).toBe(false);
    await waitFor(async () => {
      const row = await prisma.deviceRegistration.findFirst({ where: { userId: user.id, deviceId: `pu-gone-${tag}` } });
      return row?.pushToken === null ? true : undefined;
    }, 'the gone token to be cleared');

    // A second product within the hour stands in the inbox and does not ring again. The jobs run one after another, so what comes after it has rung.
    const dal = data<{ id: string }>(await notify(live.auth, user.id, 'CRITICAL_STOCK', 'INVENTORY', 'Out of stock: Dal'));
    const after = data<{ id: string }>(await notify(live.auth, user.id, 'GOODS_RECEIPT_CREATED', 'GOODS_RECEIPT', 'GR-0000 received'));
    await waitFor(() => received.find((m) => m.data.notificationId === after.id), 'the push after the second product');
    expect(received.some((m) => m.data.notificationId === dal.id)).toBe(false);

    // Their settings: low stock off. A low-stock notification is not pushed; a goods receipt still is.
    await http().put('/api/v1/notifications/preferences/my').set(live.auth).send({ lowStockAlert: false }).expect(200);
    const quiet = data<{ id: string }>(await notify(live.auth, user.id, 'LOW_STOCK', 'INVENTORY', 'Low stock again'));
    const gr = data<{ id: string }>(await notify(live.auth, user.id, 'GOODS_RECEIPT_CREATED', 'GOODS_RECEIPT', 'GR-0001 received'));
    const grPush = await waitFor(() => received.find((m) => m.data.notificationId === gr.id), 'the goods receipt push');
    expect(grPush).toMatchObject({ to: LIVE, title: 'Goods received' });
    expect(received.some((m) => m.data.notificationId === quiet.id)).toBe(false);

    // This build has no HR pages: no push of an HR notice, and the phone neither lists, counts nor marks it. The website does.
    const hr = data<{ id: string }>(await notify(live.auth, user.id, 'HR_BANK_CHANGED', 'APPROVAL', 'A bank account waits'));
    const invoiceId = '0f4b8a52-6d1e-4c3a-9b57-2e8f1c6a4d90';
    const named = data<{ id: string }>(
      await http().post('/api/v1/notifications').set(live.auth)
        .send({ userId: user.id, title: 'Invoice overdue', message: 'late', type: 'INVOICE_OVERDUE', module: 'SYSTEM', referenceType: 'invoice', referenceId: invoiceId })
        .expect(201),
    );
    const namedPush = await waitFor(() => received.find((m) => m.data.notificationId === named.id), 'the push that names its record');
    expect(namedPush.data).toMatchObject({ referenceType: 'invoice', referenceId: invoiceId });
    expect(received.some((m) => m.data.notificationId === hr.id)).toBe(false);

    type Inbox = { data: Array<{ id: string }>; total: number; unreadCount: number };
    const inbox = async (auth: Record<string, string>) => data<Inbox>(await http().get('/api/v1/notifications?limit=50').set(auth).expect(200));
    const onPhone = await inbox(live.auth);
    expect(onPhone.data.map((row) => row.id)).not.toContain(hr.id);
    const signedIn = data<SignedIn>(await http().post('/api/v1/auth/login').send({ email: user.email, password: PASSWORD }).expect(201));
    const website = { Authorization: `Bearer ${signedIn.accessToken}` };
    const onWebsite = await inbox(website);
    expect(onWebsite.data.map((row) => row.id)).toContain(hr.id);
    expect(onWebsite.total).toBe(onPhone.total + 1);

    await http().patch('/api/v1/notifications/read-all').set(live.auth).expect(200);
    expect(await prisma.notification.findUniqueOrThrow({ where: { id: hr.id } })).toMatchObject({ isRead: false });
  });

  it('tells an Owner and somebody who works only for HR what HR is told, in a build with the HR pages and in no other', async () => {
    if (!E2E_DB_ENABLED) return;
    await prisma.role.createMany({ data: [{ name: RoleName.STAFF, permissions: [] }], skipDuplicates: true });
    const [boss, hr, admin] = [await person('boss', RoleName.OWNER), await person('hr', RoleName.STAFF, { isHr: true }), await person('admin', RoleName.ADMIN)];
    const tokens = { old: token('old'), fresh: token('fresh'), hr: token('hr'), admin: token('admin') };
    const old = await phone(boss.email, `pu-old-${tag}`, tokens.old);
    const fresh = await phone(boss.email, `pu-fresh-${tag}`, tokens.fresh, WITH_HR);
    const ofHr = await phone(hr.email, `pu-hr-${tag}`, tokens.hr, WITH_HR);
    const ofAdmin = await phone(admin.email, `pu-admin-${tag}`, tokens.admin, WITH_HR);

    // A bank account, because what is less urgent waits for the morning and this test can run at night.
    const bankNotice = async (userId: string) => data<{ id: string }>(
      await http().post('/api/v1/notifications').set(fresh.auth)
        .send({ userId, title: 'Bank details changed', message: 'Meena changed the bank details of Ravi', type: 'HR_BANK_CHANGED', module: 'SYSTEM', deepLink: '/hr/history' })
        .expect(201),
    ).id;
    const notices = { boss: await bankNotice(boss.id), hr: await bankNotice(hr.id), admin: await bankNotice(admin.id) };
    // The jobs run one after another: when this one arrives, those before it are done.
    const last = data<{ id: string }>(await notify(fresh.auth, admin.id, 'GOODS_RECEIPT_CREATED', 'GOODS_RECEIPT', 'GR-0002 received'));
    await waitFor(() => received.find((m) => m.data.notificationId === last.id), 'the last push');
    const told = received.filter((m) => Object.values(notices).includes(m.data.notificationId));
    expect(told.map((m) => [m.to, m.title]).sort()).toEqual([tokens.fresh, tokens.hr].map((to) => [to, 'Bank details of staff were changed']).sort());
    expect(JSON.stringify(told)).not.toMatch(/Meena|Ravi/);

    const unread = async (auth: Record<string, string>) => data<{ count: number }>(await http().get('/api/v1/notifications/unread/count').set(auth).expect(200)).count;
    const listed = async (auth: Record<string, string>) => data<{ data: Array<{ id: string }> }>(await http().get('/api/v1/notifications?limit=50').set(auth).expect(200)).data.map(({ id }) => id);
    expect([await unread(fresh.auth), await unread(old.auth), await unread(ofHr.auth), await unread(ofAdmin.auth)]).toEqual([1, 0, 1, 1]);
    expect([await listed(fresh.auth), await listed(old.auth), await listed(ofHr.auth), await listed(ofAdmin.auth)]).toEqual([[notices.boss], [], [notices.hr], [last.id]]);

    const isRead = async () => (await prisma.notification.findUniqueOrThrow({ where: { id: notices.boss } })).isRead;
    await http().patch('/api/v1/notifications/read-all').set(old.auth).expect(200);
    expect(await isRead()).toBe(false);
    await http().patch('/api/v1/notifications/read-all').set(fresh.auth).expect(200);
    expect(await isRead()).toBe(true);

    // An older build put back on the phone: its next start takes the HR pages off the registration.
    const registration = () => prisma.deviceRegistration.findFirstOrThrow({ where: { userId: boss.id, deviceId: fresh.deviceId } });
    expect((await registration()).capabilities).toEqual(['onboarding', 'hr']);
    await http().post('/api/v1/devices/register').set({ ...fresh.auth, ...phoneHeaders(fresh.deviceId) }).send({ deviceId: fresh.deviceId, deviceName: 'Pixel 8', platform: 'ANDROID' }).expect(201);
    expect(await registration()).toMatchObject({ capabilities: ['onboarding'], pushToken: tokens.fresh });
  });

  it('tells of a lead only who may open the CRM, in a build with its pages, without a name, and not once it is switched off', async () => {
    if (!E2E_DB_ENABLED) return;
    const [boss, seller, keeper] = [await person('crm-boss', RoleName.OWNER), await person('seller', RoleName.SALES), await person('keeper', RoleName.WAREHOUSE_STAFF)];
    const WITH_CRM = `${WITH_HR},crm`;
    const tokens = { boss: token('crmboss'), old: token('crmold'), seller: token('crmnew'), keeper: token('keeper') };
    const office = await phone(boss.email, `pu-crmboss-${tag}`, tokens.boss);
    await phone(seller.email, `pu-crmold-${tag}`, tokens.old, WITH_HR);
    await phone(seller.email, `pu-crmnew-${tag}`, tokens.seller, WITH_CRM);
    await phone(keeper.email, `pu-keeper-${tag}`, tokens.keeper, WITH_CRM);
    const leadLink = '/crm/leads/0f4b8a52-6d1e-4c3a-9b57-2e8f1c6a4d90';
    const leadNotice = async (userId: string) => data<{ id: string }>(
      await http().post('/api/v1/notifications').set(office.auth)
        .send({ userId, title: 'Follow up: Ravi Kumar', message: 'Send the price first', type: 'LEAD_FOLLOW_UP_DUE', module: 'CRM', deepLink: leadLink })
        .expect(201),
    ).id;
    /** Everything that was sent before a push that always goes, as the jobs run one after another. */
    const pushed = async (ids: string[]) => {
      const last = data<{ id: string }>(await notify(office.auth, boss.id, 'GOODS_RECEIPT_CREATED', 'GOODS_RECEIPT', 'GR received'));
      await waitFor(() => received.find((m) => m.data.notificationId === last.id), 'the last push');
      return received.filter((m) => ids.includes(m.data.notificationId));
    };
    const told = await pushed([await leadNotice(seller.id), await leadNotice(keeper.id)]);
    expect(told.map((m) => [m.to, m.title, m.data.deepLink])).toEqual([[tokens.seller, 'A follow-up is due', leadLink]]);
    expect(JSON.stringify(told)).not.toMatch(/Ravi|price/);

    await setModule(app, { companyId: created[0], user: { id: boss.id } as never }, 'crm', false);
    expect(await pushed([await leadNotice(seller.id)])).toEqual([]);
  });
});
