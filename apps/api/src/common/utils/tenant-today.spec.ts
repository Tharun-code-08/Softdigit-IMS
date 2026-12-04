import { companyToday, shopToday } from './tenant-today';

/** A shop lookup that finds the shop's company with `timeZone` (null: no regional settings; undefined: no company). */
const db = (timeZone: string | null | undefined, shopFound = true) => ({
  shop: {
    findUnique: jest.fn().mockResolvedValue(
      shopFound ? { company: timeZone === undefined ? null : { regionalSettings: timeZone === null ? null : { timeZone } } } : null,
    ),
  },
});

describe('shopToday', () => {
  // 00:40 IST on 15 November, still 14 November in UTC.
  const afterMidnightInIndia = new Date('2026-11-14T19:10:00Z');

  it("dates by the shop's company calendar, not the UTC date", async () => {
    await expect(shopToday(db('Asia/Kolkata') as never, 'shop-1', afterMidnightInIndia)).resolves.toEqual(new Date('2026-11-15T00:00:00Z'));
  });

  it('follows whatever time zone the company keeps', async () => {
    await expect(shopToday(db('America/New_York') as never, 'shop-1', afterMidnightInIndia)).resolves.toEqual(new Date('2026-11-14T00:00:00Z'));
  });

  it("falls back to India's calendar without regional settings, with an unknown zone, or without a company", async () => {
    for (const setup of [db(null), db('Mars/Olympus_Mons'), db(undefined), db('Asia/Tokyo', false)]) {
      await expect(shopToday(setup as never, 'shop-1', afterMidnightInIndia)).resolves.toEqual(new Date('2026-11-15T00:00:00Z'));
    }
  });
});

describe('companyToday', () => {
  // 01:30 IST on 4 December, still 3 December in UTC: the window where report defaults used to miss the day.
  const lateUtcEvening = new Date('2026-12-03T20:00:00Z');
  const settings = (timeZone: string | null) => ({ tenantRegionalSettings: { findUnique: jest.fn().mockResolvedValue(timeZone === null ? null : { timeZone }) } });

  it("dates by the company's time zone, not the UTC date", async () => {
    const db = settings('Asia/Kolkata');
    await expect(companyToday(db as never, 'c-1', lateUtcEvening)).resolves.toEqual(new Date('2026-12-04T00:00:00Z'));
    expect(db.tenantRegionalSettings.findUnique).toHaveBeenCalledWith({ where: { companyId: 'c-1' }, select: { timeZone: true } });
  });

  it('follows whatever time zone the company keeps', async () => {
    await expect(companyToday(settings('America/New_York') as never, 'c-1', lateUtcEvening)).resolves.toEqual(new Date('2026-12-03T00:00:00Z'));
  });

  it("falls back to India's calendar without settings, with an unknown zone, or without a company", async () => {
    for (const [db, companyId] of [[settings(null), 'c-1'], [settings('Mars/Olympus_Mons'), 'c-1'], [settings('America/New_York'), null]] as const) {
      await expect(companyToday(db as never, companyId, lateUtcEvening)).resolves.toEqual(new Date('2026-12-04T00:00:00Z'));
    }
  });
});
