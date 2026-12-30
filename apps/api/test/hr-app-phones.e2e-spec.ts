import { randomUUID } from 'crypto';
import type { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { BillingCycle, EmployeeStatus, Prisma, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import type { SessionClient } from '../src/common/auth/app-session';
import type { FeatureFlagsService } from '../src/common/workflow-engine/ops/feature-flags.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import type { RequestUser } from '../src/common/types/request-user';
import { AuditService } from '../src/modules/audit/audit.service';
import { AuthController } from '../src/modules/auth/auth.controller';
import { AuthService, type LoginContext } from '../src/modules/auth/auth.service';
import { StaffJoinService } from '../src/modules/auth/staff-join.service';
import { JwtStrategy } from '../src/modules/auth/strategies/jwt.strategy';
import { SubscriptionService } from '../src/modules/billing/subscription.service';
import { HrOffice } from '../src/common/auth/hr-office.service';
import { EmployeesService } from '../src/modules/employees/employees.service';
import { HrHistoryService } from '../src/modules/employees/hr-history.service';
import { HrAppService } from '../src/modules/hr-app/hr-app.service';
import { StaffLoginsService } from '../src/modules/staff-logins/staff-logins.service';
import { StaffPhonesService } from '../src/modules/staff-logins/staff-phones.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { deleteTestCompanies } from './helpers/delete-test-companies';

const HOUR = 3600_000;
const DAY = 24 * HOUR;
const SETTINGS: Record<string, string> = {
  JWT_SECRET: 'e2e-access-secret-0123456789-0123456789', REFRESH_SECRET: 'e2e-renewal-secret-0123456789-0123456789', BCRYPT_ROUNDS: '10', MFA_REQUIRED_ROLES: '',
};

/**
 * The phones of the HR app and staying signed in, on a real database (no Redis, no HTTP). Sign-ins, renewals and access
 * tokens are the real ones; HR and the person each see only their own company's rows, as over HTTP.
 */
(process.env.DATABASE_URL ? describe : describe.skip)('Phones of the HR app (e2e)', () => {
  const tag = randomUUID().slice(0, 6).toUpperCase();
  const config = { get: (key: string, otherwise?: unknown) => SETTINGS[key] ?? otherwise, getOrThrow: (key: string) => SETTINGS[key] } as unknown as ConfigService;
  const jwt = new JwtService({ secret: SETTINGS.JWT_SECRET, signOptions: { expiresIn: '15m' } });
  let prisma: PrismaService;
  let auth: AuthService;
  let authApi: AuthController;
  let strategy: JwtStrategy;
  let logins: StaffLoginsService;
  let phones: StaffPhonesService;
  let hrApp: HrAppService;
  let employees: EmployeesService;
  let roles: Record<string, string>;
  const companies: string[] = [];
  /** With attendance. */
  const switchedOn = new Set<string>();
  const users: string[] = [];
  let seq = 0;
  jest.setTimeout(120_000);

  type Shop = { companyId: string; shopId: string; owner: RequestUser };
  type Tokens = { access: string; renewal: string };
  type Worker = { userId: string; employeeId: string; shop: Shop };

  async function company(): Promise<Shop> {
    const n = ++seq;
    const { id: companyId } = await prisma.company.create({ data: { companyCode: `HP${tag}${n}`, companyName: `Phones ${tag} ${n}`, subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY, subscriptionEndsAt: new Date(Date.now() + 30 * DAY) } });
    companies.push(companyId);
    const { id: shopId } = await prisma.shop.create({ data: { companyId, shopNumber: `HP-${tag}-${n}`, shopName: `Shop ${n}`, address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `hp-${tag.toLowerCase()}-${n}@e2e.local` } });
    const id = await account(RoleName.OWNER);
    await join(id, companyId, RoleName.OWNER, shopId);
    return { companyId, shopId, owner: { id, email: 'owner@e2e.local', role: RoleName.OWNER, shopId, companyId, tenantShopIds: [shopId], permissions: ['*'] } };
  }

  async function account(role: RoleName, phoneE164: string | null = null): Promise<string> {
    const { id } = await prisma.user.create({ data: { name: `Login ${++seq}`, email: `hp-${tag.toLowerCase()}-u${seq}@e2e.local`, passwordHash: 'x', roleId: roles[role], mfaEnabled: false, onboardingStage: 'DONE', ...(phoneE164 ? { phoneE164, phoneVerifiedAt: new Date() } : {}) } });
    users.push(id);
    return id;
  }
  const join = (userId: string, companyId: string, role: RoleName, defaultShopId: string | null = null) =>
    prisma.companyMembership.create({ data: { userId, companyId, roleId: roles[role], defaultShopId, lastUsedAt: new Date() } });

  /** Somebody who has joined, with the invitation HR's steps need. */
  async function worker(shop: Shop, opts: { role?: RoleName; userId?: string } = {}): Promise<Worker> {
    const phoneE164 = `+919${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`;
    const userId = opts.userId ?? (await account(opts.role ?? RoleName.STAFF, phoneE164));
    await join(userId, shop.companyId, opts.role ?? RoleName.STAFF, shop.shopId);
    const { id: employeeId } = await prisma.employee.create({ data: { companyId: shop.companyId, employeeCode: `E${++seq}`, name: `Person ${seq}`, shopId: shop.shopId, userId, phone: phoneE164 } });
    await prisma.staffLogin.create({ data: { companyId: shop.companyId, employeeId, userId, phoneE164, expiresAt: new Date(), joinedAt: new Date(), joinedBy: 'SMS' } });
    return { userId, employeeId, shop };
  }

  const device = (name = 'phone') => `${name}-${tag}-${++seq}`;
  const at = (deviceId: string, client: SessionClient = 'hr-app'): LoginContext => ({ client, deviceId, method: 'phone', deviceName: 'Pixel 8' });
  const tokens = (result: { accessToken: string; refreshCookieValue: string }): Tokens => ({ access: result.accessToken, renewal: result.refreshCookieValue });
  const signIn = async (userId: string, deviceId: string, client?: SessionClient, only?: string) => tokens(await auth.issueSessionForUser(userId, at(deviceId, client), only));
  const renew = async (renewal: string, deviceId: string, client?: SessionClient) => tokens(await auth.refreshFromToken(renewal, at(deviceId, client)));
  /** POST auth/mobile/refresh and auth/mobile/logout, with the headers of one phone app. */
  const appRequest = (deviceId: string, more: Record<string, string> = {}) => ({ headers: { ...headers(deviceId), ...more } }) as never;
  const renewAt = async (renewal: string, deviceId: string, more?: Record<string, string>): Promise<Tokens> => {
    const answer = await authApi.mobileRefresh(appRequest(deviceId, more), { refreshToken: renewal });
    return { access: answer.accessToken, renewal: answer.refreshToken };
  };
  const leave = async (access: string, deviceId: string, refreshToken?: string, more?: Record<string, string>) =>
    authApi.mobileLogout(await strategy.validate({ headers: {} }, jwt.verify(access)), { refreshToken }, appRequest(deviceId, more));
  /** The same renewal token with its own time over. */
  const runOut = (renewal: string) => {
    const { sub, sid: id, refreshId } = jwt.decode(renewal) as { sub: string; sid: string; refreshId: string };
    return jwt.signAsync({ sub, sid: id, refreshId }, { secret: SETTINGS.REFRESH_SECRET, expiresIn: -10 });
  };
  const headers = (deviceId: string) => ({ 'x-client': 'hr-app', 'x-device-id': deviceId, 'x-device-name': 'Pixel%208', 'x-app-version': '1.4.0' });
  /** GET hr-app/start with an access token, checked as every request is. */
  const start = async (access: string, deviceId: string) => {
    const user = await strategy.validate({ headers: {} }, jwt.verify(access));
    return TenantContext.run({ companyId: user.companyId, inRLSTx: false, systemAccess: false }, async () => await hrApp.start(user, headers(deviceId)));
  };
  const stateAt = async (access: string, deviceId: string) => (await start(access, deviceId)).phone?.state;
  const asHr = <T>(shop: Shop, fn: (actor: RequestUser) => Promise<T>) => TenantContext.run({ companyId: shop.companyId, inRLSTx: false, systemAccess: false }, async () => await fn(shop.owner));
  const listOf = (who: Worker) => asHr(who.shop, (hr) => phones.list(hr, who.employeeId));
  const waitingOf = async (who: Worker) => (await listOf(who)).find((p) => p.state === 'WAITING')!.id;
  const approve = (who: Worker, id: string) => asHr(who.shop, (hr) => phones.approve(hr, who.employeeId, id));
  const signOut = (who: Worker, id: string) => asHr(who.shop, (hr) => phones.signOut(hr, who.employeeId, id));
  const sid = (t: Tokens): string => (jwt.decode(t.renewal) as { sid: string }).sid;
  const sessionOf = (t: Tokens) => prisma.session.findUniqueOrThrow({ where: { id: sid(t) } });
  const alive = async (t: Tokens) => (await sessionOf(t)).revokedAt === null;
  const age = (t: Tokens, data: Prisma.SessionUpdateInput) => prisma.session.update({ where: { id: sid(t) }, data });
  /** The error.code of a refusal; 'plain' without one. */
  const refusal = async (work: Promise<unknown>) => {
    const error = (await work.then(() => null, (e: unknown) => e)) as { getStatus?: () => number; getResponse?: () => { code?: string } } | null;
    if (!error?.getResponse) return error ? String(error) : 'none';
    return `${error.getStatus!()} ${error.getResponse().code ?? 'plain'}`;
  };

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    roles = Object.fromEntries((await prisma.role.findMany()).map((r) => [r.name, r.id]));
    const audit = new AuditService(prisma);
    const subscriptions = new SubscriptionService(prisma);
    const staffJoin = new StaffJoinService(prisma, config, subscriptions, audit, new HrOffice({ isEnabled: async () => false } as never));
    auth = new AuthService(prisma, jwt, config, {} as never, audit, undefined, undefined, undefined, staffJoin);
    const unused = {} as never;
    authApi = new AuthController(auth, unused, unused, unused, config, unused, unused, unused, unused, unused, unused);
    strategy = new JwtStrategy(prisma, config);
    logins = new StaffLoginsService(prisma, config, subscriptions, audit, staffJoin, { isEnabled: async () => true } as unknown as FeatureFlagsService, new HrOffice({ isEnabled: async () => false } as never));
    phones = new StaffPhonesService(prisma, audit);
    hrApp = new HrAppService(prisma, config, staffJoin, phones, { isEnabled: async (companyId: string) => switchedOn.has(companyId) } as unknown as FeatureFlagsService, { onStart: async () => null } as never, { isOnIn: async () => false } as never, { of: async () => null } as never);
    employees = new EmployeesService(prisma, {} as never, audit, new HrOffice({ isEnabled: async () => false } as never), { isNeeded: async () => false } as never);
  });

  afterAll(async () => {
    if (!prisma) return;
    await prisma.session.deleteMany({ where: { userId: { in: users } } });
    await prisma.companyMembership.deleteMany({ where: { companyId: { in: companies } } });
    for (let i = 0; i < companies.length; i += 4) await deleteTestCompanies(prisma, companies.slice(i, i + 4));
    await prisma.$disconnect();
  });

  it('runs as a database user that row-level security applies to', async () => {
    const [role] = await prisma.$queryRaw<{ bypasses: boolean }[]>`SELECT (rolsuper OR rolbypassrls) AS bypasses FROM pg_roles WHERE rolname = current_user`;
    expect(role.bypasses).toBe(false);
  });

  describe('one phone per person', () => {
    it('the first phone is approved, a second one waits, and approving it signs only the old one out', async () => {
      const who = await worker(await company());
      const [a, b] = [device('old'), device('new')];
      const old = await signIn(who.userId, a);
      const stock = await signIn(who.userId, a, 'mobile-app');
      const website = tokens(await auth.issueSessionForUser(who.userId, {}));
      expect(await stateAt(old.access, a)).toBe('APPROVED');
      expect(await stateAt(old.access, a)).toBe('APPROVED');
      const fresh = await signIn(who.userId, b);
      expect(await stateAt(fresh.access, b)).toBe('WAITING');
      expect(await alive(old)).toBe(true);
      expect(await asHr(who.shop, (hr) => logins.one(hr, who.employeeId))).toMatchObject({ phoneWaiting: true });

      expect(await approve(who, await waitingOf(who))).toEqual({ ok: true });
      expect(await stateAt(fresh.access, b)).toBe('APPROVED');
      expect(await Promise.all([alive(old), alive(fresh), alive(stock), alive(website)])).toEqual([false, true, true, true]);
      expect(await refusal(start(old.access, a))).toBe('401 PHONE_SIGNED_OUT');
      expect(await refusal(renew(old.renewal, a))).toBe('401 PHONE_SIGNED_OUT');
      expect(await asHr(who.shop, (hr) => logins.one(hr, who.employeeId))).toMatchObject({ phoneWaiting: false });
    });

    it('no phone waits for a login that was taken out of the company', async () => {
      const who = await worker(await company(), { role: RoleName.SALES });
      for (const d of [device(), device()]) await start((await signIn(who.userId, d)).access, d);
      const login = () => asHr(who.shop, (hr) => logins.one(hr, who.employeeId));
      expect(await login()).toMatchObject({ state: 'OTHER_LOGIN', phoneWaiting: true });
      await prisma.companyMembership.update({ where: { userId_companyId: { userId: who.userId, companyId: who.shop.companyId } }, data: { status: 'REMOVED' } });
      expect(await login()).toMatchObject({ state: 'NOT_INVITED', phoneWaiting: false });
    });

    it('tells the website names and times only, the signed-out phones last', async () => {
      const who = await worker(await company());
      const [a, b, c] = [device(), device(), device()];
      for (const d of [a, b, c]) await start((await signIn(who.userId, d)).access, d);
      await approve(who, (await prisma.staffPhone.findFirstOrThrow({ where: { deviceId: b } })).id);
      const list = await listOf(who);
      expect(list.map((p) => p.state)).toEqual(['APPROVED', 'WAITING', 'REMOVED']);
      expect(Object.keys(list[0]).sort()).toEqual(['decidedAt', 'decidedBy', 'firstSeenAt', 'id', 'lastSeenAt', 'name', 'state']);
      const owner = await prisma.user.findUniqueOrThrow({ where: { id: who.shop.owner.id } });
      expect(list[0]).toMatchObject({ name: 'Pixel 8', decidedBy: owner.name, decidedAt: expect.any(Date) });
      // It ended because another one was approved: nobody decided about it.
      expect(list[2]).toMatchObject({ decidedBy: null, decidedAt: null });
      expect(JSON.stringify(list)).not.toContain(tag);
    });

    it('two first calls at the same moment make exactly one approved phone', async () => {
      const who = await worker(await company());
      const devices = Array.from({ length: 4 }, () => device());
      const open: Tokens[] = [];
      for (const d of devices) open.push(await signIn(who.userId, d));
      const states = await Promise.all(devices.map((d, i) => stateAt(open[i].access, d)));
      expect(states.filter((s) => s === 'APPROVED')).toHaveLength(1);
      expect(states.filter((s) => s === 'WAITING')).toHaveLength(3);
      // The same phone twice at once is one row, too.
      const again = await worker(who.shop);
      const own = device();
      const { access } = await signIn(again.userId, own);
      expect(await Promise.all([1, 2, 3].map(() => stateAt(access, own)))).toEqual(['APPROVED', 'APPROVED', 'APPROVED']);
      expect(await prisma.staffPhone.count({ where: { employeeId: again.employeeId } })).toBe(1);
      expect(await prisma.hrHistory.count({ where: { employeeId: again.employeeId, action: 'PHONE_NEW' } })).toBe(1);
    });

    it('two approvals at the same moment leave one approved phone, and the database holds it alone', async () => {
      const who = await worker(await company());
      for (const d of [device(), device(), device()]) await start((await signIn(who.userId, d)).access, d);
      const waiting = (await listOf(who)).filter((p) => p.state === 'WAITING');
      await Promise.allSettled(waiting.map((p) => approve(who, p.id)));
      expect((await listOf(who)).filter((p) => p.state === 'APPROVED')).toHaveLength(1);
      await expect(prisma.staffPhone.updateMany({ where: { employeeId: who.employeeId }, data: { state: 'APPROVED' } })).rejects.toThrow();
    });

    it('a phone that was signed out stays out with its old access token, and waits after signing in again', async () => {
      const who = await worker(await company());
      const d = device();
      const old = await signIn(who.userId, d);
      await start(old.access, d);
      await signOut(who, (await listOf(who))[0].id);
      expect(await alive(old)).toBe(false);
      expect(await refusal(start(old.access, d))).toBe('401 PHONE_SIGNED_OUT');
      expect((await listOf(who))[0]).toMatchObject({ state: 'REMOVED', decidedBy: expect.any(String) });
      await expect(signOut(who, (await listOf(who))[0].id)).rejects.toThrow('already signed out');
      await expect(approve(who, (await listOf(who))[0].id)).rejects.toThrow('sign in on it again');

      const again = await signIn(who.userId, d);
      expect(await stateAt(again.access, d)).toBe('WAITING');
      expect((await listOf(who))[0]).toMatchObject({ state: 'WAITING', decidedAt: null, decidedBy: null });
    });

    it('changing the company on a phone that is signed in elsewhere is not a new sign-in', async () => {
      const [first, second] = [await company(), await company()];
      const who = await worker(first);
      await worker(second, { userId: who.userId });
      const d = device();
      let now = await signIn(who.userId, d, 'hr-app', first.companyId);
      const inFirst = now.access;
      await start(now.access, d);
      const switchTo = async (from: Shop, to: Shop) => tokens(await auth.switchWorkspace(now.renewal, { id: who.userId, companyId: from.companyId }, to.companyId, at(d)));
      now = await switchTo(first, second);
      expect(await stateAt(now.access, d)).toBe('APPROVED');
      await signOut(who, (await listOf(who))[0].id);
      // It works in the other company at the moment, so it stays signed in there.
      expect(await alive(now)).toBe(true);
      expect(await stateAt(now.access, d)).toBe('APPROVED');
      now = await switchTo(second, first);
      expect(await refusal(start(now.access, d))).toBe('401 PHONE_SIGNED_OUT');

      // A new sign-in into the other company does not open this one for the old access token either.
      const fresh = await signIn(who.userId, d, 'hr-app', second.companyId);
      expect(await refusal(start(inFirst, d))).toBe('401 PHONE_SIGNED_OUT');
      now = fresh;
      now = await switchTo(second, first);
      expect(await stateAt(now.access, d)).toBe('WAITING');
    });

    it('reset, unlinking and another login forget the phones; blocking does not', async () => {
      const shop = await company();
      const who = await worker(shop);
      const [a, b] = [device(), device()];
      for (const d of [a, b]) await start((await signIn(who.userId, d)).access, d);
      await asHr(shop, (hr) => logins.block(hr, who.employeeId));
      await asHr(shop, (hr) => logins.unblock(hr, who.employeeId));
      expect(await listOf(who)).toHaveLength(2);
      await asHr(shop, (hr) => logins.reset(hr, who.employeeId));
      expect(await listOf(who)).toEqual([]);

      const linked = await worker(shop);
      const other = await account(RoleName.STAFF);
      await join(other, shop.companyId, RoleName.STAFF);
      const [c, d] = [device(), device()];
      for (const own of [c, d]) await start((await signIn(linked.userId, own)).access, own);
      await asHr(shop, (hr) => employees.update(hr, linked.employeeId, { designation: 'Cashier' }));
      expect(await listOf(linked)).toHaveLength(2);
      await asHr(shop, (hr) => employees.update(hr, linked.employeeId, { userId: other }));
      expect(await listOf(linked)).toEqual([]);
      expect(await stateAt((await signIn(other, d)).access, d)).toBe('APPROVED');
      await asHr(shop, (hr) => employees.update(hr, linked.employeeId, { userId: null }));
      expect(await listOf(linked)).toEqual([]);
    });

    it('an old access token brings no phone into a login that was reset and joined again', async () => {
      const shop = await company();
      const who = await worker(shop);
      const [lost, own] = [device('lost'), device('own')];
      const old = await signIn(who.userId, lost);
      await start(old.access, lost);
      await asHr(shop, (hr) => logins.reset(hr, who.employeeId));
      await prisma.companyMembership.update({ where: { userId_companyId: { userId: who.userId, companyId: shop.companyId } }, data: { status: 'ACTIVE' } });
      await prisma.employee.update({ where: { id: who.employeeId }, data: { userId: who.userId } });
      expect(await refusal(start(old.access, lost))).toBe('401 PHONE_SIGNED_OUT');
      expect(await stateAt((await signIn(who.userId, own)).access, own)).toBe('APPROVED');
    });

    /** The company takes new phones as they come. */
    const acceptPhones = ({ companyId, owner }: Shop) =>
      prisma.hrCompanyRule.create({ data: { companyId, key: 'NEW_PHONE', value: 'ACCEPT', validFrom: new Date('2026-01-01'), reason: 'New phones', setById: owner.id } });

    it('one that was signed out is still known after the login was taken off the employee and linked again', async () => {
      const [shop, second] = [await company(), await company()];
      await acceptPhones(shop);
      const who = await worker(shop);
      await worker(second, { userId: who.userId });
      const [a, b] = [device(), device()];
      const switchTo = async (now: Tokens, from: Shop, to: Shop) => tokens(await auth.switchWorkspace(now.renewal, { id: who.userId, companyId: from.companyId }, to.companyId, at(a)));
      let earlier = await signIn(who.userId, a, 'hr-app', shop.companyId);
      await start(earlier.access, a);
      earlier = await switchTo(earlier, shop, second);
      await signOut(who, (await listOf(who))[0].id);
      for (const userId of [null, who.userId]) await asHr(shop, (hr) => employees.update(hr, who.employeeId, { userId }));
      expect(await listOf(who)).toEqual([]);

      const own = await signIn(who.userId, b, 'hr-app', shop.companyId);
      expect(await stateAt(own.access, b)).toBe('APPROVED');
      earlier = await switchTo(earlier, second, shop);
      expect(await refusal(start(earlier.access, a))).toBe('401 PHONE_SIGNED_OUT');
      expect(await stateAt((await signIn(who.userId, a, 'hr-app', shop.companyId)).access, a)).toBe('WAITING');
      expect(await stateAt(own.access, b)).toBe('APPROVED');
      expect(await alive(own)).toBe(true);
    });

    for (const accepts of [false, true]) it(`one that was signed out is still known after a reset and another login${accepts ? ', also when the company accepts new phones' : ''}`, async () => {
      const shop = await company();
      if (accepts) await acceptPhones(shop);
      const who = await worker(shop);
      const [a, b, c] = [device(), device(), device()];
      await start((await signIn(who.userId, a)).access, a);
      await signOut(who, (await listOf(who))[0].id);
      await asHr(shop, (hr) => logins.reset(hr, who.employeeId));
      const userId = await account(RoleName.STAFF);
      await join(userId, shop.companyId, RoleName.STAFF);
      await prisma.employee.update({ where: { id: who.employeeId }, data: { userId } });

      const own = await signIn(userId, b);
      expect(await stateAt(own.access, b)).toBe('APPROVED');
      // The website shows the phones of this login only.
      expect(await listOf(who)).toHaveLength(1);
      expect(await stateAt((await signIn(userId, a)).access, a)).toBe('WAITING');
      expect((await listOf(who)).map(({ state }) => state)).toEqual(['APPROVED', 'WAITING']);
      expect(await alive(own)).toBe(true);
      expect(await stateAt((await signIn(userId, c)).access, c)).toBe(accepts ? 'APPROVED' : 'WAITING');
    });

    it('one that came back and waited is not accepted by itself after a reset or after the login was linked again', async () => {
      const shop = await company();
      await acceptPhones(shop);
      const who = await worker(shop);
      const [a, b] = [device(), device()];
      const signedOut = async () => signOut(who, (await listOf(who)).find(({ state }) => state === 'APPROVED')!.id);
      await start((await signIn(who.userId, a)).access, a);
      await signedOut();
      const back = await signIn(who.userId, a);
      // The only phone, but one that HR signed out.
      expect(await stateAt(back.access, a)).toBe('WAITING');
      for (const userId of [null, who.userId]) await asHr(shop, (hr) => employees.update(hr, who.employeeId, { userId }));
      const own = await signIn(who.userId, b);
      expect(await stateAt(own.access, b)).toBe('APPROVED');
      expect(await stateAt(back.access, a)).toBe('WAITING');

      await asHr(shop, (hr) => logins.reset(hr, who.employeeId));
      const userId = await account(RoleName.STAFF);
      await join(userId, shop.companyId, RoleName.STAFF);
      await prisma.employee.update({ where: { id: who.employeeId }, data: { userId } });
      const again = await signIn(userId, b);
      expect(await stateAt(again.access, b)).toBe('APPROVED');
      expect(await stateAt((await signIn(userId, a)).access, a)).toBe('WAITING');
      expect(await stateAt(again.access, b)).toBe('APPROVED');
    });

    it('one that was signed out can be the first phone again after a reset, with a new sign-in', async () => {
      const shop = await company();
      const who = await worker(shop);
      const d = device();
      await start((await signIn(who.userId, d)).access, d);
      await signOut(who, (await listOf(who))[0].id);
      await asHr(shop, (hr) => logins.reset(hr, who.employeeId));
      const again = await account(RoleName.STAFF);
      await join(again, shop.companyId, RoleName.STAFF);
      await prisma.employee.update({ where: { id: who.employeeId }, data: { userId: again } });
      const since = new Date();
      expect(await stateAt((await signIn(again, d)).access, d)).toBe('APPROVED');
      const [phone, ...others] = await listOf(who);
      expect(others).toEqual([]);
      expect(phone).toMatchObject({ state: 'APPROVED', decidedAt: null, decidedBy: null });
      expect(phone.firstSeenAt.getTime()).toBeGreaterThanOrEqual(since.getTime());
    });

    it('is seen and changed only in its own company, by the right people', async () => {
      const [a, b] = [await company(), await company()];
      const who = await worker(a);
      for (const d of [device(), device()]) await start((await signIn(who.userId, d)).access, d);
      const id = await waitingOf(who);
      expect(await TenantContext.run({ companyId: b.companyId, inRLSTx: false, systemAccess: false }, async () => await prisma.staffPhone.count())).toBe(0);
      await expect(asHr(b, (hr) => phones.list(hr, who.employeeId))).rejects.toThrow('not found');
      await expect(asHr(b, (hr) => phones.approve(hr, who.employeeId, id))).rejects.toThrow('not found');
      await expect(asHr(b, (hr) => phones.signOut(hr, who.employeeId, id))).rejects.toThrow('not found');
      // A phone of a colleague is not reached through somebody else either.
      const colleague = await worker(a);
      await expect(asHr(a, (hr) => phones.signOut(hr, colleague.employeeId, id))).rejects.toThrow('Phone not found');
      await expect(asHr(a, (hr) => phones.approve({ ...hr, role: RoleName.ADMIN }, who.employeeId, id))).rejects.toThrow('Only the Owner');
      expect(await asHr(a, (hr) => phones.signOut({ ...hr, role: RoleName.ADMIN }, who.employeeId, id))).toEqual({ ok: true });
    });

    it('writes the last use at most once an hour', async () => {
      const who = await worker(await company());
      const d = device();
      const { access } = await signIn(who.userId, d);
      await start(access, d);
      const seenAt = async (ago?: number) => {
        if (ago) await prisma.staffPhone.updateMany({ where: { employeeId: who.employeeId }, data: { lastSeenAt: new Date(Date.now() - ago), appVersion: '1.0.0' } });
        await start(access, d);
        return prisma.staffPhone.findFirstOrThrow({ where: { employeeId: who.employeeId } });
      };
      const soon = await seenAt(50 * 60_000);
      expect(Date.now() - soon.lastSeenAt.getTime()).toBeGreaterThan(49 * 60_000);
      const later = await seenAt(61 * 60_000);
      expect(Date.now() - later.lastSeenAt.getTime()).toBeLessThan(60_000);
      expect(later.appVersion).toBe('1.4.0');
    });

    it('keeps every step in the HR history and in the audit log, with who did it', async () => {
      const who = await worker(await company());
      for (const d of [device(), device()]) await start((await signIn(who.userId, d)).access, d);
      const id = await waitingOf(who);
      await approve(who, id);
      await signOut(who, id);
      const history = await asHr(who.shop, (hr) => new HrHistoryService(prisma, new HrOffice({ isEnabled: async () => false } as never)).list(hr, { employeeId: who.employeeId, kind: 'login' }));
      expect(history.data.map((line) => line.action)).toEqual(['PHONE_SIGNED_OUT', 'PHONE_APPROVED', 'PHONE_NEW', 'PHONE_NEW']);
      const lines = await prisma.auditLog.findMany({ where: { companyId: who.shop.companyId, entityType: 'STAFF_LOGIN', entityId: who.employeeId }, orderBy: { createdAt: 'asc' } });
      expect(lines.map((line) => (line.newValues as { event: string }).event)).toEqual(['PHONE_NEW', 'PHONE_NEW', 'PHONE_APPROVED', 'PHONE_SIGNED_OUT']);
      expect(lines.map((line) => line.userId === who.userId)).toEqual([true, true, false, false]);
      expect(JSON.stringify(lines)).not.toContain(`-${tag}-`);
    });
  });

  describe('the start address', () => {
    it('answers about the person, and nothing about pay or anybody else', async () => {
      const [shop, other] = [await company(), await company()];
      const who = await worker(shop);
      await join(who.userId, other.companyId, RoleName.STAFF);
      const department = await prisma.department.create({ data: { companyId: shop.companyId, name: `Sales ${tag}` } });
      await prisma.employee.update({ where: { id: who.employeeId }, data: { designation: 'Cashier', departmentId: department.id, joiningDate: new Date('2026-01-05'), basicSalary: 31313, upiId: 'somebody@upi' } });
      const reports = (data: object) => prisma.employee.create({ data: { companyId: shop.companyId, employeeCode: `E${++seq}`, name: `Colleague ${seq}`, reportsToId: who.employeeId, ...data } });
      await reports({});
      await reports({ status: EmployeeStatus.EXITED });
      await reports({ isActive: false });
      const d = device();
      const user = await prisma.user.findUniqueOrThrow({ where: { id: who.userId } });
      const answer = await start((await signIn(who.userId, d, 'hr-app', shop.companyId)).access, d);
      expect(answer).toEqual({
        serverTime: expect.stringMatching(/^\d{4}-\d\d-\d\dT.*Z$/),
        app: { minVersion: null },
        person: { id: who.userId, name: user.name, phone: `+91 ••••• •${user.phoneE164!.slice(-4)}`, role: 'STAFF' },
        company: { id: shop.companyId, name: expect.stringContaining(tag), timeZone: 'Asia/Kolkata' },
        access: { state: 'OPEN', sendUntil: null },
        companies: [{ id: shop.companyId, name: expect.any(String), active: true }, { id: other.companyId, name: expect.any(String), active: false }],
        invitations: [],
        employee: { id: who.employeeId, code: expect.any(String), name: expect.any(String), designation: 'Cashier', department: `Sales ${tag}`, shop: { id: shop.shopId, name: expect.any(String) }, joiningDate: '2026-01-05', leads: 1 },
        phone: { state: 'APPROVED' },
        hrContact: null,
        parts: { attendance: false, leave: false, permission: false, payslips: false, team: false, messages: false, push: false },
        approvals: null,
        notice: null,
        face: null,
      });
      expect(JSON.stringify(answer)).not.toMatch(/31313|somebody@upi|Colleague/);
    });

    it('shows attendance only while it is switched on, for somebody who works here today or later, in a shop with a first day', async () => {
      const shop = await company();
      const who = await worker(shop);
      const other = (await prisma.shop.create({ data: { companyId: shop.companyId, shopNumber: `HP-${tag}-${++seq}`, shopName: 'Other', address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `hp-${tag.toLowerCase()}-${seq}@e2e.local` } })).id;
      const d = device();
      const { access } = await signIn(who.userId, d);
      const shows = async (data: Prisma.EmployeeUncheckedUpdateInput = {}) => {
        await prisma.employee.update({ where: { id: who.employeeId }, data });
        return (await start(access, d)).parts.attendance;
      };
      const day = (n: number) => new Date(new Date(Date.now() + 5.5 * HOUR + n * DAY).toISOString().slice(0, 10));
      const begins = (shopId: string, attendanceFrom: Date | null) => prisma.hrShopRules.upsert({ where: { shopId }, create: { companyId: shop.companyId, shopId, attendanceFrom }, update: { attendanceFrom } });

      await begins(shop.shopId, day(-1));
      expect(await shows()).toBe(false);
      switchedOn.add(shop.companyId);
      expect(await shows()).toBe(true);
      // The team is for whoever leads somebody.
      const hasTeam = async () => (await start(access, d)).parts.team;
      expect(await hasTeam()).toBe(false);
      const { id: colleague } = await prisma.employee.create({ data: { companyId: shop.companyId, employeeCode: `T${++seq}`, name: 'In the team', shopId: shop.shopId, reportsToId: who.employeeId } });
      expect(await hasTeam()).toBe(true);
      switchedOn.delete(shop.companyId);
      expect(await hasTeam()).toBe(false);
      switchedOn.add(shop.companyId);
      // After the last day of the one who leads.
      await prisma.employee.update({ where: { id: who.employeeId }, data: { exitDate: day(-1) } });
      expect(await hasTeam()).toBe(false);
      await prisma.employee.update({ where: { id: who.employeeId }, data: { exitDate: null } });
      expect(await hasTeam()).toBe(true);
      await prisma.employee.update({ where: { id: colleague }, data: { reportsToId: null } });
      // Attendance begins, or the person does.
      await begins(shop.shopId, day(30));
      expect(await shows({ joiningDate: day(10) })).toBe(true);
      expect(await shows({ joiningDate: day(-10), exitDate: day(0) })).toBe(true);
      expect(await shows({ exitDate: day(-1) })).toBe(false);
      // Left before the server wrote a last day.
      expect(await shows({ exitDate: null, status: EmployeeStatus.EXITED })).toBe(false);
      expect(await shows({ status: EmployeeStatus.ACTIVE, shopId: other })).toBe(false);
      // Without a shop the earliest first day of any shop counts.
      expect(await shows({ shopId: null })).toBe(true);
      await begins(shop.shopId, null);
      expect(await shows()).toBe(false);
      expect(await shows({ shopId: shop.shopId })).toBe(false);
    });

    it('has no employee and notes no phone for a login that is no employee, and refuses other apps', async () => {
      const shop = await company();
      const d = device();
      const { access } = await signIn(shop.owner.id, d);
      expect(await start(access, d)).toMatchObject({ employee: null, phone: null, person: { role: 'OWNER', phone: null } });
      expect(await prisma.staffPhone.count({ where: { companyId: shop.companyId } })).toBe(0);
      // The token of another phone, of the website, and of the other phone app on the same phone.
      expect(await refusal(start(access, device()))).toBe('400 plain');
      expect(await refusal(start((await auth.issueSessionForUser(shop.owner.id, {})).accessToken, d))).toBe('400 plain');
    });

    it('a sign-in of the other phone app on the same phone notes nothing', async () => {
      const who = await worker(await company());
      const d = device();
      const stock = await signIn(who.userId, d, 'mobile-app');
      expect(await refusal(start(stock.access, d))).toBe('401 PHONE_SIGNED_OUT');
      expect(await listOf(who)).toEqual([]);
    });
  });

  describe('staying signed in', () => {
    const person = async () => {
      const who = await worker(await company());
      const d = device();
      return { who, d, first: await signIn(who.userId, d) };
    };

    it('a lost answer signs nobody out, also twice; the answers that got lost are dead', async () => {
      const { d, first } = await person();
      const lost = await renew(first.renewal, d);
      const since = (await sessionOf(first)).refreshReplacedAt;
      const alsoLost = await renew(first.renewal, d);
      expect((await sessionOf(first)).refreshReplacedAt).toEqual(since);
      const got = await renew(first.renewal, d);
      const next = await renew(got.renewal, d);
      expect(await alive(next)).toBe(true);
      expect(new Set([lost.renewal, alsoLost.renewal, got.renewal, next.renewal]).size).toBe(4);
      expect(await refusal(renew(lost.renewal, d))).toBe('401 plain');
      expect(await alive(next)).toBe(false);
    });

    it('once the new token was used, the old one is a stolen one: every sign-in ends', async () => {
      const { who, d, first } = await person();
      const website = tokens(await auth.issueSessionForUser(who.userId, {}));
      const second = await renew(first.renewal, d);
      const third = await renew(second.renewal, d);
      expect(await refusal(renew(first.renewal, d))).toBe('401 plain');
      expect([await alive(first), await alive(website)]).toEqual([false, false]);
      // The phone with the real token hears that it has to sign in again.
      expect(await refusal(renew(third.renewal, d))).toBe('401 SIGNED_OUT');
    });

    it('the replaced token works for 72 hours, counted from the first time, and only on its phone', async () => {
      const late = await person();
      await renew(late.first.renewal, late.d);
      await age(late.first, { refreshReplacedAt: new Date(Date.now() - 71 * HOUR) });
      await renew(late.first.renewal, late.d);
      await age(late.first, { refreshReplacedAt: new Date(Date.now() - 73 * HOUR) });
      expect(await refusal(renew(late.first.renewal, late.d))).toBe('401 SIGNED_OUT');
      expect(await alive(late.first)).toBe(false);

      const copied = await person();
      await renew(copied.first.renewal, copied.d);
      expect(await refusal(renew(copied.first.renewal, device('thief')))).toBe('401 plain');
      expect(await alive(copied.first)).toBe(false);
    });

    it('a lost answer counts also when the time of the replaced token runs out meanwhile', async () => {
      const { d, first } = await person();
      const expired = await runOut(first.renewal);
      const lost = await renew(first.renewal, d);
      const got = await renew(expired, d);
      expect(await alive(got)).toBe(true);
      expect(await refusal(renew(expired, device()))).toBe('401 plain');
      // Once the new token was used it is only over: no sign-in ends because of it.
      const next = await renew(got.renewal, d);
      expect(await refusal(renew(expired, d))).toBe('401 plain');
      expect(await alive(next)).toBe(true);
      expect(await refusal(renew(lost.renewal, d))).toBe('401 plain');
    });

    it('"finish the set-up first" does not use up the token', async () => {
      const who = await worker(await company(), { role: RoleName.SALES });
      const d = device();
      const open = tokens(await auth.issueSessionForUser(who.userId, { ...at(d), method: 'password' }));
      await prisma.companyMembership.update({ where: { userId_companyId: { userId: who.userId, companyId: who.shop.companyId } }, data: { roleId: roles.ADMIN } });
      const before = process.env.MFA_REQUIRED_ROLES;
      process.env.MFA_REQUIRED_ROLES = RoleName.ADMIN;
      try {
        const { refreshHash } = await sessionOf(open);
        for (let i = 0; i < 2; i += 1) expect(await refusal(renewAt(open.renewal, d))).toBe('403 ONBOARDING_INCOMPLETE');
        expect(await sessionOf(open)).toMatchObject({ refreshHash, previousRefreshHash: null, refreshReplacedAt: null, revokedAt: null });
        // An app that can show the set-up goes on.
        await expect(renewAt(open.renewal, d, { 'x-client-capabilities': 'onboarding' })).resolves.toMatchObject({ renewal: expect.any(String) });
      } finally {
        if (before === undefined) delete process.env.MFA_REQUIRED_ROLES;
        else process.env.MFA_REQUIRED_ROLES = before;
      }
    });

    it('a failure before the token is replaced leaves it as it was; one after that is healed like a lost answer', async () => {
      const { d, first } = await person();
      const { refreshHash } = await sessionOf(first);
      const parts = auth as unknown as { toSessionUser: () => Promise<unknown>; signAccessToken: () => Promise<string> };
      for (const part of ['toSessionUser', 'signAccessToken'] as const) {
        const broken = jest.spyOn(parts, part).mockRejectedValueOnce(new Error('connection lost'));
        await expect(renew(first.renewal, d)).rejects.toThrow('connection lost');
        broken.mockRestore();
        expect(await sessionOf(first)).toMatchObject({ refreshHash, previousRefreshHash: null, refreshReplacedAt: null });
      }

      const write = prisma.session.updateMany.bind(prisma.session);
      const cut = jest.spyOn(prisma.session, 'updateMany').mockImplementationOnce((async (args: Prisma.SessionUpdateManyArgs) => {
        await write(args);
        throw new Error('connection lost');
      }) as never);
      try {
        await expect(renew(first.renewal, d)).rejects.toThrow('connection lost');
      } finally {
        cut.mockRestore();
      }
      expect((await sessionOf(first)).refreshHash).not.toBe(refreshHash);
      const healed = await renew(first.renewal, d);
      expect(await alive(await renew(healed.renewal, d))).toBe(true);
    });

    it('renewals at the same moment all get an answer, and the last one goes on', async () => {
      for (const count of [2, 4]) {
        const { d, first } = await person();
        const answers = await Promise.all(Array.from({ length: count }, () => renew(first.renewal, d)));
        const session = await sessionOf(first);
        expect(session.revokedAt).toBeNull();
        const bcrypt = await import('bcrypt');
        const live = [];
        for (const answer of answers) if (await bcrypt.compare((jwt.decode(answer.renewal) as { refreshId: string }).refreshId, session.refreshHash)) live.push(answer);
        expect(live).toHaveLength(1);
        await expect(renew(live[0].renewal, d)).resolves.toBeTruthy();
      }
    });

    it('a renewal under way does not undo a change of company', async () => {
      const { who, d, first } = await person();
      const other = await company();
      await join(who.userId, other.companyId, RoleName.STAFF);
      // The company changes after the renewal has read the sign-in and before it writes.
      const policy = jest.spyOn(auth, 'sessionPolicy').mockImplementationOnce(async () => {
        await age(first, { activeCompanyId: other.companyId });
        return { idleTimeoutHours: 0, maxSessionsPerUser: 0 };
      });
      try {
        const renewed = await renew(first.renewal, d);
        expect((await sessionOf(renewed)).activeCompanyId).toBe(other.companyId);
        expect(jwt.decode(renewed.access)).toMatchObject({ cid: other.companyId });
      } finally {
        policy.mockRestore();
      }
    });

    it('the other phone app and the website keep the strict rule', async () => {
      const { who } = await person();
      const d = device();
      const stock = await signIn(who.userId, d, 'mobile-app');
      await renew(stock.renewal, d, 'mobile-app');
      expect(await sessionOf(stock)).toMatchObject({ previousRefreshHash: null, refreshReplacedAt: null });
      expect(await refusal(renew(stock.renewal, d, 'mobile-app'))).toBe('401 plain');
      expect(await alive(stock)).toBe(false);
      expect(await refusal(renew(stock.renewal, d, 'mobile-app'))).toBe('401 plain');

      const website = await auth.issueSessionForUser(who.userId, {});
      const both = await Promise.allSettled([1, 2].map(() => auth.refreshFromToken(website.refreshCookieValue, {})));
      expect(both.filter((r) => r.status === 'fulfilled').length).toBeLessThan(2);
      expect(await alive(tokens(website))).toBe(false);
    });

    it('a staff login has no longest age; a login with a paid role keeps 60 and 180 days', async () => {
      const near = (date: Date | null, expected: number) => expect(Math.abs(date!.getTime() - expected)).toBeLessThan(5 * 60_000);
      const tokenEnd = (t: Tokens) => new Date((jwt.decode(t.renewal) as { exp: number }).exp * 1000);
      const longAgo = () => ({ createdAt: new Date(Date.now() - 200 * DAY), lastSeenAt: new Date(Date.now() - 100 * DAY) });

      const { who, d, first } = await person();
      near((await sessionOf(first)).expiresAt, Date.now() + 400 * DAY);
      near(tokenEnd(first), Date.now() + 400 * DAY);
      await age(first, longAgo());
      const renewed = await renew(first.renewal, d);
      near((await sessionOf(renewed)).expiresAt, Date.now() + 400 * DAY);
      near(tokenEnd(renewed), Date.now() + 400 * DAY);

      const paid = await worker(who.shop, { role: RoleName.SALES });
      const own = device();
      const signedIn = await signIn(paid.userId, own);
      near((await sessionOf(signedIn)).expiresAt, Date.now() + 60 * DAY);
      const createdAt = new Date(Date.now() - 150 * DAY);
      await age(signedIn, { createdAt });
      near((await sessionOf(await renew(signedIn.renewal, own))).expiresAt, createdAt.getTime() + 180 * DAY);

      // Older than 180 days as staff, and a paid role since: sign in again.
      await prisma.companyMembership.update({ where: { userId_companyId: { userId: who.userId, companyId: who.shop.companyId } }, data: { roleId: roles.SALES } });
      expect(await refusal(renew(renewed.renewal, d))).toBe('401 SIGNED_OUT');
      expect(await alive(renewed)).toBe(false);
    });

    it('a staff sign-in that works with a paid role now ends after 60 days without use', async () => {
      for (const [days, answer] of [[59, 'none'], [61, '401 SIGNED_OUT']] as const) {
        const { who, d, first } = await person();
        await prisma.companyMembership.update({ where: { userId_companyId: { userId: who.userId, companyId: who.shop.companyId } }, data: { roleId: roles.SALES } });
        const lastUse = new Date(Date.now() - days * DAY);
        await age(first, { createdAt: lastUse, lastSeenAt: lastUse });
        expect(await refusal(renew(first.renewal, d))).toBe(answer);
        expect(await alive(first)).toBe(answer === 'none');
      }
    });

    it('follows the role in the company it switches to', async () => {
      const { who, d, first } = await person();
      const paidIn = await company();
      await join(who.userId, paidIn.companyId, RoleName.SALES);
      const there = tokens(await auth.switchWorkspace(first.renewal, { id: who.userId, companyId: who.shop.companyId }, paidIn.companyId, at(d)));
      expect((await sessionOf(there)).expiresAt!.getTime()).toBeLessThan(Date.now() + 61 * DAY);
      const back = tokens(await auth.switchWorkspace(there.renewal, { id: who.userId, companyId: paidIn.companyId }, who.shop.companyId, at(d)));
      expect((await sessionOf(back)).expiresAt!.getTime()).toBeGreaterThan(Date.now() + 399 * DAY);
    });
  });

  describe('signing out on the phone', () => {
    /** Signed in everywhere: the HR app on two phones, the other phone app on the same phone, and the website. */
    const everywhere = async () => {
      const who = await worker(await company(), { role: RoleName.SALES });
      const [d, second] = [device(), device()];
      const here = await signIn(who.userId, d);
      const others = [await signIn(who.userId, second), await signIn(who.userId, d, 'mobile-app'), tokens(await auth.issueSessionForUser(who.userId, {}))];
      return { who, d, second, here, others, open: () => Promise.all([here, ...others].map(alive)) };
    };

    it('ends only this sign-in, also when the renewal token has run out or is missing', async () => {
      for (const kind of ['good', 'run out', 'missing'] as const) {
        const { who, d, second, here, open } = await everywhere();
        await prisma.stepUpDevice.createMany({ data: [d, second].map((deviceId) => ({ userId: who.userId, deviceId, publicKey: 'key' })) });
        const token = { good: here.renewal, 'run out': await runOut(here.renewal), missing: undefined }[kind];
        expect(await leave(here.access, d, token)).toEqual({ ok: true });
        expect(await open()).toEqual([false, true, true, true]);
        expect((await prisma.stepUpDevice.findMany({ where: { userId: who.userId } })).map((key) => key.deviceId)).toEqual([second]);
        // Pressed twice, or signed out by HR a moment ago: nothing else ends.
        await leave(here.access, d, token);
        expect(await open()).toEqual([false, true, true, true]);
      }
    });

    it('stays as it was in the other phone app', async () => {
      const { d, others: [, stock], open } = await everywhere();
      await leave(stock.access, d, await runOut(stock.renewal), { 'x-client': 'mobile-app' });
      expect(await open()).toEqual([false, false, false, false]);
    });
  });

  describe('why a sign-in ended', () => {
    const person = async () => {
      const who = await worker(await company());
      const d = device();
      const open = await signIn(who.userId, d);
      await start(open.access, d);
      return { who, d, open };
    };

    it('ACCESS_ENDED: blocked or taken out, with no other company to go to', async () => {
      const blocked = await person();
      await asHr(blocked.who.shop, (hr) => logins.block(hr, blocked.who.employeeId));
      expect(await refusal(renew(blocked.open.renewal, blocked.d))).toBe('401 ACCESS_ENDED');

      const reset = await person();
      await asHr(reset.who.shop, (hr) => logins.reset(hr, reset.who.employeeId));
      expect(await refusal(renew(reset.open.renewal, reset.d))).toBe('401 ACCESS_ENDED');

      // Another company is open: signing in again leads there.
      const elsewhere = await person();
      const other = await company();
      await join(elsewhere.who.userId, other.companyId, RoleName.STAFF);
      await asHr(elsewhere.who.shop, (hr) => logins.block(hr, elsewhere.who.employeeId));
      expect(await refusal(renew(elsewhere.open.renewal, elsewhere.d))).toBe('401 SIGNED_OUT');
      await prisma.company.update({ where: { id: other.companyId }, data: { suspendedAt: new Date() } });
      expect(await refusal(renew(elsewhere.open.renewal, elsewhere.d))).toBe('401 ACCESS_ENDED');
    });

    it('PHONE_SIGNED_OUT: also for the token of a lost answer', async () => {
      const { who, d, open } = await person();
      const lost = await renew(open.renewal, d);
      await signOut(who, (await listOf(who))[0].id);
      expect(await refusal(renew(open.renewal, d))).toBe('401 PHONE_SIGNED_OUT');
      expect(await refusal(renew(lost.renewal, d))).toBe('401 PHONE_SIGNED_OUT');
    });

    it('SIGNED_OUT: signed out by the person, replaced by a new sign-in, or its time is over', async () => {
      const own = await person();
      await auth.logout(own.who.userId, sid(own.open));
      expect(await refusal(renew(own.open.renewal, own.d))).toBe('401 SIGNED_OUT');

      const over = await person();
      await age(over.open, { expiresAt: new Date(Date.now() - 1000) });
      expect(await refusal(renew(over.open.renewal, over.d))).toBe('401 SIGNED_OUT');
      const expired = await runOut(over.open.renewal);
      expect(await refusal(renew(expired, over.d))).toBe('401 SIGNED_OUT');
      expect(await refusal(renew(expired, over.d, 'mobile-app'))).toBe('401 plain');
      // The current token never renews once its time is over, whatever the sign-in says.
      await age(over.open, { expiresAt: new Date(Date.now() + DAY) });
      expect(await refusal(renew(expired, over.d))).toBe('401 SIGNED_OUT');
    });

    it('is told to nobody without the real token, or on another phone', async () => {
      const { who, d, open } = await person();
      await signOut(who, (await listOf(who))[0].id);
      const { sub, sid: id } = jwt.decode(open.renewal) as { sub: string; sid: string };
      const guessed = await jwt.signAsync({ sub, sid: id, refreshId: randomUUID() }, { secret: SETTINGS.REFRESH_SECRET, expiresIn: '1d' });
      expect(await refusal(renew(guessed, d))).toBe('401 plain');
      expect(await refusal(renew(open.renewal, device()))).toBe('401 plain');
      expect(await refusal(renew(open.renewal, d, 'mobile-app'))).toBe('401 plain');
      expect(await refusal(auth.refreshFromToken(open.renewal, {}))).toBe('401 plain');
      expect(await refusal(renew('nonsense', d))).toBe('401 plain');
    });
  });
});
