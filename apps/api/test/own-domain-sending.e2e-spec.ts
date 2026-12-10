import { randomUUID } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import { BillingCycle, EmailSenderStatus, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import type Redis from 'ioredis';
import request = require('supertest');
import { REDIS_CLIENT } from '../src/common/cache/redis.provider';
import { CSRF_COOKIE_NAME } from '../src/common/guards/csrf.guard';
import { MailService } from '../src/common/mail/mail.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { SenderDomainSesService } from '../src/modules/email-senders/sender-domain-ses.service';
import { WorkspaceMailService, workspaceMailDay } from '../src/modules/email-senders/workspace-mail.service';
import { SES_IDENTITY_CLIENT, SesIdentityAlreadyExistsError, type SesIdentityClient, type SesIdentityState } from '../src/modules/email-senders/ses-identity.client';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { deleteTestCompanies } from './helpers/delete-test-companies';
import { unwrap } from './helpers/e2e-http';

type Company = { companyId: string; shopId: string; ownerEmail: string };
type Session = { accessToken: string; cookieHeader: string; csrf: string };

const BASE = '/api/v1/settings/email-notifications/senders';

/**
 * Mail plan 3.2 over real HTTP and the real database, with the mail provider replaced by a small in-memory
 * stand-in: a paid owner connects their own domain and gets the DKIM records to publish; the database keeps
 * a domain with one workspace; the provider's answer, not the owner's word, decides when the domain may send;
 * mail then goes out as the workspace's own address, and stops again when the workspace is paused, the plan
 * lapses or the domain is disconnected.
 */
describe('Own-domain sending (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let redis: Redis;
  let a: Company;
  let b: Company;
  let trial: Company;
  let adminEmail: string;
  let provider: Map<string, SesIdentityState>;
  let client: SesIdentityClient;
  const password = 'Own-Domain-Pass-2027!';
  const tag = randomUUID().replace(/-/g, '').slice(0, 8);
  const domainA = `shop-${tag}.example.in`;
  const domainB = `other-${tag}.example.in`;
  const created: string[] = [];
  const saved: Record<string, string | undefined> = {};
  jest.setTimeout(120_000);

  const signIn = async (email: string): Promise<Session> => {
    const res = await request(app.getHttpServer()).post('/api/v1/auth/login').send({ email, password }).expect(201);
    const jar = ((res.get('Set-Cookie') as string[] | undefined) ?? []).map((c) => c.split(';')[0]);
    const csrf = jar.find((c) => c.startsWith(`${CSRF_COOKIE_NAME}=`))?.split('=').slice(1).join('=') ?? '';
    const data = unwrap<{ accessToken: string }>(res.body) as { accessToken: string };
    return { accessToken: data.accessToken, cookieHeader: jar.join('; '), csrf: decodeURIComponent(csrf) };
  };
  const as = (session: Session, method: 'get' | 'post' | 'delete', url: string) =>
    request(app.getHttpServer())[method](url).set('Authorization', `Bearer ${session.accessToken}`).set('Cookie', session.cookieHeader).set('X-CSRF-Token', session.csrf);
  const capKey = (companyId: string) => `workspace-mail:sent:${companyId}:${workspaceMailDay()}`;
  const asWorkspace = <T>(companyId: string, fn: () => Promise<T>) => TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => await fn());
  const message = { to: 'buyer@e2e.local', subject: 'Invoice INV-1', text: 'Hello', html: '<p>Hello</p>' };
  const verified = (domain: string): SesIdentityState => ({ ...provider.get(domain)!, verifiedForSending: true, dkimStatus: 'SUCCESS' });

  const createCompany = async (plan: SubscriptionPlan): Promise<Company> => {
    const code = randomUUID().slice(0, 8).toUpperCase();
    const owner = await prisma.role.findFirstOrThrow({ where: { name: RoleName.OWNER } });
    const paid = plan !== SubscriptionPlan.TRIAL;
    const company = await prisma.company.create({
      data: {
        companyCode: `OD-${code}`, companyName: `Owndomain ${code}`, subscriptionPlan: plan, subscriptionStatus: SubscriptionStatus.ACTIVE,
        billingCycle: BillingCycle.YEARLY,
        ...(paid ? { subscriptionEndsAt: new Date(Date.now() + 30 * 864e5) } : { trialEndsAt: new Date(Date.now() + 5 * 864e5) }),
      },
    });
    created.push(company.id);
    const shop = await prisma.shop.create({ data: { companyId: company.id, shopNumber: `OD-${code}`, shopName: `Shop ${code}`, address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `od-${code.toLowerCase()}@e2e.local` } });
    const ownerEmail = `od-owner-${code.toLowerCase()}@e2e.local`;
    await prisma.user.create({ data: { name: `Owner ${code}`, email: ownerEmail, passwordHash: await bcrypt.hash(password, 4), roleId: owner.id, shopId: shop.id } });
    return { companyId: company.id, shopId: shop.id, ownerEmail };
  };

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    for (const key of ['MFA_REQUIRED_ROLES', 'OWN_DOMAIN_SENDING_ENABLED', 'SES_BUSINESS_CONFIGURATION_SET']) saved[key] = process.env[key];
    process.env.MFA_REQUIRED_ROLES = '';
    process.env.OWN_DOMAIN_SENDING_ENABLED = 'true';
    process.env.SES_BUSINESS_CONFIGURATION_SET = 'softdigit-business';
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    redis = app.get(REDIS_CLIENT);

    // The mail provider, in memory: one identity per domain, as the real one allows.
    provider = new Map();
    client = app.get<SesIdentityClient>(SES_IDENTITY_CLIENT);
    jest.spyOn(client, 'region').mockReturnValue('ap-south-1');
    jest.spyOn(client, 'create').mockImplementation(async (domain: string) => {
      if (provider.has(domain)) throw new SesIdentityAlreadyExistsError(domain);
      const state: SesIdentityState = { verifiedForSending: false, dkimStatus: 'PENDING', dkimTokens: [1, 2, 3].map((n) => `${domain.replace(/\W/g, '').slice(0, 12)}tok${n}${provider.size}`), dkimHostedZone: 'dkim.amazonses.com', mailFromDomain: null, mailFromStatus: null };
      provider.set(domain, state);
      return state;
    });
    jest.spyOn(client, 'get').mockImplementation(async (domain: string) => provider.get(domain) ?? null);
    jest.spyOn(client, 'setMailFrom').mockResolvedValue(undefined);
    jest.spyOn(client, 'delete').mockImplementation(async (domain: string) => { provider.delete(domain); });

    a = await createCompany(SubscriptionPlan.PLUS);
    b = await createCompany(SubscriptionPlan.PRO);
    trial = await createCompany(SubscriptionPlan.TRIAL);
    const admin = await prisma.role.findFirstOrThrow({ where: { name: RoleName.ADMIN } });
    adminEmail = `od-admin-${randomUUID().slice(0, 8)}@e2e.local`;
    await prisma.user.create({ data: { name: 'Admin', email: adminEmail, passwordHash: await bcrypt.hash(password, 4), roleId: admin.id, shopId: a.shopId } });
  });

  afterAll(async () => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    if (!app) return;
    jest.restoreAllMocks();
    await redis.del(...created.map(capKey));
    await prisma.companyMembership.deleteMany({ where: { companyId: { in: created } } });
    await deleteTestCompanies(prisma, created);
    await app.close();
  });

  it('is not part of a trial, and not for anyone but the owner', async () => {
    if (!E2E_DB_ENABLED) return;
    const trialOwner = await as(await signIn(trial.ownerEmail), 'post', `${BASE}/own-domain`).send({ domain: `trial-${tag}.example.in` });
    expect(trialOwner.status).toBe(403);
    const admin = await as(await signIn(adminEmail), 'post', `${BASE}/own-domain`).send({ domain: domainA });
    expect(admin.status).toBe(403);
    expect(client.create).not.toHaveBeenCalled();
    expect(await prisma.emailSenderDomain.count({ where: { companyId: { in: created } } })).toBe(0);
  });

  it('refuses names that are not the workspace\'s to send from', async () => {
    if (!E2E_DB_ENABLED) return;
    const owner = await signIn(a.ownerEmail);
    for (const domain of ['gmail.com', 'softdigitconsulting.com', 'news.softdigitconsulting.com', 'not a domain']) {
      const res = await as(owner, 'post', `${BASE}/own-domain`).send({ domain });
      expect(res.status).toBe(400);
    }
    expect(client.create).not.toHaveBeenCalled();
  });

  it('gives the owner the three DKIM records to publish', async () => {
    if (!E2E_DB_ENABLED) return;
    const res = await as(await signIn(a.ownerEmail), 'post', `${BASE}/own-domain`).send({ domain: domainA.toUpperCase() });
    expect(res.status).toBe(201);
    const setup = unwrap<{ domain: string; status: string; records: { type: string; host: string; value: string; required: boolean }[] }>(res.body);
    expect(setup).toMatchObject({ domain: domainA, status: 'pending' });
    const required = setup.records.filter((r) => r.required);
    expect(required).toHaveLength(3);
    for (const r of required) {
      expect(r.type).toBe('CNAME');
      expect(r.host).toMatch(new RegExp(`\\._domainkey\\.${domainA.replace(/\./g, '\\.')}$`));
      expect(r.value).toMatch(/\.dkim\.amazonses\.com$/);
    }
    expect(client.create).toHaveBeenCalledWith(domainA, 'softdigit-business');
  });

  it('shows it in the sender settings as connected through SoftdigitIMS', async () => {
    if (!E2E_DB_ENABLED) return;
    const res = await as(await signIn(a.ownerEmail), 'get', BASE).expect(200);
    const overview = unwrap<{ ownDomainSending: unknown; customDomains: { domain: string; method: string; ownDomain: { status: string } | null }[] }>(res.body);
    expect(overview.ownDomainSending).toEqual({ enabled: true, allowed: true, canConnect: true });
    expect(overview.customDomains.find((d) => d.domain === domainA)).toMatchObject({ method: 'ses_dkim', ownDomain: { status: 'pending' } });
    const trialView = await as(await signIn(trial.ownerEmail), 'get', BASE).expect(200);
    expect(unwrap<{ ownDomainSending: unknown }>(trialView.body).ownDomainSending).toEqual({ enabled: true, allowed: false, canConnect: true });
  });

  it('keeps one domain with one workspace, and hides it from the others', async () => {
    if (!E2E_DB_ENABLED) return;
    const other = await signIn(b.ownerEmail);
    const claim = await as(other, 'post', `${BASE}/own-domain`).send({ domain: domainA });
    expect(claim.status).toBe(409);
    expect(client.create).toHaveBeenCalledTimes(1);
    expect((await as(other, 'get', `${BASE}/domains/${domainA}/ses`)).status).toBe(404);
    expect((await as(other, 'post', `${BASE}/domains/${domainA}/ses/check`)).status).toBe(404);
    expect((await as(other, 'delete', `${BASE}/domains/${domainA}/ses`)).status).toBe(404);
    expect(await prisma.emailSenderDomain.count({ where: { domain: domainA, sesIdentity: { not: null } } })).toBe(1);
  });

  it('does not send as the domain before the provider has verified it', async () => {
    if (!E2E_DB_ENABLED) return;
    const owner = await signIn(a.ownerEmail);
    const sender = await as(owner, 'post', BASE).send({ displayName: 'Shop Sales', email: `sales@${domainA}` });
    expect(sender.status).toBe(201);
    expect(unwrap(sender.body)).toMatchObject({ status: 'PENDING' });
    const check = await as(owner, 'post', `${BASE}/domains/${domainA}/ses/check`).expect(201);
    expect(unwrap(check.body)).toMatchObject({ status: 'pending', verifiedForSending: false });
    // The older TXT-record check says nothing about a domain the provider holds.
    expect((await as(owner, 'post', `${BASE}/domains/${domainA}/validate`)).status).toBe(400);
    expect((await as(owner, 'get', `${BASE}/domains/${domainA}/dkim`)).status).toBe(400);
    const sent = await asWorkspace(a.companyId, () => app.get(MailService).sendTenantMail(a.companyId, message));
    expect(sent.sentVia).toBe('relay');
  });

  it('sends as the domain once the provider says its records are in place', async () => {
    if (!E2E_DB_ENABLED) return;
    provider.set(domainA, verified(domainA));
    const owner = await signIn(a.ownerEmail);
    const check = await as(owner, 'post', `${BASE}/domains/${domainA}/ses/check`).expect(201);
    expect(unwrap(check.body)).toMatchObject({ status: 'verified', verifiedForSending: true, error: null });
    const row = await prisma.emailSenderIdentity.findFirstOrThrow({ where: { companyId: a.companyId, email: `sales@${domainA}` } });
    expect(row).toMatchObject({ status: EmailSenderStatus.VERIFIED });
    // The older TXT-check columns stay as they were: verified-ness lives in verifiedForSending alone.
    expect(await prisma.emailSenderDomain.findFirstOrThrow({ where: { domain: domainA } })).toMatchObject({ status: EmailSenderStatus.PENDING, verifiedAt: null, verifiedForSending: true });
    const listed = unwrap<{ customDomains: { domain: string; status: string }[] }>((await as(owner, 'get', BASE).expect(200)).body);
    expect(listed.customDomains.find((d) => d.domain === domainA)?.status).toBe('VERIFIED');

    const sent = await asWorkspace(a.companyId, () => app.get(MailService).sendTenantMail(a.companyId, message));
    expect(sent).toMatchObject({ sentVia: 'own_domain', from: `sales@${domainA}`, replyTo: `sales@${domainA}` });
    expect(Number(await redis.get(capKey(a.companyId)))).toBe(1);
  });

  it('shows a verified address as sent through SoftdigitIMS, never as one that still needs a mail server', async () => {
    if (!E2E_DB_ENABLED) return;
    const owner = await signIn(a.ownerEmail);
    const res = await as(owner, 'get', BASE).expect(200);
    const overview = unwrap<{ customDomains: { domain: string; senders: { email: string; smtpRequired: boolean; sendsThroughSoftdigit: boolean }[] }[] }>(res.body);
    const sales = overview.customDomains.find((d) => d.domain === domainA)!.senders.find((s) => s.email === `sales@${domainA}`);
    expect(sales).toMatchObject({ smtpRequired: false, sendsThroughSoftdigit: true });
    // A new address on the verified domain needs no verification of its own, and is not made the primary.
    const next = await as(owner, 'post', BASE).send({ displayName: 'Shop Accounts', email: `accounts@${domainA}` }).expect(201);
    expect(unwrap(next.body)).toMatchObject({ status: 'VERIFIED', isPrimary: false });
  });

  it('stops at the daily cap without counting the refused email', async () => {
    if (!E2E_DB_ENABLED) return;
    await redis.set(capKey(a.companyId), '500');
    await expect(asWorkspace(a.companyId, () => app.get(MailService).sendTenantMail(a.companyId, message))).rejects.toThrow(/today's limit of 500/);
    expect(Number(await redis.get(capKey(a.companyId)))).toBe(500);
    await redis.del(capKey(a.companyId));
  });

  it('is refused, not sent another way, while the workspace is paused for bounces', async () => {
    if (!E2E_DB_ENABLED) return;
    const workspaceMail = app.get(WorkspaceMailService);
    await asWorkspace(a.companyId, () => workspaceMail.suspendRelay(a.companyId, 'e2e: too many bounces', false));
    await expect(asWorkspace(a.companyId, () => app.get(MailService).sendTenantMail(a.companyId, message))).rejects.toThrow(/paused/);
    await TenantContext.runWithSystemAccess(() => workspaceMail.resume(a.companyId));
    const again = await asWorkspace(a.companyId, () => app.get(MailService).sendTenantMail(a.companyId, message));
    expect(again.sentVia).toBe('own_domain');
  });

  it('falls back to the platform address when the plan no longer includes it', async () => {
    if (!E2E_DB_ENABLED) return;
    await prisma.company.update({ where: { id: a.companyId }, data: { subscriptionPlan: SubscriptionPlan.TRIAL, trialEndsAt: new Date(Date.now() + 5 * 864e5), subscriptionEndsAt: null } });
    const sent = await asWorkspace(a.companyId, () => app.get(MailService).sendTenantMail(a.companyId, message));
    expect(sent.sentVia).toBe('relay');
    await prisma.company.update({ where: { id: a.companyId }, data: { subscriptionPlan: SubscriptionPlan.PLUS, trialEndsAt: null, subscriptionEndsAt: new Date(Date.now() + 30 * 864e5) } });
    expect((await asWorkspace(a.companyId, () => app.get(MailService).sendTenantMail(a.companyId, message))).sentVia).toBe('own_domain');
  });

  it('is off for everyone while the switch is off', async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.OWN_DOMAIN_SENDING_ENABLED = 'false';
    try {
      expect((await asWorkspace(a.companyId, () => app.get(MailService).sendTenantMail(a.companyId, message))).sentVia).toBe('relay');
      const owner = await signIn(a.ownerEmail);
      expect((await as(owner, 'post', `${BASE}/own-domain`).send({ domain: `late-${tag}.example.in` })).status).toBe(503);
    } finally {
      process.env.OWN_DOMAIN_SENDING_ENABLED = 'true';
    }
  });

  it('checks the waiting domains of every workspace in one run, and notices a domain that lost its records', async () => {
    if (!E2E_DB_ENABLED) return;
    await as(await signIn(b.ownerEmail), 'post', `${BASE}/own-domain`).send({ domain: domainB }).expect(201);
    provider.set(domainB, verified(domainB));
    const result = await app.get(SenderDomainSesService).checkPending();
    expect(result.verified).toBe(1);
    expect(await prisma.emailSenderDomain.findFirstOrThrow({ where: { domain: domainB } })).toMatchObject({ verifiedForSending: true });

    // Domain A is checked again once a day: force it due, then take its records away at the provider.
    await prisma.emailSenderDomain.updateMany({ where: { domain: domainA }, data: { sesCheckedAt: new Date(Date.now() - 2 * 864e5) } });
    provider.set(domainA, { ...provider.get(domainA)!, verifiedForSending: false, dkimStatus: 'FAILED' });
    await app.get(SenderDomainSesService).checkPending();
    expect(await prisma.emailSenderDomain.findFirstOrThrow({ where: { domain: domainA } })).toMatchObject({ verifiedForSending: false, dkimStatus: 'FAILED' });
    const lapsed = unwrap<{ customDomains: { domain: string; status: string }[] }>((await as(await signIn(a.ownerEmail), 'get', BASE).expect(200)).body);
    expect(lapsed.customDomains.find((d) => d.domain === domainA)?.status).toBe('FAILED');
    expect((await asWorkspace(a.companyId, () => app.get(MailService).sendTenantMail(a.companyId, message))).sentVia).toBe('relay');
    expect(await prisma.emailSenderIdentity.count({ where: { companyId: a.companyId, status: EmailSenderStatus.VERIFIED } })).toBe(0);
  });

  it('starts a failed domain over with fresh records, keeping the claim', async () => {
    if (!E2E_DB_ENABLED) return;
    const owner = await signIn(a.ownerEmail);
    const before = await prisma.emailSenderDomain.findFirstOrThrow({ where: { domain: domainA } });
    const res = await as(owner, 'post', `${BASE}/domains/${domainA}/ses/restart`);
    expect(res.status).toBe(201);
    expect(unwrap(res.body)).toMatchObject({ status: 'pending', verifiedForSending: false });
    const after = await prisma.emailSenderDomain.findFirstOrThrow({ where: { domain: domainA } });
    expect(after.dkimTokens).not.toEqual(before.dkimTokens);
    expect(after.sesIdentity).toBe(domainA);
    // Nobody else could take it in between: another workspace is still refused.
    expect((await as(await signIn(b.ownerEmail), 'post', `${BASE}/own-domain`).send({ domain: domainA })).status).toBe(409);
    // It verifies again from the provider's word.
    provider.set(domainA, verified(domainA));
    await as(owner, 'post', `${BASE}/domains/${domainA}/ses/check`).expect(201);
    expect((await asWorkspace(a.companyId, () => app.get(MailService).sendTenantMail(a.companyId, message))).sentVia).toBe('own_domain');
  });

  it('disconnects, removing the provider identity and the right to send', async () => {
    if (!E2E_DB_ENABLED) return;
    const owner = await signIn(b.ownerEmail);
    const res = await as(owner, 'delete', `${BASE}/domains/${domainB}/ses`);
    expect(res.status).toBe(200);
    expect(unwrap(res.body)).toEqual({ disconnected: true });
    expect(client.delete).toHaveBeenCalledWith(domainB);
    expect(provider.has(domainB)).toBe(false);
    // Left as a plain row with nothing verified about it: no stale "verified" survives the disconnect.
    expect(await prisma.emailSenderDomain.findFirstOrThrow({ where: { domain: domainB } })).toMatchObject({
      sesIdentity: null, verifiedForSending: false, dkimTokens: [], status: EmailSenderStatus.PENDING, verifiedAt: null,
    });
    // The domain is free again for any workspace to connect.
    await as(await signIn(a.ownerEmail), 'post', `${BASE}/own-domain`).send({ domain: domainB }).expect(201);
  });
});
