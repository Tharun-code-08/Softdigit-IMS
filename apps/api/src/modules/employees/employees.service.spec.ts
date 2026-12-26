import { BadRequestException } from '@nestjs/common';
import { Prisma, RoleName } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { HrOffice } from '../../common/auth/hr-office.service';
import { EmployeesService } from './employees.service';

// HR (employees): the staff master. Company scoped; a linked login must be a member of
// the same company and may be linked to only one employee.

/** What of a record the job and its history are worked out from. */
const JOB = { userId: null, shopId: null, departmentId: null, designation: null, reportsToId: null, employmentType: 'FULL_TIME', dateOfBirth: null, joiningDate: null as Date | null, exitDate: null as Date | null, jobVersion: 1 };

function setup({ hrIsOn = false, peopleIsOn = false } = {}) {
  let added: Record<string, unknown> | undefined;
  const prisma = {
    employee: {
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn().mockResolvedValue(null),
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) =>
        where.id === 'e1'
          ? {
              id: 'e1',
              companyId: 'co-1',
              name: 'Asha Rao',
              employeeCode: 'EMP-00001',
              status: 'ACTIVE',
              isActive: true,
              ...JOB,
              bankAccountNumber: null,
              idProofNumber: null,
              secrets: [],
            }
          : null,
      ),
      create: jest.fn(async ({ data }: { data: { employeeCode: string; name: string } }) => {
        added = { id: 'e2', companyId: 'co-1', secrets: [], ...JOB, ...data };
        return added;
      }),
      // Create reads back what it added; an edit reads the person again under its lock.
      findUniqueOrThrow: jest.fn(async (args: { where: { id: string } }): Promise<any> => added ?? (await prisma.employee.findUnique(args))),
      update: jest.fn(async ({ data }: { data: { status?: string; [field: string]: unknown } }) => ({
        id: 'e1',
        companyId: 'co-1',
        name: 'Asha Rao',
        employeeCode: 'EMP-00001',
        status: data.status ?? 'ACTIVE',
        isActive: true,
        ...JOB,
        secrets: [],
      })),
    },
    hrHistory: { create: jest.fn() },
    hrJobLine: { findMany: jest.fn().mockResolvedValue([]), createMany: jest.fn(), deleteMany: jest.fn() },
    hrHomeShop: { findMany: jest.fn().mockResolvedValue([]), createMany: jest.fn(), deleteMany: jest.fn() },
    hrLastDay: { findMany: jest.fn().mockResolvedValue([]), create: jest.fn(), updateMany: jest.fn() },
    hrBankAccount: { findMany: jest.fn().mockResolvedValue([]), create: jest.fn(), createMany: jest.fn(), updateMany: jest.fn() },
    hrCompanyRule: { findMany: jest.fn().mockResolvedValue([]) },
    hrPayChange: { findMany: jest.fn().mockResolvedValue([]) },
    hrLeaveRequest: { findMany: jest.fn().mockResolvedValue([]) },
    hrLeaveLine: { findMany: jest.fn().mockResolvedValue([]) },
    hrLeaveType: { findMany: jest.fn().mockResolvedValue([]) },
    hrRequest: { findMany: jest.fn().mockResolvedValue([]) },
    payrollRun: { findMany: jest.fn().mockResolvedValue([]) },
    // No department is found by it.
    $queryRaw: jest.fn().mockResolvedValue([]),
    $executeRaw: jest.fn(),
    tenantRegionalSettings: { findUnique: jest.fn().mockResolvedValue({ timeZone: 'Asia/Kolkata' }) },
    companyMembership: { findFirst: jest.fn().mockResolvedValue({ id: 'm1' }), findMany: jest.fn().mockResolvedValue([]) },
    staffLogin: { updateMany: jest.fn(), deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
  };
  // runSerializableTxWithRetry runs `work` inside $transaction; hand it the same mock object.
  (prisma as Record<string, unknown>).$transaction = jest.fn(async (work: (tx: unknown) => Promise<unknown>) => work(prisma));
  const audit = { logTenant: jest.fn() };
  const numbers = { nextConfiguredNumbers: jest.fn().mockResolvedValue(['EMP-00002']) };
  const svc = new EmployeesService(prisma as never, numbers as never, audit as never, new HrOffice({ isEnabled: async (_: string, feature: string) => (feature === 'hr-people' ? peopleIsOn : hrIsOn) } as never), { isNeeded: async () => false } as never);
  // Owner of co-1: org-wide, so the shop is only for auto-numbering.
  const user = { id: 'u1', companyId: 'co-1', shopId: 's1', role: RoleName.OWNER, permissions: ['employee:write'] } as RequestUser;
  /** What the form saved. The version of the job is counted in a second step. */
  const saved = () => prisma.employee.update.mock.calls.map(([args]) => args).filter((args) => 'include' in args).map(({ data }) => data);
  return { svc, prisma, audit, numbers, user, saved };
}

describe('employees service', () => {
  it('creates an employee with an auto number', async () => {
    const { svc, numbers, user } = setup();
    const created = await svc.create(user, { name: 'Vikram' });
    expect(created.employeeCode).toBe('EMP-00002');
    expect(numbers.nextConfiguredNumbers).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ docType: 'EMP' }),
    );
  });

  it('skips automatic numbers in use, and works the number out again when the save is retried', async () => {
    const { svc, prisma, numbers, user } = setup();
    prisma.employee.findFirst.mockImplementation(async ({ where }: { where: { employeeCode?: string } }) =>
      where.employeeCode === 'EMP-00002' ? { id: 'e7' } : null,
    );
    let last = 0;
    numbers.nextConfiguredNumbers.mockImplementation(async (_tx: unknown, { isTaken }: { isTaken: (number: string) => Promise<boolean> }) => {
      do last += 1;
      while (await isTaken(`EMP-0000${last}`));
      return [`EMP-0000${last}`];
    });
    // The first attempt loses against another save: its number and the counter are gone with it.
    prisma.employee.create.mockImplementationOnce(async () => {
      last = 0;
      prisma.employee.findFirst.mockImplementation(async ({ where }: { where: { employeeCode?: string } }) =>
        ['EMP-00001', 'EMP-00002'].includes(where.employeeCode ?? '') ? { id: 'e7' } : null,
      );
      throw new Prisma.PrismaClientKnownRequestError('conflict', { code: 'P2034', clientVersion: 'x' });
    });
    await expect(svc.create(user, { name: 'Vikram' })).resolves.toMatchObject({ employeeCode: 'EMP-00003' });
    expect(prisma.employee.create.mock.calls.map(([{ data }]) => data.employeeCode)).toEqual(['EMP-00001', 'EMP-00003']);
  });

  it('refuses a last day before the joining date, looking at what is stored as well', async () => {
    const { svc, prisma, user, saved } = setup();
    const refused = { status: 400, message: 'exitDate must not be before the joining date' };
    await expect(svc.create(user, { name: 'Vikram', status: 'EXITED', joiningDate: '2026-12-01', exitDate: '2026-11-30' })).rejects.toMatchObject(refused);
    const stored = (await prisma.employee.findUnique({ where: { id: 'e1' } }))!;
    prisma.employee.findUnique.mockResolvedValue({ ...stored, joiningDate: new Date('2026-06-01'), exitDate: new Date('2026-05-01') });
    await expect(svc.update(user, 'e1', { exitDate: '2026-05-31' })).rejects.toMatchObject(refused);
    await expect(svc.update(user, 'e1', { joiningDate: '2026-05-02' })).rejects.toMatchObject(refused);
    expect(prisma.employee.update).not.toHaveBeenCalled();
    await svc.update(user, 'e1', { exitDate: '2026-06-01' });
    await svc.update(user, 'e1', { joiningDate: null });
    // Stored the wrong way round before this rule: other fields can still be changed.
    await svc.update(user, 'e1', { designation: 'Lead' });
    expect(saved()).toHaveLength(3);
  });

  it('someone who is at work again needs a last day that is not in the past', async () => {
    const { svc, prisma, user, saved } = setup();
    const refused = { status: 409, response: { code: 'LAST_DAY_IN_PAST', message: 'The last working day is in the past. Clear it or choose a later one.' } };
    await expect(svc.create(user, { name: 'Vikram', exitDate: '2020-01-31' })).rejects.toMatchObject(refused);
    await svc.create(user, { name: 'Vikram', exitDate: '2020-01-31', status: 'EXITED' });

    const stored = (await prisma.employee.findUnique({ where: { id: 'e1' } }))!;
    const left = (over: object) => prisma.employee.findUnique.mockResolvedValue({ ...stored, exitDate: new Date('2020-01-31'), ...over });
    left({ isActive: false });
    await expect(svc.update(user, 'e1', { isActive: true })).rejects.toMatchObject(refused);
    left({ status: 'EXITED' });
    await expect(svc.update(user, 'e1', { status: 'ACTIVE', joiningDate: '2026-12-01' })).rejects.toMatchObject(refused);
    expect(prisma.employee.update).not.toHaveBeenCalled();
    // On notice is at work too.
    await expect(svc.update(user, 'e1', { status: 'ON_NOTICE' })).rejects.toMatchObject(refused);
    await svc.update(user, 'e1', { status: 'ACTIVE', exitDate: null });
    left({ status: 'ON_NOTICE' });
    await svc.update(user, 'e1', { designation: 'Lead' });
    left({ status: 'EXITED', isActive: false });
    await svc.update(user, 'e1', { isActive: true }); // the record is back, the person is still marked as left
    left({});
    await svc.update(user, 'e1', { designation: 'Lead' });
    expect(saved()).toHaveLength(4);
  });

  describe('leaving without a last working day', () => {
    // 00:30 on 25 December in India, still the 24th in Greenwich.
    beforeEach(() => { jest.useFakeTimers({ now: new Date('2026-12-24T19:00:00Z') }); });
    afterEach(() => { jest.useRealTimers(); });
    const [today, yesterday] = [new Date('2026-12-25'), new Date('2026-12-24')];
    const stored = async (over: object) => {
      const { prisma, ...rest } = setup();
      const record = (await prisma.employee.findUnique({ where: { id: 'e1' } }))!;
      prisma.employee.findUnique.mockResolvedValue({ ...record, ...over });
      const exitDate = () => rest.saved().at(-1)!.exitDate;
      return { ...rest, prisma, exitDate };
    };

    it('writes today in the company, when somebody is set to exited or archived and when they are added so', async () => {
      const { svc, prisma, user, exitDate } = await stored({});
      for (const change of [{ status: 'EXITED' }, { isActive: false }, { status: 'EXITED', exitDate: null }] as const) {
        await svc.update(user, 'e1', change);
        expect(exitDate()).toEqual(today);
      }
      await svc.update(user, 'e1', { status: 'EXITED', exitDate: '2026-12-01' });
      expect(exitDate()).toEqual(new Date('2026-12-01'));
      await svc.update(user, 'e1', { status: 'ON_NOTICE' });
      expect(exitDate()).toBeUndefined();
      const added = () => prisma.employee.create.mock.calls.at(-1)![0].data as { exitDate?: Date | null };
      await svc.create(user, { name: 'Vikram', status: 'EXITED' });
      expect(added().exitDate).toEqual(today);
      // Never came: gone before the joining day, so on no day at work.
      await svc.create(user, { name: 'Vikram', isActive: false, joiningDate: '2027-01-05' });
      expect(added().exitDate).toEqual(today);
      await svc.create(user, { name: 'Vikram' });
      expect(added().exitDate).toBeNull();
    });

    it('keeps a last day that is there, and does not invent one for a record from before this rule', async () => {
      const planned = await stored({ exitDate: new Date('2026-12-31') });
      await planned.svc.update(planned.user, 'e1', { status: 'EXITED' });
      expect(planned.exitDate()).toBeUndefined();
      const old = await stored({ status: 'EXITED' });
      await old.svc.update(old.user, 'e1', { designation: 'Lead', status: 'EXITED' });
      await old.svc.update(old.user, 'e1', { isActive: false });
      expect(old.saved().map((data) => data.exitDate)).toEqual([undefined, undefined]);
    });

    it('taking somebody back on the day they left asks about that day too, or they would count as gone tomorrow', async () => {
      for (const [gone, back] of [[{ status: 'EXITED' }, { status: 'ACTIVE' }], [{ isActive: false }, { isActive: true }], [{ status: 'EXITED' }, { status: 'ON_NOTICE' }]] as const) {
        const { svc, user, exitDate } = await stored({ ...gone, exitDate: today });
        await expect(svc.update(user, 'e1', back)).rejects.toMatchObject({ status: 409, response: { code: 'LAST_DAY_IN_PAST', message: 'The last working day is today. Clear it or choose a later one.' } });
        await svc.update(user, 'e1', { ...back, exitDate: null });
        expect(exitDate()).toBeNull();
        // Somebody who says that today is the last day means it.
        await svc.update(user, 'e1', { ...back, exitDate: '2026-12-25' });
        const before = await stored({ ...gone, exitDate: yesterday });
        await expect(before.svc.update(before.user, 'e1', back)).rejects.toMatchObject({ response: { message: 'The last working day is in the past. Clear it or choose a later one.' } });
      }
    });
  });

  // Many who are added at once would wait for each other, and be saved again and again.
  it('enters the account of somebody new without reading the accounts there are', async () => {
    const { svc, prisma, user } = setup();
    user.permissions = ['employee:write', 'employee:private'];
    await svc.create(user, { name: 'Vikram', upiId: 'vikram@bank' });
    expect(prisma.hrBankAccount.findMany).not.toHaveBeenCalled();
    expect(prisma.hrBankAccount.createMany.mock.calls).toEqual([[{ data: [expect.objectContaining({ companyId: 'co-1', employeeId: 'e2', way: 'UPI', upiId: 'vikram@bank', applied: true, enteredById: 'u1' })] }]]);
  });

  it('refuses a department outside the company', async () => {
    const { svc, user } = setup();
    await expect(svc.create(user, { name: 'Vikram', departmentId: 'd-other' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('refuses a linked login that is not a member of the company', async () => {
    const { svc, prisma, user } = setup();
    prisma.companyMembership.findFirst.mockResolvedValue(null);
    await expect(svc.create(user, { name: 'Vikram', userId: 'u-9' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('takes a name that is already used, and says who has it', async () => {
    const { svc, prisma, user } = setup();
    const other = { id: 'e7', name: 'vikram', employeeCode: 'EMP-00007', isActive: false };
    prisma.employee.findMany.mockResolvedValue([other]);
    await expect(svc.create(user, { name: 'Vikram' })).resolves.toMatchObject({ name: 'Vikram', sameNameAs: [other] });
    await expect(svc.update(user, 'e1', { name: 'Vikram' })).resolves.toMatchObject({ sameNameAs: [other] });
    expect(prisma.employee.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({ where: { companyId: 'co-1', id: { not: 'e1' }, name: { equals: 'Asha Rao', mode: 'insensitive' } }, take: 5 }),
    );
  });

  it('refuses an employee number that someone else has, on create and on update', async () => {
    const { svc, prisma, user } = setup();
    prisma.employee.findFirst.mockImplementation(({ where }: { where: { employeeCode?: string } }) =>
      where.employeeCode === 'EMP-00007' ? { id: 'e7', name: 'Vikram', employeeCode: 'EMP-00007', isActive: true } : null,
    );
    await expect(svc.create(user, { name: 'New', employeeCode: 'EMP-00007' })).rejects.toThrow(/already exists/);
    await expect(svc.update(user, 'e1', { employeeCode: 'EMP-00007' })).rejects.toThrow(/already exists/);
    expect(prisma.employee.update).not.toHaveBeenCalled();
  });

  it('saves a changed employee number, and leaves the own record out of the check', async () => {
    const { svc, prisma, user } = setup();
    await svc.update(user, 'e1', { employeeCode: ' A-9 ' });
    expect(prisma.employee.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { companyId: 'co-1', employeeCode: 'A-9', id: { not: 'e1' } } }),
    );
    expect(prisma.employee.update.mock.calls[0][0].data).toMatchObject({ employeeCode: 'A-9' });
    await expect(svc.update(user, 'e1', { employeeCode: ' ' })).rejects.toThrow(/cannot be empty/);
  });

  it('keeps the manager and the login when they are not sent, and clears them on null', async () => {
    const { svc, user, saved } = setup();
    await svc.update(user, 'e1', { designation: 'Lead' });
    expect(saved()[0]).toMatchObject({ reportsToId: undefined, userId: undefined });
    await svc.update(user, 'e1', { reportsToId: null, userId: null });
    expect(saved()[1]).toMatchObject({ reportsToId: null, userId: null });
  });

  it('names the holder when another request takes the login first', async () => {
    const { svc, prisma, user } = setup();
    prisma.employee.findFirst.mockResolvedValueOnce(null).mockResolvedValue({ id: 'e7', name: 'Vikram' });
    prisma.employee.update.mockRejectedValueOnce(new Prisma.PrismaClientKnownRequestError('taken', { code: 'P2002', clientVersion: 'x' }));
    await expect(svc.update(user, 'e1', { userId: 'u-9' })).rejects.toThrow('already linked to Vikram');
  });

  it('forgets the phones of a login that is taken off the employee, and of no other; only the approved one goes for good', async () => {
    const { svc, prisma, user } = setup();
    const linkedTo = async (before: string | null, after: string | null) => {
      const staffPhone = { deleteMany: jest.fn(), updateMany: jest.fn() };
      Object.assign(prisma, { staffPhone });
      const record = await prisma.employee.findUnique({ where: { id: 'e1' } });
      prisma.employee.findUniqueOrThrow.mockResolvedValue({ ...record, userId: before });
      prisma.employee.update.mockResolvedValue({ ...record, userId: after } as never);
      await svc.update(user, 'e1', { designation: 'Cashier' });
      return [staffPhone.deleteMany, staffPhone.updateMany].flatMap(({ mock }) => mock.calls);
    };
    const theirs = { companyId: 'co-1', employeeId: 'e1', userId: 'u-8' };
    const forgotten = [
      [{ where: { ...theirs, state: 'APPROVED' } }],
      [{ where: { ...theirs, forgottenAt: null }, data: { state: 'REMOVED', forgottenAt: expect.any(Date) } }],
    ];
    expect(await linkedTo('u-8', null)).toEqual(forgotten);
    expect(await linkedTo('u-8', 'u-9')).toEqual(forgotten);
    expect(await linkedTo('u-8', 'u-8')).toEqual([]);
    expect(await linkedTo(null, 'u-9')).toEqual([]);
  });

  it('hides another company\'s employee', async () => {
    const { svc, user } = setup();
    await expect(svc.get(user, 'e-other-company')).rejects.toThrow('Employee not found');
  });

  it('records a status change in the audit log', async () => {
    const { svc, audit, user } = setup();
    await svc.update(user, 'e1', { status: 'EXITED' });
    expect(audit.logTenant).toHaveBeenCalledWith(
      user,
      expect.objectContaining({ entityType: 'EMPLOYEE_STATUS', newValues: { status: 'EXITED', name: 'Asha Rao' } }),
    );
  });

  describe('with an HR role in the company', () => {
    const refusal = (code: string) => expect.objectContaining({ status: 403, response: expect.objectContaining({ code }) });
    const ALL = ['employee:read', 'employee:write', 'employee:private', 'payroll:read', 'payroll:manage'];
    const withHr = (peopleIsOn = false) => {
      const made = setup({ hrIsOn: true, peopleIsOn });
      Object.assign(made.prisma, { staffPhone: { deleteMany: jest.fn(), updateMany: jest.fn() } });
      const hr = { ...made.user, id: 'hr-1', role: RoleName.SALES, isHr: true, permissions: ALL } as RequestUser;
      /** What the record held, and what the save makes of it. */
      const record = (before: object, after: object) => {
        const base = { id: 'e1', companyId: 'co-1', name: 'Asha Rao', employeeCode: 'EMP-00001', status: 'ACTIVE', isActive: true, ...JOB, bankAccountNumber: null, idProofNumber: null, secrets: [] };
        made.prisma.employee.findUnique.mockResolvedValue({ ...base, ...before } as never);
        made.prisma.employee.update.mockResolvedValue({ ...base, ...before, ...after } as never);
      };
      return { ...made, hr, record };
    };

    it('only the Owner and HR change people, also when another role has the right', async () => {
      const { svc, user, hr, record } = withHr();
      record({}, { designation: 'Cashier' });
      for (const role of [RoleName.ADMIN, RoleName.SALES]) {
        const other = { ...hr, role, isHr: undefined };
        await expect(svc.create(other, { name: 'Vikram' })).rejects.toEqual(refusal('PEOPLE_READ_ONLY'));
        await expect(svc.update(other, 'e1', { designation: 'Cashier' })).rejects.toEqual(refusal('PEOPLE_READ_ONLY'));
      }
      await expect(svc.update(hr, 'e1', { designation: 'Cashier' })).resolves.toBeTruthy();
      await expect(svc.update(user, 'e1', { designation: 'Cashier' })).resolves.toBeTruthy();
    });

    it.each([
      ['pay', { basicSalary: null }, { basicSalary: '90000' }],
      ['bank', { upiId: null }, { upiId: 'hr@upi' }],
      ['joining day', {}, { joiningDate: new Date('2027-01-01') }],
      ['last day', {}, { exitDate: new Date('2027-02-01') }],
      ['status', {}, { status: 'EXITED' }],
      ['active', {}, { isActive: false }],
      ['login', {}, { userId: null }],
    ])('HR cannot change their own %s, and nothing is kept in the history', async (_what, before, after) => {
      const { svc, prisma, hr, user, record } = withHr();
      record({ userId: 'hr-1', ...before }, after);
      await expect(svc.update(hr, 'e1', {})).rejects.toEqual(refusal('OWN_RECORD'));
      // The job is not refused without hr-people, so it is not named.
      await expect(svc.update(hr, 'e1', {})).rejects.toThrow('can change your pay, bank details');
      expect(prisma.hrHistory.create).not.toHaveBeenCalled();
      await expect(svc.update({ ...user, id: 'hr-1' }, 'e1', {})).resolves.toBeTruthy();
    });

    it.each([
      ['shop', { shopId: 's2' }], ['department', { departmentId: 'd2' }], ['designation', { designation: 'Manager' }], ['manager', { reportsToId: 'e9' }], ['employment type', { employmentType: 'PART_TIME' }],
    ])('HR cannot change their own %s once hr-people is on', async (_what, after) => {
      const { svc, prisma, hr, user, record } = withHr(true);
      record({ userId: 'hr-1' }, after);
      await expect(svc.update(hr, 'e1', {})).rejects.toEqual(refusal('OWN_RECORD'));
      await expect(svc.update(hr, 'e1', {})).rejects.toThrow('can change your job, pay, bank details');
      expect(prisma.hrHistory.create).not.toHaveBeenCalled();
      await expect(svc.update({ ...user, id: 'hr-1' }, 'e1', {})).resolves.toBeTruthy();
      record({ userId: 'u-2' }, after);
      await expect(svc.update(hr, 'e1', {})).resolves.toBeTruthy();
      const before = withHr();
      before.record({ userId: 'hr-1' }, after);
      await expect(before.svc.update(before.hr, 'e1', {})).resolves.toBeTruthy();
    });

    it('HR can change what does not touch pay on their own record, and everything on another one', async () => {
      const { svc, hr, record } = withHr();
      record({ userId: 'hr-1' }, { address: '12 Lake Road' });
      await expect(svc.update(hr, 'e1', {})).resolves.toBeTruthy();
      record({ userId: 'u-2' }, { basicSalary: '90000' });
      await expect(svc.update(hr, 'e1', {})).resolves.toBeTruthy();
    });

    it('HR cannot make a record their own, neither an existing one nor a new one', async () => {
      const { svc, hr, record } = withHr();
      record({}, { userId: 'hr-1' });
      await expect(svc.update(hr, 'e1', {})).rejects.toEqual(refusal('OWN_RECORD'));
      await expect(svc.create(hr, { name: 'Me', userId: 'hr-1' })).rejects.toEqual(refusal('OWN_RECORD'));
    });
  });

  it('refuses a manager from another company', async () => {
    const { svc, prisma, user } = setup();
    prisma.employee.findFirst.mockImplementation(({ where }: { where: object }) =>
      JSON.stringify(where).includes('companyId') ? null : null,
    );
    await expect(svc.create(user, { name: 'Vikram', reportsToId: 'm-9' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });
});
