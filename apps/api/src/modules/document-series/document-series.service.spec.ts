import { DocumentSeriesRestart } from '@prisma/client';
import { DocumentSeriesService } from './document-series.service';

describe('DocumentSeriesService', () => {
  const service = new DocumentSeriesService({} as never);

  it('builds flat preview for purchase orders', () => {
    const preview = service.buildPreview(
      {
        docType: 'PO',
        moduleLabel: 'Purchase Order',
        prefix: 'PO',
        startingNumber: 2,
        padWidth: 5,
        restartPeriod: DocumentSeriesRestart.NONE,
        shopScoped: false,
        enabled: true,
        useCategoryPrefix: false,
        isOverride: false,
      },
      'HQ001',
      new Date('2026-05-15T00:00:00.000Z'),
    );
    expect(preview).toBe('PO-00002');
  });

  it('builds flat preview when restart is none', () => {
    const preview = service.buildPreview(
      {
        docType: 'PRD',
        moduleLabel: 'Products',
        prefix: 'PRD',
        startingNumber: 1,
        padWidth: 5,
        restartPeriod: DocumentSeriesRestart.NONE,
        shopScoped: false,
        enabled: true,
        useCategoryPrefix: true,
        isOverride: false,
      },
      'HQ001',
      new Date('2026-05-15T00:00:00.000Z'),
    );
    expect(preview).toBe('PRD-00001');
  });

  it('uses yearly and flat buckets', () => {
    const date = new Date('2026-05-15T00:00:00.000Z');
    expect(service.sequenceBucket(date, DocumentSeriesRestart.MONTHLY)).toBe('202605');
    expect(service.sequenceBucket(date, DocumentSeriesRestart.YEARLY)).toBe('2026');
    expect(service.sequenceBucket(date, DocumentSeriesRestart.NONE)).toBe('000000');
  });

  it("buckets by the tenant's calendar, not the UTC date", () => {
    // 02:00 IST on 1 April 2027 is still 31 March in UTC.
    const earlyIstApril = new Date('2027-03-31T20:30:00.000Z');
    expect(service.sequenceBucket(earlyIstApril, DocumentSeriesRestart.MONTHLY, { timeZone: 'Asia/Kolkata' })).toBe('202704');
    expect(service.sequenceBucket(earlyIstApril, DocumentSeriesRestart.MONTHLY, { timeZone: 'UTC' })).toBe('202703');
    // With no calendar given, the default zone (IST) applies.
    expect(service.sequenceBucket(earlyIstApril, DocumentSeriesRestart.MONTHLY)).toBe('202704');
  });

  it('restarts a fiscal-year series with the financial year', () => {
    expect(service.sequenceBucket(new Date('2027-03-31T12:00:00Z'), DocumentSeriesRestart.FISCAL_YEAR)).toBe('2026-27');
    expect(service.sequenceBucket(new Date('2027-03-31T20:30:00Z'), DocumentSeriesRestart.FISCAL_YEAR)).toBe('2027-28');
    expect(
      service.sequenceBucket(new Date('2027-03-31T12:00:00Z'), DocumentSeriesRestart.FISCAL_YEAR, { fiscalYearStartMonth: 1 }),
    ).toBe('2027');
  });

  it('previews a fiscal-year number', () => {
    const preview = service.buildPreview(
      {
        docType: 'JV',
        moduleLabel: 'Journal entry',
        prefix: 'JV',
        startingNumber: 1,
        padWidth: 5,
        restartPeriod: DocumentSeriesRestart.FISCAL_YEAR,
        shopScoped: false,
        enabled: true,
        useCategoryPrefix: false,
        isOverride: false,
      },
      'HQ001',
      new Date('2026-11-14T06:00:00Z'),
    );
    expect(preview).toBe('JV-2026-27-00001');
  });

  it("reads the tenant's time zone, falling back to the default for an unknown zone", async () => {
    const db = { tenantRegionalSettings: { findUnique: jest.fn().mockResolvedValue({ timeZone: 'America/New_York' }) } };
    expect(await service.seriesCalendar(db as never, 'co-1')).toEqual({ timeZone: 'America/New_York' });
    db.tenantRegionalSettings.findUnique.mockResolvedValue({ timeZone: 'Mars/Olympus' });
    expect(await service.seriesCalendar(db as never, 'co-1')).toEqual({ timeZone: 'Asia/Kolkata' });
    db.tenantRegionalSettings.findUnique.mockResolvedValue(null);
    expect(await service.seriesCalendar(db as never, 'co-1')).toEqual({ timeZone: 'Asia/Kolkata' });
  });

  it('merges shop override over company default', async () => {
    const prisma = {
      documentSeriesConfig: {
        findFirst: jest.fn().mockImplementation(({ where }) => {
          if (where.shopId === null) {
            return Promise.resolve({
              prefix: 'PO',
              startingNumber: 1,
              padWidth: 5,
              restartPeriod: DocumentSeriesRestart.NONE,
              shopScoped: false,
              enabled: true,
              useCategoryPrefix: false,
            });
          }
          if (where.shopId === 'shop-1') {
            return Promise.resolve({
              prefix: 'PUR',
              startingNumber: 10,
              padWidth: 5,
              restartPeriod: DocumentSeriesRestart.NONE,
              shopScoped: false,
              enabled: true,
              useCategoryPrefix: false,
            });
          }
          return Promise.resolve(null);
        }),
        create: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
        createMany: jest.fn(),
      },
    };
    const scoped = new DocumentSeriesService(prisma as never);
    const resolved = await scoped.resolveEffectiveConfigInTx(
      prisma as never,
      'company-1',
      'shop-1',
      'PO',
    );
    expect(resolved.prefix).toBe('PUR');
    expect(resolved.startingNumber).toBe(10);
    expect(resolved.isOverride).toBe(true);
  });
});
