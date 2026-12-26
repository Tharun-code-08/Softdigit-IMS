import { randomUUID } from 'crypto';
import type { HttpException } from '@nestjs/common';
import { BillingCycle, type Prisma, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import { HrOffice } from '../src/common/auth/hr-office.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import type { RequestUser } from '../src/common/types/request-user';
import type { FeatureFlagsService } from '../src/common/workflow-engine/ops/feature-flags.service';
import { AuditService } from '../src/modules/audit/audit.service';
import { LeaveBalancesService } from '../src/modules/hr-leave/leave-balances.service';
import { LeaveOpeningService } from '../src/modules/hr-leave/leave-opening.service';
import { LeaveRequestsService } from '../src/modules/hr-leave/leave-requests.service';
import { LeaveYearsService } from '../src/modules/hr-leave/leave-years.service';
import { LeaveTypesService } from '../src/modules/hr-leave/leave-types.service';
import { HrMonthsService } from '../src/modules/hr-months/hr-months.service';
import { RosterService } from '../src/modules/hr-setup/roster.service';
import { parseDay } from '../src/modules/payroll/pay-lines';
import { PrismaService } from '../src/prisma/prisma.service';
import { deleteTestCompanies } from './helpers/delete-test-companies';

/** The end of a leave year on a real database: who may say yes and when, and what is written. How much comes over: year-end.spec.ts. */
(process.env.DATABASE_URL ? describe : describe.skip)('Year end of leave (e2e)', () => {
  const tag = randomUUID().slice(0, 6).toUpperCase();
  let prisma: PrismaService;
  let months: HrMonthsService;
  let years: LeaveYearsService;
  let roster: RosterService;
  let leave: LeaveRequestsService;
  let types: LeaveTypesService;
  let opening: LeaveOpeningService;
  let roles: Record<string, string>;
  const companies: string[] = [];
  const users: string[] = [];
  let seq = 0;
  jest.setTimeout(180_000);

  type Company = { companyId: string; shop: string; shift: string; owner: RequestUser };
  type Person = { of: Company; id: string; name: string; userId: string };
  const RIGHTS = ['employee:read', 'employee:write'];

  async function login(name: string, companyId: string, role: RoleName): Promise<string> {
    const { id } = await prisma.user.create({ data: { name, email: `ye-${tag.toLowerCase()}-${++seq}@e2e.local`, passwordHash: 'x', roleId: roles[role] } });
    users.push(id);
    await prisma.companyMembership.create({ data: { userId: id, companyId, roleId: roles[role] } });
    return id;
  }
  const setting = (of: Company, key: string, value: Prisma.InputJsonValue) => prisma.hrCompanyRule.create({ data: { companyId: of.companyId, key, value, validFrom: parseDay('2026-01-01'), reason: 'Test', setById: of.owner.id } });
  async function company(): Promise<Company> {
    const n = ++seq;
    const { id: companyId } = await prisma.company.create({ data: { companyCode: `YE${tag}${n}`, companyName: `Years ${tag} ${n}`, subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY } });
    companies.push(companyId);
    const { id: shop } = await prisma.shop.create({ data: { companyId, shopNumber: `YE-${tag}-${n}`, shopName: 'Main shop', address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `ye-${tag.toLowerCase()}-s${n}@e2e.local` } });
    await prisma.hrShopRules.create({ data: { shopId: shop, companyId, attendanceFrom: parseDay('2026-12-01') } as never });
    const { id: shift } = await prisma.shift.create({ data: { companyId, name: 'Day', versions: { create: { companyId, starts: 600, ends: 1140, restFrom: 840, restTo: 900, graceMinutes: 10 } } } as never });
    const owner = { id: await login('The Owner', companyId, RoleName.OWNER), email: 'owner@e2e.local', role: RoleName.OWNER, shopId: null, companyId, tenantShopIds: [shop], permissions: RIGHTS } as RequestUser;
    const of = { companyId, shop, shift, owner };
    await setting(of, 'LEAVE_FROM', '2026-11-01');
    await setting(of, 'CLOSE_FROM', '2026-12-01');
    return of;
  }
  /** Inside the company, as over HTTP. The clock goes on a little, for the order of the steps. */
  const as = <T>(of: Company, fn: () => Promise<T>) => {
    jest.setSystemTime(Date.now() + 1);
    return TenantContext.run({ companyId: of.companyId, inRLSTx: false, systemAccess: false }, async () => await fn());
  };
  /** 10 to 19 with a rest from 14 to 15 on every day but Sunday, and 4.5 days of casual leave. Without a phone every day is settled by itself. */
  async function hire(of: Company, name: string, { way = 'NOT_NEEDED', ...more }: { way?: 'NOT_NEEDED' | 'PHONE'; joiningDate?: Date } = {}): Promise<Person> {
    const userId = await login(name, of.companyId, RoleName.STAFF);
    const { id } = await prisma.employee.create({ data: { companyId: of.companyId, employeeCode: `E-${++seq}`, name, shopId: of.shop, userId, joiningDate: parseDay('2020-01-01'), ...more } });
    if (way !== 'PHONE') await prisma.hrPersonCheckInRule.create({ data: { companyId: of.companyId, employeeId: id, validFrom: parseDay('2026-11-01'), way, outside: false, reason: 'Office' } });
    await as(of, () => roster.giveUsual(of.owner, { employeeIds: [id], shiftId: of.shift, weeklyOffs: [0], from: '2026-12-01', reason: 'Start' } as never));
    // Somebody new had no days before.
    if (!more.joiningDate) await as(of, async () => opening.set(of.owner, id, { days: [{ typeId: await casual(of), days: 4.5, was: null }] } as never));
    return { of, id, name, userId };
  }
  const casual = async (of: Company) => (await as(of, () => types.list(of.owner))).find(({ kind }) => kind === 'CASUAL')!.id;
  const lock = (of: Company, month = '2026-12', key = randomUUID()) => as(of, () => months.lock(of.owner, month, { key }));
  const refusal = (work: Promise<unknown>) => work.then(() => 'done', (error: HttpException) => {
    if (!error.getStatus) throw error;
    const { code, details } = error.getResponse() as { code?: string; details?: { field?: string } };
    return `${error.getStatus()} ${code ?? details?.field}`;
  });

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    await prisma.role.createMany({ data: [{ name: RoleName.STAFF, permissions: [] }], skipDuplicates: true });
    roles = Object.fromEntries((await prisma.role.findMany()).map((role) => [role.name, role.id]));
    const audit = new AuditService(prisma);
    const flags = { isEnabled: async (_: string, feature: string) => feature !== 'hr-notice' } as unknown as FeatureFlagsService;
    const hrOffice = new HrOffice(flags);
    types = new LeaveTypesService(prisma, audit);
    opening = new LeaveOpeningService(prisma, audit, new LeaveBalancesService(prisma, audit));
    roster = new RosterService(prisma, audit, hrOffice);
    leave = new LeaveRequestsService(prisma, audit);
    years = new LeaveYearsService(prisma, audit);
    months = new HrMonthsService(prisma, audit, hrOffice);
  });
  beforeEach(() => { jest.useFakeTimers({ now: new Date('2027-01-05T10:00:00+05:30'), doNotFake: ['hrtime', 'nextTick', 'performance', 'queueMicrotask', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] }); });
  afterEach(() => { jest.useRealTimers(); });
  afterAll(async () => {
    if (!prisma) return;
    await prisma.companyMembership.deleteMany({ where: { companyId: { in: companies } } });
    await deleteTestCompanies(prisma, companies);
    await prisma.$disconnect();
  });

  const yearOf = (of: Company, user = of.owner) => as(of, () => years.ofYear(user, 2026, {}));
  const confirm = async (of: Company, { user = of.owner, key = randomUUID(), checked, changes = [] }: { user?: RequestUser; key?: string; checked?: string; changes?: object[] } = {}) => {
    const seen = checked ?? (await yearOf(of)).checked;
    return as(of, () => years.confirm(user, 2026, { key, checked: seen, changes } as never));
  };
  const casualOf = async (of: Company) => (await yearOf(of)).lines.filter(({ type }) => type.kind === 'CASUAL').map(({ person, left, carriedOver, lapses, isOpen }) => [person.name, left, carriedOver, lapses, isOpen]);
  const ledger = async (who: Person) => (await prisma.hrLeaveLine.findMany({ where: { employeeId: who.id, kind: { in: ['CARRIED_OVER', 'LAPSED'] }, type: { kind: 'CASUAL' } }, orderBy: [{ enteredAt: 'asc' }, { day: 'asc' }, { kind: 'asc' }] })).map(({ day, kind, days, key }) => [day.toISOString().slice(0, 10), kind, Number(days), key]);

  it('waits for the last month of the year, then writes for everybody what comes over and what lapses, once', async () => {
    const of = await company();
    const arun = await hire(of, 'Arun');
    expect((await as(of, () => years.list(of.owner))).years).toMatchObject([{ year: 2026, to: '2026-12-31', confirmedAt: null, whyNot: { code: 'MONTH_OPEN' } }]);
    expect(await casualOf(of)).toEqual([['Arun', 4.5, 0, 4.5, true]]);
    expect(await refusal(confirm(of))).toBe('409 MONTH_OPEN');
    await lock(of);
    const key = randomUUID();
    const { checked } = await yearOf(of);
    expect(await confirm(of, { key, checked })).toMatchObject({ year: 2026, confirmedBy: 'The Owner', open: 0, whyNot: { code: 'ALREADY_CONFIRMED' } });
    expect(await ledger(arun)).toEqual([['2026-12-31', 'LAPSED', -4.5, 'YEAR_END:2026:1:LAPSED']]);
    expect(await casualOf(of)).toEqual([['Arun', 4.5, 0, 4.5, false]]);
    expect((await confirm(of, { key, checked })).open).toBe(0);
    expect(await refusal(confirm(of))).toBe('409 ALREADY_CONFIRMED');
    expect(await prisma.hrLeaveYear.count({ where: { companyId: of.companyId } })).toBe(1);
  });

  it('a day of the old year that comes back is open again, and only the difference is written', async () => {
    const of = await company();
    const arun = await hire(of, 'Arun');
    await as(of, async () => leave.record(of.owner, { employeeIds: [arun.id], typeId: await casual(of), from: '2026-12-16', to: '2026-12-16', part: 'WHOLE', key: randomUUID(), reason: 'Home' } as never));
    const { version } = await lock(of);
    await confirm(of);
    await as(of, () => months.reopen(of.owner, '2026-12', { version: version!, reason: 'He was here' }));
    const { requestId } = await prisma.hrLeaveRequest.findFirstOrThrow({ where: { companyId: of.companyId } });
    await as(of, () => leave.cancel(of.owner, requestId, { reason: 'He was here' } as never));
    expect(await casualOf(of)).toEqual([['Arun', 4.5, 0, 4.5, true]]);
    expect((await as(of, () => years.list(of.owner))).years).toMatchObject([{ open: 1, whyNot: { code: 'MONTH_OPEN' } }]);
    await lock(of);
    await confirm(of);
    expect((await ledger(arun)).map(([, kind, days]) => [kind, days])).toEqual([['LAPSED', -3.5], ['LAPSED', -1]]);
  });

  it('HR lets more come over with a reason, never more than is left, and not for themselves', async () => {
    const of = await company();
    const [arun, meena] = [await hire(of, 'Arun'), await hire(of, 'Meena')];
    const hr = { ...of.owner, id: meena.userId, role: RoleName.ADMIN, isHr: true, ownEmployeeId: meena.id } as RequestUser;
    await lock(of);
    const typeId = await casual(of);
    const change = (who: Person, carriedOver: number) => ({ changes: [{ employeeId: who.id, typeId, carriedOver, reason: 'Could not take it' }] });
    await expect(confirm(of, change(arun, 5))).rejects.toMatchObject({ response: { code: 'NOT_POSSIBLE', message: 'Arun, Casual leave: choose from 0 to 4.5 days.', details: { employeeId: arun.id, typeId, least: 0, most: 4.5 } } });
    expect(await refusal(confirm(of, { user: hr, ...change(meena, 2) }))).toBe('403 OWN_RECORD');
    await confirm(of, { user: hr, ...change(arun, 2) });
    expect((await ledger(arun)).map(([day, kind, days]) => [day, kind, days])).toEqual([['2026-12-31', 'CARRIED_OVER', -2], ['2026-12-31', 'LAPSED', -2.5], ['2027-01-01', 'CARRIED_OVER', 2]]);
    expect(await prisma.hrHistory.count({ where: { companyId: of.companyId, action: 'LEAVE_YEAR_CONFIRMED' } })).toBe(2);
    // The answer was lost, and the page sends the same number once more with what it shows by then.
    expect(await confirm(of, { user: hr, ...change(arun, 2) })).toMatchObject({ open: 0, whyNot: { code: 'ALREADY_CONFIRMED' } });
    expect([await prisma.hrLeaveYear.count({ where: { companyId: of.companyId } }), await prisma.hrHistory.count({ where: { companyId: of.companyId, action: 'LEAVE_YEAR_CONFIRMED' } })]).toEqual([1, 2]);
  });

  it('says how many days of earned leave were rejected in each year, also of a request that goes over its end', async () => {
    const of = await company();
    const arun = await hire(of, 'Arun');
    const earned = (await as(of, () => types.list(of.owner))).find(({ kind }) => kind === 'EARNED')!.id;
    await as(of, () => opening.set(of.owner, arun.id, { days: [{ typeId: earned, days: 20, was: null }] } as never));
    const rejected = async (from: string, to: string, days: number) => {
      const [id, at] = [randomUUID(), new Date()];
      await prisma.hrRequest.create({ data: { id, companyId: of.companyId, employeeId: arun.id, kind: 'LEAVE', status: 'REJECTED', key: randomUUID(), reason: 'Home', askedAt: at, receivedAt: at, decidedAt: at, decidedById: of.owner.id } });
      await prisma.hrLeaveRequest.create({ data: { requestId: id, companyId: of.companyId, typeId: earned, firstDay: parseDay(from), lastDay: parseDay(to), part: 'WHOLE' } });
      await prisma.hrRequestStep.create({ data: { companyId: of.companyId, requestId: id, kind: 'SENT', at, before: { from, to, part: 'WHOLE', days, unpaidDays: 0 } } });
    };
    await rejected('2026-12-16', '2026-12-17', 2);
    // Four days of the old year, and five of the new one, which has a Sunday between them.
    await rejected('2026-12-28', '2027-01-06', 9);
    const rejectedIn = async (year: number) => (await as(of, () => years.ofYear(of.owner, year, { typeId: earned }))).lines.map(({ rejectedDays }) => rejectedDays);
    expect(await rejectedIn(2026)).toEqual([6]);
    jest.setSystemTime(new Date('2028-01-05T10:00:00+05:30'));
    expect(await rejectedIn(2027)).toEqual([5]);
  });

  it('another number waits for the last month again, and does not reach into a closed month of the new year', async () => {
    const of = await company();
    const arun = await hire(of, 'Arun');
    const { version } = await lock(of);
    await confirm(of);
    const typeId = await casual(of);
    const more = () => refusal(confirm(of, { changes: [{ employeeId: arun.id, typeId, carriedOver: 2, reason: 'Could not take it' }] }));
    await as(of, () => months.reopen(of.owner, '2026-12', { version: version!, reason: 'Wrong day' }));
    expect(await more()).toBe('409 MONTH_OPEN');
    await lock(of);
    jest.setSystemTime(new Date('2027-02-05T10:00:00+05:30'));
    await lock(of, '2027-01');
    expect(await more()).toBe('409 MONTH_LOCKED');
    expect((await ledger(arun)).map(([, kind]) => kind)).toEqual(['LAPSED']);
  });

  it('confirms nothing that nobody has seen, and nothing of another company', async () => {
    const [of, other] = [await company(), await company()];
    const arun = await hire(of, 'Arun');
    const { version } = await lock(of);
    const { checked } = await yearOf(of);
    await as(of, () => months.reopen(of.owner, '2026-12', { version: version!, reason: 'Counted wrong' }));
    await as(of, async () => opening.set(of.owner, arun.id, { days: [{ typeId: await casual(of), days: 6, was: 4.5 }] } as never));
    await lock(of);
    expect(await refusal(confirm(of, { checked }))).toBe('409 CHANGED_MEANWHILE');
    expect((await yearOf(other)).lines).toEqual([]);
    expect(await refusal(as(of, () => years.ofYear(of.owner, 2025, {})))).toBe('404 NOT_FOUND');
  });
});
