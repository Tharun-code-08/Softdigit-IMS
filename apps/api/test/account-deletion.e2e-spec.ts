import { randomUUID } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BillingCycle, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import request = require('supertest');
import { CLOSED_ON_REQUEST_REASON } from '../src/common/auth/account-deletion';
import { hasRealEmail } from '../src/common/auth/no-email';
import { signStepUpPass } from '../src/common/auth/step-up';
import { MailService } from '../src/common/mail/mail.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { deleteTestCompanies } from './helpers/delete-test-companies';
import { authed, login, unwrap } from './helpers/e2e-http';
import { authedWithStepUp } from './helpers/platform-step-up';

const ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL ?? 'admin@retailims.com';
const PASSWORD = 'Ad-Delete-Pass-2026!';
type Who = 'owner' | 'manager' | 'first' | 'second';
type Seen = {
  request: { scope: string; source: string; status: string; cancellable: boolean } | null;
  available: boolean;
  scope: string;
  closes: string[];
  stepUpRequired: boolean;
};
type Listed = { items: { id: string; status: string; scope: string; source: string; person: { email: string | null } | null; workspaces: { closed: boolean }[] }[] };

/**
 * Deleting an account over real HTTP: a person who shares a workspace only queues it, the only owner closes the
 * workspace at once, the website proves the mailbox first, and completing erases the logins and keeps the business.
 */
describe('Account deletion (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const tag = randomUUID().slice(0, 6).toLowerCase();
  const created: string[] = [];
  const saved: Record<string, string | undefined> = {};
  const people = {} as Record<Who, { id: string; email: string; device: string; token: string }>;
  const companies = { solo: '', shared: '' };
  const mails: { to: string; template: string; text: string }[] = [];
  jest.setTimeout(180_000);

  const asSystem = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);
  const http = () => request(app.getHttpServer());
  const data = <T>(res: request.Response) => unwrap<T>(res.body) as T;
  const code = (res: request.Response) => (res.body?.error?.code ?? res.body?.code) as string | undefined;
  const phoneApp = (who: Who, extra: Record<string, string> = {}) => ({
    Authorization: `Bearer ${people[who].token}`,
    'X-Client': 'mobile-app',
    'X-Device-Id': people[who].device,
    ...extra,
  });
  const pass = (who: Who) => ({ 'X-Step-Up': signStepUpPass(app.get(ConfigService), people[who].id, people[who].device).token });
  const mine = (who: Who) => http().get('/api/v1/me/account-deletion').set(phoneApp(who));
  const ask = (who: Who, extra: Record<string, string> = {}) => http().post('/api/v1/me/account-deletion').set(phoneApp(who, extra)).send({ confirm: 'DELETE' });
  const row = (who: Who) => asSystem(() => prisma.user.findUniqueOrThrow({ where: { id: people[who].id } }));
  const company = (id: string) => asSystem(() => prisma.company.findUniqueOrThrow({ where: { id } }));
  const adminToken = async () => (await login(app)).accessToken;
  const listed = async () => data<Listed>(await authed(app, await adminToken()).get('/api/v1/platform/account-deletions').expect(200));
  const requestOf = (who: Who) => asSystem(() => prisma.accountDeletionRequest.findFirstOrThrow({ where: { userId: people[who].id }, orderBy: { requestedAt: 'desc' } }));
  const linkTo = async (email: string) => {
    for (let i = 0; i < 100; i += 1) {
      const sent = mails.find((m) => m.to === email && m.template === 'account_deletion_link');
      if (sent) return /#token=([A-Za-z0-9_-]{43})/.exec(sent.text)![1];
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error('No deletion link was sent');
  };

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    for (const key of ['MFA_REQUIRED_ROLES', 'PLATFORM_ADMIN_EMAILS', 'TURNSTILE_SECRET_KEY']) saved[key] = process.env[key];
    process.env.MFA_REQUIRED_ROLES = '';
    process.env.PLATFORM_ADMIN_EMAILS = ADMIN_EMAIL;
    delete process.env.TURNSTILE_SECRET_KEY;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    const config = app.get(ConfigService);
    const get = config.get.bind(config);
    jest.spyOn(config, 'get').mockImplementation(((key: string, ...rest: unknown[]) => {
      if (key === 'PLATFORM_ADMIN_MFA_REQUIRED') return 'false';
      return (get as (k: string, ...r: unknown[]) => unknown)(key, ...rest);
    }) as typeof config.get);
    const mail = app.get(MailService);
    jest.spyOn(mail, 'isConfigured').mockReturnValue(true);
    jest.spyOn(mail, 'sendPlatformMail').mockImplementation((async (args: { to: string; template: string; text: string }) => {
      mails.push({ to: args.to, template: args.template, text: args.text });
      return {};
    }) as never);

    for (const key of ['solo', 'shared'] as const) {
      const made = await asSystem(() => prisma.company.create({ data: { companyCode: `AD${key.slice(0, 2).toUpperCase()}${tag.toUpperCase()}`, companyName: `Delete ${key} ${tag}`, subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY, subscriptionEndsAt: new Date(Date.now() + 30 * 864e5) } }));
      created.push(made.id);
      companies[key] = made.id;
    }
    const shops = {} as Record<'solo' | 'shared', string>;
    for (const key of ['solo', 'shared'] as const) {
      const shop = await asSystem(() => prisma.shop.create({ data: { companyId: companies[key], shopNumber: `AD-${key}-${tag}`, shopName: `Shop ${key}`, address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `ad-shop-${key}-${tag}@e2e.local` } }));
      shops[key] = shop.id;
    }
    const plan: [Who, 'solo' | 'shared', RoleName][] = [
      ['owner', 'solo', RoleName.OWNER],
      ['manager', 'solo', RoleName.INVENTORY_MANAGER],
      ['first', 'shared', RoleName.OWNER],
      ['second', 'shared', RoleName.OWNER],
    ];
    for (const [who, at, roleName] of plan) {
      const role = await prisma.role.findFirstOrThrow({ where: { name: roleName } });
      const email = `ad-${who}-${tag}@e2e.local`;
      const person = await asSystem(async () => prisma.user.create({ data: { name: `Delete ${who}`, email, passwordHash: await bcrypt.hash(PASSWORD, 4), roleId: role.id, shopId: shops[at] } }));
      const device = `device-ad-${who}-${tag}`;
      const tokens = data<{ accessToken: string }>(await http().post('/api/v1/auth/mobile/login').set({ 'X-Client': 'mobile-app', 'X-Device-Id': device }).send({ email, password: PASSWORD }).expect(201));
      people[who] = { id: person.id, email, device, token: tokens.accessToken };
    }
  });

  afterAll(async () => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    jest.restoreAllMocks();
    if (!app) return;
    const ids = Object.values(people).map((p) => p.id);
    await asSystem(async () => {
      await prisma.accountDeletionRequest.deleteMany({ where: { userId: { in: ids } } });
      await prisma.platformNotification.deleteMany({ where: { referenceType: 'ACCOUNT_DELETION' } });
      await prisma.session.deleteMany({ where: { userId: { in: ids } } });
      await prisma.trustedAppDevice.deleteMany({ where: { userId: { in: ids } } });
      await prisma.auditLog.deleteMany({ where: { userId: { in: ids } } }).catch(() => undefined);
      await prisma.companyMembership.deleteMany({ where: { companyId: { in: created } } });
    });
    await deleteTestCompanies(prisma, created);
    await asSystem(() => prisma.user.deleteMany({ where: { id: { in: ids } } }));
    await app.close();
  });

  it('says what would happen before anything is asked', async () => {
    if (!E2E_DB_ENABLED) return;
    expect(data<Seen>(await mine('owner').expect(200))).toMatchObject({ request: null, available: true, scope: 'WORKSPACE', closes: [`Delete solo ${tag}`], stepUpRequired: true });
    expect(data<Seen>(await mine('first').expect(200))).toMatchObject({ scope: 'LOGIN', closes: [], stepUpRequired: false });
    const admin = data<Seen>(await authed(app, await adminToken()).get('/api/v1/me/account-deletion').expect(200));
    expect(admin.available).toBe(false);
  });

  it('queues a co-owner’s login, which they can take back', async () => {
    if (!E2E_DB_ENABLED) return;
    await http().post('/api/v1/me/account-deletion').set(phoneApp('first')).send({}).expect(400);
    expect(data<Seen>(await ask('first').expect(200)).request).toMatchObject({ scope: 'LOGIN', source: 'APP', status: 'PENDING', cancellable: true });
    await ask('first').expect(200);
    expect(await asSystem(() => prisma.accountDeletionRequest.count({ where: { userId: people.first.id } }))).toBe(1);
    expect(data<Seen>(await http().delete('/api/v1/me/account-deletion').set(phoneApp('first')).expect(200)).request).toBeNull();
    expect((await requestOf('first')).status).toBe('CANCELLED');
    expect((await company(companies.shared)).suspendedAt).toBeNull();
  });

  it('asks the only owner to do it in the phone app and to confirm it is them', async () => {
    if (!E2E_DB_ENABLED) return;
    const website = data<{ accessToken: string }>(await http().post('/api/v1/auth/login').send({ email: people.owner.email, password: PASSWORD }).expect(201));
    const fromWebsite = await authed(app, website.accessToken).post('/api/v1/me/account-deletion').send({ confirm: 'DELETE' }).expect(403);
    expect(code(fromWebsite)).toBe('ACCOUNT_DELETION_PHONE_ONLY');
    expect(code(await ask('owner').expect(403))).toBe('STEP_UP_REQUIRED');
    expect((await company(companies.solo)).suspendedAt).toBeNull();
  });

  it('closes the only owner’s workspace at once and ends its sessions', async () => {
    if (!E2E_DB_ENABLED) return;
    expect(data<Seen>(await ask('owner', pass('owner')).expect(200)).request).toMatchObject({ scope: 'WORKSPACE', cancellable: false });
    expect(await company(companies.solo)).toMatchObject({ suspendedReason: CLOSED_ON_REQUEST_REASON, suspendedAt: expect.any(Date) });
    for (const who of ['owner', 'manager'] as const) expect([401, 403]).toContain((await mine(who)).status);
    const [waiting] = (await listed()).items.filter((i) => i.person?.email === people.owner.email);
    expect(waiting).toMatchObject({ status: 'PENDING', scope: 'WORKSPACE', source: 'APP', workspaces: [{ closed: true }] });
  });

  it('proves the mailbox before the website writes a request, and answers alike for an unknown address', async () => {
    if (!E2E_DB_ENABLED) return;
    const answer = async (email: string) => data<{ message: string }>(await http().post('/api/v1/public/account-deletion').send({ email }).expect(200)).message;
    expect(await answer(people.second.email)).toBe(await answer(`nobody-${tag}@e2e.local`));
    const token = await linkTo(people.second.email);
    expect(await asSystem(() => prisma.accountDeletionRequest.count({ where: { userId: people.second.id } }))).toBe(0);
    const confirmed = data<{ scope: string }>(await http().post('/api/v1/public/account-deletion/confirm').send({ token }).expect(200));
    expect(confirmed.scope).toBe('LOGIN');
    expect(await requestOf('second')).toMatchObject({ source: 'WEB', status: 'PENDING' });
    expect(code(await http().post('/api/v1/public/account-deletion/confirm').send({ token }).expect(400))).toBe('ACCOUNT_DELETION_LINK');
  });

  it('lets the platform reject a request, and only the platform', async () => {
    if (!E2E_DB_ENABLED) return;
    const { id } = await requestOf('second');
    await http().get('/api/v1/platform/account-deletions').set(phoneApp('second')).expect(403);
    await authed(app, await adminToken()).post(`/api/v1/platform/account-deletions/${id}/reject`).send({ reason: 'Could not confirm' }).expect(200);
    expect(await requestOf('second')).toMatchObject({ status: 'REJECTED', handledNote: 'Could not confirm' });
    expect((await row('second')).isActive).toBe(true);
  });

  it('erases the logins on completion and keeps the business', async () => {
    if (!E2E_DB_ENABLED) return;
    const { id } = await requestOf('owner');
    const token = await adminToken();
    const without = await authed(app, token).post(`/api/v1/platform/account-deletions/${id}/complete`).send({ reason: 'Asked for' }).expect(403);
    expect(code(without)).toBe('PLATFORM_STEP_UP_REQUIRED');
    await authedWithStepUp(app, token).post(`/api/v1/platform/account-deletions/${id}/complete`).send({ reason: 'Asked for' }).expect(200);

    for (const who of ['owner', 'manager'] as const) {
      const gone = await row(who);
      expect(gone).toMatchObject({ name: 'Deleted user', isActive: false, phoneE164: null, mfaEnabled: false, deletedAt: expect.any(Date) });
      expect(hasRealEmail(gone.email)).toBe(false);
      expect(await asSystem(() => prisma.companyMembership.count({ where: { userId: gone.id, status: { not: 'REMOVED' } } }))).toBe(0);
      expect(await asSystem(() => prisma.session.count({ where: { userId: gone.id } }))).toBe(0);
    }
    expect(await company(companies.solo)).toMatchObject({ companyName: `Delete solo ${tag}`, suspendedReason: CLOSED_ON_REQUEST_REASON });
    expect((await row('first')).isActive).toBe(true);
    await http().post('/api/v1/auth/mobile/login').send({ email: people.owner.email, password: PASSWORD }).expect(401);
    expect(mails.some((m) => m.to === people.owner.email && m.template === 'account_deletion_notice' && m.text.includes('Business records stay'))).toBe(true);
    await authedWithStepUp(app, token).post(`/api/v1/platform/account-deletions/${id}/complete`).send({ reason: 'Again' }).expect(409);
  });
});
