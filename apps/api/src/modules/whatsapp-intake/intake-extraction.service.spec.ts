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

function setup(opts: { quota?: unknown; reserve?: unknown; replies?: string[]; spendThrows?: boolean; fails?: Error; readsPdfs?: boolean; aiOff?: boolean } = {}) {
  const hold = { reservationId: 'res-1', spend: jest.fn(() => { if (opts.spendThrows) throw new TurnBudgetExceeded(); }) };
  const allowance = {
    reserve: jest.fn().mockResolvedValue(opts.reserve ?? { allowed: true, hold }),
    settle: jest.fn().mockResolvedValue(undefined),
  };
  const usage = { check: jest.fn().mockResolvedValue(opts.quota ?? { allowed: true }), record: jest.fn().mockResolvedValue(undefined) };
  const guardrails = { gate: jest.fn().mockResolvedValue(opts.aiOff ? { allowed: false, reason: 'tenant_paused' } : { allowed: true, tenant: { mode: 'normal', monthlyCostCentsLimit: null } }), tighten: jest.fn((s: unknown) => s) };
  const replies = [...(opts.replies ?? [CARD])];
  const runConversation = jest.fn(async (req: { onUsage?: (u: unknown) => void }) => {
    if (opts.fails) throw opts.fails;
    req.onUsage?.(usageOf());
    return { text: replies.shift() ?? '{}', model: MODEL };
  });
  const vision = { model: MODEL, provider: { isConfigured: () => true, runConversation, ...(opts.readsPdfs === undefined ? {} : { readsPdfs: () => opts.readsPdfs }) } };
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

describe('IntakeExtractionService: what the model does not take', () => {
  const pdf = { mediaKey: 'tenant-company-1/doc-1.pdf', mediaMime: 'application/pdf' };

  it('tells the sender to take a photo in place of a PDF, before anything is counted', async () => {
    const t = setup({ readsPdfs: false });
    const words = 'PDFs cannot be read right now. Take a photo of the page.';
    expect(await t.service.extract(doc(pdf))).toMatchObject({ ok: false, reason: 'unavailable', message: words, reply: words });
    expect(t.usage.check).not.toHaveBeenCalled();
    expect(t.allowance.reserve).not.toHaveBeenCalled();
    expect(t.runConversation).not.toHaveBeenCalled();
    expect((await t.service.extract(doc())).ok).toBe(true);
  });

  it('does not ask for a photo that would not be read either, with AI off for the workspace', async () => {
    const result = await setup({ readsPdfs: false, aiOff: true }).service.extract(doc(pdf));
    expect(result).toMatchObject({ ok: false, reason: 'unavailable' });
    expect(result).not.toHaveProperty('reply');
  });

  it('reads a PDF with a model that takes them', async () => {
    for (const readsPdfs of [true, undefined]) expect((await setup({ readsPdfs }).service.extract(doc(pdf))).ok).toBe(true);
  });

  it('answers at once when the model is ended, and leaves any other failure to the next try of the job', async () => {
    const ended = setup({ fails: Object.assign(new Error('This model version has reached the end of its life.'), { name: 'ResourceNotFoundException' }) });
    expect(await ended.service.extract(doc())).toMatchObject({ ok: false, reason: 'unavailable', message: 'Reading documents is not available right now.' });
    expect(ended.runConversation).toHaveBeenCalledTimes(1);
    expect(ended.allowance.settle).toHaveBeenCalledWith('res-1');

    const busy = setup({ fails: Object.assign(new Error('Too many requests'), { name: 'ThrottlingException' }) });
    await expect(busy.service.extract(doc())).rejects.toThrow('Too many requests');
    expect(busy.allowance.settle).toHaveBeenCalledWith('res-1');
  });
});
