import type { INestApplication } from '@nestjs/common';
import { BillingCycle, MembershipStatus, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { randomUUID } from 'crypto';
import { PrismaService } from '../src/prisma/prisma.service';
import { deleteTestCompanies } from './helpers/delete-test-companies';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, login } from './helpers/e2e-http';

type Company = { id: string; shopId: string };
type Person = { id: string; email: string };
type Api = ReturnType<typeof authed>;

const PASSWORD = 'Owner-Notices-2026!';
const NOTIFICATIONS = '/api/v1/notifications';

/** Only an Owner changes the notification settings of an Owner, and writes a notification to an Owner. */
describe('Notifications of an Owner (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const tag = randomUUID().slice(0, 8);
  const companies: string[] = [];
  const emails: string[] = [];
  let here: Company;
  let elsewhere: Company;
  let owner: Person;
  jest.setTimeout(120_000);

  const createCompany = async (name: string): Promise<Company> => {
    const company = await prisma.company.create({
      data: {
        companyCode: `ON-${name}-${tag}`.toUpperCase(), companyName: `${name} ${tag}`, subscriptionPlan: SubscriptionPlan.PLUS,
        subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY, subscriptionEndsAt: new Date(Date.now() + 30 * 864e5),
      },
    });
    companies.push(company.id);
    const shop = await prisma.shop.create({
      data: { companyId: company.id, shopNumber: `ON-${name}-${tag}`, shopName: name, address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `on-${name}-${tag}@e2e.local` },
    });
    return { id: company.id, shopId: shop.id };
  };
  const roleId = async (name: RoleName) => (await prisma.role.findFirstOrThrow({ where: { name } })).id;
  const addPerson = async (name: string, role: RoleName, company: Company): Promise<Person> => {
    const email = `on-${name}-${tag}@e2e.local`;
    emails.push(email);
    const user = await prisma.user.create({ data: { name, email, passwordHash: await bcrypt.hash(PASSWORD, 4), roleId: await roleId(role), shopId: company.shopId } });
    return { id: user.id, email };
  };
  const join = async (person: Person, role: RoleName, company: Company) => {
    await prisma.companyMembership.create({ data: { userId: person.id, companyId: company.id, roleId: await roleId(role), defaultShopId: company.shopId } });
  };
  /** Signed in to that company: a sign-in opens the one used last. */
  const workingIn = async (company: Company, person: Person): Promise<Api> => {
    await prisma.companyMembership.update({ where: { userId_companyId: { userId: person.id, companyId: company.id } }, data: { lastUsedAt: new Date() } });
    return authed(app, (await login(app, person.email, PASSWORD)).accessToken);
  };

  /** The three ways to change somebody's settings, and what each one answers. */
  const changeSettings = async (api: Api, { id }: Person): Promise<number[]> => {
    const settings = `${NOTIFICATIONS}/preferences/${id}`;
    return [
      (await api.put(settings).send({ pushEnabled: false })).status,
      (await api.post(`${settings}/toggle-all`).send({ enable: false })).status,
      (await api.post(`${settings}/reset`).send({})).status,
    ];
  };
  const refusal = async (api: Api, { id }: Person): Promise<string> =>
    (await api.put(`${NOTIFICATIONS}/preferences/${id}`).send({ pushEnabled: false }).expect(403)).body.error.message;
  const write = async (api: Api, { id: userId }: Person) =>
    (await api.post(NOTIFICATIONS).send({ userId, title: 'Hello', message: 'Hello', type: 'COMPANY_ANNOUNCEMENT', module: 'SYSTEM' })).status;
  const hasPush = async ({ id: userId }: Person) => (await prisma.notificationPreference.findUnique({ where: { userId } }))?.pushEnabled;
  const received = ({ id: userId }: Person) => prisma.notification.count({ where: { userId } });

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    here = await createCompany('here');
    elsewhere = await createCompany('elsewhere');
    owner = await addPerson('owner', RoleName.OWNER, here);
  });

  afterAll(async () => {
    if (!app) return;
    await prisma.user.deleteMany({ where: { email: { in: emails } } }).catch(() => undefined);
    await deleteTestCompanies(prisma, companies);
    await app.close();
  });

  it('refuses an administrator, who can still do both for everybody else', async () => {
    if (!E2E_DB_ENABLED) return;
    const admin = await addPerson('admin', RoleName.ADMIN, here);
    const clerk = await addPerson('clerk', RoleName.SALES, here);
    const stranger = await addPerson('stranger', RoleName.SALES, elsewhere);
    const own = await workingIn(here, owner);
    await own.put(`${NOTIFICATIONS}/preferences/my`).send({ pushEnabled: true }).expect(200);
    const api = await workingIn(here, admin);

    expect(await changeSettings(api, owner)).toEqual([403, 403, 403]);
    expect(await refusal(api, owner)).toBe('Only an Owner can manage the notifications of an Owner');
    await api.get(`${NOTIFICATIONS}/preferences/${owner.id}`).expect(403);
    expect(await hasPush(owner)).toBe(true);
    expect(await write(api, owner)).toBe(403);
    expect(await received(owner)).toBe(0);

    for (const person of [clerk, admin]) {
      expect(await changeSettings(api, person)).toEqual([200, 200, 200]);
      await api.get(`${NOTIFICATIONS}/preferences/${person.id}`).expect(200);
      expect(await write(api, person)).toBe(201);
    }
    expect(await changeSettings(api, stranger)).toEqual([404, 404, 404]);
    expect(await write(api, stranger)).toBe(404);
  });

  it('leaves an Owner their own choice, and lets another Owner of the company do both', async () => {
    if (!E2E_DB_ENABLED) return;
    const second = await addPerson('second', RoleName.OWNER, here);
    const own = await workingIn(here, owner);
    await own.put(`${NOTIFICATIONS}/preferences/my`).send({ pushEnabled: false }).expect(200);
    expect(await hasPush(owner)).toBe(false);
    expect(await changeSettings(own, owner)).toEqual([200, 200, 200]);

    const api = await workingIn(here, second);
    expect(await changeSettings(api, owner)).toEqual([200, 200, 200]);
    const before = await received(owner);
    expect(await write(api, owner)).toBe(201);
    expect(await received(owner)).toBe(before + 1);
  });

  it('keeps to it in every company the Owner belongs to, because their settings count in all of them', async () => {
    if (!E2E_DB_ENABLED) return;
    const both = await addPerson('both', RoleName.OWNER, here);
    await join(both, RoleName.ADMIN, elsewhere);
    const otherAdmin = await addPerson('other-admin', RoleName.ADMIN, elsewhere);
    const otherOwner = await addPerson('other-owner', RoleName.OWNER, elsewhere);
    // They open their settings first in the company where they are no Owner.
    const own = await workingIn(elsewhere, both);
    await own.put(`${NOTIFICATIONS}/preferences/my`).send({ pushEnabled: true }).expect(200);

    for (const person of [otherAdmin, otherOwner]) {
      const api = await workingIn(elsewhere, person);
      expect(await changeSettings(api, both)).toEqual([403, 403, 403]);
      expect(await refusal(api, both)).toBe('Only this person can change their notification settings');
      expect(await hasPush(both)).toBe(true);
      // A notification stays in the company it is written in, where this person is not an Owner.
      expect(await write(api, both)).toBe(201);
    }
    // Their own choice counts, whichever company they make it in.
    expect(await changeSettings(own, both)).toEqual([200, 200, 200]);
    for (const [company, pushEnabled] of [[here, false], [elsewhere, true], [here, false]] as const) {
      const api = await workingIn(company, both);
      await api.put(`${NOTIFICATIONS}/preferences/my`).send({ pushEnabled }).expect(200);
      expect((await api.get(`${NOTIFICATIONS}/preferences/my`).expect(200)).body.data).toMatchObject({ pushEnabled });
      expect(await hasPush(both)).toBe(pushEnabled);
    }

    // Somebody who owns both companies may.
    await join(owner, RoleName.OWNER, elsewhere);
    expect(await changeSettings(await workingIn(elsewhere, owner), both)).toEqual([200, 200, 200]);
    // A login that is paused in the own company is still the one of an Owner.
    await prisma.companyMembership.update({ where: { userId_companyId: { userId: both.id, companyId: here.id } }, data: { status: MembershipStatus.SUSPENDED } });
    expect(await changeSettings(await workingIn(elsewhere, otherAdmin), both)).toEqual([403, 403, 403]);
  });
});
