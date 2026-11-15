import { shopToday } from './tenant-today';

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
