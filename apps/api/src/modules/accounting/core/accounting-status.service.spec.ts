import { AccountingStatusService } from './accounting-status.service';

function prismaWith(settings: { accountingCurrency?: string; timeZone?: string } | null) {
  return {
    tenantRegionalSettings: {
      findUnique: jest.fn().mockImplementation(({ select }: { select: Record<string, boolean> }) => {
        if (!settings) return Promise.resolve(null);
        return Promise.resolve(
          select.accountingCurrency ? { accountingCurrency: settings.accountingCurrency } : { timeZone: settings.timeZone },
        );
      }),
    },
  };
}

describe('AccountingStatusService', () => {
  it("reports books not set up, the tenant's base currency and its current fiscal year", async () => {
    const service = new AccountingStatusService(prismaWith({ accountingCurrency: 'INR', timeZone: 'Asia/Kolkata' }) as never);
    const status = await service.status('co-1', new Date('2026-11-14T06:00:00Z'));
    expect(status).toEqual({
      books: 'NOT_SET_UP',
      baseCurrency: 'INR',
      timeZone: 'Asia/Kolkata',
      fiscalYearStartMonth: 4,
      currentFiscalYear: { label: '2026-27', start: '2026-04-01', end: '2027-03-31' },
    });
  });

  it("dates the fiscal year in the tenant's time zone (02:00 IST on 1 April is the new year)", async () => {
    const service = new AccountingStatusService(prismaWith({ accountingCurrency: 'INR', timeZone: 'Asia/Kolkata' }) as never);
    const status = await service.status('co-1', new Date('2027-03-31T20:30:00Z'));
    expect(status.currentFiscalYear.label).toBe('2027-28');
  });

  it('falls back to INR and Asia/Kolkata with no regional settings', async () => {
    const service = new AccountingStatusService(prismaWith(null) as never);
    const status = await service.status('co-1', new Date('2026-11-14T06:00:00Z'));
    expect(status.baseCurrency).toBe('INR');
    expect(status.timeZone).toBe('Asia/Kolkata');
  });
});
