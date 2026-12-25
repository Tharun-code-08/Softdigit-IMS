import { RoleName } from '@prisma/client';
import { HrOffice } from '../../common/auth/hr-office.service';
import type { RequestUser } from '../../common/types/request-user';
import { parseDay } from '../payroll/pay-lines';
import { JoinersLeaversService } from './joiners-leavers.service';

const PERIOD = { from: '2026-12-01', to: '2026-12-31' };
const person = (id: string, name: string, more: object = {}) => ({
  id, companyId: 'c1', name, employeeCode: `EMP-${id}`, userId: null, shopId: 's1', departmentId: null, designation: 'Cashier', reportsToId: null, employmentType: 'FULL_TIME',
  joiningDate: parseDay('2026-12-02'), exitDate: null, status: 'ACTIVE', isActive: true, dateOfBirth: null, jobVersion: 1, ...more,
});

function setup({ hasHrRole = false } = {}) {
  const none = { findMany: jest.fn().mockResolvedValue([]) };
  const prisma = {
    employee: { findMany: jest.fn().mockResolvedValue([person('1', 'Asha'), person('2', 'Bala', { shopId: null })]), count: jest.fn().mockResolvedValueOnce(3).mockResolvedValueOnce(1) },
    hrJobLine: none, hrHomeShop: none, hrLastDay: none, department: none,
    shop: { findMany: jest.fn().mockResolvedValue([{ id: 's1', shopName: 'Main shop' }]), findFirst: jest.fn(async ({ where }) => (where.companyId === 'c1' && where.id === 's1' ? { shopName: 'Main shop' } : null)) },
    tenantRegionalSettings: { findUnique: jest.fn().mockResolvedValue(null) },
  };
  const audit = { logRequired: jest.fn().mockResolvedValue(undefined) };
  const history = jest.fn().mockResolvedValue(undefined);
  const withHistory = Object.assign(prisma, { $transaction: (work: (tx: object) => unknown) => work({ hrHistory: { create: history } }) });
  const service = new JoinersLeaversService(withHistory as never, audit as never, new HrOffice({ isEnabled: async () => hasHrRole } as never));
  return { service, prisma, audit, history };
}
const user = (more: Partial<RequestUser> = {}) => ({ id: 'u1', companyId: 'c1', role: RoleName.OWNER, permissions: ['employee:write'], ...more }) as RequestUser;

describe('the report of joiners and leavers', () => {
  beforeEach(() => { jest.useFakeTimers({ now: new Date('2026-12-24T06:30:00Z') }); });
  afterEach(() => { jest.useRealTimers(); });

  it('reads every table for the own company alone, up to today', async () => {
    const { service, prisma } = setup();
    const { data, meta } = await service.list(user(), PERIOD);
    expect(data.map(({ name, day, shop }) => [name, day, shop?.name])).toEqual([['Asha', '2026-12-02', 'Main shop'], ['Bala', '2026-12-02', undefined]]);
    expect(meta).toEqual({ to: '2026-12-24', noJoiningDay: 3, noLastDay: 1 });
    const asked = [prisma.employee.findMany, prisma.employee.count, prisma.hrJobLine.findMany, prisma.shop.findMany].flatMap((read) => read.mock.calls.map(([query]) => query.where.companyId));
    expect(new Set(asked)).toEqual(new Set(['c1']));
  });

  it('counts who has no joining day among those who work here or left in the period', async () => {
    const { service, prisma } = setup();
    await service.list(user(), PERIOD);
    expect(prisma.employee.count.mock.calls[0][0].where).toEqual({
      companyId: 'c1', joiningDate: null, OR: [{ isActive: true, status: { not: 'EXITED' } }, { exitDate: { gte: parseDay('2026-12-01'), lte: parseDay('2026-12-24') } }],
    });
  });

  it('leaves out nobody because their pay is hidden, and never reads pay', async () => {
    const { service, prisma } = setup();
    await service.list(user({ role: RoleName.ADMIN }), PERIOD);
    const [{ where, select }] = prisma.employee.findMany.mock.calls[0];
    expect(JSON.stringify(where)).not.toContain('payHidden');
    expect(Object.keys(select).filter((field) => /pay|salary|bank|upi/i.test(field))).toEqual([]);
  });

  it('takes one shop, or the people without one', async () => {
    const names = async (shopId: string) => (await setup().service.list(user(), { ...PERIOD, shopId })).data.map(({ name }) => name);
    expect([await names('s1'), await names('none')]).toEqual([['Asha'], ['Bala']]);
    await expect(setup().service.list(user(), { ...PERIOD, shopId: 'of-another-company' })).rejects.toMatchObject({ status: 400, response: { details: { field: 'shopId' } } });
  });

  it('gives a file only after it is written down who took what', async () => {
    const { service, audit, history } = setup();
    const { name, content } = await service.file(user(), { ...PERIOD, format: 'csv', search: ' asha ' });
    expect(name).toBe('joiners-and-leavers-2026-12-01-to-2026-12-24.csv');
    expect(content.toString('utf8').trim().split('\r\n').slice(1)).toEqual([expect.stringContaining('"EMP-1","Asha","Joined","2026-12-02","Main shop"')]);
    expect(audit.logRequired).toHaveBeenCalledWith({
      companyId: 'c1', userId: 'u1', action: 'EXPORT_REPORT', entityType: 'EMPLOYEE',
      newValues: { report: 'joiners-and-leavers', format: 'csv', from: '2026-12-01', to: '2026-12-24', searched: true, people: 1 },
    });
    // The whole line: nothing for the Owner to be told of.
    expect(history.mock.calls).toEqual([[{ data: { action: 'STAFF_EXPORTED', companyId: 'c1', actorId: 'u1', changes: [{ field: 'period', to: '2026-12-01 to 2026-12-24' }, { field: 'employeeCount', to: '1' }] } }]]);
  });

  it('gives no file when the history or the log cannot be written', async () => {
    for (const broken of ['history', 'log'] as const) {
      const { service, audit, history } = setup();
      (broken === 'history' ? history : audit.logRequired).mockRejectedValue(new Error(`No ${broken}`));
      await expect(service.file(user(), { ...PERIOD, format: 'csv' })).rejects.toThrow(`No ${broken}`);
      expect(audit.logRequired).toHaveBeenCalledTimes(broken === 'history' ? 0 : 1);
    }
  });

  it('with an HR role is only for the Owner and HR', async () => {
    const { service, prisma, audit, history } = setup({ hasHrRole: true });
    const admin = user({ role: RoleName.ADMIN });
    await expect(service.list(admin, PERIOD)).rejects.toMatchObject({ response: { code: 'PEOPLE_READ_ONLY' } });
    await expect(service.file(admin, { ...PERIOD, format: 'csv' })).rejects.toMatchObject({ response: { code: 'PEOPLE_READ_ONLY' } });
    for (const mock of [prisma.employee.findMany, audit.logRequired, history]) expect(mock).not.toHaveBeenCalled();
    expect((await service.list(user({ role: RoleName.STAFF, isHr: true }), PERIOD)).data).toHaveLength(2);
  });
});
