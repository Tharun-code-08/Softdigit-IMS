import { z } from 'zod';
export const RESOURCES = ['api_requests', 'storage_bytes', 'workflow_executions', 'background_jobs', 'concurrent_jobs', 'user_seats', 'integrations', 'transactions'] as const;
export const policySchema = z.strictObject({
  limit: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).nullable(),
  period: z.enum(['day', 'month', 'lifetime']),
  mode: z.enum(['informational', 'warning', 'soft', 'hard']),
  warningPercent: z.number().int().min(1).max(100).default(80),
});
export const policiesSchema = z.partialRecord(z.enum(RESOURCES), policySchema);
export const planPoliciesSchema = z.partialRecord(z.enum(['TRIAL', 'PRO', 'PLUS']), policiesSchema);
export const planRatesSchema = z.partialRecord(z.enum(['TRIAL', 'PRO', 'PLUS']), z.number().int().positive().max(1000000000));
export const operationalPoliciesSchema = z.partialRecord(z.enum(['api_requests', 'api_errors_percent', 'api_p95_ms', 'workflow_failures', 'job_failures', 'integration_failures']), z.strictObject({ threshold: z.number().int().positive().max(1000000000), minimumSamples: z.number().int().positive().max(1000000000).default(10), severity: z.enum(['WARNING', 'CRITICAL']).default('WARNING') }).nullable()).superRefine((value, ctx) => {
  if (value.api_errors_percent && value.api_errors_percent.threshold > 100) ctx.addIssue({ code: 'custom', message: 'Error percentage cannot exceed 100', path: ['api_errors_percent', 'threshold'] });
});
export type QuotaPolicy = z.infer<typeof policySchema>;
export function quotaPeriod(policy: QuotaPolicy, now: Date) {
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
