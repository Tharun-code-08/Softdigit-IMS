import { BadRequestException, ConflictException } from '@nestjs/common';
import { AccountingPeriodStatus } from '@prisma/client';
import { FiscalYearService, monthlyPeriods } from './fiscal-year.service';

const iso = (d: Date) => d.toISOString().slice(0, 10);

describe('monthlyPeriods', () => {
  it('splits an April-March year into twelve calendar months', () => {
    const periods = monthlyPeriods(2026, 4);
    expect(periods).toHaveLength(12);
    expect(periods[0]).toMatchObject({ periodNumber: 1, name: 'Apr 2026' });
    expect(iso(periods[0].startDate)).toBe('2026-04-01');
    expect(iso(periods[0].endDate)).toBe('2026-04-30');
    expect(periods[9]).toMatchObject({ periodNumber: 10, name: 'Jan 2027' });
    expect(iso(periods[10].endDate)).toBe('2027-02-28');
    expect(iso(periods[11].endDate)).toBe('2027-03-31');
  });

  it('handles a January-December year and a leap February', () => {
    const periods = monthlyPeriods(2028, 1);
    expect(periods.map((p) => p.name)[11]).toBe('Dec 2028');
    expect(iso(periods[1].endDate)).toBe('2028-02-29');
  });

  it('periods are contiguous: each starts the day after the previous ends', () => {
    const periods = monthlyPeriods(2026, 7);
    for (let i = 1; i < periods.length; i += 1) {
      expect(periods[i].startDate.getTime() - periods[i - 1].endDate.getTime()).toBe(24 * 60 * 60 * 1000);
    }
  });
});

describe('FiscalYearService.setPeriodStatus', () => {
  function setup(period: Record<string, unknown> | null) {
    const tx = {
      $executeRaw: jest.fn().mockResolvedValue(1),
      accountingPeriod: {
        findFirst: jest.fn().mockResolvedValue(period),
        update: jest.fn().mockImplementation(async ({ data }: { data: object }) => ({ ...period, ...data })),
      },
    };
    const audit = { logTenant: jest.fn() };
    const service = new FiscalYearService({ $transaction: (fn: (t: unknown) => unknown) => fn(tx) } as never, audit as never);
    return { service, tx, audit };
  }
  const user = { id: 'u1' } as never;

  it('locks an open period and audits it', async () => {
    const { service, tx, audit } = setup({ id: 'p1', name: 'Apr 2026', status: AccountingPeriodStatus.OPEN });
    const result = await service.setPeriodStatus(user, 'co-1', 'p1', AccountingPeriodStatus.LOCKED);
    expect(result.status).toBe(AccountingPeriodStatus.LOCKED);
    expect(tx.$executeRaw).toHaveBeenCalled();
    expect(audit.logTenant).toHaveBeenCalledWith(user, expect.objectContaining({ entityType: 'ACCOUNTING_PERIOD', newValues: expect.objectContaining({ status: 'LOCKED' }) }), tx);
  });

  it('refuses to set CLOSED directly, and to change a closed period', async () => {
    await expect(setup(null).service.setPeriodStatus(user, 'co-1', 'p1', AccountingPeriodStatus.CLOSED)).rejects.toBeInstanceOf(BadRequestException);
    const { service, tx } = setup({ id: 'p1', status: AccountingPeriodStatus.CLOSED });
    await expect(service.setPeriodStatus(user, 'co-1', 'p1', AccountingPeriodStatus.OPEN)).rejects.toBeInstanceOf(ConflictException);
    expect(tx.accountingPeriod.update).not.toHaveBeenCalled();
  });
});
