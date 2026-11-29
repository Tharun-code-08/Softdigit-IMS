import { AccountingPeriodStatus, AlertType } from '@prisma/client';
import { PeriodLockReminderProcessor, periodsToLock, reminderText } from './period-lock-reminder.jobs';

jest.mock('../../../common/auth/role-permissions', () => ({
  resolveRolePermissions: jest.fn(async (_db: unknown, _c: string, role: { name: string }) => (role.name === 'ACCOUNTANT' ? ['accounting:close'] : ['shop:read'])),
}));

// B1.4: a monthly reminder to lock last month's accounting periods.

const p = (id: string, name: string, end: string, status: AccountingPeriodStatus = AccountingPeriodStatus.OPEN) => ({ id, name, endDate: new Date(`${end}T00:00:00Z`), status });
const today = new Date('2026-12-05T09:00:00Z');

describe('periodsToLock', () => {
  it('picks open periods that ended before this month, oldest first', () => {
    const periods = [p('dec', 'Dec 2026', '2026-12-31'), p('nov', 'Nov 2026', '2026-11-30'), p('oct', 'Oct 2026', '2026-10-31', AccountingPeriodStatus.LOCKED), p('sep', 'Sep 2026', '2026-09-30')];
    expect(periodsToLock(periods, today).map((x) => x.id)).toEqual(['sep', 'nov']);
  });

  it('words one period and many', () => {
    expect(reminderText([p('nov', 'Nov 2026', '2026-11-30')])).toMatchObject({ title: 'Lock Nov 2026', message: expect.stringContaining('Lock through Nov 2026') });
    const many = reminderText(['Jul', 'Aug', 'Sep', 'Oct', 'Nov'].map((m, i) => p(m, `${m} 2026`, `2026-0${i + 7 > 9 ? '' : ''}${String(i + 7).padStart(2, '0')}-28`)));
    expect(many.title).toBe('Lock 5 past accounting periods');
    expect(many.message).toContain('and 2 more');
  });
});

describe('PeriodLockReminderProcessor.remind', () => {
  function setup(already: { userId: string }[] = []) {
    const prisma = {
      accountingPeriod: { findMany: jest.fn().mockResolvedValue([p('nov', 'Nov 2026', '2026-11-30')]) },
      user: { findMany: jest.fn().mockResolvedValue([{ id: 'acc', role: { name: 'ACCOUNTANT' } }, { id: 'staff', role: { name: 'WAREHOUSE_STAFF' } }]) },
      notification: { findMany: jest.fn().mockResolvedValue(already), createManyAndReturn: jest.fn().mockResolvedValue([]) },
    };
    return { job: new PeriodLockReminderProcessor(prisma as never), prisma };
  }

  it('notifies only people who can close the books, linking to fiscal years', async () => {
    const { job, prisma } = setup();
    await expect(job.remind('co-1', today)).resolves.toBe(1);
    const rows = prisma.notification.createManyAndReturn.mock.calls[0][0].data;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ userId: 'acc', companyId: 'co-1', type: AlertType.PERIOD_LOCK_REMINDER, referenceId: 'nov', deepLink: '/accounting/fiscal-years' });
  });

  it('does not remind the same person twice for the same period', async () => {
    const { job, prisma } = setup([{ userId: 'acc' }]);
    await expect(job.remind('co-1', today)).resolves.toBe(0);
    expect(prisma.notification.createManyAndReturn).not.toHaveBeenCalled();
  });
});
