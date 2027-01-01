import { DEFAULT_RETRY_POLICY, RETRY_POLICY, retryPolicyFor } from './queue-registry.service';

describe('retry policy', () => {
  it('allows retry only on queues whose jobs are safe to run twice', () => {
    const allowed = Object.entries(RETRY_POLICY).filter(([, p]) => p.retry).map(([q]) => q).sort();
    expect(allowed).toEqual(['crm-automations', 'crm-bin', 'crm-deal-quotations', 'crm-follow-ups', 'crm-inbox', 'data-imports', 'exports', 'hr-document-cleanup', 'hr-faces-clean-up', 'hr-job-upkeep', 'hr-leave-credits', 'hr-punch-cleanup', 'hr-request-upkeep', 'platform-checks', 'support-sweep']);
  });

  it('refuses queues that send, bill, post to the ledger or call providers', () => {
    for (const q of ['notifications', 'document-email', 'platform-mail', 'marketing-mail', 'whatsapp', 'webhook-delivery', 'einvoice', 'recurring-journals', 'customer-subscriptions', 'payment-reminders']) {
      expect(retryPolicyFor(q).retry).toBe(false);
      expect(retryPolicyFor(q).why.length).toBeGreaterThan(10);
    }
  });

  it('refuses any queue nobody has checked', () => {
    expect(retryPolicyFor('a-queue-added-next-month')).toBe(DEFAULT_RETRY_POLICY);
    expect(DEFAULT_RETRY_POLICY.retry).toBe(false);
    // Not fooled by prototype keys.
    expect(retryPolicyFor('constructor').retry).toBe(false);
  });
});
