import { z } from 'zod';
export const RESOURCES = ['api_requests', 'storage_bytes', 'workflow_executions', 'background_jobs', 'concurrent_jobs', 'user_seats', 'integrations', 'transactions'] as const;
export const policySchema = z.strictObject({
  limit: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).nullable(),
  period: z.enum(['day', 'month', 'billing', 'lifetime']),
  mode: z.enum(['informational', 'warning', 'soft', 'hard']),
  warningPercent: z.number().int().min(1).max(100).default(80),
});
export const policiesSchema = z.partialRecord(z.enum(RESOURCES), policySchema).superRefine((value, ctx) => {
  if (value.storage_bytes && value.storage_bytes.period !== 'lifetime') ctx.addIssue({ code: 'custom', path: ['storage_bytes', 'period'], message: 'Storage capacity is a lifetime gauge, not a resetting consumption period' });
});
export const planPoliciesSchema = z.partialRecord(z.enum(['TRIAL', 'PRO', 'PLUS']), policiesSchema);
export const ratePolicySchema = z.union([
  z.number().int().positive().max(1000000000).transform((limit) => ({ limit, windowSeconds: 60 })),
  z.strictObject({ limit: z.number().int().positive().max(1000000000), windowSeconds: z.number().int().min(1).max(86400) }),
]);
export const planRatesSchema = z.partialRecord(z.enum(['TRIAL', 'PRO', 'PLUS']), ratePolicySchema);
export const operationalPoliciesSchema = z.partialRecord(z.enum(['api_requests', 'api_errors_percent', 'api_p95_ms', 'workflow_failures', 'job_failures', 'integration_failures']), z.strictObject({ threshold: z.number().int().positive().max(1000000000), minimumSamples: z.number().int().positive().max(1000000000).default(10), severity: z.enum(['WARNING', 'CRITICAL']).default('WARNING') }).nullable()).superRefine((value, ctx) => {
  if (value.api_errors_percent && value.api_errors_percent.threshold > 100) ctx.addIssue({ code: 'custom', message: 'Error percentage cannot exceed 100', path: ['api_errors_percent', 'threshold'] });
});
export type QuotaPolicy = z.infer<typeof policySchema>;
export const LATENCY_BUCKETS = [5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000, 30000, 60000, 2147483647] as const;
export function latencyLowerBound(upper: number) {
  const index = LATENCY_BUCKETS.indexOf(upper as typeof LATENCY_BUCKETS[number]);
  return index > 0 ? LATENCY_BUCKETS[index - 1] + 1 : 0;
}
/** Calendar UTC days, including today; shared across dashboard report categories. */
export function usageFromDays(days: number, now = new Date()) {
  const from = new Date(now.getTime() - (days - 1) * 86400000); from.setUTCHours(0, 0, 0, 0); return from;
}
export type BillingWindow = { billingCycle: 'MONTHLY' | 'YEARLY' | null; paidActivatedAt: Date | null; createdAt: Date };
export function quotaPeriod(policy: QuotaPolicy, now: Date, billing?: BillingWindow) {
  if (policy.period === 'billing') {
    if (!billing?.billingCycle) throw new Error('Billing-period policy requires an established billing cycle');
    const anchor = billing.paidActivatedAt ?? billing.createdAt;
    const step = billing.billingCycle === 'YEARLY' ? 12 : 1;
    const boundary = (offset: number) => {
      const target = new Date(Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth() + offset, 1));
      const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
      target.setUTCDate(Math.min(anchor.getUTCDate(), last));
      target.setUTCHours(anchor.getUTCHours(), anchor.getUTCMinutes(), anchor.getUTCSeconds(), anchor.getUTCMilliseconds());
      return target;
    };
    let offset = Math.floor(((now.getUTCFullYear() - anchor.getUTCFullYear()) * 12 + now.getUTCMonth() - anchor.getUTCMonth()) / step) * step;
    if (boundary(offset) > now) offset -= step;
    return { start: boundary(offset), end: boundary(offset + step) };
  }
  const start = policy.period === 'lifetime' ? new Date(0) : new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), policy.period === 'month' ? 1 : now.getUTCDate()));
  const end = policy.period === 'lifetime' ? null : policy.period === 'month' ? new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)) : new Date(start.getTime() + 86400000);
  return { start, end };
}
export function quotaDecision(policy: QuotaPolicy, used: bigint, quantity: bigint) {
  if (policy.limit === null) return { blocked: false, warning: false, remaining: null };
  const limit = BigInt(policy.limit);
  return { blocked: policy.mode === 'hard' && used + quantity > limit, warning: policy.mode !== 'informational' && (used + quantity) * 100n >= limit * BigInt(policy.warningPercent), remaining: (used >= limit ? 0n : limit - used).toString() };
}

export const usageInputSchema = z.strictObject({
  companyId: z.uuid(), eventKey: z.string().regex(/^[A-Za-z0-9_:-]{1,200}$/), category: z.enum(['api', 'job', 'workflow', 'storage', 'user', 'transaction', 'integration']),
  metric: z.string().regex(/^[a-z][a-z0-9_]{0,63}$/), quantity: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).default(1),
  durationMs: z.number().int().nonnegative().max(2147483647).default(0),
  dimensions: z.strictObject({ endpoint: z.string().regex(/^[A-Za-z0-9_.: -]{1,150}$/).optional(), method: z.enum(['GET','POST','PUT','PATCH','DELETE','HEAD','OPTIONS']).optional(), status: z.number().int().min(0).max(599).optional(), latencyBucket: z.number().int().min(1).max(2147483647).optional(), jobType: z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/).optional(), operationId: z.string().regex(/^[a-f0-9]{64}$/).optional(), attemptId: z.uuid().optional(), outcome: z.enum(['started','completed','failed','cancelled','retried','unknown']).optional() }),
  correlationId: z.uuid().nullable().optional(), actorId: z.uuid().nullable().optional(),
});
export type UsageInput = z.input<typeof usageInputSchema>;
