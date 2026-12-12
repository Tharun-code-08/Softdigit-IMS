import { WhatsAppIntakeDocType } from '@prisma/client';
import { TurnBudgetExceeded } from '../agent-platform/ai/provider/ai-provider.interface';
import { IntakeExtractionService } from './intake-extraction.service';

const MODEL = 'anthropic.claude-opus-5-5';
const CARD = '{"name":"Sri Murugan Traders","phone":"9840012345"}';
const doc = (over: Record<string, unknown> = {}) => ({
  id: 'doc-1',
  companyId: 'company-1',
  docType: WhatsAppIntakeDocType.VISITING_CARD,
  mediaKey: 'tenant-company-1/doc-1.jpg',
  mediaMime: 'image/jpeg',
  senderUserId: 'user-1',
  ...over,
});
const usageOf = (costInput = 1000) => ({ model: MODEL, provider: 'bedrock', attempt: 1, round: 0, inputTokens: costInput, outputTokens: 50, cacheReadTokens: 0, cacheWrite5mTokens: 0, cacheWrite1hTokens: 0, estimated: false });

function setup(opts: { quota?: unknown; reserve?: unknown; replies?: string[]; spendThrows?: boolean } = {}) {
  const hold = { reservationId: 'res-1', spend: jest.fn(() => { if (opts.spendThrows) throw new TurnBudgetExceeded(); }) };
  const allowance = {
    reserve: jest.fn().mockResolvedValue(opts.reserve ?? { allowed: true, hold }),
    settle: jest.fn().mockResolvedValue(undefined),
  };
  const usage = { check: jest.fn().mockResolvedValue(opts.quota ?? { allowed: true }), record: jest.fn().mockResolvedValue(undefined) };
  const guardrails = { gate: jest.fn().mockResolvedValue({ allowed: true, tenant: { mode: 'normal', monthlyCostCentsLimit: null } }), tighten: jest.fn((s: unknown) => s) };
  const replies = [...(opts.replies ?? [CARD])];
  const runConversation = jest.fn(async (req: { onUsage?: (u: unknown) => void }) => {
    req.onUsage?.(usageOf());
    return { text: replies.shift() ?? '{}', model: MODEL };
  });
  const vision = { model: MODEL, provider: { isConfigured: () => true, runConversation } };
  const storage = { readBuffer: jest.fn().mockResolvedValue(Buffer.from('jpeg')) };
  const settings = { forCompany: jest.fn().mockResolvedValue({ dailyRequestLimit: 100 }) };
  const service = new IntakeExtractionService(storage as never, guardrails as never, usage as never, settings as never, allowance as never, vision as never);
  return { service, allowance, usage, runConversation, hold, storage };
}

describe('IntakeExtractionService: the same limits as a chat turn', () => {
  it('reads the document, holds the sender’s allowance while it does and releases it after', async () => {
    const t = setup();
    const result = await t.service.extract(doc());
    expect(result.ok).toBe(true);
    expect(t.usage.check).toHaveBeenCalledWith('company-1', expect.anything());
    expect(t.allowance.reserve).toHaveBeenCalledWith('user-1', 'doc-1');
    expect(t.hold.spend).toHaveBeenCalled();
    expect(t.allowance.settle).toHaveBeenCalledWith('res-1');
  });

  it('does not read, or charge, when the workspace’s AI limit is reached', async () => {
    const t = setup({ quota: { allowed: false, reason: 'monthly_cost' } });
    const result = await t.service.extract(doc());
    expect(result).toMatchObject({ ok: false, reason: 'limit' });
    expect(t.runConversation).not.toHaveBeenCalled();
    expect(t.allowance.reserve).not.toHaveBeenCalled();
    expect(t.storage.readBuffer).not.toHaveBeenCalled();
  });

  it('does not read when the sender has used the month’s allowance, and says when it starts again', async () => {
    const t = setup({ reserve: { allowed: false, reason: 'quota_reached', view: { resetsAt: '2026-12-31T18:30:00.000Z' } } });
    const result = await t.service.extract(doc());
    expect(result).toMatchObject({ ok: false, reason: 'limit' });
    expect((result as { reply: string }).reply).toMatch(/allowance.*1 January|1 January.*/);
    expect(t.runConversation).not.toHaveBeenCalled();
    expect(t.allowance.settle).not.toHaveBeenCalled();
  });

  it('asks the sender to try again when another of their requests is still being answered', async () => {
    const t = setup({ reserve: { allowed: false, reason: 'turn_in_progress', view: { resetsAt: '2026-12-31T18:30:00.000Z' } } });
    const result = await t.service.extract(doc());
    expect(result).toMatchObject({ ok: false, reason: 'limit' });
    expect((result as { reply: string }).reply).toMatch(/still being answered/);
  });

  it('checks the workspace limit only when the sender is not a known user (a customer’s receipt)', async () => {
    const t = setup();
    const result = await t.service.extract(doc({ senderUserId: null }));
    expect(result.ok).toBe(true);
    expect(t.usage.check).toHaveBeenCalled();
    expect(t.allowance.reserve).not.toHaveBeenCalled();
  });

  it('makes no second paid call after the first used up what the sender had left', async () => {
    const t = setup({ replies: ['not json', CARD], spendThrows: true });
    const result = await t.service.extract(doc());
    expect(result).toMatchObject({ ok: false, reason: 'unreadable' });
    expect(t.runConversation).toHaveBeenCalledTimes(1);
    expect(t.allowance.settle).toHaveBeenCalledWith('res-1');
  });

  it('retries once, as before, while the sender still has allowance', async () => {
    const t = setup({ replies: ['not json', CARD] });
    const result = await t.service.extract(doc());
    expect(result.ok).toBe(true);
    expect(t.runConversation).toHaveBeenCalledTimes(2);
  });
});
