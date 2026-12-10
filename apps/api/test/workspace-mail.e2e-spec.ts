import { randomUUID } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import { BillingCycle, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import type Redis from 'ioredis';
import request = require('supertest');
import { REDIS_CLIENT } from '../src/common/cache/redis.provider';
import { CSRF_COOKIE_NAME } from '../src/common/guards/csrf.guard';
import { MailService } from '../src/common/mail/mail.service';
import { WORKSPACE_MAIL_DAILY_CAP } from '../src/common/plans/plan-config';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { WorkspaceMailService, workspaceMailDay } from '../src/modules/email-senders/workspace-mail.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { deleteTestCompanies } from './helpers/delete-test-companies';
import { unwrap } from './helpers/e2e-http';

type Company = { companyId: string; shopId: string; ownerEmail: string };
type Session = { accessToken: string; cookieHeader: string; csrf: string };

const DOMAIN = 'mail.e2e.test';
const BASE = '/api/v1/settings/email-notifications/workspace-address';

/**
 * Mail plan slice 2 over real HTTP and the real database: the owner of a paid workspace claims
 * name@WORKSPACE_MAIL_DOMAIN, another workspace can neither take nor see it (row-level
 * security plus the unique name), a trial cannot claim, and mail then goes from the address
 * until the daily cap.
 */
describe('Workspace mail address (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let redis: Redis;
  let a: Company;
  let b: Company;
  let trial: Company;
  let adminEmail: string;
  const password = 'Ws-Mail-Pass-2027!';
  const name = `e2e${randomUUID().replace(/-/g, '').slice(0, 10)}`;
  const created: string[] = [];
  jest.setTimeout(120_000);

  const signIn = async (email: string): Promise<Session> => {
    const res = await request(app.getHttpServer()).post('/api/v1/auth/login').send({ email, password }).expect(201);
    const jar = ((res.get('Set-Cookie') as string[] | undefined) ?? []).map((c) => c.split(';')[0]);
    const csrf = jar.find((c) => c.startsWith(`${CSRF_COOKIE_NAME}=`))?.split('=').slice(1).join('=') ?? '';
    const data = unwrap<{ accessToken: string }>(res.body) as { accessToken: string };
    return { accessToken: data.accessToken, cookieHeader: jar.join('; '), csrf: decodeURIComponent(csrf) };
  };
  const as = (session: Session, method: 'get' | 'post' | 'patch', url: string) =>
    request(app.getHttpServer())[method](url)
      .set('Authorization', `Bearer ${session.accessToken}`)
      .set('Cookie', session.cookieHeader)
      .set('X-CSRF-Token', session.csrf);
  const capKey = (companyId: string) => `workspace-mail:sent:${companyId}:${workspaceMailDay()}`;

  const createCompany = async (plan: SubscriptionPlan): Promise<Company> => {
    const tag = randomUUID().slice(0, 8).toUpperCase();
    const owner = await prisma.role.findFirstOrThrow({ where: { name: RoleName.OWNER } });
    const paid = plan !== SubscriptionPlan.TRIAL;
    const company = await prisma.company.create({
      data: {
        companyCode: `WM-${tag}`, companyName: `Mailco ${tag}`, subscriptionPlan: plan, subscriptionStatus: SubscriptionStatus.ACTIVE,
        billingCycle: BillingCycle.YEARLY,
        ...(paid ? { subscriptionEndsAt: new Date(Date.now() + 30 * 864e5) } : { trialEndsAt: new Date(Date.now() + 5 * 864e5) }),
      },
    });
    created.push(company.id);
    const shop = await prisma.shop.create({ data: { companyId: company.id, shopNumber: `WM-${tag}`, shopName: `Shop ${tag}`, address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `wm-${tag.toLowerCase()}@e2e.local` } });
    const ownerEmail = `wm-owner-${tag.toLowerCase()}@e2e.local`;
    await prisma.user.create({ data: { name: `Owner ${tag}`, email: ownerEmail, passwordHash: await bcrypt.hash(password, 4), roleId: owner.id, shopId: shop.id } });
    return { companyId: company.id, shopId: shop.id, ownerEmail };
  };

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.MFA_REQUIRED_ROLES = '';
    process.env.WORKSPACE_MAIL_DOMAIN = DOMAIN;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    redis = app.get(REDIS_CLIENT);
    a = await createCompany(SubscriptionPlan.PLUS);
    b = await createCompany(SubscriptionPlan.PRO);
    trial = await createCompany(SubscriptionPlan.TRIAL);
    const admin = await prisma.role.findFirstOrThrow({ where: { name: RoleName.ADMIN } });
    adminEmail = `wm-admin-${randomUUID().slice(0, 8)}@e2e.local`;
    await prisma.user.create({ data: { name: 'Admin', email: adminEmail, passwordHash: await bcrypt.hash(password, 4), roleId: admin.id, shopId: a.shopId } });
  });

  afterAll(async () => {
    delete process.env.WORKSPACE_MAIL_DOMAIN;
    if (!app) return;
    await redis.del(...created.map(capKey));
    await prisma.workspaceMailAddress.deleteMany({ where: { companyId: { in: created } } });
    await prisma.companyMembership.deleteMany({ where: { companyId: { in: created } } });
    await deleteTestCompanies(prisma, created);
    await app.close();
  });

  it('shows a paid owner that the address is theirs to choose', async () => {
    if (!E2E_DB_ENABLED) return;
    const res = await as(await signIn(a.ownerEmail), 'get', BASE).expect(200);
    expect(unwrap(res.body)).toMatchObject({ available: true, domain: DOMAIN, planAllowed: true, canClaim: true, dailyCap: WORKSPACE_MAIL_DAILY_CAP.PLUS, sentToday: 0, address: null });
    const free = await as(await signIn(a.ownerEmail), 'get', `${BASE}/availability`).query({ name }).expect(200);
    expect(unwrap(free.body)).toEqual({ name, available: true, message: null });
  });

  it('refuses a protected name and a non-owner', async () => {
    if (!E2E_DB_ENABLED) return;
    const owner = await signIn(a.ownerEmail);
    const bank = await as(owner, 'post', BASE).send({ name: 'hdfcbank' });
    expect(bank.status).toBe(400);
    const admin = await as(await signIn(adminEmail), 'post', BASE).send({ name });
    expect(admin.status).toBe(403);
    expect(await prisma.workspaceMailAddress.count({ where: { companyId: a.companyId } })).toBe(0);
  });

  it('gives the owner the address', async () => {
    if (!E2E_DB_ENABLED) return;
    const res = await as(await signIn(a.ownerEmail), 'post', BASE).send({ name: name.toUpperCase() });
    expect(res.status).toBe(201);
    expect(unwrap(res.body)).toMatchObject({ name, email: `${name}@${DOMAIN}`, status: 'ACTIVE', useForSending: true, forwardToEmail: a.ownerEmail });
  });

  it('can be claimed only once per workspace', async () => {
    if (!E2E_DB_ENABLED) return;
    const res = await as(await signIn(a.ownerEmail), 'post', BASE).send({ name: `${name}x` });
    expect(res.status).toBe(409);
  });

  it('another workspace can neither take the name nor see who has it', async () => {
    if (!E2E_DB_ENABLED) return;
    const other = await signIn(b.ownerEmail);
    const taken = await as(other, 'get', `${BASE}/availability`).query({ name }).expect(200);
    expect(unwrap(taken.body)).toEqual({ name, available: false, message: 'This name is already taken.' });
    const claim = await as(other, 'post', BASE).send({ name });
    expect(claim.status).toBe(409);
    const overview = await as(other, 'get', BASE).expect(200);
    expect(unwrap<{ address: unknown }>(overview.body)).toMatchObject({ address: null, dailyCap: WORKSPACE_MAIL_DAILY_CAP.PRO });
    expect(await prisma.workspaceMailAddress.count({ where: { name } })).toBe(1);
  });

  it('is not part of a trial', async () => {
    if (!E2E_DB_ENABLED) return;
    const session = await signIn(trial.ownerEmail);
    const overview = await as(session, 'get', BASE).expect(200);
    expect(unwrap(overview.body)).toMatchObject({ available: true, planAllowed: false, address: null });
    const claim = await as(session, 'post', BASE).send({ name: `${name}t` });
    expect(claim.status).toBe(403);
  });

  it('sends workspace mail from the address and counts it', async () => {
    if (!E2E_DB_ENABLED) return;
    const owner = await signIn(a.ownerEmail);
    const res = await as(owner, 'post', '/api/v1/settings/email-log/test').send({});
    expect(res.status).toBe(201);
    expect(unwrap(res.body)).toMatchObject({ ok: true, to: a.ownerEmail, from: `${name}@${DOMAIN}` });
    const overview = await as(owner, 'get', BASE).expect(200);
    expect(unwrap(overview.body)).toMatchObject({ sentToday: 1 });
  });

  it('stops at the daily cap without counting the refused email', async () => {
    if (!E2E_DB_ENABLED) return;
    await redis.set(capKey(a.companyId), String(WORKSPACE_MAIL_DAILY_CAP.PLUS));
    const res = await as(await signIn(a.ownerEmail), 'post', '/api/v1/settings/email-log/test').send({});
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toMatch(/today's limit of 500 emails/);
    expect(Number(await redis.get(capKey(a.companyId)))).toBe(WORKSPACE_MAIL_DAILY_CAP.PLUS);
    await redis.del(capKey(a.companyId));
  });

  it('switched off, mail no longer goes from the address', async () => {
    if (!E2E_DB_ENABLED) return;
    const owner = await signIn(a.ownerEmail);
    const off = await as(owner, 'patch', BASE).send({ useForSending: false, displayName: 'Mailco Sales' });
    expect(off.status).toBe(200);
    expect(unwrap(off.body)).toMatchObject({ name, useForSending: false, displayName: 'Mailco Sales' });
    // No own mail server either, so there is nothing to send from.
    const res = await as(owner, 'post', '/api/v1/settings/email-log/test').send({});
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toMatch(/Configure and verify a sender/);
  });

  describe('a workspace with no sender of its own (the platform address)', () => {
    const asWorkspace = <T>(companyId: string, fn: () => Promise<T>) => TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => await fn());
    const message = { to: 'buyer@e2e.local', subject: 'Invoice INV-1', text: 'Hello', html: '<p>Hello</p>' };

    it('sends as the business via SoftdigitIMS, with replies to its own shop email', async () => {
      if (!E2E_DB_ENABLED) return;
      const sent = await asWorkspace(trial.companyId, () => app.get(MailService).sendTenantMail(trial.companyId, message));
      expect(sent.sentVia).toBe('relay');
      const shop = await prisma.shop.findUniqueOrThrow({ where: { id: trial.shopId }, select: { email: true } });
      expect(sent.replyTo).toBe(shop.email);
    });

    it('stops when its platform-address sending is paused, and resumes with one call', async () => {
      if (!E2E_DB_ENABLED) return;
      const mail = app.get(MailService);
      const workspaceMail = app.get(WorkspaceMailService);
      await asWorkspace(trial.companyId, () => workspaceMail.suspendRelay(trial.companyId, 'e2e: too many bounces', false));
      await expect(asWorkspace(trial.companyId, () => mail.sendTenantMail(trial.companyId, message))).rejects.toThrow(/paused/);
      // A paused workspace is listed for the Control Center, with the reason.
      const listed = await workspaceMail.listForPlatform();
      expect(listed.find((row) => row.companyId === trial.companyId)).toMatchObject({ kind: 'relay', status: 'SUSPENDED', suspendedReason: 'e2e: too many bounces' });
      await expect(TenantContext.runWithSystemAccess(() => workspaceMail.resume(trial.companyId))).resolves.toBe(true);
      const again = await asWorkspace(trial.companyId, () => mail.sendTenantMail(trial.companyId, message));
      expect(again.sentVia).toBe('relay');
    });

    it('has a daily limit that follows the plan, and a trial gets the smallest', async () => {
      if (!E2E_DB_ENABLED) return;
      // The subscription-ended refusal is skipped under the capture sink (tests stand in for the provider) and is unit-tested.
      const lookup = await TenantContext.runWithSystemAccess(() => app.get(WorkspaceMailService).resolveRelay(trial.companyId));
      expect(lookup.sender).toMatchObject({ mode: 'platform_relay', companyId: trial.companyId, dailyCap: 25 });
    });
  });
});
