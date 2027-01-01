import { randomUUID } from 'crypto';
import type { ConfigService } from '@nestjs/config';
import { BillingCycle, EmployeeStatus, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import { rolePermissionsKey } from '../src/common/auth/role-permissions';
import { HrOffice } from '../src/common/auth/hr-office.service';
import { endHrCodeSessions } from '../src/common/auth/company-sessions';
import { hasRealEmail } from '../src/common/auth/no-email';
import type { FeatureFlagsService } from '../src/common/workflow-engine/ops/feature-flags.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import type { RequestUser } from '../src/common/types/request-user';
import { AuditService } from '../src/modules/audit/audit.service';
import { StaffJoinService } from '../src/modules/auth/staff-join.service';
import { SubscriptionService } from '../src/modules/billing/subscription.service';
import { StaffLoginsService } from '../src/modules/staff-logins/staff-logins.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { deleteTestCompanies } from './helpers/delete-test-companies';

const E2E_DB_ENABLED = Boolean(process.env.DATABASE_URL);
const DAY = 24 * 3600_000;
const WRONG = (code: string) => String((Number(code) + 1) % 1_000_000).padStart(6, '0');

/**
 * Joining the HR app, on a real database (no Redis): HR invites by mobile number, the first sign-in with a proven
 * number or with HR's code makes the login. HR's side runs as its own company, so row-level security counts.
 */
(E2E_DB_ENABLED ? describe : describe.skip)('Joining the HR app: the rules (e2e)', () => {
  const tag = randomUUID().slice(0, 6).toUpperCase();
  const config = { get: () => undefined, getOrThrow: () => 'e2e-secret' } as unknown as ConfigService;
  let prisma: PrismaService;
  let join: StaffJoinService;
  let logins: StaffLoginsService;
  const companies: string[] = [];
  const users: string[] = [];
  let roles: Record<string, string>;
  let seq = 0;
  /** The switch for inviting people (feature flag hr-app-logins). */
  let switchedOn = true;
  /** The switch for the HR role (hr-office). */
  let hrIsOn = false;
  jest.setTimeout(60_000);

  const number = () => `9${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`;
  type Shop = { companyId: string; shopId: string; owner: RequestUser };

  async function company(status: SubscriptionStatus = SubscriptionStatus.ACTIVE): Promise<Shop> {
    const n = ++seq;
    const row = await prisma.company.create({ data: { companyCode: `SJ${tag}${n}`, companyName: `Joining ${tag} ${n}`, subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: status, billingCycle: BillingCycle.YEARLY, subscriptionEndsAt: new Date(Date.now() + 30 * DAY) } });
    companies.push(row.id);
    const shop = await prisma.shop.create({ data: { companyId: row.id, shopNumber: `SJ-${tag}-${n}`, shopName: `Shop ${tag} ${n}`, address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `sj-${tag.toLowerCase()}-${n}@e2e.local` } });
    const owner = await person(RoleName.OWNER, shop.id);
    return { companyId: row.id, shopId: shop.id, owner: { id: owner, email: 'owner@e2e.local', role: RoleName.OWNER, shopId: shop.id, companyId: row.id, tenantShopIds: [shop.id], permissions: ['employee:write'] } };
  }

  async function person(role: RoleName, shopId: string | null, phone?: string): Promise<string> {
    const row = await prisma.user.create({ data: { name: `${role} ${++seq}`, email: `sj-${tag.toLowerCase()}-u${seq}@e2e.local`, passwordHash: 'x', roleId: roles[role], shopId, ...(phone ? { phoneE164: `+91${phone}`, phoneVerifiedAt: new Date() } : {}) } });
    users.push(row.id);
    return row.id;
  }

  const employee = async (shop: Shop, phone: string | null, extra: object = {}) =>
    (await prisma.employee.create({ data: { companyId: shop.companyId, employeeCode: `E${++seq}`, name: `Person ${tag} ${seq}`, phone, shopId: shop.shopId, ...extra } })).id;

  /** As HTTP does for HR: only this company's rows are visible. */
  const asHr = <T>(shop: Shop, fn: (actor: RequestUser) => Promise<T>) => TenantContext.run({ companyId: shop.companyId, inRLSTx: false, systemAccess: false }, async () => await fn(shop.owner));
  const invite = async (shop: Shop, id: string) => (await asHr(shop, (hr) => logins.invite(hr, [id]))).results[0];
  const stateOf = async (shop: Shop, id: string) => (await asHr(shop, (hr) => logins.list(hr, { take: 100 }))).data.find((row) => row.employeeId === id);
  const code = (shop: Shop, id: string) => asHr(shop, (hr) => logins.showCode(hr, id));
  const sms = async (phone: string) => remember(await join.openWithProvenNumber(`+91${phone}`, {}));
  const byCode = async (phone: string, value: string) => remember((await join.openWithHrCode(`+91${phone}`, value, {})).userId);
  const remember = (id: string) => (users.push(id), id);
  /** A live session as the HR app has it; `phone` is a sign-in with the SMS code. */
  const session = async (userId: string, authMethod: 'phone' | 'hr_code' | 'password', client = 'hr-app') => {
    const deviceId = `device-${tag}-${++seq}`;
    const { id } = await prisma.session.create({ data: { userId, refreshHash: 'x', expiresAt: new Date(Date.now() + DAY), client, deviceId, authMethod } });
    return { id, deviceId, alive: async () => (await prisma.session.findUniqueOrThrow({ where: { id } })).revokedAt === null };
  };
  const invitations = (userId: string, at: { deviceId: string }) => join.invitationsFor({ id: userId, appDeviceId: at.deviceId });
  const edit = (id: string, data: object) => prisma.employee.update({ where: { id }, data });
  const membership = (userId: string, shop: Shop) => prisma.companyMembership.findUnique({ where: { userId_companyId: { userId, companyId: shop.companyId } }, include: { role: true } });

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    roles = Object.fromEntries((await prisma.role.findMany()).map((r) => [r.name, r.id]));
    const audit = new AuditService(prisma);
    const subscriptions = new SubscriptionService(prisma);
    const hrOffice = new HrOffice({ isEnabled: async () => hrIsOn } as unknown as FeatureFlagsService);
    join = new StaffJoinService(prisma, config, subscriptions, audit, hrOffice);
    logins = new StaffLoginsService(prisma, config, subscriptions, audit, join, { isEnabled: async () => switchedOn } as unknown as FeatureFlagsService, hrOffice);
  });

  afterAll(async () => {
    if (!prisma) return;
    await prisma.session.deleteMany({ where: { userId: { in: users } } });
    await prisma.companyMembership.deleteMany({ where: { companyId: { in: companies } } });
    // A few at a time: deleting a company touches every table, and one transaction may take five seconds.
    for (let i = 0; i < companies.length; i += 4) await deleteTestCompanies(prisma, companies.slice(i, i + 4));
    await prisma.$disconnect();
  });

  it('a first sign-in with the invited number makes a staff login without an email', async () => {
    const shop = await company();
    const phone = number();
    const id = await employee(shop, phone);
    expect(await join.knowsNumber(`+91${phone}`)).toBe(false);
    expect((await stateOf(shop, id))?.state).toBe('NOT_INVITED');

    expect(await invite(shop, id)).toEqual({ employeeId: id, result: 'INVITED' });
    // An invitation alone claims nothing: the number still belongs to nobody.
    expect(await prisma.user.count({ where: { phoneE164: `+91${phone}` } })).toBe(0);
    expect((await stateOf(shop, id))?.state).toBe('INVITED');
    expect(await join.knowsNumber(`+91${phone}`)).toBe(true);

    const userId = await sms(phone);
    const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    expect(user).toMatchObject({ phoneE164: `+91${phone}`, shopId: null, onboardingStage: 'DONE' });
    expect(user.phoneVerifiedAt).not.toBeNull();
    expect(hasRealEmail(user.email)).toBe(false);
    expect(user.email).not.toContain(phone);
    expect(await membership(userId, shop)).toMatchObject({ status: 'ACTIVE', defaultShopId: shop.shopId, role: { name: 'STAFF' } });
    expect((await prisma.employee.findUniqueOrThrow({ where: { id } })).userId).toBe(userId);
    expect(await stateOf(shop, id)).toMatchObject({ state: 'JOINED', numberProven: true });
    expect(await invite(shop, id)).toMatchObject({ result: 'NOT_INVITED', reason: 'JOINED' });
    // From here on the number belongs to the account, which signs in the usual way.
    expect(await join.knowsNumber(`+91${phone}`)).toBe(false);
  });

  it('two sign-ins at the same moment make one login', async () => {
    const shop = await company();
    const phone = number();
    await invite(shop, await employee(shop, phone));
    const results = await Promise.allSettled([sms(phone), sms(phone), sms(phone)]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(await prisma.companyMembership.count({ where: { companyId: shop.companyId, role: { name: 'STAFF' } } })).toBe(1);
  });

  it('tells HR who cannot be invited, and still invites the others', async () => {
    const shop = await company();
    const other = await company();
    const twice = number();
    const good = await employee(shop, number());
    const ids = [
      good, await employee(shop, null), await employee(shop, '12345'), await employee(shop, twice), await employee(shop, `+91 ${twice}`),
      await employee(shop, number(), { status: EmployeeStatus.EXITED }), await employee(other, number()),
      await employee(shop, number(), { userId: await person(RoleName.EMPLOYEE, shop.shopId) }),
    ];
    const { results } = await asHr(shop, (hr) => logins.invite(hr, ids));
    expect(results.map((r) => ('reason' in r ? r.reason : r.result))).toEqual(['INVITED', 'NUMBER_MISSING', 'NUMBER_WRONG', 'NUMBER_USED_TWICE', 'NUMBER_USED_TWICE', 'LEFT', 'NOT_FOUND', 'OTHER_LOGIN']);
    const rows = (await asHr(shop, (hr) => logins.list(hr, { take: 100 }))).data;
    expect(rows).toHaveLength(6);
    expect(rows.find((r) => r.employeeId === good)?.problems).toEqual(['BIRTH_DATE_MISSING']);
  });

  it('checks the employee, the number, the end and the subscription again when the person signs in', async () => {
    const shop = await company();
    const cases: Array<(id: string) => Promise<unknown>> = [
      (id) => prisma.employee.update({ where: { id }, data: { status: EmployeeStatus.EXITED } }),
      (id) => prisma.employee.update({ where: { id }, data: { isActive: false } }),
      // HR corrected a mistyped number: the stranger who has the old one does not get in.
      (id) => prisma.employee.update({ where: { id }, data: { phone: number() } }),
      (id) => prisma.staffLogin.update({ where: { employeeId: id }, data: { expiresAt: new Date(Date.now() - 1000) } }),
      (id) => asHr(shop, (hr) => logins.cancel(hr, id)),
    ];
    for (const change of cases) {
      const phone = number();
      const id = await employee(shop, phone);
      await invite(shop, id);
      const shown = await code(shop, id);
      await change(id);
      await expect(sms(phone)).rejects.toMatchObject({ message: expect.stringContaining('can no longer be used'), response: { statusCode: 401, code: 'NUMBER_CLOSED' } });
      // The code was right, so the answer may say more than "refused". A cancelled invitation has no code any more.
      await expect(byCode(phone, shown.code)).rejects.toMatchObject({ response: { code: expect.stringMatching(/^(HR_CODE_NOT_ALLOWED|HR_CODE_REFUSED)$/) } });
      expect(await prisma.user.count({ where: { phoneE164: `+91${phone}` } })).toBe(0);
    }
    const phone = number();
    await invite(shop, await employee(shop, phone));
    await prisma.company.update({ where: { id: shop.companyId }, data: { subscriptionStatus: SubscriptionStatus.SUSPENDED } });
    await expect(sms(phone)).rejects.toThrow('suspended');
  });

  describe("HR's code", () => {
    it('opens a login once, without proving the number; the first SMS code proves it later', async () => {
      const shop = await company();
      const phone = number();
      const id = await employee(shop, phone);
      await expect(code(shop, id)).rejects.toThrow('Invite this person first');
      await invite(shop, id);
      const shown = await code(shop, id);
      expect(shown.code).toMatch(/^\d{6}$/);
      expect(shown.qrCodeDataUrl).toMatch(/^data:image\/png;base64,/);
      expect(JSON.stringify(await prisma.auditLog.findMany({ where: { companyId: shop.companyId } }))).not.toContain(shown.code);

      // One reason for a wrong code, a used code and a number without a code, so nobody learns which numbers have one.
      const refused = { response: { statusCode: 400, code: 'HR_CODE_REFUSED', message: expect.stringContaining('not correct') } };
      await expect(byCode(phone, WRONG(shown.code))).rejects.toMatchObject(refused);
      const userId = await byCode(phone, shown.code);
      await expect(byCode(phone, shown.code)).rejects.toMatchObject(refused);
      await expect(byCode(number(), shown.code)).rejects.toMatchObject(refused);
      expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).phoneE164).toBeNull();
      expect(await stateOf(shop, id)).toMatchObject({ state: 'JOINED', numberProven: false });

      // Lost phone: a new code opens the same login.
      expect(await byCode(phone, (await code(shop, id)).code)).toBe(userId);
      expect(await sms(phone)).toBe(userId);
      expect(await stateOf(shop, id)).toMatchObject({ numberProven: true });
      expect(await byCode(phone, (await code(shop, id)).code)).toBe(userId);
    });

    it('ends after five wrong tries, also when they come at once', async () => {
      const shop = await company();
      const phone = number();
      const id = await employee(shop, phone);
      await invite(shop, id);
      const shown = await code(shop, id);
      await Promise.allSettled(Array.from({ length: 8 }, () => byCode(phone, WRONG(shown.code))));
      // Not "no tries left": that would say that there is a code.
      await expect(byCode(phone, shown.code)).rejects.toMatchObject({ response: { statusCode: 400, code: 'HR_CODE_REFUSED' } });
      expect(await byCode(phone, (await code(shop, id)).code)).toBeTruthy();
    });

    it('never opens an account of its own, a login of another company, or a paid login', async () => {
      const [a, b] = [await company(), await company()];
      const taken = number();
      await person(RoleName.OWNER, b.shopId, taken);
      const own = await employee(a, taken);
      await invite(a, own);
      await expect(code(a, own)).rejects.toThrow('only with the SMS code');

      // Staff in both companies.
      const phone = number();
      const [inA, inB] = [await employee(a, phone), await employee(b, phone)];
      await invite(a, inA);
      const userId = await sms(phone);
      await invite(b, inB);
      await expect(code(b, inB)).rejects.toThrow('only with the SMS code');
      await prisma.companyMembership.create({ data: { userId, companyId: b.companyId, roleId: roles.STAFF } });
      await expect(code(a, inA)).rejects.toThrow('only with the SMS code');
    });

    it("does not show another company's invitation to a login opened with a code", async () => {
      const [a, b] = [await company(), await company()];
      const phone = number();
      const [inA, inB] = [await employee(a, phone), await employee(b, phone)];
      await invite(a, inA);
      const userId = await byCode(phone, (await code(a, inA)).code);
      await invite(b, inB);
      const invitation = await prisma.staffLogin.findUniqueOrThrow({ where: { employeeId: inB } });
      const shown = await session(userId, 'hr_code');
      expect(await invitations(userId, shown)).toEqual([]);
      await expect(join.accept({ id: userId }, invitation.id, shown.id, {})).rejects.toThrow('Sign in with your mobile number');
      await expect(join.assertOwnSignIn({ id: userId, role: RoleName.STAFF, appDeviceId: shown.deviceId })).rejects.toThrow('SMS code first');

      // The SMS code proves the number. What was opened with the code ends, and only then the other company asks.
      await sms(phone);
      expect(await shown.alive()).toBe(false);
      const own = await session(userId, 'phone');
      expect((await invitations(userId, own)).map((i) => i.id)).toEqual([invitation.id]);
      await expect(join.assertOwnSignIn({ id: userId, role: RoleName.STAFF, appDeviceId: own.deviceId })).resolves.toBeUndefined();
    });

    it('on a login with a proven number reaches no other company either, and ends when the person joins one', async () => {
      const [a, b] = [await company(), await company()];
      const phone = number();
      const [inA, inB] = [await employee(a, phone), await employee(b, phone)];
      await invite(a, inA);
      const userId = await sms(phone);
      await invite(b, inB);
      expect(await byCode(phone, (await code(a, inA)).code)).toBe(userId);
      const [shown, set, own] = [await session(userId, 'hr_code'), await session(userId, 'password', 'mobile-app'), await session(userId, 'phone')];
      const invitation = await prisma.staffLogin.findUniqueOrThrow({ where: { employeeId: inB } });
      for (const other of [shown, set]) {
        expect(await invitations(userId, other)).toEqual([]);
        await expect(join.accept({ id: userId }, invitation.id, other.id, {})).rejects.toThrow('Sign in with your mobile number');
      }
      expect(await join.accept({ id: userId }, invitation.id, own.id, {})).toBe(b.companyId);
      expect(await Promise.all([shown.alive(), set.alive(), own.alive()])).toEqual([false, false, true]);
      // One login, an employee of both.
      expect(await prisma.employee.count({ where: { id: { in: [inA, inB] }, userId } })).toBe(2);
      await expect(code(a, inA)).rejects.toThrow('only with the SMS code');
    });

    it('is for the Owner and HR, never for an Admin, an API key or a support session', async () => {
      const shop = await company();
      const id = await employee(shop, number());
      await invite(shop, id);
      await expect(asHr(shop, (hr) => logins.showCode({ ...hr, role: RoleName.ADMIN }, id))).rejects.toThrow('Only the Owner');
      expect(await asHr(shop, (hr) => logins.showCode({ ...hr, role: RoleName.SALES, isHr: true }, id))).toMatchObject({ code: expect.any(String) });
      await expect(asHr(shop, (hr) => logins.showCode({ ...hr, apiKeyId: 'k' }, id))).rejects.toThrow('signed-in person');
      await expect(asHr(shop, (hr) => logins.invite({ ...hr, supportSessionId: 's' }, [id]))).rejects.toThrow('signed-in person');
    });

    it('opens no login that works for HR, also when that person came as plain staff', async () => {
      const shop = await company();
      const phone = number();
      const id = await employee(shop, phone);
      await invite(shop, id);
      const userId = await byCode(phone, (await code(shop, id)).code);
      await prisma.companyMembership.updateMany({ where: { userId, companyId: shop.companyId }, data: { isHr: true } });
      await expect(code(shop, id)).rejects.toThrow('only with the SMS code');
    });

    it('lets HR correct a number nobody has proven', async () => {
      const shop = await company();
      const [wrong, right] = [number(), number()];
      const id = await employee(shop, wrong);
      await invite(shop, id);
      const userId = await byCode(wrong, (await code(shop, id)).code);
      await prisma.employee.update({ where: { id }, data: { phone: right } });
      expect(await invite(shop, id)).toEqual({ employeeId: id, result: 'NUMBER_UPDATED' });
      await expect(sms(wrong)).rejects.toThrow('can no longer be used');
      expect(await sms(right)).toBe(userId);
    });
  });

  describe('a number that already has an account', () => {
    it('is asked first, and a paid person of the same company keeps the role', async () => {
      const [a, b] = [await company(), await company()];
      const phone = number();
      const userId = await person(RoleName.ADMIN, a.shopId, phone);
      const [inA, inB] = [await employee(a, phone), await employee(b, phone)];
      await invite(a, inA);
      await invite(b, inB);
      expect(await join.knowsNumber(`+91${phone}`)).toBe(false);
      const [own, website] = [await session(userId, 'phone'), await session(userId, 'password', 'mobile-app')];
      const open = await invitations(userId, own);
      expect(open).toHaveLength(2);

      const here = await prisma.staffLogin.findUniqueOrThrow({ where: { employeeId: inA } });
      expect(await join.accept({ id: userId }, here.id, own.id, {})).toBe(a.companyId);
      // An account with an email keeps its other apps.
      expect(await website.alive()).toBe(true);
      expect(await membership(userId, a)).toMatchObject({ status: 'ACTIVE', role: { name: 'ADMIN' } });
      expect((await stateOf(a, inA))?.state).toBe('OTHER_LOGIN');
      await expect(asHr(a, (hr) => logins.block(hr, inA))).rejects.toThrow('paid login');
      expect(await membership(userId, a)).toMatchObject({ status: 'ACTIVE' });
    });

    it('with an HR role in the company, somebody who can change staff is linked only by the Owner’s invitation', async () => {
      hrIsOn = true;
      try {
        const shop = await company();
        const phone = number();
        const admin = await person(RoleName.ADMIN, shop.shopId, phone);
        const id = await employee(shop, phone);
        const asAdmin = { ...shop, owner: { ...shop.owner, id: admin, role: RoleName.ADMIN } };
        await invite(asAdmin, id);
        const own = await session(admin, 'phone');
        const open = await prisma.staffLogin.findUniqueOrThrow({ where: { employeeId: id } });
        await expect(join.accept({ id: admin }, open.id, own.id, {})).rejects.toMatchObject({ response: { code: 'OWN_RECORD' } });
        expect((await prisma.employee.findUniqueOrThrow({ where: { id } })).userId).toBeNull();
        expect(await prisma.staffLogin.findUniqueOrThrow({ where: { employeeId: id } })).toMatchObject({ joinedAt: null });

        // A plain seller is linked by whoever invites them, and the Admin by the Owner.
        const sellersPhone = number();
        const seller = await person(RoleName.SALES, shop.shopId, sellersPhone);
        const sellersRecord = await employee(shop, sellersPhone);
        await invite(asAdmin, sellersRecord);
        const sellers = await prisma.staffLogin.findUniqueOrThrow({ where: { employeeId: sellersRecord } });
        expect(await join.accept({ id: seller }, sellers.id, (await session(seller, 'phone')).id, {})).toBe(shop.companyId);
        await invite(shop, id);
        expect(await join.accept({ id: admin }, open.id, own.id, {})).toBe(shop.companyId);
        expect((await prisma.employee.findUniqueOrThrow({ where: { id } })).userId).toBe(admin);

        // What counts is what the person really may do: a role that runs payroll, less the Owner's no to salaries.
        await prisma.systemSetting.create({ data: { key: rolePermissionsKey(shop.companyId), value: { ACCOUNTANT: ['payroll:manage'] } } });
        const accountantsPhone = number();
        const accountant = await person(RoleName.ACCOUNTANT, shop.shopId, accountantsPhone);
        const accountantsRecord = await employee(shop, accountantsPhone);
        await invite(asAdmin, accountantsRecord);
        const accountants = await prisma.staffLogin.findUniqueOrThrow({ where: { employeeId: accountantsRecord } });
        const theirs = await session(accountant, 'phone');
        await expect(join.accept({ id: accountant }, accountants.id, theirs.id, {})).rejects.toMatchObject({ response: { code: 'OWN_RECORD' } });
        await prisma.companyMembership.updateMany({ where: { userId: accountant, companyId: shop.companyId }, data: { seesPay: false } });
        expect(await join.accept({ id: accountant }, accountants.id, theirs.id, {})).toBe(shop.companyId);
      } finally {
        hrIsOn = false;
      }
    });

    it('HR takes no number, and so no staff record, from a login that sees salaries', async () => {
      const shop = await company();
      const phone = number();
      const id = await employee(shop, phone);
      await invite(shop, id);
      const userId = await sms(phone);
      // Joined as staff, works for HR beside another role today, and their record was set to "left".
      await prisma.companyMembership.updateMany({ where: { userId, companyId: shop.companyId }, data: { roleId: roles.SALES, isHr: true } });
      await edit(id, { status: EmployeeStatus.EXITED, isActive: false });
      const next = await employee(shop, phone);
      const asHrPerson = { ...shop, owner: { ...shop.owner, id: userId, role: RoleName.SALES, isHr: true } };
      expect(await invite(asHrPerson, next)).toMatchObject({ result: 'NOT_INVITED', reason: 'OWNER_ONLY' });
      expect((await prisma.employee.findUniqueOrThrow({ where: { id } })).userId).toBe(userId);
      expect(await invite(shop, next)).toMatchObject({ result: 'INVITED' });
      expect((await prisma.employee.findUniqueOrThrow({ where: { id } })).userId).toBeNull();
    });

    it('with an HR role in the company, only the Owner and HR reset a login', async () => {
      const shop = await company();
      const phone = number();
      const id = await employee(shop, phone);
      await invite(shop, id);
      const userId = await sms(phone);
      const asAdmin = { ...shop, owner: { ...shop.owner, role: RoleName.ADMIN } };
      hrIsOn = true;
      try {
        await expect(asHr(asAdmin, (hr) => logins.reset(hr, id))).rejects.toMatchObject({ response: { code: 'PEOPLE_READ_ONLY' } });
        expect(await membership(userId, shop)).toMatchObject({ status: 'ACTIVE' });
        await asHr(asAdmin, (hr) => logins.block(hr, id));
      } finally {
        hrIsOn = false;
      }
      await asHr(asAdmin, (hr) => logins.reset(hr, id));
      expect(await membership(userId, shop)).toMatchObject({ status: 'REMOVED' });
    });

    it('joins at once when the person has no company', async () => {
      const shop = await company();
      const phone = number();
      const userId = await person(RoleName.EMPLOYEE, null, phone);
      expect(await join.joinWithoutCompany(userId, {})).toBeNull();
      await invite(shop, await employee(shop, phone));
      expect(await join.joinWithoutCompany(userId, {})).toBe(shop.companyId);
      expect(await membership(userId, shop)).toMatchObject({ status: 'ACTIVE', role: { name: 'STAFF' } });
    });

    it('a switched-off account keeps its number: refused, not an error', async () => {
      const shop = await company();
      const phone = number();
      await prisma.user.update({ where: { id: await person(RoleName.EMPLOYEE, null, phone) }, data: { isActive: false } });
      await invite(shop, await employee(shop, phone));
      await expect(sms(phone)).rejects.toThrow('can no longer be used');
      // HR's code is then the way in, with a login of its own.
      const id = (await prisma.staffLogin.findFirstOrThrow({ where: { companyId: shop.companyId } })).employeeId;
      expect(await byCode(phone, (await code(shop, id)).code)).toBeTruthy();
    });
  });

  describe('says why, for the HR app', () => {
    // Two calls at the same moment: the slower one has read the database before the faster one is done.
    type Reads = { findByNumber(phoneE164: string): Promise<unknown>; openFor(userId: string): Promise<unknown> };
    const reads = () => join as unknown as Reads;

    async function withOldRead(name: keyof Reads, old: unknown, check: () => Promise<void>) {
      const read = jest.spyOn(reads(), name).mockResolvedValueOnce(old);
      try {
        await check();
      } finally {
        read.mockRestore();
      }
    }

    it('a number that was proven in the same moment', async () => {
      const shop = await company();
      const phone = number();
      const id = await employee(shop, phone);
      await invite(shop, id);
      await byCode(phone, (await code(shop, id)).code);
      const old = await TenantContext.runWithSystemAccess(() => reads().findByNumber(`+91${phone}`));
      await sms(phone);
      await withOldRead('findByNumber', old, () => expect(sms(phone)).rejects.toMatchObject({ response: { statusCode: 409, code: 'NUMBER_JUST_TAKEN' } }));
    });

    it('an invitation that is not there any more, and a login that HR blocks in the same moment', async () => {
      const shop = await company();
      const phone = number();
      const userId = await person(RoleName.EMPLOYEE, null, phone);
      await invite(shop, await employee(shop, phone));
      const own = await session(userId, 'phone');
      const accept = (invitation: string) => join.accept({ id: userId }, invitation, own.id, {});
      await expect(accept(randomUUID())).rejects.toMatchObject({ response: { statusCode: 404, code: 'INVITATION_ENDED' } });

      const { id } = await prisma.staffLogin.findFirstOrThrow({ where: { companyId: shop.companyId } });
      const old = await TenantContext.runWithSystemAccess(() => reads().openFor(userId));
      await prisma.companyMembership.create({ data: { userId, companyId: shop.companyId, roleId: roles[RoleName.STAFF], status: 'SUSPENDED' } });
      await withOldRead('openFor', old, () => expect(accept(id)).rejects.toMatchObject({ response: { statusCode: 403, code: 'LOGIN_BLOCKED' } }));
    });
  });

  it('a blocked person stays out until unblocked', async () => {
    const shop = await company();
    const phone = number();
    const id = await employee(shop, phone);
    await invite(shop, id);
    const userId = await sms(phone);
    const session = await prisma.session.create({ data: { userId, refreshHash: 'x', expiresAt: new Date(Date.now() + DAY), activeCompanyId: shop.companyId } });
    const shown = await code(shop, id);
    await asHr(shop, (hr) => logins.block(hr, id));
    expect((await prisma.session.findUniqueOrThrow({ where: { id: session.id } })).revokedAt).not.toBeNull();
    expect((await stateOf(shop, id))?.state).toBe('BLOCKED');
    await expect(byCode(phone, shown.code)).rejects.toThrow('not correct');
    await expect(code(shop, id)).rejects.toThrow('blocked');
    expect(await invite(shop, id)).toMatchObject({ reason: 'BLOCKED' });
    expect(await join.joinWithoutCompany(userId, {})).toBeNull();
    await expect(asHr(shop, (hr) => logins.block(hr, id))).rejects.toThrow('already blocked');
    await asHr(shop, (hr) => logins.unblock(hr, id));
    expect((await stateOf(shop, id))?.state).toBe('JOINED');
  });

  it('a person removed from the company can be invited again, with the same login', async () => {
    const shop = await company();
    const phone = number();
    const id = await employee(shop, phone);
    await invite(shop, id);
    const userId = await sms(phone);
    await prisma.companyMembership.update({ where: { userId_companyId: { userId, companyId: shop.companyId } }, data: { status: 'REMOVED', isHr: true, seesPay: true } });
    expect((await stateOf(shop, id))?.state).toBe('NOT_INVITED');
    expect(await invite(shop, id)).toMatchObject({ result: 'INVITED' });
    expect(await join.joinWithoutCompany(userId, {})).toBe(shop.companyId);
    expect((await stateOf(shop, id))?.state).toBe('JOINED');
    // What the Owner gave them belonged to their time here before.
    expect(await membership(userId, shop)).toMatchObject({ status: 'ACTIVE', isHr: false, seesPay: null });
  });

  it('HR resets a login the wrong person got, and the right person gets a clean one', async () => {
    const shop = await company();
    const [wrong, right] = [number(), number()];
    const id = await employee(shop, wrong);
    await invite(shop, id);
    const stranger = await sms(wrong);
    const open = await session(stranger, 'phone');
    await edit(id, { phone: right });
    expect(await invite(shop, id)).toMatchObject({ reason: 'JOINED' });
    await asHr(shop, (hr) => logins.reset(hr, id));
    expect(await membership(stranger, shop)).toMatchObject({ status: 'REMOVED' });
    expect((await stateOf(shop, id))?.state).toBe('NOT_INVITED');
    expect(await invite(shop, id)).toMatchObject({ result: 'INVITED' });
    const person = await sms(right);
    expect(person).not.toBe(stranger);
    expect((await prisma.employee.findUniqueOrThrow({ where: { id } })).userId).toBe(person);
    // Sessions of no company count as this one's; the stranger has no company left either way.
    expect(await open.alive()).toBe(false);
  });

  it('somebody hired again, or a colleague with the shop SIM, gets the number of a person who left', async () => {
    const shop = await company();
    const phone = number();
    const before = await employee(shop, phone);
    await invite(shop, before);
    const userId = await sms(phone);
    await prisma.user.update({ where: { id: userId }, data: { mfaEnabled: true } });
    const again = await employee(shop, phone);
    expect(await invite(shop, again)).toMatchObject({ reason: 'NUMBER_USED_TWICE' });
    await edit(before, { phone: number() });
    expect(await invite(shop, again)).toMatchObject({ reason: 'NUMBER_IN_USE' });
    await edit(before, { status: EmployeeStatus.EXITED });
    expect(await invite(shop, again)).toMatchObject({ result: 'INVITED' });
    expect(await membership(userId, shop)).toMatchObject({ status: 'REMOVED' });
    // The person who left has a line that says where the login went.
    expect(await prisma.hrHistory.count({ where: { employeeId: before, action: 'LOGIN_RESET' } })).toBe(1);
    // A login of their own: not the old one, which may ask for the other person's authenticator.
    const fresh = await sms(phone);
    expect(fresh).not.toBe(userId);
    expect((await prisma.employee.findUniqueOrThrow({ where: { id: again } })).userId).toBe(fresh);
  });

  it('a person who also works elsewhere keeps their login and number when one company lets it go', async () => {
    const [a, b] = [await company(), await company()];
    const phone = number();
    const id = await employee(a, phone);
    await invite(a, id);
    const userId = await sms(phone);
    await prisma.companyMembership.create({ data: { userId, companyId: b.companyId, roleId: roles.STAFF } });
    await asHr(a, (hr) => logins.reset(hr, id));
    expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).phoneE164).toBe(`+91${phone}`);
    expect(await membership(userId, b)).toMatchObject({ status: 'ACTIVE' });
  });

  it("HR's code opens nothing more once the login gets a paid role", async () => {
    const shop = await company();
    const userId = await person(RoleName.EMPLOYEE, shop.shopId);
    const [shown, own] = [await session(userId, 'hr_code'), await session(userId, 'password', 'mobile-app')];
    await prisma.$transaction((tx) => endHrCodeSessions(tx, userId));
    expect([await shown.alive(), await own.alive()]).toEqual([false, true]);
    await expect(join.assertOwnSignIn({ id: userId, role: RoleName.EMPLOYEE, appDeviceId: shown.deviceId })).rejects.toThrow('SMS code first');
    await expect(join.assertOwnSignIn({ id: userId, role: RoleName.EMPLOYEE, appDeviceId: own.deviceId })).resolves.toBeUndefined();
  });

  it('a company that is closed or cannot add people does not stand in the way of the next one', async () => {
    const [unpaid, closed, good] = [await company(), await company(), await company()];
    const phone = number();
    for (const shop of [unpaid, closed, good]) await invite(shop, await employee(shop, phone));
    await prisma.company.update({ where: { id: unpaid.companyId }, data: { subscriptionStatus: SubscriptionStatus.SUSPENDED } });
    await prisma.company.update({ where: { id: closed.companyId }, data: { suspendedAt: new Date() } });
    const userId = await sms(phone);
    expect((await prisma.companyMembership.findMany({ where: { userId } })).map((m) => m.companyId)).toEqual([good.companyId]);
  });

  it('an employee whose paid login was removed can be invited', async () => {
    const shop = await company();
    const userId = await person(RoleName.EMPLOYEE, shop.shopId);
    const id = await employee(shop, number(), { userId });
    expect((await stateOf(shop, id))?.state).toBe('OTHER_LOGIN');
    await prisma.companyMembership.update({ where: { userId_companyId: { userId, companyId: shop.companyId } }, data: { status: 'REMOVED' } });
    expect((await stateOf(shop, id))?.state).toBe('NOT_INVITED');
    expect(await invite(shop, id)).toMatchObject({ result: 'INVITED' });
    expect((await prisma.employee.findUniqueOrThrow({ where: { id } })).userId).toBeNull();
  });

  it('says when HR changed the number after inviting; inviting again repairs it', async () => {
    const shop = await company();
    const id = await employee(shop, number());
    await invite(shop, id);
    expect(await stateOf(shop, id)).toMatchObject({ state: 'INVITED', numberChanged: false });
    const right = number();
    await edit(id, { phone: right });
    expect(await stateOf(shop, id)).toMatchObject({ state: 'INVITED', numberChanged: true });
    await invite(shop, id);
    expect(await stateOf(shop, id)).toMatchObject({ numberChanged: false });
    await expect(sms(right)).resolves.toBeTruthy();
  });

  it('shows the login of somebody who has left, so HR can still block it', async () => {
    const shop = await company();
    const phone = number();
    const id = await employee(shop, phone);
    await invite(shop, id);
    await sms(phone);
    await edit(id, { status: EmployeeStatus.EXITED });
    expect(await stateOf(shop, id)).toBeUndefined();
    expect(await asHr(shop, (hr) => logins.one(hr, id))).toMatchObject({ state: 'JOINED', working: false });
    await asHr(shop, (hr) => logins.block(hr, id));
    expect(await asHr(shop, (hr) => logins.one(hr, id))).toMatchObject({ state: 'BLOCKED' });
    const other = await company();
    await expect(asHr(other, (hr) => logins.one(hr, id))).rejects.toThrow('not found');
  });

  it('while switched off nobody is invited, but an open login can still be blocked', async () => {
    const shop = await company();
    const phone = number();
    const id = await employee(shop, phone);
    await invite(shop, id);
    await sms(phone);
    switchedOn = false;
    try {
      expect(await asHr(shop, (hr) => logins.available(hr))).toEqual({ available: false });
      await expect(invite(shop, id)).rejects.toThrow('not switched on');
      await expect(code(shop, id)).rejects.toThrow('not switched on');
      await asHr(shop, (hr) => logins.block(hr, id));
    } finally {
      switchedOn = true;
    }
  });

  it('a fault with one person does not hide who was invited', async () => {
    const shop = await company();
    const [bad, good] = [await employee(shop, number()), await employee(shop, number())];
    const fault = jest.spyOn(logins as unknown as { inviteOne: () => Promise<unknown> }, 'inviteOne').mockRejectedValueOnce(new Error('connection lost'));
    try {
      const { results } = await asHr(shop, (hr) => logins.invite(hr, [bad, good]));
      expect(results.map((r) => ('reason' in r ? r.reason : r.result))).toEqual(['FAILED', 'INVITED']);
    } finally {
      fault.mockRestore();
    }
  });

  it('keeps every step in the HR history, with who did it', async () => {
    const shop = await company();
    const phone = number();
    const id = await employee(shop, phone);
    await invite(shop, id);
    const userId = await byCode(phone, (await code(shop, id)).code);
    await asHr(shop, (hr) => logins.block(hr, id));
    await asHr(shop, (hr) => logins.unblock(hr, id));
    await asHr(shop, (hr) => logins.reset(hr, id));
    const lines = await prisma.hrHistory.findMany({ where: { employeeId: id }, orderBy: { createdAt: 'asc' } });
    const actions = lines.map((line) => line.action);
    // Joining with a code writes both of its lines at once; with the same time on them, either may be read first.
    expect(actions.splice(2, 2).sort()).toEqual(['LOGIN_CODE_USED', 'LOGIN_JOINED']);
    expect(actions).toEqual(['LOGIN_INVITED', 'LOGIN_CODE_SHOWN', 'LOGIN_BLOCKED', 'LOGIN_UNBLOCKED', 'LOGIN_RESET']);
    expect(lines.map((line) => line.actorId === userId)).toEqual([false, false, true, true, false, false, false]);
  });

  it("another company sees and changes nothing of this company's logins", async () => {
    const [a, b] = [await company(), await company()];
    const id = await employee(a, number());
    await invite(a, id);
    expect(await TenantContext.run({ companyId: b.companyId, inRLSTx: false, systemAccess: false }, async () => await prisma.staffLogin.count())).toBe(0);
    await expect(asHr(b, (hr) => logins.cancel(hr, id))).rejects.toThrow('not found');
  });
});
