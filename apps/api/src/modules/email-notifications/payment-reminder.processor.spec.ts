import { MailRefusedError } from '../../common/mail/mail-failure';
import { makeBusinessMail } from '../business-mail/fake-outbox.testing';
import { PaymentReminderProcessor, REMINDER_PAGE_SIZE } from './payment-reminder.processor';

/**
 * Payment reminders go to every workspace's customers, so the job reads invoices in pages (it used
 * to read 200 and stop) and a workspace that may not send does not turn into hundreds of errors.
 */
const config = { reminders: { paymentReminderEnabled: true, paymentReminderDaysBefore: [3] } };

function invoice(n: number, companyId = 'co-1') {
  const id = `inv-${String(n).padStart(5, '0')}`;
  return {
    id,
    shopId: `shop-${companyId}`,
    invoiceNumber: `INV-${n}`,
    dueDate: new Date(),
    totalValue: 1000,
    paidValue: 0,
    creditedValue: 0,
    customer: { customerName: `Customer ${n}`, email: `c${n}@example.com` },
    shop: { shopName: 'Shop', companyId, company: { companyName: 'Acme' } },
  };
}

function setup(all: ReturnType<typeof invoice>[], opts: { sendTenantMail?: jest.Mock } = {}) {
  const findMany = jest.fn(async ({ where, take }: { where: { id?: { gt: string }; dueDate?: Date }; take: number }) => {
    const after = where.id?.gt;
    return all.filter((row) => (after ? row.id > after : true)).slice(0, take);
  });
  const prisma = { invoiceHeader: { findMany } };
  const mail = { isConfigured: jest.fn(() => false), sendTenantMail: opts.sendTenantMail ?? jest.fn().mockResolvedValue({ messageId: 'm' }) };
  const emailNotifications = {
    reminderDaysInUse: jest.fn().mockResolvedValue([3]),
    overdueDaysInUse: jest.fn().mockResolvedValue([]),
    resolveConfigForShop: jest.fn().mockResolvedValue(config),
    hasDeliveryLog: jest.fn().mockResolvedValue(false),
    prepareTemplate: jest.fn().mockReturnValue({ enabled: true, subject: 's', text: 't', html: '<p>h</p>' }),
    logDelivery: jest.fn().mockResolvedValue(undefined),
  };
  const documentPdf = { renderInvoicePdfById: jest.fn().mockResolvedValue({ filename: 'inv.pdf', buffer: Buffer.from('%PDF') }) };
  const { businessMail, outbox, prisma: mailPrisma } = makeBusinessMail(mail);
  const processor = new PaymentReminderProcessor(prisma as never, mail as never, emailNotifications as never, documentPdf as never, businessMail);
  return { processor, findMany, mail, emailNotifications, documentPdf, outbox, mailPrisma };
}

describe('PaymentReminderProcessor', () => {
  it('reaches every invoice due that day, not only the first page', async () => {
    const all = Array.from({ length: REMINDER_PAGE_SIZE + 50 }, (_, i) => invoice(i + 1));
    const { processor, findMany, mail } = setup(all);
    const result = await processor.process({} as never);
    expect(result).toMatchObject({ sent: REMINDER_PAGE_SIZE + 50, failed: 0 });
    expect(mail.sendTenantMail).toHaveBeenCalledTimes(REMINDER_PAGE_SIZE + 50);
    // Two pages, the second starting after the last invoice of the first.
    expect(findMany).toHaveBeenCalledTimes(2);
    expect(findMany.mock.calls[1][0].where.id).toEqual({ gt: `inv-${String(REMINDER_PAGE_SIZE).padStart(5, '0')}` });
  });

  it('stops after a short page without reading again', async () => {
    const { processor, findMany } = setup([invoice(1), invoice(2)]);
    await processor.process({} as never);
    expect(findMany).toHaveBeenCalledTimes(1);
  });

  it('does not need platform mail: a workspace that sends from its own server still gets its reminders', async () => {
    const { processor, mail } = setup([invoice(1)]);
    expect(mail.isConfigured()).toBe(false);
    await expect(processor.process({} as never)).resolves.toMatchObject({ sent: 1 });
  });

  it("says once that a workspace may not send, and skips the rest of that workspace's invoices", async () => {
    const sendTenantMail = jest.fn(async (companyId: string) => {
      if (companyId === 'co-1') throw new MailRefusedError('PAUSED', 'Sending from the SoftdigitIMS address is paused for your workspace.');
      return { messageId: 'm' };
    });
    const all = [invoice(1, 'co-1'), invoice(2, 'co-1'), invoice(3, 'co-2'), invoice(4, 'co-1')];
    const { processor, documentPdf } = setup(all, { sendTenantMail });
    const result = await processor.process({} as never);
    expect(result).toMatchObject({ sent: 1, failed: 0, skipped: 3 });
    // The blocked workspace is tried once; its later invoices cost no PDF and no send.
    expect(sendTenantMail.mock.calls.filter(([companyId]) => companyId === 'co-1')).toHaveLength(1);
    expect(documentPdf.renderInvoicePdfById).toHaveBeenCalledTimes(2);
  });

  it('logs every reminder and records it for the next run, so the same reminder is not sent twice in a day', async () => {
    const { processor, mail, outbox, mailPrisma } = setup([invoice(1)]);
    await processor.process({} as never);
    await processor.process({} as never);
    expect(mail.sendTenantMail).toHaveBeenCalledTimes(1);
    expect(outbox.rows).toHaveLength(1);
    expect(outbox.rows[0]).toMatchObject({ entityType: 'invoice-reminder', entityId: 'inv-00001', templateId: 'payment_reminder_3', status: 'SENT', recipient: 'c1@example.com' });
    expect(mailPrisma.emailDeliveryLog.createMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: [expect.objectContaining({ templateId: 'payment_reminder_3', entityType: 'invoice', entityId: 'inv-00001', companyId: 'co-1' })] }),
    );
  });

  it('counts an unexpected failure as failed and carries on', async () => {
    const sendTenantMail = jest.fn().mockRejectedValueOnce(new Error('socket hang up')).mockResolvedValue({ messageId: 'm' });
    const { processor } = setup([invoice(1), invoice(2)], { sendTenantMail });
    await expect(processor.process({} as never)).resolves.toMatchObject({ sent: 1, failed: 1 });
  });

  describe('after the due date', () => {
    const overdueConfig = { reminders: { paymentReminderEnabled: true, paymentReminderDaysBefore: [], paymentReminderDaysAfter: [3] } };

    it('reminds an overdue invoice on the chosen day after it was due, with its own wording and key', async () => {
      const { processor, findMany, outbox, emailNotifications } = setup([invoice(1)]);
      emailNotifications.reminderDaysInUse.mockResolvedValue([]);
      emailNotifications.overdueDaysInUse.mockResolvedValue([3]);
      emailNotifications.resolveConfigForShop.mockResolvedValue(overdueConfig);
      await expect(processor.process({} as never)).resolves.toMatchObject({ sent: 1 });
      const today = new Date();
      today.setUTCHours(0, 0, 0, 0);
      expect(findMany.mock.calls[0][0].where.dueDate).toEqual(new Date(today.getTime() - 3 * 86_400_000));
      expect(emailNotifications.prepareTemplate).toHaveBeenCalledWith(overdueConfig, 'payment_overdue_reminder', expect.objectContaining({ subject: expect.stringMatching(/^Overdue: invoice INV-1/) }), expect.objectContaining({ days_overdue: '3' }));
      expect(outbox.rows[0]).toMatchObject({ entityType: 'invoice-reminder', templateId: 'payment_overdue_3' });
    });

    it('sends nothing after the due date for a workspace that did not choose those days', async () => {
      const { processor, emailNotifications, mail } = setup([invoice(1)]);
      emailNotifications.reminderDaysInUse.mockResolvedValue([]);
      emailNotifications.overdueDaysInUse.mockResolvedValue([3]);
      // Another workspace asked for them; this invoice's workspace did not.
      emailNotifications.resolveConfigForShop.mockResolvedValue({ reminders: { paymentReminderEnabled: true, paymentReminderDaysBefore: [], paymentReminderDaysAfter: [] } });
      await expect(processor.process({} as never)).resolves.toMatchObject({ sent: 0 });
      expect(mail.sendTenantMail).not.toHaveBeenCalled();
    });

    it('does both when a workspace reminds before and after the due date', async () => {
      const { processor, emailNotifications, findMany } = setup([invoice(1)]);
      emailNotifications.overdueDaysInUse.mockResolvedValue([7]);
      emailNotifications.resolveConfigForShop.mockResolvedValue({ reminders: { paymentReminderEnabled: true, paymentReminderDaysBefore: [3], paymentReminderDaysAfter: [7] } });
      await processor.process({} as never);
      // One read for the day before the due date, one for the day after; the fake returns the same invoice for both.
      expect(findMany).toHaveBeenCalledTimes(2);
    });
  });

  it('does nothing when no workspace has reminders on', async () => {
    const { processor, emailNotifications, findMany } = setup([invoice(1)]);
    emailNotifications.reminderDaysInUse.mockResolvedValue([]);
    await expect(processor.process({} as never)).resolves.toMatchObject({ sent: 0 });
    expect(findMany).not.toHaveBeenCalled();
  });
});
