import { CLOSED_ON_REQUEST_REASON } from '../../common/auth/account-deletion';
import { EngagementTrackerService } from './engagement-tracker.service';
import { SubscriptionLifecycleProcessor } from './subscription-lifecycle.processor';

jest.mock('./plan-switch', () => ({ applyDuePlanSwitches: jest.fn().mockResolvedValue([]) }));

const closed = { suspendedAt: new Date('2027-01-01T00:00:00Z'), suspendedReason: CLOSED_ON_REQUEST_REASON };
const heldBySupport = { suspendedAt: new Date('2027-01-01T00:00:00Z'), suspendedReason: 'Unpaid' };
const open = { suspendedAt: null, suspendedReason: null };

describe('plan mail to a workspace its owner closed', () => {
  it('ends its trial like any other, and leaves it out of the "trial ended" mail', async () => {
    const updateMany = jest.fn(async () => ({ count: 3 }));
    const prisma = { company: { findMany: jest.fn(async () => [{ id: 'closed', ...closed }, { id: 'held', ...heldBySupport }, { id: 'open', ...open }]), updateMany } };
    await expect(new EngagementTrackerService(prisma as never).expireTrialsPastEnd(new Date('2027-02-01T00:00:00Z'))).resolves.toEqual(['held', 'open']);
    expect(updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: { in: ['closed', 'held', 'open'] } } }));
  });

  it('sends it no campaign', async () => {
    const company = (id: string, state: object) => ({ id, companyName: id, subscriptionEndsAt: null, platformMarketingOptOut: false, ...state });
    const prisma = {
      company: { findMany: jest.fn(async () => [company('closed', closed), company('open', open)]) },
      companyEngagementSnapshot: { findMany: jest.fn(async () => []) },
    };
    const engagement = { runDailySnapshot: jest.fn(async () => undefined), expireTrialsPastEnd: jest.fn(async () => []), eligibleCampaignKeys: jest.fn(() => ['renewal_7d']) };
    const orchestrator = { sendPaymentFollowUps: jest.fn(async () => ({ sent: 0, failed: 0 })), resolveOwnerEmail: jest.fn(async () => ({ email: 'o@x.test', companyName: 'X' })) };
    const lifecycleMail = { sendCampaignEmail: jest.fn(async () => ({ sent: true })) };
    const processor = new SubscriptionLifecycleProcessor(prisma as never, { isConfigured: () => true } as never, engagement as never, lifecycleMail as never, orchestrator as never, { isEnabled: jest.fn() } as never);
    await processor.process({} as never);
    expect(lifecycleMail.sendCampaignEmail).toHaveBeenCalledTimes(1);
    expect(lifecycleMail.sendCampaignEmail).toHaveBeenCalledWith(expect.objectContaining({ companyId: 'open' }));
  });
});
