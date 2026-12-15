import { SubscriptionLifecycleProcessor } from './subscription-lifecycle.processor';

jest.mock('./plan-switch', () => ({ applyDuePlanSwitches: jest.fn().mockResolvedValue([]) }));

describe('SubscriptionLifecycleProcessor when mail is not set up', () => {
  it('still records shop health and ends expired trials, and sends nothing', async () => {
    const engagement = { runDailySnapshot: jest.fn().mockResolvedValue({ processed: 3 }), expireTrialsPastEnd: jest.fn().mockResolvedValue(['c1', 'c2']) };
    const orchestrator = { resolveOwnerEmail: jest.fn(), onTrialExpired: jest.fn() };
    const lifecycleMail = { sendCampaignEmail: jest.fn() };
    const prisma = { company: { findMany: jest.fn() } };
    const processor = new SubscriptionLifecycleProcessor(
      prisma as never,
      { isConfigured: () => false } as never,
      engagement as never,
      lifecycleMail as never,
      orchestrator as never,
      { isEnabled: jest.fn() } as never,
    );
    const result = await processor.process({} as never);
    expect(engagement.runDailySnapshot).toHaveBeenCalledTimes(1);
    expect(engagement.expireTrialsPastEnd).toHaveBeenCalledTimes(1);
    expect(orchestrator.onTrialExpired).not.toHaveBeenCalled();
    expect(lifecycleMail.sendCampaignEmail).not.toHaveBeenCalled();
    expect(result).toEqual({ sent: 0, skipped: 'SMTP not configured', trialsEnded: 2 });
  });
});
