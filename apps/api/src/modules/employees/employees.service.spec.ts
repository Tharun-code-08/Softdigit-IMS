import { BadRequestException } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { EmployeesService } from './employees.service';

// HR (employees): the staff master. Company scoped; a linked login must be a member of
// the same company and may be linked to only one employee.

function setup() {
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
            }
          : null,
      ),
      create: jest.fn(async ({ data }: { data: { employeeCode: string; name: string } }) => ({
        id: 'e2',
        companyId: 'co-1',
        ...data,
      })),
      update: jest.fn(async ({ data }: { data: { status?: string } }) => ({
        id: 'e1',
        companyId: 'co-1',
        name: 'Asha Rao',
        employeeCode: 'EMP-00001',
        status: data.status ?? 'ACTIVE',
      })),
    },
    department: { findFirst: jest.fn().mockResolvedValue({ id: 'd1', isActive: true }) },
    companyMembership: { findFirst: jest.fn().mockResolvedValue({ id: 'm1' }) },
  };
  // runSerializableTxWithRetry runs `work` inside $transaction; hand it the same mock object.
  (prisma as Record<string, unknown>).$transaction = jest.fn(async (work: (tx: unknown) => Promise<unknown>) => work(prisma));
  const audit = { logTenant: jest.fn() };
  const numbers = { nextConfiguredNumber: jest.fn().mockResolvedValue('EMP-00002') };
  const svc = new EmployeesService(prisma as never, numbers as never, audit as never);
  // Owner of co-1: org-wide, so the shop is only for auto-numbering.
  const user = { id: 'u1', companyId: 'co-1', shopId: 's1', role: RoleName.OWNER, permissions: ['employee:write'] } as RequestUser;
  return { svc, prisma, audit, numbers, user };
}

describe('employees service', () => {
  it('creates an employee with an auto number', async () => {
    const { svc, numbers, user } = setup();
    const created = await svc.create(user, { name: 'Vikram' });
    expect(created.employeeCode).toBe('EMP-00002');
    expect(numbers.nextConfiguredNumber).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ docType: 'EMP' }),
    );
  });

  it('refuses a department outside the company', async () => {
    const { svc, prisma, user } = setup();
    prisma.department.findFirst.mockResolvedValue(null);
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

  it('refuses a duplicate name in the company', async () => {
    const { svc, prisma, user } = setup();
    prisma.employee.findFirst.mockImplementation(({ where }: { where: object }) =>
      JSON.stringify(where).includes('name') ? { id: 'e2', name: 'Vikram', employeeCode: 'EMP-00007', isActive: true } : null,
    );
    await expect(svc.create(user, { name: 'Vikram' })).rejects.toThrow(/already exists/);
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

  it('an update leaves the manager and the login alone unless they are sent', async () => {
    const { svc, prisma, user } = setup();
    await svc.update(user, 'e1', { designation: 'Lead' });
    expect(prisma.employee.update.mock.calls[0][0].data).toMatchObject({ reportsToId: undefined, userId: undefined });
    await svc.update(user, 'e1', { reportsToId: null, userId: null });
    expect(prisma.employee.update.mock.calls[1][0].data).toMatchObject({ reportsToId: null, userId: null });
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
