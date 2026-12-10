import type { AiConversationRequest } from '../provider/ai-provider.interface';

/** Test double for UserAllowanceService (excluded from the build by its *spec.ts name; not a test file itself). */
/** The person's allowance, with room: every turn is held and settled. */
export function allowanceMock(overrides: { allowed?: boolean; reason?: 'quota_reached' | 'turn_in_progress'; spend?: jest.Mock; startPercent?: number } = {}) {
  const spend = overrides.spend ?? jest.fn();
  return {
    reserve: jest.fn().mockResolvedValue(
      overrides.allowed === false
        ? { allowed: false, reason: overrides.reason ?? 'quota_reached', view: { percentUsed: 100, state: 'reached', resetsAt: '2027-01-31T18:30:00.000Z' } }
        : { allowed: true, hold: { reservationId: 'res-1', startPercent: overrides.startPercent ?? 0, spend } },
    ),
    settle: jest.fn().mockResolvedValue(undefined),
    view: jest.fn().mockResolvedValue({ percentUsed: 100, state: 'reached', resetsAt: '2027-01-31T18:30:00.000Z' }),
    hasRoom: jest.fn().mockResolvedValue(true),
  };
}

/** What a real provider does after each call: reports its usage (one call, no cache tokens). */
export function reportUsage(req: AiConversationRequest, provider: string, usage: { inputTokens: number; outputTokens: number }): void {
  req.onUsage?.({ model: req.model, provider, attempt: 1, round: 0, ...usage, cacheReadTokens: 0, cacheWrite5mTokens: 0, cacheWrite1hTokens: 0, estimated: false });
}
