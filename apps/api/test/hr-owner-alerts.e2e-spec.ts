import { randomUUID } from 'crypto';
import { type INestApplication, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, RoleName } from '@prisma/client';
import request = require('supertest');
import { HrOffice } from '../src/common/auth/hr-office.service';
import { rolePermissionsKey } from '../src/common/auth/role-permissions';
import { MailService, type PlatformMailArgs } from '../src/common/mail/mail.service';
import { JobUsageContext } from '../src/common/observability/job-usage-context';
import type { RequestUser } from '../src/common/types/request-user';
import { FeatureFlagsService } from '../src/common/workflow-engine/ops/feature-flags.service';
import { AuthService } from '../src/modules/auth/auth.service';
import { HrOwnerAlertsProcessor, HrOwnerAlertsScheduler } from '../src/modules/hr-owner-alerts/hr-owner-alerts.jobs';
import { HrOwnerAlertsService } from '../src/modules/hr-owner-alerts/hr-owner-alerts.service';
import { recordHrChange } from '../src/modules/employees/hr-history';
import { PushService } from '../src/modules/notifications/push/push.service';
import { askOwner, type NewPayChange } from '../src/modules/payroll/changes/pay-changes';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { unwrap } from './helpers/e2e-http';
import { openHr } from './helpers/open-hr';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

type Json = Record<string, any>;
type Login = { id: string; email: string; token: string };
const ACCOUNT = '500011112222';
const SALARY = 73_911;

/** The Owner is told of every change to staff, pay and bank details by somebody else, over HTTP on a real database. */
describe('HR role: notices to the Owner (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let alerts: HrOwnerAlertsService;
  let queueFor: jest.SpyInstance;
  let owner: WorkflowContext;
  let ownerEmail: string;
  let hr: Login;
  let ravi: Json;
  let basic: Json;
  const mails: PlatformMailArgs[] = [];
  /** Addresses whose mail server answers with an error. */
  const broken = new Set<string>();
  /** While set, the mail server takes the email and does not answer. */
  let silence: Promise<void> | undefined;
  const env = { MFA_REQUIRED_ROLES: '', SECRET_VAULT_KEYS: `hr1:${Buffer.alloc(32, 1).toString('base64')}`, SECRET_VAULT_ACTIVE_KEY: 'hr1' };
  const saved = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]));
  jest.setTimeout(180_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    Object.assign(process.env, env);
    // The real job must not run beside the test, which runs the service at the times it chooses.
    jest.spyOn(HrOwnerAlertsScheduler.prototype, 'onApplicationBootstrap').mockResolvedValue(undefined);
    jest.spyOn(HrOwnerAlertsProcessor.prototype, 'process').mockResolvedValue(undefined);
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    alerts = app.get(HrOwnerAlertsService, { strict: false });
    queueFor = jest.spyOn(app.get(PushService, { strict: false }), 'queueFor');
    const mail = app.get(MailService);
    jest.spyOn(mail, 'isConfigured').mockReturnValue(true);
    jest.spyOn(mail, 'sendPlatformMail').mockImplementation(async (args) => {
      mails.push(args);
      await silence;
      if (broken.has(args.to)) throw new Error('the mail server is away');
      return undefined as never;
    });
  });
  beforeEach(async () => {
    if (!E2E_DB_ENABLED) return;
    // The job works for every company, so nothing may be left from another test.
    await prisma.hrOwnerAlert.deleteMany();
    owner = await seedWorkflowMasterData(app);
    ownerEmail = (await prisma.user.findUniqueOrThrow({ where: { id: owner.user.id } })).email;
    await prisma.company.update({ where: { id: owner.companyId }, data: { companyName: 'Example Traders' } });
    await switchHr(true);
    await openHr(prisma, owner.user.id);
    hr = await login(RoleName.SALES, 'Meena Raj', { isHr: true });
    ravi = await employee('Ravi Kumar');
    basic = await prisma.salaryComponent.create({ data: { companyId: owner.companyId, code: 'BASIC', name: 'Basic pay' } });
    queueFor.mockClear();
    mails.length = 0;
    broken.clear();
    silence = undefined;
  });
  afterAll(async () => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    jest.restoreAllMocks();
    if (app) await app.close();
  });

  const switchHr = (on: boolean) => app.get(FeatureFlagsService, { strict: false }).setEnabled(owner.companyId, 'hr-office', on);
  async function call(token: string, method: 'get' | 'post' | 'patch', path: string, status: number, body?: Json) {
    const sent = request(app.getHttpServer())[method](`/api/v1${path}`).set('Authorization', `Bearer ${token}`);
    const res = await (body ? sent.send(body) : sent);
    expect({ path, status: res.status, body: res.body }).toMatchObject({ path, status });
    return status < 400 ? unwrap<any>(res.body) : res.body.error;
  }
  async function login(role: RoleName, name: string, marks: Json = {}): Promise<Login> {
    const { id: roleId } = await prisma.role.findFirstOrThrow({ where: { name: role } });
    const email = `alerts-${randomUUID().slice(0, 8)}@e2e.local`;
    const { id } = await prisma.user.create({ data: { name, email, passwordHash: 'x', roleId, shopId: owner.shopId } });
    await mark(id, marks);
    const { accessToken: token } = await app.get(AuthService, { strict: false }).issueSessionForUser(id);
    await openHr(prisma, id);
    return { id, email, token };
  }
  const mark = (userId: string, marks: Json) => prisma.companyMembership.update({ where: { userId_companyId: { userId, companyId: owner.companyId } }, data: marks });
  let count = 0;
  /** Somebody who has long been on file, so the notices do not call them new. */
  const employee = (name: string) =>
    prisma.employee.create({ data: { companyId: owner.companyId, employeeCode: `OA-${(count += 1)}`, name, joiningDate: new Date('2025-01-01'), createdAt: new Date('2025-01-01') } });

  const bank = (who: Json, { token }: { token: string } = hr, more: Json = {}) =>
    call(token, 'patch', `/employees/${who.id}`, 200, { bankAccountName: 'Ravi', bankAccountNumber: ACCOUNT, bankIfsc: 'HDFC0000123', ...more });
  const pay = (who: Json, { token }: { token: string } = hr, amount = SALARY) => call(token, 'post', `/payroll/employees/${who.id}/structure`, 201, { componentId: basic.id, amount });

  /** In India, where the evening is at 18:00. */
  const day = (time: string, date = '2026-12-24') => new Date(`${date}T${time}:00+05:30`);
  /** What was changed and not told yet counts as made at this time, so no test depends on the time of the day it runs. */
  const madeAt = (time: string) => prisma.hrOwnerAlert.updateMany({ where: { companyId: owner.companyId, toldAt: null }, data: { createdAt: day(time) } });
  /** As a worker runs it: beside the meter for the jobs of a company, which refuses work when the plan has ended. */
  const runAt = (at: Date, service = alerts) => JobUsageContext.run({ run: async () => { throw new Error('Active subscription required'); } }, () => service.run(at));
  const run = (time: string, date?: string) => runAt(day(time, date));

  const KINDS = { in: ['HR_BANK_CHANGED' as const, 'HR_PAY_CHANGED' as const, 'HR_STAFF_CHANGED' as const] };
  const told = (userId = owner.user.id) => prisma.notification.findMany({ where: { userId, companyId: owner.companyId, type: KINDS }, orderBy: { createdAt: 'asc' } });
  const messages = async () => (await told()).map(({ message }) => message).sort();
  const open = () => prisma.hrOwnerAlert.findMany({ where: { companyId: owner.companyId }, orderBy: { createdAt: 'asc' } });
  const meena = () => `"Meena Raj" (${hr.email})`;
  const named = (who: Json) => `"${who.name}, ${who.employeeCode}"`;
  /** Everything somebody can read in it, without ids and addresses: any digits can turn up in those. */
  const read = (what: unknown) => JSON.stringify(what).replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, '').replace(/[\w.-]+@[\w.-]+/g, '');

  it('tells of a changed bank account at once, in the app and by email, without the number', async () => {
    if (!E2E_DB_ENABLED) return;
    // The notices do not depend on notification settings.
    const off = { pushEnabled: false, emailEnabled: false, loginAlert: false, deviceAlert: false };
    await prisma.notificationPreference.upsert({ where: { userId: owner.user.id }, create: { userId: owner.user.id, companyId: owner.companyId, ...off }, update: off });
    await bank(ravi);
    await madeAt('11:00');
    await run('11:01');

    const [notice, ...more] = await told();
    expect(more).toEqual([]);
    expect(notice).toMatchObject({
      type: 'HR_BANK_CHANGED', priority: 'HIGH', module: 'SYSTEM', title: 'Bank details changed', isRead: false,
      message: `${meena()} changed the bank details of ${named(ravi)}.`,
      deepLink: `/hr/employees/${ravi.id}?tab=history`,
      expiresAt: day('11:01', '2027-03-24'),
    });
    expect(queueFor.mock.calls).toEqual([[[notice.id]]]);
    expect(mails).toHaveLength(1);
    expect(mails[0]).toMatchObject({ to: ownerEmail, template: 'hr_owner_alert', sensitive: true, companyId: owner.companyId, subject: 'Bank details of staff were changed – "Example Traders"' });
    expect(mails[0].text).toContain(`${named(ravi)}: changed by ${meena()}, 24 Dec 2026, 11:00 am IST`);
    expect(read([notice.title, notice.message, notice.deepLink, mails])).not.toMatch(/2222|HDFC/);

    // The list under the bell shows it. That list goes by the real clock, and the notice was made at a fixed time.
    await prisma.notification.update({ where: { id: notice.id }, data: { expiresAt: null } });
    expect(JSON.stringify(await call(owner.token, 'get', '/notifications', 200))).toContain('changed the bank details of');

    await run('11:02');
    await run('11:30');
    expect([(await told()).length, mails.length]).toEqual([1, 1]);
    expect(await told(hr.id)).toEqual([]);
  });

  it('collects pay: one notice when HR has finished, and one email in the evening', async () => {
    if (!E2E_DB_ENABLED) return;
    const asha = await employee('Asha');
    await pay(ravi);
    await madeAt('11:00');
    await run('11:05');
    await pay(ravi, hr, SALARY + 1);
    await pay(asha);
    await prisma.hrOwnerAlert.updateMany({ where: { companyId: owner.companyId, createdAt: { gt: day('11:00') } }, data: { createdAt: day('11:06') } });
    await run('11:15');
    expect(await told()).toEqual([]);

    await run('11:16');
    expect((await told()).map(({ type, message, deepLink }) => [type, message, deepLink])).toEqual([
      ['HR_PAY_CHANGED', `${meena()} changed the pay of ${named(ravi)} and ${named(asha)}.`, '/hr/history?from=2026-12-24&to=2026-12-24'],
    ]);
    await run('17:59');
    expect(mails).toEqual([]);

    // Typed a minute before the evening: told before the email goes, and in it.
    await pay(asha);
    await madeAt('17:59');
    await run('18:00');
    expect(await told()).toHaveLength(2);
    expect(mails).toHaveLength(1);
    expect(mails[0].subject).toBe('Pay of staff was changed – "Example Traders"');
    expect(mails[0].text).toContain(`${named(ravi)}: changed 2 times by ${meena()}, last on 24 Dec 2026, 11:06 am IST`);
    expect(mails[0].text).toContain(`${named(asha)}: changed 2 times by ${meena()}, last on 24 Dec 2026, 5:59 pm IST`);
    expect(read([await messages(), mails])).not.toMatch(/73,?91[12]|BASIC/);

    // The next one goes the next evening.
    await pay(ravi);
    await madeAt('18:05');
    await run('19:00');
    await run('17:59', '2026-12-25');
    expect([(await told()).length, mails.length]).toEqual([3, 1]);
    await run('18:00', '2026-12-25');
    expect(mails).toHaveLength(2);
  });

  it('tells who was added and who leaves, once HR has finished, and by email in the evening', async () => {
    if (!E2E_DB_ENABLED) return;
    const flags = app.get(FeatureFlagsService, { strict: false });
    await flags.setEnabled(owner.companyId, 'hr-messages', true);
    const asha = await call(hr.token, 'post', '/employees', 201, { name: 'Asha Devi', employeeCode: 'OA-NEW', joiningDate: '2026-12-01' });
    await call(hr.token, 'patch', `/employees/${ravi.id}`, 200, { exitDate: '2026-12-31', status: 'ON_NOTICE' });
    // Not of their own, and not of a name.
    await call(owner.token, 'post', '/employees', 201, { name: 'By the Owner', employeeCode: 'OA-OWN' });
    await call(hr.token, 'patch', `/employees/${ravi.id}`, 200, { name: 'Ravi K' });
    await madeAt('11:00');
    await run('11:05');
    expect(await told()).toEqual([]);
    await run('11:10');
    const [notice, ...more] = await told();
    expect(more).toEqual([]);
    expect(notice).toMatchObject({ type: 'HR_STAFF_CHANGED', priority: 'NORMAL', title: 'Staff changed', deepLink: '/hr/history?from=2026-12-24&to=2026-12-24' });
    expect(notice.message).toBe(`${meena()} added "Asha Devi, OA-NEW". ${meena()} entered the last day of "Ravi K, ${ravi.employeeCode}" (before: "Ravi Kumar").`);
    expect(mails).toEqual([]);
    await run('18:00');
    expect(mails.map(({ subject }) => subject)).toEqual(['Staff were added, or leave or come back – "Example Traders"']);
    expect(mails[0].text).toContain(`"Asha Devi, ${asha.employeeCode}": added by ${meena()}, 24 Dec 2026, 11:00 am IST`);
    expect(read(mails[0].text)).not.toMatch(/31|notice period/i);

    // Without the switch nothing of it is kept.
    await flags.setEnabled(owner.companyId, 'hr-messages', false);
    await call(hr.token, 'post', '/employees', 201, { name: 'Bala', employeeCode: 'OA-OFF' });
    await madeAt('18:30');
    await run('19:00');
    expect([(await told()).length, await prisma.hrOwnerAlert.count({ where: { companyId: owner.companyId, toldAt: null } })]).toEqual([1, 0]);
  });

  it('tells of both kinds when one save changes both, and says who is new', async () => {
    if (!E2E_DB_ENABLED) return;
    // The usual way: first the person, then the pay and the account.
    const anil = await call(hr.token, 'post', '/employees', 201, { name: 'Anil' });
    // Nothing of pay or the account yet. That somebody was added goes with a switch of its own, which is off here.
    expect((await open()).map(({ kind }) => kind)).toEqual(['STAFF']);
    await pay(anil);
    await bank(anil);
    await madeAt('10:59');
    const bala = await call(hr.token, 'post', '/employees', 201, { name: 'Bala', bankAccountName: 'X', bankAccountNumber: ACCOUNT, bankIfsc: 'HDFC0000123', basicSalary: SALARY });
    await prisma.hrOwnerAlert.updateMany({ where: { companyId: owner.companyId, history: { employeeId: bala.id } }, data: { createdAt: day('11:00') } });
    await prisma.employee.updateMany({ where: { id: { in: [anil.id, bala.id] } }, data: { createdAt: day('10:00', '2026-12-01') } });
    await run('11:10');
    expect(await messages()).toEqual([
      `${meena()} changed the bank details of ${named(anil)} (new) and ${named(bala)} (new).`,
      `${meena()} changed the pay of ${named(anil)} (new) and ${named(bala)} (new).`,
    ]);
  });

  it('shows every other name somebody had lately, when the name was changed as well', async () => {
    if (!E2E_DB_ENABLED) return;
    await bank(ravi, hr, { name: 'Test entry', employeeCode: `T-${ravi.employeeCode}` });
    await madeAt('11:00');
    await run('11:01');
    const line = `"Test entry, T-${ravi.employeeCode}" (before: "Ravi Kumar", "${ravi.employeeCode}")`;
    expect(await messages()).toEqual([`${meena()} changed the bank details of ${line}.`]);
    expect(mails[0].text).toContain(`${line}: changed by`);

    // Renamed twice: the name in between is shown too.
    const driver = await employee('Driver 2');
    await call(hr.token, 'patch', `/employees/${driver.id}`, 200, { name: 'Ramesh Iyer' });
    await bank(driver, hr, { name: 'Driver 2' });
    await madeAt('11:20');
    await run('11:21');
    expect(await messages()).toContain(`${meena()} changed the bank details of "Driver 2, ${driver.employeeCode}" (before: "Ramesh Iyer").`);
  });

  it('tells of an account that ends in the same digits, and of a salary component that ends for everybody', async () => {
    if (!E2E_DB_ENABLED) return;
    await bank(ravi, owner);
    await prisma.hrOwnerAlert.deleteMany({ where: { companyId: owner.companyId } });
    await call(hr.token, 'patch', `/employees/${ravi.id}`, 200, { bankAccountNumber: `99${ACCOUNT.slice(2)}` });
    await call(hr.token, 'patch', `/payroll/components/${basic.id}`, 200, { isActive: false, lastDay: '2026-12-31' });
    await madeAt('11:00');
    await run('11:10');
    expect(await messages()).toEqual([`${meena()} changed the bank details of ${named(ravi)}.`, `${meena()} ended the salary component "BASIC" for everybody.`]);
  });

  it('does not tell an Owner of their own change, but tells the other Owner', async () => {
    if (!E2E_DB_ENABLED) return;
    await bank(ravi, owner);
    await pay(ravi, owner);
    await madeAt('11:00');
    await run('18:00');
    expect([await told(), mails, await open()]).toEqual([[], [], []]);

    const second = await login(RoleName.OWNER, 'The second Owner');
    await bank(ravi, owner);
    await madeAt('18:20');
    await run('18:21');
    expect(await told()).toEqual([]);
    expect(await told(second.id)).toHaveLength(1);
    expect(mails.map(({ to }) => to)).toEqual([second.email]);
  });

  // The email about bank details waits until 10 minutes after the last one. The one about pay is tried again the same evening.
  for (const { kind, change, first, tooEarly, again } of [
    { kind: 'bank details', change: bank, first: '11:01', tooEarly: '11:11', again: '11:12' },
    { kind: 'pay', change: pay, first: '18:00', tooEarly: '18:09', again: '18:10' },
  ]) {
    it(`writes to two Owners about what the other one and HR did, and tries again only where nobody was reached: ${kind}`, async () => {
      if (!E2E_DB_ENABLED) return;
      const second = await login(RoleName.OWNER, 'The second Owner');
      const asha = await employee('Asha');
      await change(ravi);
      await change(asha, owner);
      await madeAt('11:00');
      broken.add(second.email);
      await run(first);
      const seen = () => mails.map(({ to, text }) => [to === ownerEmail ? 1 : 2, text.includes(named(ravi)), text.includes(named(asha))]).sort();
      expect(seen()).toEqual([[1, true, false], [2, true, true]]);

      broken.clear();
      mails.length = 0;
      await run(tooEarly);
      expect(mails).toEqual([]);
      await run(again);
      // HR's change reached the first Owner. The first Owner's own change reached nobody yet.
      expect(seen()).toEqual([[2, false, true]]);
      expect((await open()).every(({ mailedAt }) => mailedAt)).toBe(true);
      expect([(await told()).length, (await told(second.id)).length]).toEqual([1, 2]);
    });
  }

  it('gives a failing email several tries with longer and longer breaks, and never a second notice', async () => {
    if (!E2E_DB_ENABLED) return;
    const error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    broken.add(ownerEmail);
    await bank(ravi);
    await madeAt('08:00');
    const tries: number[] = [];
    for (const minute of [0, 9, 10, 29, 30, 69, 70, 149, 150, 309, 310, 629, 630, 1269, 1270, 4000]) {
      const before = mails.length;
      await runAt(new Date(day('08:01').getTime() + minute * 60_000));
      if (mails.length > before) tries.push(minute);
    }
    expect(tries).toEqual([0, 10, 30, 70, 150, 310, 630, 1270]);
    expect(await told()).toHaveLength(1);
    expect(await open()).toMatchObject([{ mailTries: 8, mailedAt: null }]);
    expect(error.mock.calls.map(([text]) => String(text)).filter((text) => text.includes(owner.companyId))).toEqual([expect.stringContaining('is not tried again')]);
    error.mockRestore();
  });

  it('sends bank details at most every 10 minutes, together, also after failed tries', async () => {
    if (!E2E_DB_ENABLED) return;
    const [asha, bala] = [await employee('Asha'), await employee('Bala')];
    await bank(ravi);
    await madeAt('11:00');
    await run('11:01');
    for (const who of [asha, bala]) {
      await bank(who);
      await madeAt('11:02');
      await run('11:03');
    }
    expect([(await told()).length, mails.length]).toEqual([3, 1]);
    await run('11:12');
    expect(mails).toHaveLength(2);
    expect([ravi, asha, bala].map((who) => mails[1].text.includes(named(who)))).toEqual([false, true, true]);

    // Two that failed a minute apart do not go out a minute apart.
    broken.add(ownerEmail);
    for (const { who, time } of [{ who: asha, time: '12:00' }, { who: bala, time: '12:01' }]) {
      await bank(who, hr, { bankAccountName: 'Somebody' });
      await madeAt(time);
      await run(time);
    }
    broken.clear();
    const sent: string[] = [];
    for (const time of ['12:09', '12:10', '12:11', '12:20', '12:21']) {
      const before = mails.length;
      await run(time);
      if (mails.length > before) sent.push(time);
    }
    expect(sent).toEqual(['12:10', '12:21']);
  });

  it('tells of pay that waits for the yes at once, in the app and by email, and of pay that changed as before', async () => {
    if (!E2E_DB_ENABLED) return;
    const asha = await employee('Asha');
    const ask = (who: Json, amount: number) => prisma.$transaction((tx) => askOwner(tx, { id: hr.id, companyId: owner.companyId, isHr: true } as RequestUser, {
      kind: 'PAY_SET', employeeId: who.id, componentId: basic.id, unit: 'AMOUNT', amount: new Prisma.Decimal(amount), payType: 'MONTHLY',
      day: new Date('2027-01-01'), reason: 'Raise', changes: [{ field: 'component', to: 'BASIC' }, { field: 'amount', to: amount.toFixed(2) }],
    } satisfies NewPayChange));
    await pay(asha);
    await ask(ravi, SALARY);
    await madeAt('11:00');
    await run('11:01');
    expect((await told()).map(({ type, module, title, message, deepLink }) => [type, module, title, message, deepLink])).toEqual([
      ['HR_PAY_CHANGED', 'APPROVAL', 'A change of pay waits for your yes', `${meena()} wants to change the pay of ${named(ravi)}. The old pay counts until you say yes.`, '/hr/payroll/changes'],
    ]);
    expect(mails.map(({ subject }) => subject)).toEqual(['Changes of pay wait for your yes – "Example Traders"']);
    expect(mails[0].text).toContain(named(ravi));
    expect(mails[0].text).not.toContain(named(asha));

    // At most one email in 10 minutes.
    await ask(asha, SALARY + 1);
    await madeAt('11:02');
    await run('11:03');
    expect([(await told()).length, mails.length]).toEqual([2, 1]);
    await run('11:12');
    expect(mails).toHaveLength(2);

    // What counts already is told after the pause, and emailed in the evening, also when a request went out just before.
    expect(await messages()).toContain(`${meena()} changed the pay of ${named(asha)}.`);
    await ask(ravi, SALARY + 2);
    await madeAt('18:00');
    await run('18:00');
    expect(mails.slice(2).map(({ subject }) => subject).sort()).toEqual(['Changes of pay wait for your yes – "Example Traders"', 'Pay of staff was changed – "Example Traders"']);
    expect(read([await messages(), mails])).not.toMatch(/73,?91[123]|BASIC/);
    expect((await open()).every(({ mailedAt }) => mailedAt)).toBe(true);
  });

  it('does not tell an Owner of a change they said yes to, but tells the other Owner', async () => {
    if (!E2E_DB_ENABLED) return;
    const second = await login(RoleName.OWNER, 'The second Owner');
    await prisma.$transaction((tx) => recordHrChange(tx, { id: hr.id, companyId: owner.companyId, isHr: true } as RequestUser, {
      action: 'PAY_SET', employeeId: ravi.id, changes: [{ field: 'component', to: 'BASIC' }, { field: 'confirmedBy', to: owner.user.id }],
    }));
    await madeAt('11:00');
    await run('18:00');
    expect([(await told()).length, (await told(second.id)).length]).toEqual([0, 1]);
    expect(mails.map(({ to }) => to)).toEqual([second.email]);
  });

  it('goes on telling in the app while the mail server does not answer', async () => {
    if (!E2E_DB_ENABLED) return;
    const asha = await employee('Asha');
    let answer: () => void = () => undefined;
    silence = new Promise((resolve) => { answer = resolve; });
    await bank(ravi);
    await madeAt('11:00');
    const stuck = run('11:01');
    while (!mails.length) await new Promise((resolve) => setTimeout(resolve, 20));
    await bank(asha);
    await madeAt('11:01');
    await run('11:02');
    expect([(await told()).length, mails.length]).toEqual([2, 1]);

    answer();
    await stuck;
    await run('11:12');
    expect(mails.map(({ text }) => [text.includes(named(ravi)), text.includes(named(asha))])).toEqual([[true, false], [false, true]]);
  });

  it('leaves a company without the HR role alone, but not what somebody with the HR role changed there', async () => {
    if (!E2E_DB_ENABLED) return;
    // In this company the Accountant may change pay.
    await prisma.systemSetting.create({ data: { key: rolePermissionsKey(owner.companyId), value: { ACCOUNTANT: ['payroll:read', 'payroll:manage'] } } });
    const accountant = await login(RoleName.ACCOUNTANT, 'The accountant');
    await switchHr(false);
    await pay(ravi, accountant);
    expect(await open()).toHaveLength(1);
    await madeAt('11:00');
    await run('18:00');
    expect([await told(), mails, await open()]).toEqual([[], [], []]);

    await bank(ravi);
    await pay(ravi);
    // Taken away before the job runs, and gone from the company.
    await mark(hr.id, { isHr: false, status: 'REMOVED' });
    await madeAt('18:20');
    await run('18:31');
    expect(await messages()).toEqual([`${meena()} changed the bank details of ${named(ravi)}.`, `${meena()} changed the pay of ${named(ravi)}.`]);
  });

  it('tells and sends once when several servers do it at the same moment, and keeps to the company', async () => {
    if (!E2E_DB_ENABLED) return;
    const other = await seedWorkflowMasterData(app);
    await bank(ravi);
    await pay(ravi);
    await madeAt('17:30');
    const server = () => new HrOwnerAlertsService(prisma, app.get(HrOffice, { strict: false }), app.get(PushService, { strict: false }), app.get(MailService), app.get(ConfigService));
    await Promise.all([server(), server(), server()].map((service) => runAt(day('18:00'), service)));
    expect((await told()).map(({ type }) => type).sort()).toEqual(['HR_BANK_CHANGED', 'HR_PAY_CHANGED']);
    expect(mails.map(({ to, subject }) => [to, subject.split(' ')[0]]).sort()).toEqual([[ownerEmail, 'Bank'], [ownerEmail, 'Pay']]);
    expect(await prisma.notification.count({ where: { OR: [{ companyId: other.companyId }, { userId: other.user.id }], type: KINDS } })).toBe(0);
  });

  it('goes on with the other companies when one fails, and tells that one later', async () => {
    if (!E2E_DB_ENABLED) return;
    const other = await seedWorkflowMasterData(app);
    const history = await prisma.hrHistory.create({ data: { companyId: other.companyId, actorId: hr.id, action: 'PAY_SET', changes: [] } });
    await prisma.hrOwnerAlert.create({ data: { companyId: other.companyId, historyId: history.id, kind: 'BANK', marked: true, createdAt: day('11:00') } });
    await bank(ravi);
    await madeAt('11:00');
    // The job goes by the id of the company, and the first one fails.
    const [failing, working] = [owner.companyId, other.companyId].sort();
    const waiting = (companyId: string) => prisma.hrOwnerAlert.count({ where: { companyId, toldAt: null } });
    const error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const isOnIn = jest.spyOn(app.get(HrOffice, { strict: false }), 'isOnIn').mockImplementation(async (companyId) => {
      if (companyId === failing) throw new Error('no answer');
      return true;
    });
    await run('11:01');
    expect([await waiting(failing), await waiting(working)]).toEqual([1, 0]);
    expect(error.mock.calls.map(([text]) => String(text)).filter((text) => text.includes('was not told'))).toEqual([expect.stringContaining(failing)]);
    isOnIn.mockRestore();
    error.mockRestore();
    await run('11:02');
    expect(await waiting(failing)).toBe(0);
  });

  it('waits for an Owner who can sign in, tells one without an email in the app only, and forgets after 30 days', async () => {
    if (!E2E_DB_ENABLED) return;
    const asleep = (isActive: boolean) => prisma.user.update({ where: { id: owner.user.id }, data: { isActive } });
    await bank(ravi);
    await madeAt('11:00');
    await asleep(false);
    await run('11:01');
    expect(await open()).toMatchObject([{ toldAt: null }]);

    await asleep(true);
    await prisma.user.update({ where: { id: owner.user.id }, data: { email: `${randomUUID()}@no-email.invalid` } });
    await run('11:02');
    expect(await told()).toHaveLength(1);
    expect(mails).toEqual([]);
    expect(await open()).toMatchObject([{ toldAt: day('11:02'), mailedAt: day('11:02') }]);

    await run('11:00', '2027-01-23');
    expect(await open()).toHaveLength(1);
    await run('11:01', '2027-01-23');
    expect(await open()).toEqual([]);
  });
});
