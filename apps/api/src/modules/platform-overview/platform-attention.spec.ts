import { LifecycleStage } from '@prisma/client';
import { healthReason, maskPhone, renewalBucket, weekOf } from './platform-attention.service';

describe('Control Center attention helpers', () => {
  const now = new Date('2027-03-10T12:00:00Z');
  const inDays = (d: number) => new Date(now.getTime() + d * 86_400_000);

  it('puts renewals in the 7, 15 and 30 day buckets and nothing past 30 or already past', () => {
    expect(renewalBucket(inDays(3), now)).toBe(7);
    expect(renewalBucket(inDays(7), now)).toBe(7);
    expect(renewalBucket(inDays(12), now)).toBe(15);
    expect(renewalBucket(inDays(29), now)).toBe(30);
    expect(renewalBucket(inDays(31), now)).toBeNull();
    expect(renewalBucket(inDays(-1), now)).toBeNull();
  });

  it('gives each health stage a reason from its snapshot', () => {
    const base = { lastLoginAt: inDays(-20), loginCount30d: 1, featuresUsed: { login: true, product_created: true, gr_posted: false }, trialProgressPct: 29 };
    expect(healthReason({ ...base, lifecycleStage: LifecycleStage.AT_RISK }, now)).toBe('20 days since sign-in; 2 features used');
    expect(healthReason({ ...base, lifecycleStage: LifecycleStage.TRIAL }, now)).toBe('Trial 29% set up (2 of 7 steps); 20 days since sign-in');
    expect(healthReason({ ...base, lastLoginAt: null, lifecycleStage: LifecycleStage.AT_RISK }, now)).toBe('no sign-in recorded; 2 features used');
    expect(healthReason({ ...base, loginCount30d: 6, lifecycleStage: LifecycleStage.ENGAGED }, now)).toBe('6 sign-ins in 30 days; 2 features used');
  });

  it('groups sign-ups by the Monday of their week (UTC)', () => {
    expect(weekOf(new Date('2027-03-10T12:00:00Z'))).toBe('2027-03-08'); // Wednesday
    expect(weekOf(new Date('2027-03-14T23:59:00Z'))).toBe('2027-03-08'); // Sunday
    expect(weekOf(new Date('2027-03-15T00:00:00Z'))).toBe('2027-03-15'); // Monday
  });

  it('shows only the last four digits of a requested number', () => {
    expect(maskPhone('+919876543210')).toBe('•••••••••3210');
  });
});
