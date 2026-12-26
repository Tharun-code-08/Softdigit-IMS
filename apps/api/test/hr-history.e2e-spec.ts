import { randomUUID } from 'crypto';
import { BillingCycle, Prisma, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import { HrOffice } from '../src/common/auth/hr-office.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import type { RequestUser } from '../src/common/types/request-user';
import { HrHistoryService } from '../src/modules/employees/hr-history.service';
import type { ListHrHistoryDto } from '../src/modules/employees/hr-history.dto';
import { PrismaService } from '../src/prisma/prisma.service';
import { deleteTestCompanies } from './helpers/delete-test-companies';

/** The HR change history on a real database (no Redis): what each right shows, inside one company. */
(process.env.DATABASE_URL ? describe : describe.skip)('HR change history (e2e)', () => {
  const tag = randomUUID().slice(0, 6).toUpperCase();
  let prisma: PrismaService;
  let history: HrHistoryService;
  let shop: { companyId: string; shopId: string; userId: string; employeeId: string };
  let other: typeof shop;
  let seq = 0;
  /** Companies with the switch hr-office. */
  const withHrRole = new Set<string>();
  jest.setTimeout(60_000);

  async function company(): Promise<typeof shop> {
    const n = ++seq;
    const { id: companyId } = await prisma.company.create({ data: { companyCode: `HH${tag}${n}`, companyName: `History ${tag} ${n}`, subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY } });
    const { id: shopId } = await prisma.shop.create({ data: { companyId, shopNumber: `HH-${tag}-${n}`, shopName: `Shop ${n}`, address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `hh-${tag.toLowerCase()}-${n}@e2e.local` } });
    const role = await prisma.role.findFirstOrThrow({ where: { name: RoleName.OWNER } });
    const { id: userId } = await prisma.user.create({ data: { name: `Owner ${n}`, email: `hh-${tag.toLowerCase()}-u${n}@e2e.local`, passwordHash: 'x', roleId: role.id, shopId } });
    const { id: employeeId } = await prisma.employee.create({ data: { companyId, employeeCode: `H${n}`, name: `Person ${n}`, shopId } });
    return { companyId, shopId, userId, employeeId };
  }

  const line = (of: typeof shop, action: string, changes: object[], at: string, employeeId: string | null = of.employeeId) =>
    prisma.hrHistory.create({ data: { companyId: of.companyId, actorId: of.userId, employeeId, action, changes: changes as Prisma.InputJsonValue, createdAt: new Date(at) } });

  const read = (permissions: string[], query: ListHrHistoryDto = {}, of = shop, more: Partial<RequestUser> = {}) =>
    TenantContext.run({ companyId: of.companyId, inRLSTx: false, systemAccess: false }, async () =>
      await history.list({ id: of.userId, role: RoleName.ADMIN, companyId: of.companyId, permissions, ...more } as unknown as RequestUser, query));
  const ALL = ['employee:write', 'payroll:read', 'employee:private'];

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    history = new HrHistoryService(prisma, new HrOffice({ isEnabled: async (companyId: string) => withHrRole.has(companyId) } as never));
    shop = await company();
    other = await company();
    await line(shop, 'EMPLOYEE_CHANGED', [{ field: 'name', from: 'A', to: 'B' }, { field: 'basicSalary', from: '20000', to: '25000' }, { field: 'bankAccountNumber', from: null, to: '****4521' }], '2026-12-01T05:00:00Z');
    await line(shop, 'EMPLOYEE_CHANGED', [{ field: 'basicSalary', from: '25000', to: '31313' }], '2026-12-02T05:00:00Z');
    await line(shop, 'EMPLOYEE_CHANGED', [{ field: 'bankIfsc', from: null, to: 'HDFC0000123' }], '2026-12-03T05:00:00Z');
    await line(shop, 'EMPLOYEE_CHANGED', [{ field: 'shopId', from: null, to: shop.shopId }, { field: 'departmentId', from: randomUUID(), to: null }], '2026-12-04T05:00:00Z');
    await line(shop, 'PAY_SET', [{ field: 'BASIC', from: '1', to: '42424' }], '2026-12-05T05:00:00Z');
    await line(shop, 'NUMBER_SHOWN', [{ field: 'bankAccountNumber' }], '2026-12-06T05:00:00Z');
    await line(shop, 'LOGIN_BLOCKED', [], '2026-12-07T18:29:59Z');
    await line(shop, 'RUN_PAID', [{ field: 'netTotal', from: null, to: '99999' }], '2026-12-07T18:30:00Z', null);
    await line(shop, 'SOMETHING_NEW', [{ field: 'secret', to: '777' }], '2026-12-08T05:00:00Z');
    await line(shop, 'EMPLOYEE_CHANGED', [{ field: 'newField', to: '888' }], '2026-12-08T06:00:00Z');
    await line(other, 'EMPLOYEE_ADDED', [{ field: 'name', to: 'Somebody else' }], '2026-12-09T05:00:00Z');
  });

  afterAll(async () => {
    if (!prisma) return;
    await prisma.companyMembership.deleteMany({ where: { companyId: { in: [shop.companyId, other.companyId] } } });
    await deleteTestCompanies(prisma, [shop.companyId, other.companyId]);
    await prisma.$disconnect();
  });

  it('shows everything named, newest first, with names instead of ids', async () => {
    const { data } = await read(ALL);
    expect(data.map((d) => d.action)).toEqual(['RUN_PAID', 'LOGIN_BLOCKED', 'NUMBER_SHOWN', 'PAY_SET', 'EMPLOYEE_CHANGED', 'EMPLOYEE_CHANGED', 'EMPLOYEE_CHANGED', 'EMPLOYEE_CHANGED']);
    expect(data[1]).toMatchObject({ by: 'Owner 1', employee: { name: 'Person 1' } });
    expect(data[4].changes).toEqual([{ field: 'shopId', from: null, to: 'Shop 1' }, { field: 'departmentId', from: 'No longer available', to: null }]);
  });

  it('without the rights shows no amount and no bank data, and no empty line for them', async () => {
    const { data, meta } = await read(['employee:write']);
    expect(data.map((d) => [d.action, d.changes.map((c) => c.field)])).toEqual([['LOGIN_BLOCKED', []], ['EMPLOYEE_CHANGED', ['shopId', 'departmentId']], ['EMPLOYEE_CHANGED', ['name']]]);
    // Without the ids: they are random, and may hold such digits by chance.
    expect(JSON.stringify(data.map(({ by, action, changes, reason }) => ({ by, action, changes, reason })))).not.toMatch(/20000|25000|31313|42424|99999|4521|HDFC|777|888/);
    expect(meta.hasMore).toBe(false);
    for (const kind of ['pay', 'run'] as const) expect((await read(['employee:write'], { kind })).data).toEqual([]);
    const pay = JSON.stringify((await read(['employee:write', 'payroll:read'])).data.map(({ action, changes }) => ({ action, changes })));
    expect(pay).toContain('42424');
    expect(pay).not.toMatch(/4521|HDFC/);
  });

  it('pages without gaps, also when hidden lines lie between', async () => {
    const seen: string[] = [];
    let cursor: string | undefined;
    do {
      const { data, meta } = await read(['employee:write'], { take: 1, cursor });
      seen.push(...data.map((d) => d.id));
      cursor = meta.nextCursor ?? undefined;
    } while (cursor);
    expect(new Set(seen).size).toBe(3);
    expect(seen).toHaveLength(3);
  });

  it("filters by kind, person and the company's own calendar day", async () => {
    expect((await read(ALL, { kind: 'login' })).data.map((d) => d.action)).toEqual(['LOGIN_BLOCKED']);
    // 18:30 UTC is midnight in India: the run was paid on the 8th.
    expect((await read(ALL, { from: '2026-12-07', to: '2026-12-07' })).data.map((d) => d.action)).toEqual(['LOGIN_BLOCKED']);
    expect((await read(ALL, { from: '2026-12-08' })).data.map((d) => d.action)).toEqual(['RUN_PAID']);
    expect((await read(ALL, { employeeId: other.employeeId })).data).toEqual([]);
  });

  it('names the employee for what they did with a login that was reset since', async () => {
    await prisma.hrHistory.create({ data: { companyId: other.companyId, actorId: randomUUID(), employeeId: other.employeeId, action: 'LOGIN_JOINED', changes: [], createdAt: new Date('2026-12-01T05:00:00Z') } });
    await prisma.hrHistory.create({ data: { companyId: other.companyId, actorId: randomUUID(), employeeId: other.employeeId, action: 'LOGIN_BLOCKED', changes: [], createdAt: new Date('2026-12-02T05:00:00Z') } });
    expect((await read(ALL, { kind: 'login' }, other)).data.map((d) => d.by)).toEqual(['A former user', 'Person 2']);
    await prisma.hrHistory.deleteMany({ where: { companyId: other.companyId, action: { startsWith: 'LOGIN' } } });
  });

  it('attendance is there for everybody who may change people, and with an HR role only for the Owner and HR', async () => {
    const { id: employeeId } = await prisma.employee.create({ data: { companyId: other.companyId, employeeCode: 'H-A', name: 'Person A', shopId: other.shopId } });
    const actions = ['CHECK_INS_ACCEPTED', 'CHECK_INS_REJECTED', 'DAY_ENDS_CONFIRMED', 'DAYS_CORRECTED', 'CORRECTION_UNDONE', 'CORRECTION_KEPT', 'DAY_KEPT', 'EXTRA_TIME_CONFIRMED', 'HOLIDAY_WORK_SET', 'HOLIDAY_WORK_TAKEN_BACK'];
    for (const action of [...actions, 'CHECK_IN_RULE_SET']) await line(other, action, [], '2026-12-10T05:00:00Z', employeeId);
    const seen = async (more?: Partial<RequestUser>) => (await read(['employee:write'], { kind: 'setup', employeeId }, other, more)).data.map(({ action }) => action).sort();

    expect(await seen()).toEqual([...actions, 'CHECK_IN_RULE_SET'].sort());
    withHrRole.add(other.companyId);
    expect(await seen()).toEqual(['CHECK_IN_RULE_SET']);
    for (const more of [{ role: RoleName.OWNER }, { isHr: true }]) expect(await seen(more)).toHaveLength(actions.length + 1);
    withHrRole.delete(other.companyId);
    await prisma.hrHistory.deleteMany({ where: { employeeId } });
  });

  it('leave is a kind of its own, for the same people as attendance', async () => {
    const actions = ['LEAVE_TYPE_ADDED', 'LEAVE_TYPE_CHANGED', 'LEAVE_TYPE_ARCHIVED', 'LEAVE_OPENING_SET', 'LEAVE_DAYS_ADJUSTED'];
    for (const action of actions) await line(other, action, [], '2026-12-11T05:00:00Z', null);
    const seen = async (query: ListHrHistoryDto, more?: Partial<RequestUser>) => (await read(['employee:write'], query, other, more)).data.map(({ action }) => action).filter((action) => action.startsWith('LEAVE')).sort();

    expect(await seen({ kind: 'leave' })).toEqual([...actions].sort());
    expect(await seen({})).toHaveLength(5);
    expect(await seen({ kind: 'setup' })).toEqual([]);
    withHrRole.add(other.companyId);
    for (const query of [{ kind: 'leave' }, {}] as const) expect(await seen(query)).toEqual([]);
    for (const more of [{ role: RoleName.OWNER }, { isHr: true }]) expect(await seen({ kind: 'leave' }, more)).toHaveLength(5);
    withHrRole.delete(other.companyId);
    await prisma.hrHistory.deleteMany({ where: { companyId: other.companyId, action: { startsWith: 'LEAVE' } } });
  });

  it("never shows another company's lines", async () => {
    expect((await read(ALL, {}, other)).data.map((d) => d.action)).toEqual(['EMPLOYEE_ADDED']);
  });
});
