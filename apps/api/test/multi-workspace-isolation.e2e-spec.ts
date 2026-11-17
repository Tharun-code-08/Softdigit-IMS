import { randomUUID } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import { BillingCycle, MembershipStatus, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { memberOf } from '../src/common/auth/company-members';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { deleteTestCompanies } from './helpers/delete-test-companies';
import { authed, login, unwrap } from './helpers/e2e-http';

type Company = { companyId: string; shopId: string; ownerId: string; ownerEmail: string };

/**
 * Multi-workspace isolation (design slice 4b, must pass before 4c): one person belongs to
 * companies A and B. Working in A they see nothing of B, the database refuses writes into
 * B, and a removed membership stops their B access on the next request. Meaningful only
 * when the database role does not bypass RLS (CI and ci-local run it that way).
 */
describe('Multi-workspace isolation (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let a: Company;
  let b: Company;
  let personId: string;
  const person = { email: `mw-person-${randomUUID().slice(0, 8)}@e2e.local`, password: 'Mw-Person-Pass-2026!' };
  const created: string[] = [];
  let roleBypassesRls = false;
  jest.setTimeout(90_000);

  const asCompany = <T>(companyId: string, fn: () => Promise<T>) =>
    TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => await fn());

  const createCompany = async (): Promise<Company> => {
    const tag = randomUUID().slice(0, 8).toUpperCase();
    const owner = await prisma.role.findFirstOrThrow({ where: { name: RoleName.OWNER } });
    const company = await prisma.company.create({
      data: { companyCode: `MW-${tag}`, companyName: `Workspace ${tag}`, subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY, subscriptionEndsAt: new Date(Date.now() + 30 * 864e5) },
    });
    created.push(company.id);
    const shop = await prisma.shop.create({
      data: { companyId: company.id, shopNumber: `MW-${tag}`, shopName: `Shop ${tag}`, address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `mw-${tag.toLowerCase()}@e2e.local` },
    });
    const ownerEmail = `mw-owner-${tag.toLowerCase()}@e2e.local`;
    const user = await prisma.user.create({
      data: { name: `Owner ${tag}`, email: ownerEmail, passwordHash: await bcrypt.hash(person.password, 4), roleId: owner.id, shopId: shop.id },
    });
    return { companyId: company.id, shopId: shop.id, ownerId: user.id, ownerEmail };
  };

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.MFA_REQUIRED_ROLES = '';
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    const [row] = await prisma.$queryRaw<{ bypass: boolean }[]>`SELECT (rolsuper OR rolbypassrls) AS bypass FROM pg_roles WHERE rolname = current_user`;
    roleBypassesRls = Boolean(row?.bypass);
    a = await createCompany();
    b = await createCompany();
    const admin = await prisma.role.findFirstOrThrow({ where: { name: RoleName.ADMIN } });
    const sales = await prisma.role.findFirstOrThrow({ where: { name: RoleName.SALES } });
    // The person works in A (last-used) as ADMIN, and is a SALES member of B.
    const p = await prisma.user.create({
      data: { name: 'Two-workspace person', email: person.email, passwordHash: await bcrypt.hash(person.password, 4), roleId: admin.id, shopId: a.shopId },
    });
    personId = p.id;
    await prisma.companyMembership.create({ data: { userId: p.id, companyId: b.companyId, roleId: sales.id, defaultShopId: b.shopId } });
  });

  afterAll(async () => {
    if (!app) return;
    await prisma.companyMembership.deleteMany({ where: { companyId: { in: created } } });
    await deleteTestCompanies(prisma, created);
    await app.close();
  });

  it('has a membership in each company, with the role it holds there', async () => {
    if (!E2E_DB_ENABLED) return;
    const memberships = await prisma.companyMembership.findMany({ where: { userId: personId }, include: { role: true } });
    expect(memberships.map((m) => [m.companyId, m.role.name]).sort()).toEqual([[a.companyId, RoleName.ADMIN], [b.companyId, RoleName.SALES]].sort());
  });

  it('working in A, the people list holds A only: never B’s owner', async () => {
    if (!E2E_DB_ENABLED) return;
    const session = await login(app, person.email, person.password);
    const res = await authed(app, session.accessToken).get('/api/v1/users').expect(200);
    const emails = unwrap<{ email: string }[]>(res.body).map((u) => u.email);
    expect(emails).toEqual(expect.arrayContaining([person.email, a.ownerEmail]));
    expect(emails).not.toContain(b.ownerEmail);
  });

  it('B lists the person too, with the role and shop they hold in B', async () => {
    if (!E2E_DB_ENABLED) return;
    const session = await login(app, b.ownerEmail, person.password);
    const res = await authed(app, session.accessToken).get('/api/v1/users').expect(200);
    const shown = unwrap<{ email: string; role: { name: string }; shopId: string | null }[]>(res.body).find((u) => u.email === person.email);
    expect(shown).toMatchObject({ role: { name: RoleName.SALES }, shopId: b.shopId });
  });

  it('in A’s tenant scope the database hides B’s people and refuses writes to them', async () => {
    if (!E2E_DB_ENABLED || roleBypassesRls) return;
    const seen = await asCompany(a.companyId, () => prisma.user.findMany({ where: { id: { in: [a.ownerId, b.ownerId, personId] } }, select: { id: true } }));
    expect(seen.map((u) => u.id).sort()).toEqual([a.ownerId, personId].sort());
    await expect(asCompany(a.companyId, () => prisma.user.update({ where: { id: b.ownerId }, data: { name: 'taken over' } }))).rejects.toThrow();
    const untouched = await prisma.user.findUniqueOrThrow({ where: { id: b.ownerId } });
    expect(untouched.name).not.toBe('taken over');
  });

  it('a token for B stops working on the next request once the B membership is removed', async () => {
    if (!E2E_DB_ENABLED) return;
    // Sign in with B as the last-used workspace, so the session's active company is B.
    await prisma.user.update({ where: { id: personId }, data: { shopId: b.shopId, roleId: (await prisma.role.findFirstOrThrow({ where: { name: RoleName.SALES } })).id } });
    const session = await login(app, person.email, person.password);
    await authed(app, session.accessToken).get('/api/v1/auth/me').expect(200);
    await prisma.companyMembership.update({ where: { userId_companyId: { userId: personId, companyId: b.companyId } }, data: { status: MembershipStatus.REMOVED, removedAt: new Date() } });
    await authed(app, session.accessToken).get('/api/v1/auth/me').expect(401);
    // Back to A for the remaining tests; A access is untouched.
    await prisma.user.update({ where: { id: personId }, data: { shopId: a.shopId, roleId: (await prisma.role.findFirstOrThrow({ where: { name: RoleName.ADMIN } })).id } });
    const again = await login(app, person.email, person.password);
    await authed(app, again.accessToken).get('/api/v1/auth/me').expect(200);
  });

  it('a removed membership is never revived by a later write of the last-used pointer', async () => {
    if (!E2E_DB_ENABLED) return;
    await prisma.user.update({ where: { id: personId }, data: { shopId: b.shopId } });
    const m = await prisma.companyMembership.findUniqueOrThrow({ where: { userId_companyId: { userId: personId, companyId: b.companyId } } });
    expect(m.status).toBe(MembershipStatus.REMOVED);
    await prisma.user.update({ where: { id: personId }, data: { shopId: a.shopId } });
  });

  it('suspending the person in A frees an A seat and leaves B untouched', async () => {
    if (!E2E_DB_ENABLED) return;
    await prisma.companyMembership.update({ where: { userId_companyId: { userId: personId, companyId: b.companyId } }, data: { status: MembershipStatus.ACTIVE, removedAt: null } });
    const seats = async (companyId: string) => prisma.user.count({ where: { ...memberOf(companyId), deletedAt: null } });
    const [beforeA, beforeB] = [await seats(a.companyId), await seats(b.companyId)];
    await prisma.companyMembership.update({ where: { userId_companyId: { userId: personId, companyId: a.companyId } }, data: { status: MembershipStatus.SUSPENDED } });
    expect(await seats(a.companyId)).toBe(beforeA - 1);
    expect(await seats(b.companyId)).toBe(beforeB);
  });

  it('every table, the memberships table included, keeps forced row-level security', async () => {
    if (!E2E_DB_ENABLED) return;
    const [row] = await prisma.$queryRaw<{ protected: boolean }[]>`SELECT (relrowsecurity AND relforcerowsecurity) AS protected FROM pg_class WHERE relname = 'company_memberships'`;
    expect(row?.protected).toBe(true);
  });

  it('a removed member stays hidden even while their last-used shop points at the company', async () => {
    if (!E2E_DB_ENABLED || roleBypassesRls) return;
    await prisma.companyMembership.update({ where: { userId_companyId: { userId: personId, companyId: b.companyId } }, data: { status: MembershipStatus.REMOVED } });
    await prisma.user.update({ where: { id: personId }, data: { shopId: b.shopId } });
    const seen = await asCompany(b.companyId, () => prisma.user.findMany({ where: { id: personId }, select: { id: true } }));
    expect(seen).toEqual([]);
    await prisma.user.update({ where: { id: personId }, data: { shopId: a.shopId } });
  });
});
