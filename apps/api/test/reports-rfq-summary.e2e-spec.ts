import type { INestApplication } from '@nestjs/common';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { todayDateString, unwrap } from './helpers/e2e-http';
import { asSystem, seedEmptyCompany, seedOtherCompany, seedReportCompany, type ReportCompany } from './helpers/report-fixture';

type RfqSummary = { createdCount: number; postedCount: number; awardedCount: number; conversionPct: number; avgCycleDays: number };

const DAY = 86_400_000;
const daysAgo = (n: number) => new Date(new Date(`${todayDateString()}T00:00:00.000Z`).getTime() - n * DAY);
const isoDaysAgo = (n: number) => daysAgo(n).toISOString().slice(0, 10);

/** RFQ summary: requests for quotation raised and sent in a period, how many became purchase orders, and how fast. */
describe('Report: RFQ summary (e2e)', () => {
  let app: INestApplication;
  let main: ReportCompany;
  let other: ReportCompany;
  jest.setTimeout(240_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    const prisma = app.get(PrismaService);
    main = await seedReportCompany(app);
    other = await seedOtherCompany(app);
    await asSystem(async () => {
      const rfq = (rfqNumber: string, shopId: string, age: number, status: 'DRAFT' | 'POSTED') =>
        prisma.rfqHeader.create({ data: { rfqNumber, rfqDate: daysAgo(age), shopId, status, title: rfqNumber } });
      // Sent 6 days ago and ordered 4 days later (and again today): awarded once, a 4-day cycle.
      const awarded = await rfq('RFQ-RPT-1', main.shopId, 6, 'POSTED');
      await prisma.purchaseOrderHeader.createMany({
        data: [
          { poNumber: 'PO-RFQ-1', poDate: daysAgo(2), shopId: main.shopId, supplier: 'Report Supplier', totalValue: 10, status: 'CONFIRMED', rfqId: awarded.id },
          { poNumber: 'PO-RFQ-2', poDate: daysAgo(0), shopId: main.shopId, supplier: 'Report Supplier', totalValue: 10, status: 'CONFIRMED', rfqId: awarded.id },
        ],
      });
      await rfq('RFQ-RPT-2', main.shopId, 2, 'POSTED'); // sent, no order yet
      await rfq('RFQ-RPT-3', main.shopId, 0, 'DRAFT'); // not sent
      await rfq('RFQ-RPT-OLD', main.shopId, 60, 'POSTED'); // before the default 30 days
      await rfq('RFQ-OTHER-1', other.shopId, 0, 'POSTED');
    });
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  const summary = async (company: ReportCompany, query = '') =>
    unwrap<RfqSummary>((await company.api.get(`/api/v1/reports/rfq-summary${query}`).expect(200)).body);

  it('counts RFQs raised, sent and awarded in the last 30 days, and the days to an order', async () => {
    if (!E2E_DB_ENABLED) return;
    expect(await summary(main)).toEqual({ createdCount: 3, postedCount: 2, awardedCount: 1, conversionPct: 50, avgCycleDays: 4 });
  });

  it('counts only the dates asked for', async () => {
    if (!E2E_DB_ENABLED) return;
    // The last 3 days: RFQ-RPT-2 (sent) and RFQ-RPT-3 (draft); both orders of RFQ-RPT-1 fall in it, the RFQ itself does not.
    expect(await summary(main, `?date_from=${isoDaysAgo(3)}&date_to=${todayDateString()}`)).toEqual({ createdCount: 2, postedCount: 1, awardedCount: 1, conversionPct: 100, avgCycleDays: 0 });
    expect(await summary(main, `?date_from=${isoDaysAgo(90)}&date_to=${todayDateString()}`)).toMatchObject({ createdCount: 4, postedCount: 3, awardedCount: 1 });
    expect(await summary(main, '?date_from=2020-01-01&date_to=2020-01-31')).toEqual({ createdCount: 0, postedCount: 0, awardedCount: 0, conversionPct: 0, avgCycleDays: 0 });
  });

  it('answers a company with no RFQs with zeros', async () => {
    if (!E2E_DB_ENABLED) return;
    expect(await summary(await seedEmptyCompany(app))).toEqual({ createdCount: 0, postedCount: 0, awardedCount: 0, conversionPct: 0, avgCycleDays: 0 });
  });

  it("never counts another company's RFQs", async () => {
    if (!E2E_DB_ENABLED) return;
    expect(await summary(other)).toEqual({ createdCount: 1, postedCount: 1, awardedCount: 0, conversionPct: 0, avgCycleDays: 0 });
    expect((await summary(main)).createdCount).toBe(3);
    await main.api.get(`/api/v1/reports/rfq-summary?shop_id=${other.shopId}`).expect(403);
  });
});
