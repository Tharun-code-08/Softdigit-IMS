import { AccountingStatusService } from './accounting-status.service';

function prismaWith(opts: {
  settings?: Record<string, unknown> | null;
  regional?: { accountingCurrency?: string; timeZone?: string } | null;
  counts?: { accounts: number; fiscalYears: number; costCenters: number };
}) {
  const regional = opts.regional ?? null;
  const counts = opts.counts ?? { accounts: 0, fiscalYears: 0, costCenters: 0 };
  return {
    accountingSettings: { findUnique: jest.fn().mockResolvedValue(opts.settings ?? null) },
    tenantRegionalSettings: {
      findUnique: jest.fn().mockImplementation(({ select }: { select: Record<string, boolean> }) => {
        if (!regional) return Promise.resolve(null);
        return Promise.resolve(select.accountingCurrency ? { accountingCurrency: regional.accountingCurrency } : { timeZone: regional.timeZone });
      }),
    },
    glAccount: { count: jest.fn().mockResolvedValue(counts.accounts) },
    fiscalYear: { count: jest.fn().mockResolvedValue(counts.fiscalYears) },
    costCenter: { count: jest.fn().mockResolvedValue(counts.costCenters) },
  };
}

describe('AccountingStatusService', () => {
  it("before set-up: books not set up, the tenant's base currency and current fiscal year", async () => {
    const service = new AccountingStatusService(prismaWith({ regional: { accountingCurrency: 'INR', timeZone: 'Asia/Kolkata' } }) as never);
    const status = await service.status('co-1', new Date('2026-11-14T06:00:00Z'));
    expect(status).toEqual({
      books: 'NOT_SET_UP',
      baseCurrency: 'INR',
      timeZone: 'Asia/Kolkata',
      fiscalYearStartMonth: 4,
      currentFiscalYear: { label: '2026-27', start: '2026-04-01', end: '2027-03-31' },
      chartTemplate: null,
      journalApprovalThreshold: null,
      paymentApprovalThreshold: null,
      defaultCustomerTermsId: null,
      defaultSupplierTermsId: null,
      overBillingPercent: '0.00',
      agingBuckets: [30, 60, 90, 120],
      lateFee: { fixed: '0.00', annualPercent: '0.00', graceDays: 0, gstRate: '18.00' },
      booksStartDate: null,
      pan: null,
      tan: null,
      counts: { accounts: 0, fiscalYears: 0, costCenters: 0 },
    });
  });

  it("after set-up: the books' own status, currency, fiscal-year start and counts", async () => {
    const service = new AccountingStatusService(
      prismaWith({
        settings: { status: 'SETTING_UP', baseCurrency: 'INR', fiscalYearStartMonth: 1, chartTemplate: 'INDIA_STANDARD' },
        regional: { accountingCurrency: 'USD', timeZone: 'Asia/Kolkata' },
        counts: { accounts: 98, fiscalYears: 1, costCenters: 3 },
      }) as never,
    );
    const status = await service.status('co-1', new Date('2026-11-14T06:00:00Z'));
    expect(status).toMatchObject({
      books: 'SETTING_UP',
      baseCurrency: 'INR',
      fiscalYearStartMonth: 1,
      currentFiscalYear: { label: '2026' },
      chartTemplate: 'INDIA_STANDARD',
      counts: { accounts: 98, fiscalYears: 1, costCenters: 3 },
    });
  });

  it("dates the fiscal year in the tenant's time zone (02:00 IST on 1 April is the new year)", async () => {
    const service = new AccountingStatusService(prismaWith({ regional: { accountingCurrency: 'INR', timeZone: 'Asia/Kolkata' } }) as never);
    expect((await service.status('co-1', new Date('2027-03-31T20:30:00Z'))).currentFiscalYear.label).toBe('2027-28');
  });
});
