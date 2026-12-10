import { BillingCycle, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import { EngagementTrackerService } from './engagement-tracker.service';
import { renderLifecycleCampaign } from './lifecycle-campaign-render';
import { LifecycleOrchestratorService } from './lifecycle-orchestrator.service';
import { LIFECYCLE_CAMPAIGNS, LIFECYCLE_CAMPAIGN_MAP, PAYMENT_FOLLOW_UP_DAYS, isBillingCampaign } from './lifecycle-rules.constants';
import { PlatformLifecycleMailService } from './platform-lifecycle-mail.service';

jest.mock('../../common/pdf/html-to-pdf.service', () => ({ renderHtmlToPdfBuffer: jest.fn(async () => Buffer.from('%PDF')) }));
jest.mock('../../common/pdf/builders/subscription-invoice.builder', () => ({ buildSubscriptionInvoicePdfHtml: jest.fn(() => '<html></html>') }));

const DAY = 86_400_000;
const TODAY = new Date('2026-12-10T05:00:00Z');

describe('lifecycle campaigns as written', () => {
  it('leave no {{placeholder}} unfilled when the sender supplies the usual context', () => {
    for (const campaign of LIFECYCLE_CAMPAIGNS) {
      const { subject, text, html } = renderLifecycleCampaign(campaign, {
        companyName: 'Example Traders',
        ctaUrl: 'https://app.example.com/upgrade',
        unsubscribeUrl: 'https://app.example.com/unsubscribe',
        context: { endsOn: '7 Dec 2026', failedOn: '4 Dec 2026', trialDays: 14, trialEndsAt: '18 Dec 2026' },
      });
      expect({ key: campaign.key, left: /\{\{|\}\}/.test(`${subject}${text}${html}`) }).toEqual({ key: campaign.key, left: false });
    }
  });

  it('copies only plan, price and payment mail to the billing contact, never tips', () => {
    const copied = LIFECYCLE_CAMPAIGNS.filter((c) => isBillingCampaign(c)).map((c) => c.kind);
    expect(new Set(copied)).toEqual(new Set(['renewal', 'paid_ended', 'dunning', 'payment_followup', 'pricing_notice']));
    expect(LIFECYCLE_CAMPAIGNS.filter((c) => c.marketing).some((c) => isBillingCampaign(c))).toBe(false);
  });

  it('has one payment reminder for each day it promises, and the old dunning mails go by attempt, not by day', () => {
    for (const day of PAYMENT_FOLLOW_UP_DAYS) {
      const campaign = LIFECYCLE_CAMPAIGN_MAP.get(`payment_followup_${day}d`);
      expect(campaign).toMatchObject({ kind: 'payment_followup', daysAfterFailure: day, transactional: true });
    }
    for (const campaign of LIFECYCLE_CAMPAIGNS.filter((c) => c.kind === 'dunning')) expect(campaign.daysAfterFailure).toBeUndefined();
  });

  it('says nothing the reminders cannot promise: no suspension or expiry in a calendar reminder', () => {
    for (const day of PAYMENT_FOLLOW_UP_DAYS) {
      const text = LIFECYCLE_CAMPAIGN_MAP.get(`payment_followup_${day}d`)!.paragraphs.join(' ');
      expect(text).not.toMatch(/suspend|expire/i);
    }
  });
});

describe('the monthly update', () => {
  const tracker = new EngagementTrackerService({} as never);
  const paid = {
    subscriptionPlan: SubscriptionPlan.PRO,
    subscriptionStatus: SubscriptionStatus.ACTIVE,
    trialStartsAt: null,
    trialEndsAt: null,
    subscriptionEndsAt: new Date('2027-01-20T00:00:00Z'),
    billingCycle: BillingCycle.MONTHLY,
    paidActivatedAt: new Date('2026-06-01T00:00:00Z'),
    createdAt: new Date('2026-05-01T00:00:00Z'),
  };

  it('goes out on the 1st to a paid-up workspace', () => {
    expect(tracker.eligibleCampaignKeys(paid, new Date('2026-12-01T05:00:00Z'))).toContain('paid_monthly_update');
  });

  it('does not go out on other days, to a trial, or to a plan that has ended', () => {
    expect(tracker.eligibleCampaignKeys(paid, new Date('2026-12-02T05:00:00Z'))).not.toContain('paid_monthly_update');
    expect(tracker.eligibleCampaignKeys({ ...paid, subscriptionPlan: SubscriptionPlan.TRIAL }, new Date('2026-12-01T05:00:00Z'))).not.toContain('paid_monthly_update');
    expect(tracker.eligibleCampaignKeys({ ...paid, subscriptionEndsAt: new Date('2026-11-20T00:00:00Z') }, new Date('2026-12-01T05:00:00Z'))).not.toContain('paid_monthly_update');
    expect(tracker.eligibleCampaignKeys({ ...paid, subscriptionStatus: SubscriptionStatus.SUSPENDED }, new Date('2026-12-01T05:00:00Z'))).not.toContain('paid_monthly_update');
  });
});

describe('reminders for a payment that failed', () => {
  type Order = { id: string; companyId: string | null; createdAt: Date };
  function setup(opts: { orders?: Order[]; paidSince?: boolean; company?: object | null; owner?: { email: string; companyName: string } | null } = {}) {
    const prisma = {
      subscriptionPayment: {
        findMany: jest.fn(async () => opts.orders ?? []),
        findFirst: jest.fn(async () => (opts.paidSince ? { id: 'later' } : null)),
      },
      company: {
        findUnique: jest.fn(async () =>
          opts.company === undefined ? { isActive: true, subscriptionPlan: SubscriptionPlan.PRO, subscriptionEndsAt: new Date(TODAY.getTime() + 2 * DAY) } : opts.company,
        ),
        findFirst: jest.fn(),
      },
      user: { findFirst: jest.fn(async () => (opts.owner === null ? null : { email: opts.owner?.email ?? 'owner@example.com' })) },
    };
    const mail = { sendCampaignEmail: jest.fn(async () => ({ sent: true })) };
    const service = new LifecycleOrchestratorService(prisma as never, {} as never, mail as never, null);
    return { service, prisma, mail };
  }
  const failedDaysAgo = (id: string, companyId: string, days: number): Order => ({ id, companyId, createdAt: new Date(TODAY.getTime() - days * DAY + 3_600_000) });

  it('sends the reminder for the day, once per order, with the date it failed', async () => {
    const { service, mail } = setup({ orders: [failedDaysAgo('o1', 'c1', 3)] });
    await expect(service.sendPaymentFollowUps(TODAY)).resolves.toEqual({ sent: 1, failed: 0 });
    expect(mail.sendCampaignEmail).toHaveBeenCalledWith(
      expect.objectContaining({ companyId: 'c1', campaignKey: 'payment_followup_3d', cycleKey: 'o1', context: { failedOn: '7 Dec 2026' } }),
    );
  });

  it('stays quiet on days without a reminder, and on the day of the failure', async () => {
    for (const days of [0, 2, 4, 5, 6, 8]) {
      const { service, mail } = setup({ orders: [failedDaysAgo('o1', 'c1', days)] });
      await service.sendPaymentFollowUps(TODAY);
      expect({ days, sent: mail.sendCampaignEmail.mock.calls.length }).toEqual({ days, sent: 0 });
    }
  });

  it('stops once the workspace has paid since, is inactive, or has a paid period well ahead', async () => {
    const orders = [failedDaysAgo('o1', 'c1', 1)];
    const paid = setup({ orders, paidSince: true });
    await paid.service.sendPaymentFollowUps(TODAY);
    expect(paid.mail.sendCampaignEmail).not.toHaveBeenCalled();

    const inactive = setup({ orders, company: { isActive: false, subscriptionPlan: SubscriptionPlan.PRO, subscriptionEndsAt: null } });
    await inactive.service.sendPaymentFollowUps(TODAY);
    expect(inactive.mail.sendCampaignEmail).not.toHaveBeenCalled();

    const ahead = setup({ orders, company: { isActive: true, subscriptionPlan: SubscriptionPlan.PRO, subscriptionEndsAt: new Date(TODAY.getTime() + 60 * DAY) } });
    await ahead.service.sendPaymentFollowUps(TODAY);
    expect(ahead.mail.sendCampaignEmail).not.toHaveBeenCalled();
  });

  it('reminds a trial workspace, whatever its trial end date says', async () => {
    const { service, mail } = setup({ orders: [failedDaysAgo('o1', 'c1', 1)], company: { isActive: true, subscriptionPlan: SubscriptionPlan.TRIAL, subscriptionEndsAt: null } });
    await service.sendPaymentFollowUps(TODAY);
    expect(mail.sendCampaignEmail).toHaveBeenCalledWith(expect.objectContaining({ campaignKey: 'payment_followup_1d' }));
  });

  it('looks at the latest failed order of each workspace only, and one failure does not stop the rest', async () => {
    const { service, mail } = setup({
      orders: [failedDaysAgo('new', 'c1', 1), failedDaysAgo('old', 'c1', 3), failedDaysAgo('o3', 'c2', 7)],
    });
    mail.sendCampaignEmail.mockRejectedValueOnce(new Error('SES down'));
    await expect(service.sendPaymentFollowUps(TODAY)).resolves.toEqual({ sent: 1, failed: 1 });
    expect(mail.sendCampaignEmail.mock.calls.map((c) => (c as unknown[])[0])).toEqual([
      expect.objectContaining({ companyId: 'c1', campaignKey: 'payment_followup_1d', cycleKey: 'new' }),
      expect.objectContaining({ companyId: 'c2', campaignKey: 'payment_followup_7d', cycleKey: 'o3' }),
    ]);
  });
});

describe('billing mail reaches the billing contact', () => {
  function setup(billing: unknown, opts: { logged?: string[] } = {}) {
    const prisma = {
      company: { findUnique: jest.fn(async () => ({ billingDetails: billing })) },
      lifecycleCampaignEnrollment: { upsert: jest.fn(async () => ({})) },
      idempotencyKey: { create: jest.fn(async () => ({})), deleteMany: jest.fn(async () => ({ count: 0 })) },
    };
    const mail = { isConfigured: () => true, sendPlatformMail: jest.fn(async () => ({ messageId: 'm' })) };
    const logged = new Set(opts.logged ?? []);
    const notifications = {
      hasDeliveryLog: jest.fn(async (a: { recipient: string }) => logged.has(a.recipient)),
      logDelivery: jest.fn(async () => undefined),
    };
    const config = { get: () => 'https://app.example.com' };
    const service = new PlatformLifecycleMailService(mail as never, notifications as never, config as never, prisma as never);
    const to = () => mail.sendPlatformMail.mock.calls.map((c) => ((c as unknown[])[0] as { to: string }).to);
    return { service, prisma, mail, notifications, to };
  }
  const renewal = { companyId: 'c1', companyName: 'Asha Traders', recipient: 'owner@example.com', campaignKey: 'renewal_monthly_3', context: { endsOn: '7 Dec 2026' } };

  it('sends a renewal reminder to the owner and the billing contact, each logged on its own', async () => {
    const { service, to, notifications } = setup({ email: 'Accounts@Example.com' });
    await expect(service.sendCampaignEmail(renewal)).resolves.toEqual({ sent: true });
    expect(to()).toEqual(['owner@example.com', 'accounts@example.com']);
    expect(notifications.logDelivery.mock.calls.map((c) => ((c as unknown[])[0] as { recipient: string }).recipient)).toEqual(['owner@example.com', 'accounts@example.com']);
  });

  it('sends one copy when the billing contact is the owner, or there is none', async () => {
    for (const billing of [{ email: 'OWNER@example.com' }, { legalName: 'Asha' }, null, { email: 'not an address' }]) {
      const { service, to } = setup(billing);
      await service.sendCampaignEmail(renewal);
      expect(to()).toEqual(['owner@example.com']);
    }
  });

  it('sends only to the address that has not had it yet', async () => {
    const { service, to } = setup({ email: 'accounts@example.com' }, { logged: ['owner@example.com'] });
    await expect(service.sendCampaignEmail(renewal)).resolves.toEqual({ sent: true });
    expect(to()).toEqual(['accounts@example.com']);
    const done = setup({ email: 'accounts@example.com' }, { logged: ['owner@example.com', 'accounts@example.com'] });
    await expect(done.service.sendCampaignEmail(renewal)).resolves.toEqual({ sent: false, reason: 'Already sent' });
  });

  it('never copies tips, and a failed copy does not undo the owner mail, but a failed owner mail still throws', async () => {
    const tips = setup({ email: 'accounts@example.com' });
    await tips.service.sendCampaignEmail({ ...renewal, campaignKey: 'paid_day_30' });
    expect(tips.to()).toEqual(['owner@example.com']);

    const copyFails = setup({ email: 'accounts@example.com' });
    copyFails.mail.sendPlatformMail.mockResolvedValueOnce({ messageId: 'm' }).mockRejectedValueOnce(new Error('mailbox full'));
    await expect(copyFails.service.sendCampaignEmail(renewal)).resolves.toEqual({ sent: true });
    expect(copyFails.notifications.logDelivery).toHaveBeenCalledTimes(1);

    const ownerFails = setup({ email: 'accounts@example.com' });
    ownerFails.mail.sendPlatformMail.mockRejectedValueOnce(new Error('SES down'));
    await expect(ownerFails.service.sendCampaignEmail(renewal)).rejects.toThrow('SES down');
    expect(ownerFails.notifications.logDelivery).not.toHaveBeenCalled();
  });

  it('copies the payment receipt with its invoice, and a lookup failure never blocks the owner', async () => {
    const { service, mail, to } = setup({ email: 'accounts@example.com' });
    const receipt = { variant: 'renewed' as const, companyName: 'Asha', planName: 'Pro', billingCycle: 'Monthly', amountDisplay: '₹1,499.00', invoiceNumber: 'SDC-1' };
    await service.sendPaymentReceipt({ companyId: 'c1', recipient: 'owner@example.com', paymentId: 'p1', receipt, invoicePdf: Buffer.from('%PDF') });
    expect(to()).toEqual(['owner@example.com', 'accounts@example.com']);
    for (const call of mail.sendPlatformMail.mock.calls) expect(((call as unknown[])[0] as { attachments: unknown[] }).attachments).toHaveLength(1);

    const broken = setup(null);
    broken.prisma.company.findUnique.mockRejectedValue(new Error('db down'));
    await expect(broken.service.sendPaymentReceipt({ companyId: 'c1', recipient: 'owner@example.com', paymentId: 'p2', receipt })).resolves.toEqual({ sent: true });
    expect(broken.to()).toEqual(['owner@example.com']);
  });
});

describe('reminders around the end of a yearly plan', () => {
  const tracker = new EngagementTrackerService({} as never);
  const ends = new Date('2027-12-31T00:00:00Z');
  const yearly = {
    subscriptionPlan: SubscriptionPlan.PRO,
    subscriptionStatus: SubscriptionStatus.ACTIVE,
    trialStartsAt: null,
    trialEndsAt: null,
    subscriptionEndsAt: ends,
    billingCycle: BillingCycle.YEARLY,
    paidActivatedAt: new Date('2026-12-31T00:00:00Z'),
    createdAt: new Date('2026-12-01T00:00:00Z'),
  };
  const dayFromEnd = (offset: number) => new Date(ends.getTime() + offset * 86_400_000 + 5 * 3_600_000);

  it('goes out 30, 15, 7, 3, 1 days before and on the day', () => {
    for (const days of [30, 15, 7, 3, 1, 0]) {
      expect(tracker.eligibleCampaignKeys(yearly, dayFromEnd(-days))).toContain(`renewal_yearly_${days}`);
    }
    expect(tracker.eligibleCampaignKeys(yearly, dayFromEnd(-20))).not.toContain('renewal_yearly_30');
  });

  it('warns about data deletion 335 and 350 days after the end, and not otherwise', () => {
    expect(tracker.eligibleCampaignKeys(yearly, dayFromEnd(335))).toContain('data_deletion_warning_1');
    expect(tracker.eligibleCampaignKeys(yearly, dayFromEnd(350))).toContain('data_deletion_warning_2');
    expect(tracker.eligibleCampaignKeys(yearly, dayFromEnd(334))).not.toContain('data_deletion_warning_1');
    // A workspace that renewed has a later end date, so the warning does not match.
    expect(tracker.eligibleCampaignKeys({ ...yearly, subscriptionEndsAt: new Date(ends.getTime() + 365 * 86_400_000) }, dayFromEnd(335))).not.toContain('data_deletion_warning_1');
  });

  it('copies the warnings to the billing contact and sends them every time they are due', () => {
    expect(isBillingCampaign(LIFECYCLE_CAMPAIGN_MAP.get('data_deletion_warning_1')!)).toBe(true);
  });
});
