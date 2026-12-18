import { ForbiddenException, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { ReportsService } from '@/modules/reports/reports.service';
import { NotificationProcessor } from './notification.processor';

const user = { id: 'u1', companyId: 'c1', shopId: 'shop-1', tenantShopIds: ['shop-1'], permissions: ['report:view'] } as never;

const activeLink = {
  id: 'link-1',
  userId: 'u1',
  companyId: 'c1',
  channel: 'WHATSAPP',
  phoneNumber: '919999000111',
  status: 'ACTIVE',
};

// The fixtures are typed with what the reports really return, so a report that changes shape breaks the type check
// of this file. This spec used to mock the shape the processor had guessed, which is how it passed while the overdue
// reminder sent nothing and the daily summary showed revenue 0 and overdue 0.
type Overview = Awaited<ReturnType<ReportsService['analyticsOverview']>>;
type Aging = Awaited<ReturnType<ReportsService['customerAging']>>;
type LowStockRows = Extract<Awaited<ReturnType<ReportsService['lowStock']>>, unknown[]>;

const overview: Overview = {
  range: { from: '2026-11-14T00:00:00.000Z', to: '2026-11-14T00:00:00.000Z' },
  stockValue: 950,
  lowStockCount: 2,
  poValue: 800,
  poCount: 2,
  salesValue: 5000,
  salesCount: 3,
  grCount: 1,
  salesOrderCount: 4,
};

const aging: Aging = {
  summary: { totalCustomers: 2, totalOutstanding: 4200, totalOverdue: 1500, overdueCustomers: 2, overdueInvoiceCount: 3, oldestOverdueDays: 12, avgCollectionDays: 40 },
  items: [],
  pagination: { page: 1, limit: 1, totalCount: 2 },
};

const noOverdue: Aging = { ...aging, summary: { ...aging.summary, totalCustomers: 0, totalOutstanding: 0, totalOverdue: 0, overdueCustomers: 0, overdueInvoiceCount: 0, oldestOverdueDays: 0 } };

const lowStockRows: LowStockRows = [
  { product_id: 'p1', product_code: 'ELEC0001', description: 'LED Bulb', category: 'Electrical', current_stock: new Prisma.Decimal(5), min_stock_level: new Prisma.Decimal(10) },
];

function buildHarness() {
  const prisma = {
    $executeRaw: jest.fn().mockResolvedValue(0),
    $transaction: jest.fn((async (arg: unknown) => (typeof arg === 'function' ? await (arg as (tx: unknown) => unknown)(prisma) : await Promise.all(arg as Promise<unknown>[]))) as never),
    userChannelLink: { findMany: jest.fn().mockResolvedValue([activeLink]) },
    conversation: {
      findFirst: jest.fn().mockResolvedValue({ id: 'conv-1' }),
      create: jest.fn(),
    },
    message: {
      // Nothing received lately: outside Meta's 24 hours, so the template goes.
      findFirst: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockResolvedValue({ id: 'msg-1' }),
      update: jest.fn().mockResolvedValue({}),
    },
    user: {
      findUnique: jest.fn().mockResolvedValue({ name: 'Tharun' }),
    },
    company: {
      findUnique: jest.fn().mockResolvedValue({ companyName: 'Test Co' }),
    },
  };
  const reports = {
    analyticsOverview: jest.fn().mockResolvedValue(overview),
    lowStock: jest.fn().mockResolvedValue(lowStockRows),
    customerAging: jest.fn().mockResolvedValue(aging),
  };
  const links = { buildRequestUser: jest.fn().mockResolvedValue(user) };
  const adapter = {
    isConfigured: jest.fn().mockReturnValue(true),
    sendText: jest.fn().mockResolvedValue({ providerMessageId: 'wamid-1' }),
    sendTemplate: jest.fn().mockResolvedValue({ providerMessageId: 'wamid-1' }),
  };
  const notifPrefs = {
    isDailySummaryEnabled: jest.fn().mockReturnValue(true),
    isLowStockEnabled: jest.fn().mockReturnValue(true),
    isOverduePaymentEnabled: jest.fn().mockReturnValue(true),
  };
  const processor = new NotificationProcessor(
    prisma as never,
    reports as never,
    links as never,
    adapter as never,
    notifPrefs as never,
  );
  return { prisma, reports, links, adapter, processor };
}

function makeJob(data: Record<string, unknown>) {
  return { data } as never;
}

const texts = (parameters: { text: string }[] | undefined) => parameters?.map((x) => x.text);

describe('NotificationProcessor', () => {
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it("sends yesterday's orders, revenue, low-stock count and overdue invoices as the daily summary", async () => {
    // 08:30 in India on the 15th: the summary is for the 14th.
    jest.useFakeTimers({ now: new Date('2026-11-15T03:00:00Z'), doNotFake: ['nextTick', 'setImmediate'] });
    const h = buildHarness();
    const { sent } = await h.processor.process(makeJob({ type: 'daily_summary', companyId: 'c1' }));

    expect(sent).toBe(1);
    expect(h.reports.analyticsOverview).toHaveBeenCalledWith(user, { date_from: '2026-11-14', date_to: '2026-11-14' });
    expect(h.reports.customerAging).toHaveBeenCalledWith(user, { show_overdue_only: true, limit: 1 });
    const call = h.adapter.sendTemplate.mock.calls[0][0];
    expect(call).toMatchObject({ to: '919999000111', name: 'daily_business_summary', languageCode: 'en' });
    expect(texts(call.components[0].parameters)).toEqual(['Test Co']);
    // date, orders (salesOrderCount), revenue (salesValue), low stock, overdue invoices (the aging card)
    expect(texts(call.components[1].parameters)).toEqual(['Sat, 14 Nov', '4', '5,000', '2', '3']);
  });

  it('shortens a long company name in the summary header, so Meta does not refuse it as too long (#132005)', async () => {
    const h = buildHarness();
    // 37 characters: with the header "{{1}}: your day in numbers 📊" this ran past Meta's 60 on production.
    const longName = 'Sri Lakshmi Ganapathy Traders Pvt Ltd';
    h.prisma.company.findUnique.mockResolvedValue({ companyName: longName });
    await h.processor.process(makeJob({ type: 'daily_summary', companyId: 'c1' }));

    const [header] = texts(h.adapter.sendTemplate.mock.calls[0][0].components[0].parameters) ?? [];
    expect(Array.from(header).length).toBeLessThanOrEqual(32);
    expect(header).toBe('Sri Lakshmi Ganapathy Traders P…');
    expect(longName.startsWith(header.slice(0, -1))).toBe(true);
  });

  it('keeps a long person name whole in the reminder body but shortens it in the header', async () => {
    const h = buildHarness();
    const longName = 'Venkatasubramanian Ramakrishnan Iyer';
    h.prisma.user.findUnique.mockResolvedValue({ name: longName });
    await h.processor.process(makeJob({ type: 'overdue_payment', companyId: 'c1' }));

    const call = h.adapter.sendTemplate.mock.calls[0][0];
    expect(Array.from(texts(call.components[0].parameters)![0]).length).toBeLessThanOrEqual(32);
    expect(texts(call.components[1].parameters)![0]).toBe(longName);
  });

  it('sends low-stock alert as a template with item list', async () => {
    const h = buildHarness();
    const { sent } = await h.processor.process(makeJob({ type: 'low_stock_alert', companyId: 'c1' }));
    expect(sent).toBe(1);
    const call = h.adapter.sendTemplate.mock.calls[0][0];
    expect(call.name).toBe('low_stock_alert');
    expect(texts(call.components[0].parameters)).toEqual(['Tharun', 'Test Co', '• LED Bulb: 5 (min 10)']);
  });

  it('sends a template value on one line, with several items', async () => {
    const h = buildHarness();
    h.reports.lowStock.mockResolvedValue(Array.from({ length: 7 }, () => lowStockRows[0]!));
    await h.processor.process(makeJob({ type: 'low_stock_alert', companyId: 'c1' }));
    const list = texts(h.adapter.sendTemplate.mock.calls[0][0].components[0].parameters)![2]!;
    expect(list).not.toMatch(/[\n\t]| {4}/);
    expect(list).toContain('…and 2 more');
  });

  it('writes its own words to someone who messaged in the last day, not the template', async () => {
    const h = buildHarness();
    h.prisma.message.findFirst.mockResolvedValue({ id: 'in-1' });
    const { sent } = await h.processor.process(makeJob({ type: 'daily_summary', companyId: 'c1' }));
    expect(sent).toBe(1);
    expect(h.adapter.sendTemplate).not.toHaveBeenCalled();
    const { body } = h.adapter.sendText.mock.calls[0][0];
    expect(body).toContain('Tharun');
    expect(body).toContain('₹5,000');
    expect(body).toContain('*low stock*');
  });

  it('marks a message Meta refused as failed, not queued', async () => {
    const h = buildHarness();
    h.adapter.sendTemplate.mockRejectedValue(new Error('Meta send failed (400): (#132018)'));
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const { sent } = await h.processor.process(makeJob({ type: 'daily_summary', companyId: 'c1' }));
    expect(sent).toBe(0);
    expect(h.prisma.message.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'FAILED' }) }));
  });

  it('returns sent=0 and no message when there are no low-stock items', async () => {
    const h = buildHarness();
    h.reports.lowStock.mockResolvedValue([]);
    const { sent } = await h.processor.process(makeJob({ type: 'low_stock_alert', companyId: 'c1' }));
    expect(sent).toBe(0);
    expect(h.prisma.message.create).not.toHaveBeenCalled();
  });

  it("sends the overdue-payment reminder with the aging report's customers, total and oldest age", async () => {
    const h = buildHarness();
    const { sent } = await h.processor.process(makeJob({ type: 'overdue_payment', companyId: 'c1' }));

    expect(sent).toBe(1);
    expect(h.reports.customerAging).toHaveBeenCalledWith(user, expect.objectContaining({ show_overdue_only: true }));
    const call = h.adapter.sendTemplate.mock.calls[0][0];
    expect(call).toMatchObject({ to: '919999000111', name: 'overdue_payment_reminder', languageCode: 'en' });
    expect(texts(call.components[0].parameters)).toEqual(['Tharun']);
    // name, overdue customers, company, total overdue, days past due of the oldest invoice
    expect(texts(call.components[1].parameters)).toEqual(['Tharun', '2', 'Test Co', '1,500', '12']);
    // The sent message is recorded in the conversation.
    expect(h.prisma.message.create).toHaveBeenCalledWith({ data: expect.objectContaining({ body: '[overdue_payment_reminder]', direction: 'OUT' }) });
    expect(h.prisma.message.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'SENT', waMessageId: 'wamid-1' }) }));
  });

  it('returns sent=0 when there are no overdue customers', async () => {
    const h = buildHarness();
    h.reports.customerAging.mockResolvedValue(noOverdue);
    const { sent } = await h.processor.process(makeJob({ type: 'overdue_payment', companyId: 'c1' }));
    expect(sent).toBe(0);
    expect(h.adapter.sendTemplate).not.toHaveBeenCalled();
  });

  it('sends no message, and no error, to someone whose plan or shops do not allow the report', async () => {
    const h = buildHarness();
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    h.reports.analyticsOverview.mockRejectedValue(new ForbiddenException('This feature requires Pro.'));
    h.reports.customerAging.mockRejectedValue(new ForbiddenException('This feature requires Pro.'));

    expect((await h.processor.process(makeJob({ type: 'daily_summary', companyId: 'c1' }))).sent).toBe(0);
    expect((await h.processor.process(makeJob({ type: 'overdue_payment', companyId: 'c1' }))).sent).toBe(0);
    expect(h.adapter.sendTemplate).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  });

  it('logs a report that fails for any other reason, and goes on to the next person', async () => {
    const h = buildHarness();
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const second = { ...activeLink, id: 'link-2', userId: 'u2', phoneNumber: '919999000222' };
    h.prisma.userChannelLink.findMany.mockResolvedValue([activeLink, second]);
    h.reports.customerAging.mockRejectedValueOnce(new Error('database is busy')).mockResolvedValue(aging);

    const { sent } = await h.processor.process(makeJob({ type: 'overdue_payment', companyId: 'c1' }));

    expect(sent).toBe(1);
    expect(h.adapter.sendTemplate.mock.calls[0][0].to).toBe('919999000222');
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('database is busy'));
  });

  it('does not send report figures to someone who may not view reports', async () => {
    const h = buildHarness();
    h.links.buildRequestUser.mockResolvedValue({ ...(user as object), permissions: ['stock:view'] });
    const { sent } = await h.processor.process(makeJob({ type: 'overdue_payment', companyId: 'c1' }));
    expect(sent).toBe(0);
    expect(h.reports.customerAging).not.toHaveBeenCalled();
  });

  it('returns sent=0 when there are no active links', async () => {
    const h = buildHarness();
    h.prisma.userChannelLink.findMany.mockResolvedValue([]);
    const { sent } = await h.processor.process(makeJob({ type: 'daily_summary', companyId: 'c1' }));
    expect(sent).toBe(0);
    expect(h.reports.analyticsOverview).not.toHaveBeenCalled();
  });

  it('throws UnrecoverableError when the adapter is not configured', async () => {
    const h = buildHarness();
    h.adapter.isConfigured.mockReturnValue(false);
    await expect(
      h.processor.process(makeJob({ type: 'daily_summary', companyId: 'c1' })),
    ).rejects.toThrow(/not configured/);
  });

  it('skips one user and continues when buildRequestUser returns null', async () => {
    const h = buildHarness();
    h.links.buildRequestUser.mockResolvedValue(null);
    const { sent } = await h.processor.process(makeJob({ type: 'daily_summary', companyId: 'c1' }));
    expect(sent).toBe(0);
    expect(h.prisma.message.create).not.toHaveBeenCalled();
  });
});
