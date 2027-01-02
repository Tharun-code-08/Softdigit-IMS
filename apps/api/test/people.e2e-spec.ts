import { randomUUID } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { RoleName, SubscriptionStatus } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import request = require('supertest');
import { signStepUpPass } from '../src/common/auth/step-up';
import { MailService } from '../src/common/mail/mail.service';
import { AuthService, type LoginContext } from '../src/modules/auth/auth.service';
import { SubscriptionService } from '../src/modules/billing/subscription.service';
import { EMAIL_NOTIFICATIONS_CONFIG_PREFIX } from '../src/modules/email-notifications/email-notifications.constants';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

type Json = Record<string, any>;
type Headers = Record<string, string>;
type Mail = Parameters<MailService['sendTenantMailOrPlatform']>[1];

const DAY_MS = 86_400_000;
const nobodyId = '7c0e6d2a-1111-4222-8333-944444444444';

/**
 * People of a company over HTTP on a real database: inviting somebody once, who was invited and has not come, taking an
 * invitation back, and shutting somebody out; for another company, another shop, a smaller role and the phone app.
 */
describe('Users: invitations and switching off (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let a: WorkflowContext;
  let b: WorkflowContext;
  let sent: jest.SpyInstance;
  /** The token of the last mail to an address, as its link has it. */
  const tokens = new Map<string, string>();
  const savedRoles = process.env.MFA_REQUIRED_ROLES;
  jest.setTimeout(180_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.MFA_REQUIRED_ROLES = '';
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    sent = jest.spyOn(app.get(MailService), 'sendTenantMailOrPlatform');
  });
  beforeEach(async () => {
    if (!E2E_DB_ENABLED) return;
    a = await seedWorkflowMasterData(app);
    b = await seedWorkflowMasterData(app);
    sent.mockReset().mockImplementation(async (_companyId: string, { to, text }: Mail) => {
      const token = /token=([\w%.-]+)/.exec(text)?.[1];
      if (token) tokens.set(to, decodeURIComponent(token));
    });
  });
  afterAll(async () => {
    if (savedRoles === undefined) delete process.env.MFA_REQUIRED_ROLES;
    else process.env.MFA_REQUIRED_ROLES = savedRoles;
    jest.restoreAllMocks();
    if (app) await app.close();
  });

  const newEmail = () => `people-${randomUUID().slice(0, 8)}@e2e.local`;
  async function call(token: string, method: 'get' | 'post' | 'patch' | 'put' | 'delete', path: string, status: number, body?: Json, headers: Headers = {}) {
    const asked = request(app.getHttpServer())[method](`/api/v1${path}`).set({ Authorization: `Bearer ${token}`, ...headers });
    const res = await (body ? asked.send(body) : asked);
    expect({ path, status: res.status, body: res.body }).toMatchObject({ path, status });
    return status < 400 ? unwrap<any>(res.body) : res.body.error;
  }
  const keyed = (key: string): Headers => ({ 'X-Idempotency-Key': key });
  const invite = (email: string, status = 201, { token = a.token, more = {}, headers = {} }: { token?: string; more?: Json; headers?: Headers } = {}) =>
    call(token, 'post', '/users/invite', status, { email, roleId: 'SALES', shopId: a.shopId, ...more }, headers);
  const openOf = async (token = a.token): Promise<Json[]> => call(token, 'get', '/users/invitations', 200);
  const emailsOf = async (token?: string) => (await openOf(token)).map((row) => row.email);
  /** Whether the link of an address still opens the page to join. */
  const linkWorks = async (token: string) => (await request(app.getHttpServer()).get('/api/v1/auth/invite').query({ token })).status === 200;

  const signIn = async (userId: string, ctx: LoginContext = {}) => (await app.get(AuthService, { strict: false }).issueSessionForUser(userId, ctx)).accessToken;
  async function colleague(role: RoleName, shopId = a.shopId) {
    const { id: roleId } = await prisma.role.findFirstOrThrow({ where: { name: role } });
    const email = newEmail();
    const { id } = await prisma.user.create({ data: { name: `Colleague ${role}`, email, passwordHash: await bcrypt.hash(randomUUID(), 4), roleId, shopId } });
    return { id, email, token: await signIn(id) };
  }
  const secondShop = async () => {
    const tag = randomUUID().slice(0, 8);
    return (await prisma.shop.create({ data: { companyId: a.companyId, shopNumber: `PP-${tag}`, shopName: `Second ${tag}`, address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `pp-${tag}@e2e.local` } })).id;
  };
  async function endThePlan() {
    await prisma.company.update({ where: { id: a.companyId }, data: { subscriptionStatus: SubscriptionStatus.EXPIRED, subscriptionEndsAt: new Date(Date.now() - 90 * DAY_MS) } });
    app.get(SubscriptionService).clearWriteBlockCache(a.companyId);
  }

  describe('inviting once', () => {
    it('a repeat with the same key gets the same answer and mails nobody again; the look-up of the save finds it', async () => {
      if (!E2E_DB_ENABLED) return;
      const [email, key] = [newEmail(), randomUUID()];
      const first = await invite(email, 201, { headers: keyed(key) });
      expect(first).toEqual({ ok: true, id: expect.any(String), email, expiresAt: expect.any(String) });
      expect(await invite(email, 201, { headers: keyed(key) })).toEqual(first);
      expect(sent).toHaveBeenCalledTimes(1);
      expect(await prisma.userInvitation.count({ where: { email } })).toBe(1);
      expect(await call(a.token, 'get', `/saves/${key}`, 200)).toEqual({ saved: true, kind: 'user-invite', id: first.id });

      // The key is one person's own, and of one invitation.
      expect(await call(b.token, 'get', `/saves/${key}`, 200)).toEqual({ saved: false });
      const admin = await colleague(RoleName.ADMIN);
      expect(await call(admin.token, 'get', `/saves/${key}`, 200)).toEqual({ saved: false });
      await invite(newEmail(), 409, { headers: keyed(key) });
      expect(sent).toHaveBeenCalledTimes(1);
    });

    it('two sends at once mail once, and while the mail is on the way nothing is called saved', async () => {
      if (!E2E_DB_ENABLED) return;
      const [email, key] = [newEmail(), randomUUID()];
      let letGo = () => undefined as void;
      const gone = new Promise<void>((resolve) => { letGo = resolve; });
      const onTheWay = new Promise<void>((started) => {
        sent.mockImplementation(async () => { started(); await gone; });
      });
      const first = invite(email, 201, { headers: keyed(key) });
      await onTheWay;
      expect(await invite(email, 409, { headers: keyed(key) })).toMatchObject({ code: 'SAVE_IN_PROGRESS' });
      expect(await call(a.token, 'get', `/saves/${key}`, 200)).toEqual({ saved: false });
      letGo();
      const { id } = await first;
      expect(await call(a.token, 'get', `/saves/${key}`, 200)).toMatchObject({ saved: true, id });
      expect(sent).toHaveBeenCalledTimes(1);
    });

    it('a new invitation to the same address ends the link of the one before, in this company only', async () => {
      if (!E2E_DB_ENABLED) return;
      const email = newEmail();
      await invite(email, 201, { token: b.token, more: { shopId: b.shopId } });
      const ofOther = tokens.get(email)!;
      await invite(email);
      const before = tokens.get(email)!;
      await invite(email, 201, { more: { roleId: 'VIEWER' } });
      expect(await linkWorks(before)).toBe(false);
      expect(await linkWorks(tokens.get(email)!)).toBe(true);
      expect(await linkWorks(ofOther)).toBe(true);
      expect((await openOf()).map(({ email: to, role }) => [to, role.name])).toEqual([[email, 'VIEWER']]);
    });

    it('a mail that does not go leaves nothing open and the key free, and an older link goes on working', async () => {
      if (!E2E_DB_ENABLED) return;
      const [email, key] = [newEmail(), randomUUID()];
      sent.mockRejectedValueOnce(new Error('connect ECONNREFUSED'));
      expect(await invite(email, 400, { headers: keyed(key) })).toMatchObject({ code: 'MAIL_NOT_SENT', message: 'The invitation could not be sent by email. Try again later.' });
      expect(await openOf()).toEqual([]);
      expect(await call(a.token, 'get', `/saves/${key}`, 200)).toEqual({ saved: false });

      await invite(email, 201, { headers: keyed(key) });
      const works = tokens.get(email)!;
      sent.mockRejectedValueOnce(new Error('connect ECONNREFUSED'));
      await invite(email, 400);
      expect(await linkWorks(works)).toBe(true);
      expect(await emailsOf()).toEqual([email]);
    });

    it('refuses with the reason when the company has switched these mails off, and keeps nothing', async () => {
      if (!E2E_DB_ENABLED) return;
      const { config } = await call(a.token, 'get', '/settings/email-notifications', 200);
      await prisma.systemSetting.create({
        data: { key: `${EMAIL_NOTIFICATIONS_CONFIG_PREFIX}:company:${a.companyId}`, value: { ...config, templates: { ...config.templates, user_invite: { ...config.templates.user_invite, enabled: false } } } },
      });
      const email = newEmail();
      expect(await invite(email, 400)).toMatchObject({ message: 'User invitation emails are disabled in settings.' });
      expect(sent).not.toHaveBeenCalled();
      expect(await prisma.userInvitation.count({ where: { email } })).toBe(0);
    });
  });

  describe('who was invited and has not come', () => {
    it('lists the open ones of the company with who and until when, and not those of HR, used or ended ones', async () => {
      if (!E2E_DB_ENABLED) return;
      const [email, cancelled, ended, forHr] = [newEmail(), newEmail(), newEmail(), newEmail()];
      await invite(email, 201, { more: { name: 'Ravi' } });
      await call(a.token, 'delete', `/users/invitations/${(await invite(cancelled)).id}`, 200);
      await prisma.userInvitation.update({ where: { id: (await invite(ended)).id }, data: { expiresAt: new Date(Date.now() - 1000) } });
      const hr = await invite(forHr);
      await prisma.userInvitation.update({ where: { id: hr.id }, data: { isHr: true } });
      await invite(newEmail(), 201, { token: b.token, more: { shopId: b.shopId } });

      const rows = await openOf();
      expect(rows).toEqual([{
        id: expect.any(String), email, name: 'Ravi', role: { id: expect.any(String), name: 'SALES' },
        shop: { id: a.shopId, shopNumber: expect.any(String), shopName: expect.any(String) },
        invitedBy: { id: a.user.id, name: expect.any(String) }, invitedAt: expect.any(String), expiresAt: expect.any(String),
      }]);
      // The Owner takes an invitation to HR back in HR, not here.
      await call(a.token, 'delete', `/users/invitations/${hr.id}`, 404);
    });

    it('stays in the list when whoever invited them has left the company', async () => {
      if (!E2E_DB_ENABLED) return;
      const admin = await colleague(RoleName.ADMIN);
      const email = newEmail();
      await invite(email, 201, { token: admin.token });
      expect(await openOf()).toMatchObject([{ email, invitedBy: { id: admin.id } }]);
      await call(a.token, 'delete', `/users/${admin.id}`, 200);
      expect(await openOf()).toMatchObject([{ email, invitedBy: null }]);
    });

    it('a cancelled invitation no longer opens, and is not cancelled twice', async () => {
      if (!E2E_DB_ENABLED) return;
      const email = newEmail();
      const { id } = await invite(email);
      const token = tokens.get(email)!;
      expect(await linkWorks(token)).toBe(true);
      expect(await call(a.token, 'delete', `/users/invitations/${id}`, 200)).toEqual({ ok: true });
      expect(await linkWorks(token)).toBe(false);
      expect(await call(a.token, 'delete', `/users/invitations/${id}`, 409)).toMatchObject({ message: 'This invitation was already accepted or cancelled.' });
    });

    it('is nobody’s business in another company, for a smaller role or in another shop', async () => {
      if (!E2E_DB_ENABLED) return;
      const other = await secondShop();
      const here = (await invite(newEmail())).id;
      const there = await invite(newEmail(), 201, { more: { shopId: other } });
      await call(b.token, 'delete', `/users/invitations/${here}`, 404);
      await call(a.token, 'delete', `/users/invitations/${nobodyId}`, 404);

      const seller = await colleague(RoleName.SALES, other);
      await call(seller.token, 'get', '/users/invitations', 403);
      await call(seller.token, 'delete', `/users/invitations/${there.id}`, 403);
      // A role of one shop that the company lets manage its users.
      await call(a.token, 'patch', '/users/roles/SALES/permissions', 200, { permissions: ['product:read', 'user:manage'] });
      const manager = await signIn(seller.id);
      expect(await emailsOf(manager)).toEqual([there.email]);
      await call(manager, 'delete', `/users/invitations/${here}`, 404);
      await call(manager, 'delete', `/users/invitations/${there.id}`, 200);
      expect((await openOf()).map(({ id }) => id)).toEqual([here]);
    });

    it('an Admin cancels invitations, but none to the Owner role', async () => {
      if (!E2E_DB_ENABLED) return;
      jest.spyOn(app.get(MailService), 'sendPlatformMail').mockResolvedValue(undefined as never);
      const admin = await colleague(RoleName.ADMIN);
      const [partner, seller] = [await invite(newEmail(), 201, { more: { roleId: 'OWNER' } }), await invite(newEmail())];
      await call(admin.token, 'delete', `/users/invitations/${partner.id}`, 403);
      await call(admin.token, 'delete', `/users/invitations/${seller.id}`, 200);
      await call(a.token, 'delete', `/users/invitations/${partner.id}`, 200);
    });
  });

  describe('switching somebody off', () => {
    it('works after the plan has ended, when nothing else about users does, and the person is out at once', async () => {
      if (!E2E_DB_ENABLED) return;
      const person = await colleague(RoleName.SALES);
      const { id: invitation } = await invite(newEmail());
      await call(person.token, 'get', '/auth/me', 200);
      await endThePlan();

      expect(await call(a.token, 'patch', `/users/${person.id}`, 403, { isActive: false })).toMatchObject({ code: 'SUBSCRIPTION_READ_ONLY' });
      expect(await invite(newEmail(), 403)).toMatchObject({ code: 'SUBSCRIPTION_READ_ONLY' });
      expect(await call(a.token, 'post', `/users/${person.id}/switch-off`, 200)).toMatchObject({ id: person.id, isActive: false });
      await call(person.token, 'get', '/auth/me', 401);
      // The account and its other companies are not this company's.
      expect((await prisma.user.findUniqueOrThrow({ where: { id: person.id } })).isActive).toBe(true);
      // Once more changes nothing; letting them in again waits for the plan.
      await call(a.token, 'post', `/users/${person.id}/switch-off`, 200);
      expect(await call(a.token, 'patch', `/users/${person.id}`, 403, { isActive: true })).toMatchObject({ code: 'SUBSCRIPTION_READ_ONLY' });
      await call(a.token, 'delete', `/users/invitations/${invitation}`, 200);
    });

    it('is not for oneself, somebody of another company, an Owner by an Admin, or a smaller role', async () => {
      if (!E2E_DB_ENABLED) return;
      const [admin, seller] = [await colleague(RoleName.ADMIN), await colleague(RoleName.SALES)];
      expect(await call(admin.token, 'post', `/users/${admin.id}/switch-off`, 400)).toMatchObject({ message: 'You cannot disable your own account' });
      await call(admin.token, 'patch', `/users/${admin.id}`, 400, { isActive: false });
      await call(admin.token, 'post', `/users/${a.user.id}/switch-off`, 403);
      await call(b.token, 'post', `/users/${seller.id}/switch-off`, 404);
      await call(seller.token, 'post', `/users/${admin.id}/switch-off`, 403);
      // Nor for somebody of another shop, by a role of one shop that the company lets manage its users.
      await call(a.token, 'patch', '/users/roles/VIEWER/permissions', 200, { permissions: ['product:read', 'user:manage'] });
      const manager = await colleague(RoleName.VIEWER, await secondShop());
      await call(manager.token, 'post', `/users/${seller.id}/switch-off`, 404);
      for (const token of [admin.token, seller.token, a.token]) await call(token, 'get', '/auth/me', 200);
    });
  });

  it('tells when the place of somebody was last written, which a change of role moves', async () => {
    if (!E2E_DB_ENABLED) return;
    const person = await colleague(RoleName.SALES);
    const before = await call(a.token, 'get', `/users/${person.id}`, 200);
    const after = await call(a.token, 'patch', `/users/${person.id}`, 200, { roleId: 'VIEWER' });
    expect(Date.parse(after.membershipUpdatedAt)).toBeGreaterThan(Date.parse(before.membershipUpdatedAt));
    expect((await call(a.token, 'get', `/users/${person.id}`, 200)).membershipUpdatedAt).toBe(after.membershipUpdatedAt);
  });

  describe('on the phone app', () => {
    const headersOf = (deviceId: string): Headers => ({ 'X-Client': 'mobile-app', 'X-Device-Id': deviceId, 'X-Device-Name': 'Pixel' });
    async function phone(userId: string, ctx: LoginContext = {}) {
      const deviceId = `device-people-${randomUUID().slice(0, 8)}`;
      return { token: await signIn(userId, { client: 'mobile-app', deviceId, ...ctx }), headers: headersOf(deviceId), pass: { 'X-Step-Up': signStepUpPass(app.get(ConfigService), userId, deviceId).token } };
    }

    it('inviting, a new role and switching on ask for a confirmation; switching off, a name and the shop do not', async () => {
      if (!E2E_DB_ENABLED) return;
      const { token, headers, pass } = await phone(a.user.id);
      const asked = { code: 'STEP_UP_REQUIRED' };
      const confirmed = { ...headers, ...pass };
      const person = await colleague(RoleName.SALES);
      const other = await secondShop();

      expect(await invite(newEmail(), 403, { token, headers })).toMatchObject(asked);
      await invite(newEmail(), 201, { token, headers: confirmed });
      expect(await call(token, 'patch', `/users/${person.id}`, 403, { roleId: 'VIEWER' }, headers)).toMatchObject(asked);
      await call(token, 'patch', `/users/${person.id}`, 200, { roleId: 'VIEWER' }, confirmed);
      // The same role again gives nothing.
      await call(token, 'patch', `/users/${person.id}`, 200, { roleId: 'VIEWER', name: 'Meena', shopId: other }, headers);
      await call(token, 'post', `/users/${person.id}/switch-off`, 200, undefined, headers);
      expect(await call(token, 'patch', `/users/${person.id}`, 403, { isActive: true }, headers)).toMatchObject(asked);
      expect(await call(token, 'patch', `/users/${person.id}`, 200, { isActive: true }, confirmed)).toMatchObject({ isActive: true, role: { name: 'VIEWER' }, shopId: other });
      // The website goes on as before.
      await call(a.token, 'patch', `/users/${person.id}`, 200, { roleId: 'SALES' });
    });

    it('learns beforehand whether its sign-in may change logins, when the person manages users', async () => {
      if (!E2E_DB_ENABLED) return;
      const config = async ({ token, headers }: { token: string; headers: Headers }) => call(token, 'get', '/me/config', 200, undefined, { ...headers, 'X-App-Version': '2.0.0' });
      const byPassword = await config(await phone(a.user.id));
      expect(byPassword.mayChangeLogins).toBe(true);
      expect(byPassword.serverCan).toContain('people');

      const byNumber = await phone(a.user.id, { secondStep: 'same_phone' });
      expect((await config(byNumber)).mayChangeLogins).toBe(false);
      expect(await invite(newEmail(), 403, { token: byNumber.token, headers: { ...byNumber.headers, ...byNumber.pass } })).toMatchObject({ code: 'SIGN_IN_OTHER_WAY' });
      // Shutting somebody out is not held back by it.
      const person = await colleague(RoleName.SALES);
      await call(byNumber.token, 'post', `/users/${person.id}/switch-off`, 200, undefined, byNumber.headers);

      const seller = await colleague(RoleName.SALES);
      expect(await config(await phone(seller.id))).not.toHaveProperty('mayChangeLogins');
      expect(await call(a.token, 'get', '/me/config', 200)).not.toHaveProperty('mayChangeLogins');
    });
  });
});
