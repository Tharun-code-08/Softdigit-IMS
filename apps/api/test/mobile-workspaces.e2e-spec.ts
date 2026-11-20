import { randomUUID } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import { BillingCycle, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import request = require('supertest');
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { deleteTestCompanies } from './helpers/delete-test-companies';
import { unwrap } from './helpers/e2e-http';

type Company = { companyId: string; shopId: string; code: string };
type MobileAuth = { accessToken: string; refreshToken: string; user: { companyId: string | null; role: string; workspaces?: Array<{ companyId: string; active: boolean }> } };

/**
 * Multi-workspace slice 4e over real HTTP: the mobile app's company code chooses which of
 * the person's workspaces a sign-in opens, a code they are not an active member of is
 * refused like a wrong password, and the in-app switch moves the session with the refresh
 * token in the body.
 */
describe('Mobile workspaces (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let a: Company;
  let b: Company;
  let c: Company;
  const password = 'Mw-Mobile-Pass-2026!';
  const email = `mw-person-${randomUUID().slice(0, 8)}@e2e.local`;
  const created: string[] = [];
  jest.setTimeout(120_000);

  const mobileLogin = (companyCode?: string) =>
    request(app.getHttpServer()).post('/api/v1/auth/mobile/login').send({ email, password, companyCode });
  const body = (res: request.Response) => unwrap<MobileAuth>(res.body) as MobileAuth;

  const createCompany = async (): Promise<Company> => {
    const tag = randomUUID().slice(0, 6).toUpperCase();
    const company = await prisma.company.create({ data: { companyCode: `MW${tag}`, companyName: `Mobile ${tag}`, subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY, subscriptionEndsAt: new Date(Date.now() + 30 * 864e5) } });
    created.push(company.id);
    const shop = await prisma.shop.create({ data: { companyId: company.id, shopNumber: `MW-${tag}`, shopName: `Shop ${tag}`, address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `mw-${tag.toLowerCase()}@e2e.local` } });
    return { companyId: company.id, shopId: shop.id, code: company.companyCode };
  };

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.MFA_REQUIRED_ROLES = '';
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    a = await createCompany();
    b = await createCompany();
    c = await createCompany();
    const admin = await prisma.role.findFirstOrThrow({ where: { name: RoleName.ADMIN } });
    const sales = await prisma.role.findFirstOrThrow({ where: { name: RoleName.SALES } });
    const person = await prisma.user.create({ data: { name: 'Mobile person', email, passwordHash: await bcrypt.hash(password, 4), roleId: admin.id, shopId: a.shopId } });
    await prisma.companyMembership.create({ data: { userId: person.id, companyId: b.companyId, roleId: sales.id, defaultShopId: b.shopId } });
    await prisma.companyMembership.create({ data: { userId: person.id, companyId: c.companyId, roleId: sales.id, defaultShopId: c.shopId, status: 'SUSPENDED' } });
  });

  afterAll(async () => {
    if (!app) return;
    await prisma.companyMembership.deleteMany({ where: { companyId: { in: created } } });
    await deleteTestCompanies(prisma, created);
    await app.close();
  });

  it("B's code (lower case) opens B with B's role; both workspaces are listed", async () => {
    if (!E2E_DB_ENABLED) return;
    const res = await mobileLogin(b.code.toLowerCase());
    expect(res.status).toBe(201);
    const auth = body(res);
    expect(auth.user).toMatchObject({ companyId: b.companyId, role: RoleName.SALES });
    expect(auth.user.workspaces?.map((w) => w.companyId).sort()).toEqual([a.companyId, b.companyId].sort());
  });

  it("A's code opens A again", async () => {
    if (!E2E_DB_ENABLED) return;
    const auth = body(await mobileLogin(a.code).expect(201));
    expect(auth.user).toMatchObject({ companyId: a.companyId, role: RoleName.ADMIN });
  });

  it('a code where the person is suspended, or an unknown one, is refused like a wrong password', async () => {
    if (!E2E_DB_ENABLED) return;
    for (const code of [c.code, 'NOSUCHCODE']) {
      const res = await mobileLogin(code);
      expect(res.status).toBe(401);
      expect(JSON.stringify(res.body)).toContain('Invalid credentials');
    }
  });

  it('the in-app switch moves the session to B with the refresh token in the body', async () => {
    if (!E2E_DB_ENABLED) return;
    const signedIn = body(await mobileLogin(a.code).expect(201));
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/mobile/workspaces/switch')
      .set('Authorization', `Bearer ${signedIn.accessToken}`)
      .send({ companyId: b.companyId, refreshToken: signedIn.refreshToken });
    expect(res.status).toBe(201);
    const switched = body(res);
    expect(switched.user).toMatchObject({ companyId: b.companyId, role: RoleName.SALES });
    expect(switched.refreshToken).toBeTruthy();
    await request(app.getHttpServer()).get('/api/v1/auth/me').set('Authorization', `Bearer ${switched.accessToken}`).expect(200);
    // Switching to the suspended one is refused.
    const refused = await request(app.getHttpServer())
      .post('/api/v1/auth/mobile/workspaces/switch')
      .set('Authorization', `Bearer ${switched.accessToken}`)
      .send({ companyId: c.companyId, refreshToken: switched.refreshToken });
    expect(refused.status).toBe(403);
  });
});
