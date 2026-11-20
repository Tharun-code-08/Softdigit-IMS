import { randomUUID } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import { BillingCycle, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import request = require('supertest');
import { CSRF_COOKIE_NAME } from '../src/common/guards/csrf.guard';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { deleteTestCompanies } from './helpers/delete-test-companies';
import { authed, unwrap } from './helpers/e2e-http';

type Company = { companyId: string; shopId: string; ownerEmail: string; ownerId: string };
type Session = { accessToken: string; cookieHeader: string; csrf: string; user: { companyId: string | null; role: string; workspaces?: Array<{ companyId: string; active: boolean }> } };

/**
 * Multi-workspace slice 4c over real HTTP: a person in companies A and B signs in to their
 * last-used one, switches with the session cookie and CSRF, sees B as B sees them, and an
 * admin's per-company removal or suspension changes only that company.
 */
describe('Workspace switching (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let a: Company;
  let b: Company;
  let personId: string;
  const password = 'Mw-Switch-Pass-2026!';
  const personEmail = `ws-person-${randomUUID().slice(0, 8)}@e2e.local`;
  const created: string[] = [];
  jest.setTimeout(120_000);

  const cookiesOf = (res: request.Response) => {
    const jar = (res.get('Set-Cookie') as string[] | undefined) ?? [];
    const header = jar.map((c) => c.split(';')[0]).join('; ');
    const csrf = jar.map((c) => c.split(';')[0]).find((c) => c.startsWith(`${CSRF_COOKIE_NAME}=`))?.split('=').slice(1).join('=') ?? '';
    return { header, csrf: decodeURIComponent(csrf) };
  };
  const signIn = async (email: string, expect = 201): Promise<Session> => {
    const res = await request(app.getHttpServer()).post('/api/v1/auth/login').send({ email, password }).expect(expect);
    const { header, csrf } = cookiesOf(res);
    const data = unwrap<Session['user'] & { accessToken: string; user: Session['user'] }>(res.body) as unknown as { accessToken: string; user: Session['user'] };
    return { accessToken: data?.accessToken, cookieHeader: header, csrf, user: data?.user };
  };
  const switchTo = (session: Session, companyId: string) =>
    request(app.getHttpServer())
      .post('/api/v1/auth/workspaces/switch')
      .set('Authorization', `Bearer ${session.accessToken}`)
      .set('Cookie', session.cookieHeader)
      .set('X-CSRF-Token', session.csrf)
      .send({ companyId });

  const createCompany = async (): Promise<Company> => {
    const tag = randomUUID().slice(0, 8).toUpperCase();
    const owner = await prisma.role.findFirstOrThrow({ where: { name: RoleName.OWNER } });
    const company = await prisma.company.create({ data: { companyCode: `WS-${tag}`, companyName: `Switch ${tag}`, subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY, subscriptionEndsAt: new Date(Date.now() + 30 * 864e5) } });
    created.push(company.id);
    const shop = await prisma.shop.create({ data: { companyId: company.id, shopNumber: `WS-${tag}`, shopName: `Shop ${tag}`, address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `ws-${tag.toLowerCase()}@e2e.local` } });
    const ownerEmail = `ws-owner-${tag.toLowerCase()}@e2e.local`;
    const user = await prisma.user.create({ data: { name: `Owner ${tag}`, email: ownerEmail, passwordHash: await bcrypt.hash(password, 4), roleId: owner.id, shopId: shop.id } });
    return { companyId: company.id, shopId: shop.id, ownerEmail, ownerId: user.id };
  };

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.MFA_REQUIRED_ROLES = '';
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    a = await createCompany();
    b = await createCompany();
    const admin = await prisma.role.findFirstOrThrow({ where: { name: RoleName.ADMIN } });
    const sales = await prisma.role.findFirstOrThrow({ where: { name: RoleName.SALES } });
    const p = await prisma.user.create({ data: { name: 'Switching person', email: personEmail, passwordHash: await bcrypt.hash(password, 4), roleId: admin.id, shopId: a.shopId } });
    personId = p.id;
    await prisma.companyMembership.create({ data: { userId: p.id, companyId: b.companyId, roleId: sales.id, defaultShopId: b.shopId, joinedAt: new Date(Date.now() + 1000) } });
  });

  afterAll(async () => {
    if (!app) return;
    await prisma.companyMembership.deleteMany({ where: { companyId: { in: created } } });
    await deleteTestCompanies(prisma, created);
    await app.close();
  });

  it('signs in to the last-used workspace and lists both', async () => {
    if (!E2E_DB_ENABLED) return;
    const session = await signIn(personEmail);
    expect(session.user).toMatchObject({ companyId: a.companyId, role: RoleName.ADMIN });
    expect(session.user.workspaces?.map((w) => [w.companyId, w.active])).toEqual([[a.companyId, true], [b.companyId, false]]);
  });

  it('switches to B: new token for B, B’s role and permissions, B as the next sign-in default', async () => {
    if (!E2E_DB_ENABLED) return;
    const session = await signIn(personEmail);
    await switchTo({ ...session, csrf: 'wrong' }, b.companyId).expect(403);
    const res = await switchTo(session, b.companyId).expect(201);
    const switched = unwrap<{ accessToken: string; user: Session['user'] }>(res.body);
    expect(switched.user).toMatchObject({ companyId: b.companyId, role: RoleName.SALES });
    // The old access token still names A; the new one works in B with B's role.
    const me = unwrap<{ companyId: string; role: string }>((await authed(app, switched.accessToken).get('/api/v1/auth/me').expect(200)).body);
    expect(me).toMatchObject({ companyId: b.companyId, role: RoleName.SALES });
    await authed(app, switched.accessToken).get('/api/v1/users').expect(403); // SALES in B cannot manage users
    const again = await signIn(personEmail);
    expect(again.user.companyId).toBe(b.companyId);
    // Back to A for the next tests.
    await switchTo(again, a.companyId).expect(201);
  });

  it('refuses a company the person does not belong to', async () => {
    if (!E2E_DB_ENABLED) return;
    const session = await signIn(personEmail);
    const outsider = await createCompany();
    await switchTo(session, outsider.companyId).expect(403);
  });

  it('B removes the person: their B session stops, A is untouched, sign-in falls back to A', async () => {
    if (!E2E_DB_ENABLED) return;
    const session = await signIn(personEmail);
    const res = await switchTo(session, b.companyId).expect(201);
    const inB = unwrap<{ accessToken: string }>(res.body).accessToken;
    const bOwner = await signIn(b.ownerEmail);
    await authed(app, bOwner.accessToken).delete(`/api/v1/users/${personId}`).expect(200);
    await authed(app, inB).get('/api/v1/auth/me').expect(401);
    const account = await prisma.user.findUniqueOrThrow({ where: { id: personId } });
    expect(account.isActive).toBe(true);
    expect(account.deletedAt).toBeNull();
    const again = await signIn(personEmail);
    expect(again.user).toMatchObject({ companyId: a.companyId, role: RoleName.ADMIN });
    expect(again.user.workspaces?.map((w) => w.companyId)).toEqual([a.companyId]);
    // B no longer lists them.
    const bList = unwrap<{ email: string }[]>((await authed(app, bOwner.accessToken).get('/api/v1/users').expect(200)).body);
    expect(bList.map((u) => u.email)).not.toContain(personEmail);
  });

  it('A suspends the person too: they belong nowhere active, so sign-in says so', async () => {
    if (!E2E_DB_ENABLED) return;
    const aOwner = await signIn(a.ownerEmail);
    await authed(app, aOwner.accessToken).patch(`/api/v1/users/${personId}`).send({ isActive: false }).expect(200);
    const shown = unwrap<{ email: string; isActive: boolean }[]>((await authed(app, aOwner.accessToken).get('/api/v1/users').expect(200)).body).find((u) => u.email === personEmail);
    expect(shown?.isActive).toBe(false);
    const refused = await request(app.getHttpServer()).post('/api/v1/auth/login').send({ email: personEmail, password }).expect(403);
    expect(JSON.stringify(refused.body)).toContain('not a member of any workspace');
    // Reactivated, they are back in A.
    await authed(app, aOwner.accessToken).patch(`/api/v1/users/${personId}`).send({ isActive: true }).expect(200);
    const back = await signIn(personEmail);
    expect(back.user.companyId).toBe(a.companyId);
  });

  it('last-used lives on the membership: switching and signing in never write the account row', async () => {
    if (!E2E_DB_ENABLED) return;
    const before = await prisma.user.findUniqueOrThrow({ where: { id: personId }, select: { shopId: true, roleId: true } });
    const aOwner = await signIn(a.ownerEmail);
    // Give the person a second workspace again (they were removed from B above).
    const sales = await prisma.role.findFirstOrThrow({ where: { name: RoleName.SALES } });
    await prisma.companyMembership.update({ where: { userId_companyId: { userId: personId, companyId: b.companyId } }, data: { status: 'ACTIVE', removedAt: null, roleId: sales.id } });
    const session = await signIn(personEmail);
    await switchTo(session, b.companyId).expect(201);
    const memberships = await prisma.companyMembership.findMany({ where: { userId: personId }, select: { companyId: true, lastUsedAt: true } });
    const usedAt = (id: string) => memberships.find((m) => m.companyId === id)?.lastUsedAt?.getTime() ?? 0;
    expect(usedAt(b.companyId)).toBeGreaterThan(usedAt(a.companyId));
    expect((await signIn(personEmail)).user).toMatchObject({ companyId: b.companyId, role: RoleName.SALES });
    expect(await prisma.user.findUniqueOrThrow({ where: { id: personId }, select: { shopId: true, roleId: true } })).toEqual(before);
    void aOwner;
  });
});
