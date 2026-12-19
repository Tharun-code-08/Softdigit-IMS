import { ChannelLinkStatus } from '@prisma/client';
import { TenantContext } from '@/common/tenant/tenant-context';
import { REPLIES } from '../ai/ai-orchestrator.service';
import { ConversationService } from './conversation.service';

// WhatsApp text turns, including "approve #N", must run inside the linked company with row-level security on.
const link = { id: 'link-1', companyId: 'c1', userId: 'u1', status: ChannelLinkStatus.ACTIVE, phoneNumber: '919800000001' };
const conversation = { id: 'conv-1', userChannelLinkId: 'link-1' };

describe('ConversationService: text turns on WhatsApp keep to the linked company', () => {
  it('runs the reply with the linked company and no system access', async () => {
    const seen: Array<ReturnType<typeof TenantContext.get>> = [];
    const prisma: Record<string, unknown> = {
      $transaction: jest.fn(async (arg: unknown) => (typeof arg === 'function' ? await (arg as (tx: unknown) => unknown)(prisma) : await Promise.all(arg as Promise<unknown>[]))),
      $executeRaw: jest.fn().mockResolvedValue(0),
      message: { findUnique: jest.fn().mockResolvedValue(null), create: jest.fn().mockResolvedValue({ id: 'msg-1' }) },
      userChannelLink: { findUnique: jest.fn().mockResolvedValue(link) },
      conversation: { findFirst: jest.fn().mockResolvedValue(conversation), update: jest.fn().mockResolvedValue(conversation), create: jest.fn().mockResolvedValue(conversation) },
    };
    const links = { touchLastSeen: jest.fn().mockResolvedValue(undefined) };
    const service = new ConversationService(
      prisma as never, links as never, {} as never, { busy: jest.fn().mockResolvedValue(false), switchedOff: jest.fn().mockResolvedValue(false) } as never, {} as never, {} as never, { detect: () => null } as never, { maybeSummarize: jest.fn().mockResolvedValue(undefined) } as never, {} as never, {} as never, { detect: () => false } as never, {} as never, { hasWaitingPhotos: jest.fn().mockResolvedValue(false) } as never, {} as never,
    );
    const reply = jest.fn(async () => {
      seen.push(TenantContext.get());
      return { body: 'ok' };
    });
    (service as unknown as { buildReply: unknown }).buildReply = reply;
    (service as unknown as { queueReply: unknown }).queueReply = jest.fn().mockResolvedValue(undefined);

    // The webhook calls this with system access, as production does.
    await TenantContext.runWithSystemAccess(async () => {
      await service.handleInboundText({ waMessageId: 'wamid.9', from: link.phoneNumber, text: 'approve #7', timestamp: new Date() });
      for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setImmediate(resolve));
    });

    expect(reply).toHaveBeenCalledTimes(1);
    expect(seen[0]).toEqual({ companyId: 'c1', inRLSTx: false, systemAccess: false });
  });

  it('answers nothing but the alert commands while AI is switched off for the workspace', async () => {
    const orchestrator = { switchedOff: jest.fn().mockResolvedValue(true), respond: jest.fn() };
    const commands = { detect: (text: string) => (text === 'stop' ? 'stop' : null), execute: jest.fn().mockResolvedValue({ body: 'Alerts stopped' }) };
    const intents = { resolveButtonId: jest.fn(), match: jest.fn() };
    const service = new ConversationService(
      {} as never, {} as never, intents as never, orchestrator as never, {} as never, {} as never, commands as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never,
    );
    const reply = (text: string) =>
      (service as unknown as { buildReply: (...a: unknown[]) => Promise<{ body: string }> }).buildReply(link, conversation, text, 'msg-1');

    expect(await reply('what is low on stock?')).toEqual({ body: REPLIES.switchedOff });
    expect(await reply('approve #7')).toEqual({ body: REPLIES.switchedOff });
    expect(await reply('stop')).toEqual({ body: 'Alerts stopped' });
    expect(intents.match).not.toHaveBeenCalled();
    expect(orchestrator.respond).not.toHaveBeenCalled();
  });
});
