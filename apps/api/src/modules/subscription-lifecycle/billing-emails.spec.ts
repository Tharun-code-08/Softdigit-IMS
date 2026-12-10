import { Prisma } from '@prisma/client';
import { EngagementTrackerService } from './engagement-tracker.service';
import { LifecycleOrchestratorService } from './lifecycle-orchestrator.service';
import { PlatformLifecycleMailService } from './platform-lifecycle-mail.service';
import { SubscriptionLifecycleProcessor } from './subscription-lifecycle.processor';
import { renderPaymentReceipt } from '../../common/mail/platform/payment-receipt.template';

jest.mock('../../common/pdf/html-to-pdf.service', () => ({
  renderHtmlToPdfBuffer: jest.fn(async () => Buffer.from('%PDF')),
}));
jest.mock('../../common/pdf/builders/subscription-invoice.builder', () => ({
  buildSubscriptionInvoicePdfHtml: jest.fn(() => '<html></html>'),
}));
import { renderHtmlToPdfBuffer } from '../../common/pdf/html-to-pdf.service';

const p2002 = () => new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'test' });

/** Email plan slice 5: a receipt for every payment, the plan-ended email, and jobs that survive one failure. */
describe('billing emails', () => {
  describe('PlatformLifecycleMailService.sendPaymentReceipt', () => {
    function setup() {
      const claimed = new Set<string>();
      const prisma = {
        idempotencyKey: {
          create: jest.fn(async ({ data }: { data: { key: string } }) => {
            if (claimed.has(data.key)) throw p2002();
            claimed.add(data.key);
            return data;
          }),
          deleteMany: jest.fn(async ({ where }: { where: { key: string } }) => {
            claimed.delete(where.key);
            return { count: 1 };
          }),
        },
        lifecycleCampaignEnrollment: { upsert: jest.fn(async () => ({})) },
      };
      const mail = { isConfigured: () => true, sendPlatformMail: jest.fn(async () => ({ messageId: 'm' })) };
      const notifications = { logDelivery: jest.fn(async () => undefined), hasDeliveryLog: jest.fn(async () => false) };
      const config = { get: () => 'https://app.example.com' };
      const service = new PlatformLifecycleMailService(mail as never, notifications as never, config as never, prisma as never);
      return { service, prisma, mail, notifications };
    }
    const receipt = {
      variant: 'renewed' as const,
      companyName: 'Asha Traders',
      planName: 'Pro',
      billingCycle: 'Monthly',
      amountDisplay: '₹1,499.00',
      invoiceNumber: 'SDC-1',
    };

    it('sends one receipt per payment, with the invoice attached, however often the payment is reported', async () => {
      const { service, mail, notifications } = setup();
      const args = { companyId: 'c1', recipient: 'owner@example.com', paymentId: 'pay-1', receipt, invoicePdf: Buffer.from('%PDF') };
      await expect(service.sendPaymentReceipt(args)).resolves.toEqual({ sent: true });
      await expect(service.sendPaymentReceipt(args)).resolves.toEqual({ sent: false, reason: 'Already sent' });
      // A second payment by the same company gets its own receipt.
      await expect(service.sendPaymentReceipt({ ...args, paymentId: 'pay-2' })).resolves.toEqual({ sent: true });

      expect(mail.sendPlatformMail).toHaveBeenCalledTimes(2);
      const first = (mail.sendPlatformMail.mock.calls[0] as unknown[])[0] as { subject: string; attachments: Array<{ filename: string }> };
      expect(first.subject).toBe('Payment received: ₹1,499.00 – SoftdigitIMS');
      expect(first.attachments[0].filename).toBe('SDC-1.pdf');
      expect(notifications.logDelivery).toHaveBeenCalledWith(
        expect.objectContaining({ templateId: 'platform_payment_receipt', entityType: 'subscription_payment', entityId: 'pay-1' }),
      );
    });

    it('frees the claim when the send fails, so a later report can retry', async () => {
      const { service, mail } = setup();
      mail.sendPlatformMail.mockRejectedValueOnce(new Error('SES down'));
      const args = { companyId: 'c1', recipient: 'owner@example.com', paymentId: 'pay-1', receipt };
      await expect(service.sendPaymentReceipt(args)).rejects.toThrow('SES down');
      await expect(service.sendPaymentReceipt(args)).resolves.toEqual({ sent: true });
    });

    it('records the subscription welcome enrollment only for the first paid plan', async () => {
      const { service, prisma } = setup();
      await service.sendPaymentReceipt({ companyId: 'c1', recipient: 'o@example.com', paymentId: 'a', receipt });
      expect(prisma.lifecycleCampaignEnrollment.upsert).not.toHaveBeenCalled();
      await service.sendPaymentReceipt({ companyId: 'c1', recipient: 'o@example.com', paymentId: 'b', receipt: { ...receipt, variant: 'first' } });
      expect(prisma.lifecycleCampaignEnrollment.upsert).toHaveBeenCalledTimes(1);
    });
  });

  describe('LifecycleOrchestratorService.onSubscriptionActivated', () => {
    function setup(previous: { plan: string; billingCycle: string } | null, paidActivatedAt: Date | null = new Date('2026-01-01')) {
      const prisma = {
        company: {
          findUnique: jest.fn(async () => ({
            address: null,
            companyName: 'Asha Traders',
            platformMarketingOptOut: false,
            paidActivatedAt,
            subscriptionPlan: 'PRO',
            subscriptionEndsAt: new Date('2027-01-04T06:00:00Z'),
          })),
          update: jest.fn(async () => ({})),
        },
        subscriptionPayment: {
          findUnique: jest.fn(async () => ({ createdAt: new Date('2026-12-04'), razorpayPaymentId: 'pay_rzp1' })),
          findFirst: jest.fn(async () => previous),
        },
      };
      const invoices = {
        createInvoice: jest.fn(async () => ({ id: 'inv-1', invoiceNumber: 'SDC-9' })),
        getForCompany: jest.fn(async () => ({})),
      };
      const mail = { sendPaymentReceipt: jest.fn(async () => ({ sent: true })) };
      const service = new LifecycleOrchestratorService(prisma as never, invoices as never, mail as never, null);
      const activate = (plan = 'PLUS', billingCycle = 'MONTHLY') =>
        service.onSubscriptionActivated({
          companyId: 'c1',
          ownerEmail: 'owner@example.com',
          companyName: 'Asha Traders',
          plan: plan as never,
          billingCycle: billingCycle as never,
          amountPaise: 299900,
          paymentId: 'p1',
        });
      const sent = () => (mail.sendPaymentReceipt.mock.calls[0] as unknown[])[0] as { receipt: Record<string, unknown>; invoicePdf?: Buffer };
      return { prisma, mail, activate, sent };
    }

    it('sends the first-plan receipt when there is no earlier paid payment', async () => {
      const { activate, sent, prisma } = setup(null, null);
      await activate();
      expect(sent().receipt).toMatchObject({ variant: 'first', planName: 'Plus', paidUntil: '4 Jan 2027', paymentRef: 'pay_rzp1', invoiceNumber: 'SDC-9' });
      expect(prisma.company.update).toHaveBeenCalledWith(expect.objectContaining({ data: { paidActivatedAt: expect.any(Date) } }));
    });

    it('sends a plan-changed receipt naming the previous plan', async () => {
      const { activate, sent } = setup({ plan: 'PRO', billingCycle: 'MONTHLY' });
      await activate('PLUS');
      expect(sent().receipt).toMatchObject({ variant: 'plan_changed', previousPlan: 'Pro (Monthly)' });
    });

    it('sends a renewal receipt for the same plan, without restarting the paid-plan tips', async () => {
      const { activate, sent, prisma } = setup({ plan: 'PLUS', billingCycle: 'MONTHLY' });
      await activate('PLUS');
      expect(sent().receipt).toMatchObject({ variant: 'renewed' });
      expect(prisma.company.update).not.toHaveBeenCalled();
    });

    it('still sends the receipt when the invoice PDF cannot be made', async () => {
      (renderHtmlToPdfBuffer as jest.Mock).mockRejectedValueOnce(new Error('no chrome'));
      const { activate, sent } = setup(null);
      await activate();
      expect(sent().invoicePdf).toBeUndefined();
    });

    it('does not throw when the receipt fails to send', async () => {
      const { activate, mail } = setup(null);
      mail.sendPaymentReceipt.mockRejectedValueOnce(new Error('SES down'));
      await expect(activate()).resolves.toBeUndefined();
    });
  });

  describe('plan-ended email', () => {
    const tracker = new EngagementTrackerService({} as never);
    const company = {
      subscriptionPlan: 'PRO' as never,
      subscriptionStatus: 'ACTIVE' as never,
      trialStartsAt: null,
      trialEndsAt: null,
      subscriptionEndsAt: new Date('2026-12-03T18:00:00Z'),
      billingCycle: 'MONTHLY' as never,
      paidActivatedAt: new Date('2026-06-01'),
      createdAt: new Date('2026-06-01'),
    };

    it('is due the day after the paid plan ends, and not before or after', () => {
      expect(tracker.eligibleCampaignKeys(company, new Date('2026-12-04T03:00:00Z'))).toContain('paid_ended');
      expect(tracker.eligibleCampaignKeys(company, new Date('2026-12-03T03:00:00Z'))).not.toContain('paid_ended');
      expect(tracker.eligibleCampaignKeys(company, new Date('2026-12-05T03:00:00Z'))).not.toContain('paid_ended');
    });

    it('is not sent to a workspace on the trial', () => {
      expect(tracker.eligibleCampaignKeys({ ...company, subscriptionPlan: 'TRIAL' as never }, new Date('2026-12-04T03:00:00Z'))).not.toContain('paid_ended');
    });
  });

  describe('SubscriptionLifecycleProcessor', () => {
    it('keeps going when one email fails, and passes the plan end date to the wording', async () => {
      const companies = [
        { id: 'c1', companyName: 'One', subscriptionEndsAt: new Date('2026-12-07T06:00:00Z'), platformMarketingOptOut: false },
        { id: 'c2', companyName: 'Two', subscriptionEndsAt: null, platformMarketingOptOut: false },
      ];
      const prisma = {
        company: { findMany: jest.fn(async () => companies) },
        companyEngagementSnapshot: { findUnique: jest.fn(async () => null) },
      };
      const engagement = {
        runDailySnapshot: jest.fn(async () => undefined),
        expireTrialsPastEnd: jest.fn(async () => ['t1', 't2']),
        eligibleCampaignKeys: jest.fn(() => ['renewal_monthly_3']),
      };
      const orchestrator = {
        resolveOwnerEmail: jest.fn(async (id: string) => ({ email: `${id}@example.com`, companyName: id })),
        onTrialExpired: jest.fn().mockRejectedValueOnce(new Error('boom')).mockResolvedValue(undefined),
        sendPaymentFollowUps: jest.fn(async () => ({ sent: 1, failed: 0 })),
      };
      const lifecycleMail = {
        sendCampaignEmail: jest.fn().mockRejectedValueOnce(new Error('SES down')).mockResolvedValue({ sent: true }),
      };
      const processor = new SubscriptionLifecycleProcessor(
        prisma as never,
        { isConfigured: () => true } as never,
        engagement as never,
        lifecycleMail as never,
        orchestrator as never,
        { isEnabled: jest.fn(async () => false) } as never,
      );

      const result = await processor.process({} as never);

      expect(orchestrator.onTrialExpired).toHaveBeenCalledTimes(2);
      expect(lifecycleMail.sendCampaignEmail).toHaveBeenCalledTimes(2);
      // One lifecycle email and one payment reminder went out; the trial-ended email and one lifecycle email failed.
      expect(result).toMatchObject({ sent: 2, failed: 2 });
      expect(orchestrator.sendPaymentFollowUps).toHaveBeenCalledTimes(1);
      expect(lifecycleMail.sendCampaignEmail).toHaveBeenCalledWith(expect.objectContaining({ companyId: 'c1', context: { endsOn: '7 Dec 2026' } }));
    });

    it('still finishes the day when the payment reminders cannot run', async () => {
      const prisma = { company: { findMany: jest.fn(async () => []) }, companyEngagementSnapshot: { findUnique: jest.fn(async () => null) } };
      const engagement = { runDailySnapshot: jest.fn(async () => undefined), expireTrialsPastEnd: jest.fn(async () => []), eligibleCampaignKeys: jest.fn(() => []) };
      const orchestrator = { sendPaymentFollowUps: jest.fn().mockRejectedValue(new Error('db down')) };
      const processor = new SubscriptionLifecycleProcessor(prisma as never, { isConfigured: () => true } as never, engagement as never, {} as never, orchestrator as never, { isEnabled: jest.fn(async () => false) } as never);
      await expect(processor.process({} as never)).resolves.toMatchObject({ sent: 0, failed: 1 });
    });

    it('sends the data-deletion warnings only to workspaces on the new pricing', async () => {
      const company = (id: string) => ({ id, companyName: id, subscriptionPlan: 'PRO', subscriptionStatus: 'ACTIVE', trialStartsAt: null, trialEndsAt: null, subscriptionEndsAt: new Date('2026-01-01T00:00:00Z'), billingCycle: 'YEARLY', paidActivatedAt: null, createdAt: new Date('2025-01-01T00:00:00Z'), platformMarketingOptOut: false });
      const prisma = { company: { findMany: jest.fn(async () => [company('old'), company('new')]) }, companyEngagementSnapshot: { findUnique: jest.fn(async () => null) } };
      const engagement = { runDailySnapshot: jest.fn(async () => undefined), expireTrialsPastEnd: jest.fn(async () => []), eligibleCampaignKeys: jest.fn(() => ['data_deletion_warning_1']) };
      const orchestrator = { sendPaymentFollowUps: jest.fn(async () => ({ sent: 0, failed: 0 })), resolveOwnerEmail: jest.fn(async () => ({ email: 'o@x.test', companyName: 'X' })) };
      const lifecycleMail = { sendCampaignEmail: jest.fn(async () => ({ sent: true })) };
      const flags = { isEnabled: jest.fn(async (id: string) => id === 'new') };
      const processor = new SubscriptionLifecycleProcessor(prisma as never, { isConfigured: () => true } as never, engagement as never, lifecycleMail as never, orchestrator as never, flags as never);
      await processor.process({} as never);
      expect(lifecycleMail.sendCampaignEmail).toHaveBeenCalledTimes(1);
      expect(lifecycleMail.sendCampaignEmail).toHaveBeenCalledWith(expect.objectContaining({ companyId: 'new', campaignKey: 'data_deletion_warning_1' }));
    });
  });

  it('receipt wording names the plan, the amount and the paid-until date', () => {
    const r = renderPaymentReceipt({
      variant: 'plan_changed',
      companyName: 'Asha <Traders>',
      planName: 'Plus',
      billingCycle: 'Monthly',
      amountDisplay: '₹2,999.00',
      paidUntil: '4 Jan 2027',
      previousPlan: 'Pro (Monthly)',
      billingUrl: 'https://app.example.com/upgrade',
    });
    expect(r.subject).toBe('Your plan changed to Plus – SoftdigitIMS');
    expect(r.text).toContain('from Pro (Monthly)');
    expect(r.text).toContain('4 Jan 2027');
    expect(r.html).toContain('Asha &lt;Traders&gt;');
    expect(r.html).not.toContain('Asha <Traders>');
  });
});
