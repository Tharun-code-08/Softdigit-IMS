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

type SignedIn = { accessToken: string; user: { id: string } };
type Sent = { to: string; title: string; body: string; data: Record<string, string> };
const PASSWORD = 'Push-Pass-2026!';

/**
 * Mobile roadmap A12 over real HTTP and the real queue: a saved notification is pushed through
 * Expo's push service (a local stand-in here) to the person's phones that are still signed in,
 * with a fixed lock-screen phrase, following their settings; tokens Expo reports gone are cleared.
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
  const phoneHeaders = (deviceId: string) => ({ 'X-Client': 'mobile-app', 'X-Device-Id': deviceId });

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

  async function owner() {
    const role = await prisma.role.findFirstOrThrow({ where: { name: RoleName.OWNER } });
    const email = `pu-owner-${tag}@e2e.local`;
    emails.push(email);
    return prisma.user.create({ data: { name: 'Push owner', email, passwordHash: await bcrypt.hash(PASSWORD, 4), roleId: role.id, shopId } });
  }
  async function phone(email: string, deviceId: string, pushToken: string) {
    const signedIn = data<SignedIn>(await http().post('/api/v1/auth/mobile/login').set(phoneHeaders(deviceId)).send({ email, password: PASSWORD }).expect(201));
    const auth = { ...phoneHeaders(deviceId), Authorization: `Bearer ${signedIn.accessToken}` };
    await http().post('/api/v1/devices/register').set(auth).send({ deviceId, deviceName: 'Pixel 8', platform: 'ANDROID', pushToken }).expect(201);
    return { ...signedIn, auth, deviceId };
  }
  const notify = (auth: Record<string, string>, userId: string, type: string, module: string, title: string) =>
    http().post('/api/v1/notifications').set(auth).send({ userId, title, message: `${title} (details)`, type, module, deepLink: '/goods-receipts/abc' }).expect(201);

  it('pushes to signed-in phones only, with a fixed phrase, and clears gone tokens', async () => {
    if (!E2E_DB_ENABLED) return;
    const user = await owner();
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

    // Their settings: low stock off. A low-stock notification is not pushed; a goods receipt still is.
    await http().put('/api/v1/notifications/preferences/my').set(live.auth).send({ lowStockAlert: false }).expect(200);
    const quiet = data<{ id: string }>(await notify(live.auth, user.id, 'LOW_STOCK', 'INVENTORY', 'Low stock again'));
    const gr = data<{ id: string }>(await notify(live.auth, user.id, 'GOODS_RECEIPT_CREATED', 'GOODS_RECEIPT', 'GR-0001 received'));
    const grPush = await waitFor(() => received.find((m) => m.data.notificationId === gr.id), 'the goods receipt push');
    expect(grPush).toMatchObject({ to: LIVE, title: 'Goods received' });
    expect(received.some((m) => m.data.notificationId === quiet.id)).toBe(false);

    // An HR notice does not belong to this app: no push, and the phone neither lists, counts nor marks it. The website does.
    const hr = data<{ id: string }>(await notify(live.auth, user.id, 'HR_PAY_CHANGED', 'APPROVAL', 'Pay was changed'));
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
});
