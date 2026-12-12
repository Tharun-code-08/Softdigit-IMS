import type { INestApplication, Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import { WhatsAppAdapter, type OutboundTemplate } from '../src/modules/agent-platform/channels/whatsapp/whatsapp.adapter';
import type { NotificationJob } from '../src/modules/agent-platform/notifications/notification-jobs';
import { NotificationProcessor } from '../src/modules/agent-platform/notifications/notification.processor';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { todayDateString } from './helpers/e2e-http';
import { asSystem, ok, seedOtherCompany, seedReportCompany, type ReportCompany } from './helpers/report-fixture';

const DAY = 86_400_000;

/**
 * The scheduled WhatsApp messages to staff (the daily summary and the Monday overdue reminder), through the real
 * processor and the real reports on a real database. Only the call to Meta is stubbed.
 *
 * The processor's unit spec cannot catch a message that reads a figure no report returns: it used to mock the shape the
 * processor assumed, so it passed while the reminder never went out and the summary showed revenue 0 and overdue 0.
 */
describe('Staff WhatsApp messages (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let main: ReportCompany;
  let quiet: ReportCompany;
  let mainPhone: string;
  let quietPhone: string;
  let mainLink: { id: string };
  let ownerName: string;
  let companyName: string;
  let yesterday: string;
  let sendTemplate: jest.SpyInstance<Promise<{ providerMessageId: string | null }>, [OutboundTemplate]>;
  let warnings: jest.SpyInstance;
  jest.setTimeout(240_000);

  /** A customer of the company's shop, made through the API. */
  const addCustomer = async (company: ReportCompany, name: string) => {
    const code = `NT-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`.toUpperCase();
    return ok<{ id: string }>(await company.api.post('/api/v1/customers').send({ customerCode: code, customerName: name, shopId: company.shopId, phone: '+94771234570' })).id;
  };

  /** An issued invoice `ageDays` old and due `dueInDays` from today (negative: already overdue). */
  const invoice = (company: ReportCompany, customerId: string, n: string, args: { ageDays: number; dueInDays: number; total: number; paid?: number; status?: 'ISSUED' | 'PARTIALLY_PAID' }) => {
    const today = new Date(`${todayDateString()}T00:00:00.000Z`).getTime();
    return asSystem(() =>
      prisma.invoiceHeader.create({
        data: {
          invoiceNumber: `INV-NT-${company.companyId.slice(0, 6)}-${n}`,
          invoiceDate: new Date(today - args.ageDays * DAY),
          dueDate: new Date(today + args.dueInDays * DAY),
          customerId,
          shopId: company.shopId,
          status: args.status ?? 'ISSUED',
          totalValue: args.total,
          paidValue: args.paid ?? 0,
        },
      }),
    );
  };

  const link = (company: ReportCompany, phoneNumber: string) =>
    asSystem(() => prisma.userChannelLink.create({ data: { userId: company.user.id, companyId: company.companyId, channel: 'WHATSAPP', phoneNumber, status: 'ACTIVE', verifiedAt: new Date() } }));

  /**
   * The job the scheduler queues, run by the real processor as the worker would. The processor logs a warning for a
   * person whose message failed and goes on, so a run that logged one is a failure here, with the reason.
   */
  const run = async (company: ReportCompany, type: NotificationJob['type']): Promise<{ sent: number }> => {
    const result = await app.get(NotificationProcessor).process({ name: type, data: { type, companyId: company.companyId } } as unknown as Job<NotificationJob>);
    expect(warnings.mock.calls).toEqual([]);
    return result;
  };

  const dayLabel = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });

  const paramsOf = (call: OutboundTemplate, kind: 'header' | 'body') =>
    (call.components as { type: string; parameters: { text: string }[] }[]).find((c) => c.type === kind)?.parameters.map((x) => x.text);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    main = await seedReportCompany(app);
    quiet = await seedOtherCompany(app);
    const stamp = Date.now().toString().slice(-8);
    mainPhone = `9197${stamp}1`;
    quietPhone = `9197${stamp}2`;
    mainLink = await link(main, mainPhone);
    await link(quiet, quietPhone);
    ownerName = (await asSystem(() => prisma.user.findUniqueOrThrow({ where: { id: main.user.id }, select: { name: true } }))).name;
    companyName = (await asSystem(() => prisma.company.findUniqueOrThrow({ where: { id: main.companyId }, select: { companyName: true } }))).companyName;

    // Meta is never called. Stubbed on the class: the agent-platform, workflow-engine and auth modules each provide an adapter.
    jest.spyOn(WhatsAppAdapter.prototype, 'isConfigured').mockReturnValue(true);
    // Meta gives every message its own id, and the database keeps them unique.
    const idTag = Date.now().toString(36);
    let sentCount = 0;
    sendTemplate = jest.spyOn(WhatsAppAdapter.prototype, 'sendTemplate').mockImplementation(async () => ({ providerMessageId: `wamid.e2e.${idTag}.${++sentCount}` }));
    // The processor's own logger only: other workers of this process share a Redis with other suites' apps, and their
    // warnings are not this test's business.
    warnings = jest.spyOn((app.get(NotificationProcessor) as unknown as { logger: Logger }).logger, 'warn');

    // Overdue: Acme owes 800 on an invoice 15 days past due and 500 on one 90 days past due; the fixture customer owes 300,
    // 3 days past due. Nobody else owes anything overdue (a third customer's invoice is not due for 10 days).
    const tag = main.companyId.slice(0, 6);
    const acme = await addCustomer(main, `Acme ${tag}`);
    const patient = await addCustomer(main, `Patient ${tag}`);
    await invoice(main, acme, '1', { ageDays: 45, dueInDays: -15, total: 1000, paid: 200, status: 'PARTIALLY_PAID' });
    await invoice(main, acme, '2', { ageDays: 120, dueInDays: -90, total: 500 });
    await invoice(main, main.customerId, '3', { ageDays: 33, dueInDays: -3, total: 300 });
    await invoice(main, patient, '4', { ageDays: 20, dueInDays: 10, total: 400 });

    // Yesterday: two confirmed orders (120.5 and 80) and a cancelled one (999). The orders figure counts all three, as the
    // Executive Summary does; the revenue is what was not cancelled.
    yesterday = new Date(new Date(`${todayDateString()}T00:00:00.000Z`).getTime() - DAY).toISOString().slice(0, 10);
    const orderDate = new Date(`${yesterday}T00:00:00.000Z`);
    await asSystem(() =>
      prisma.salesOrderHeader.createMany({
        data: [
          { soNumber: `SO-NT-1-${tag}`, orderDate, customerId: main.customerId, shopId: main.shopId, status: 'CONFIRMED', totalValue: 120.5 },
          { soNumber: `SO-NT-2-${tag}`, orderDate, customerId: main.customerId, shopId: main.shopId, status: 'CONFIRMED', totalValue: 80 },
          { soNumber: `SO-NT-3-${tag}`, orderDate, customerId: main.customerId, shopId: main.shopId, status: 'CANCELLED', totalValue: 999 },
        ],
      }),
    );
  });

  beforeEach(() => {
    sendTemplate?.mockClear();
    warnings?.mockClear();
  });

  afterAll(async () => {
    if (app) await app.close();
    jest.restoreAllMocks();
  });

  it('reminds with the overdue customers, total and oldest age that the Customer Aging report shows', async () => {
    if (!E2E_DB_ENABLED) return;
    expect(await run(main, 'overdue_payment')).toEqual({ sent: 1 });

    expect(sendTemplate).toHaveBeenCalledTimes(1);
    const call = sendTemplate.mock.calls[0][0];
    expect(call).toMatchObject({ to: mainPhone, name: 'overdue_payment_reminder', languageCode: 'en' });
    expect(paramsOf(call, 'header')).toEqual([ownerName]);
    // Name, customers with something overdue (Acme and the fixture customer), company, what they owe overdue
    // (800 + 500 + 300), and days since the oldest due date.
    expect(paramsOf(call, 'body')).toEqual([ownerName, '2', companyName, '1,600', '90']);

    // The message is kept in the person's chat as sent.
    const kept = await asSystem(() => prisma.message.findMany({ where: { body: '[overdue_payment_reminder]', conversation: { userChannelLinkId: mainLink.id } } }));
    expect(kept.map((m) => [m.direction, m.status])).toEqual([['OUT', 'SENT']]);
    expect(kept[0].waMessageId).toMatch(/^wamid\.e2e\./);
  });

  it("sends yesterday's orders and revenue, the low-stock count and the overdue invoices as the daily summary", async () => {
    if (!E2E_DB_ENABLED) return;
    expect(await run(main, 'daily_summary')).toEqual({ sent: 1 });

    const call = sendTemplate.mock.calls[0][0];
    expect(call).toMatchObject({ to: mainPhone, name: 'daily_business_summary', languageCode: 'en' });
    expect(paramsOf(call, 'header')).toEqual([companyName]);
    // Date, orders (3, the cancelled one included), revenue (120.5 + 80), items low on stock (Slow B), overdue invoices (3).
    expect(paramsOf(call, 'body')).toEqual([dayLabel(yesterday), '3', '200.5', '1', '3']);
  });

  it('sends no reminder to a company that owes nothing, and a summary of real zeros', async () => {
    if (!E2E_DB_ENABLED) return;
    expect(await run(quiet, 'overdue_payment')).toEqual({ sent: 0 });
    expect(sendTemplate).not.toHaveBeenCalled();

    expect(await run(quiet, 'daily_summary')).toEqual({ sent: 1 });
    const call = sendTemplate.mock.calls[0][0];
    expect(call.to).toBe(quietPhone);
    expect(paramsOf(call, 'body')).toEqual([dayLabel(yesterday), '0', '0', '0', '0']);
  });

  it('writes its own words, not the template, to someone who messaged in the last day', async () => {
    if (!E2E_DB_ENABLED) return;
    const conversation = await asSystem(() => prisma.conversation.findFirstOrThrow({ where: { userChannelLinkId: mainLink.id } }));
    await asSystem(() => prisma.message.create({ data: { conversationId: conversation.id, direction: 'IN', body: 'hi' } }));
    const sendText = jest.spyOn(WhatsAppAdapter.prototype, 'sendText').mockResolvedValue({ providerMessageId: `wamid.e2e.text.${Date.now()}` });

    expect(await run(main, 'daily_summary')).toEqual({ sent: 1 });
    expect(sendTemplate).not.toHaveBeenCalled();
    const { body } = sendText.mock.calls[0]![0];
    expect(body).toContain('3 new sales orders worth *₹200.5*');
    expect(body).toContain('3 invoices are overdue');
    const kept = await asSystem(() => prisma.message.findFirstOrThrow({ where: { conversationId: conversation.id, direction: 'OUT' }, orderBy: { createdAt: 'desc' } }));
    expect(kept).toMatchObject({ body, status: 'SENT' });
  });
});
