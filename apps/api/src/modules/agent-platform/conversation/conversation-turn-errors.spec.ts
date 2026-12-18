import { ChannelLinkStatus } from '@prisma/client';
import { TenantContext } from '@/common/tenant/tenant-context';
import { REPLIES } from '../ai/ai-orchestrator.service';
import { ConversationService } from './conversation.service';

const link = { id: 'link-1', companyId: 'c1', userId: 'u1', status: ChannelLinkStatus.ACTIVE, phoneNumber: '919800000001' };
const conversation = { id: 'conv-1', companyId: 'c1', userChannelLinkId: 'link-1' };

const tick = async () => {
  for (let i = 0; i < 10; i += 1) await new Promise((resolve) => setImmediate(resolve));
};

function build() {
  const prisma: Record<string, any> = {
    $executeRaw: jest.fn().mockResolvedValue(0),
    $transaction: jest.fn(async (arg: unknown) => (typeof arg === 'function' ? await (arg as (tx: unknown) => unknown)(prisma) : await Promise.all(arg as Promise<unknown>[]))),
    message: { findUnique: jest.fn().mockResolvedValue(null), create: jest.fn().mockResolvedValue({ id: 'msg-1' }) },
    userChannelLink: { findUnique: jest.fn().mockResolvedValue(link) },
    conversation: { findFirst: jest.fn().mockResolvedValue(conversation), create: jest.fn().mockResolvedValue(conversation), update: jest.fn().mockResolvedValue(conversation) },
  };
  const links = { touchLastSeen: jest.fn().mockResolvedValue(undefined) };
  const outbox = { queueReply: jest.fn().mockResolvedValue(undefined), queueText: jest.fn().mockResolvedValue(undefined) };
  const summarization = { maybeSummarize: jest.fn().mockResolvedValue(undefined) };
  const orchestrator = { busy: jest.fn().mockResolvedValue(false), switchedOff: jest.fn().mockResolvedValue(false) };
  const photos = { hasWaitingPhotos: jest.fn().mockResolvedValue(false), markAsNote: jest.fn().mockResolvedValue(undefined) };
  const flowSessions = { consume: jest.fn().mockResolvedValue({ ok: true, session: { id: 's1', flowKey: 'add_product' } }) };
  const flowAnswers = { handle: jest.fn().mockResolvedValue({ body: 'done' }) };
  const none = {} as never;
  const service = new ConversationService(
    prisma as never,
    links as never,
    none,
    orchestrator as never,
    none,
    none,
    { detect: () => null } as never,
    summarization as never,
    none,
    none,
    { detect: () => false } as never,
    outbox as never,
    photos as never,
    none,
    null,
    null,
    flowSessions as never,
    flowAnswers as never,
    null,
  );
  return { service, prisma, outbox, summarization, flowSessions, flowAnswers };
}

function replyFails(service: ConversationService, err: Error): void {
  (service as unknown as { buildReply: unknown }).buildReply = jest.fn().mockRejectedValue(err);
}

describe('a WhatsApp turn that fails before answering', () => {
  it('still tells the person, once, through the outbox', async () => {
    const h = build();
    replyFails(h.service, new Error('database restarting'));
    await TenantContext.runWithSystemAccess(() => h.service.handleInboundText({ waMessageId: 'wamid.1', from: link.phoneNumber, text: 'what is low?', timestamp: new Date() }));
    await tick();
    expect(h.outbox.queueReply).not.toHaveBeenCalled();
    expect(h.outbox.queueText).toHaveBeenCalledWith(conversation, REPLIES.failure);
  });

  it('says the same when the reply itself could not be queued', async () => {
    const h = build();
    (h.service as unknown as { buildReply: unknown }).buildReply = jest.fn().mockResolvedValue({ body: 'ok' });
    h.outbox.queueReply.mockRejectedValue(new Error('redis down'));
    await TenantContext.runWithSystemAccess(() => h.service.handleInboundText({ waMessageId: 'wamid.1', from: link.phoneNumber, text: 'what is low?', timestamp: new Date() }));
    await tick();
    expect(h.outbox.queueText).toHaveBeenCalledWith(conversation, REPLIES.failure);
  });

  it('says nothing extra when the reply went out and only the summary failed', async () => {
    const h = build();
    (h.service as unknown as { buildReply: unknown }).buildReply = jest.fn().mockResolvedValue({ body: 'ok' });
    h.summarization.maybeSummarize.mockRejectedValue(new Error('summary provider down'));
    await TenantContext.runWithSystemAccess(() => h.service.handleInboundText({ waMessageId: 'wamid.1', from: link.phoneNumber, text: 'what is low?', timestamp: new Date() }));
    await tick();
    expect(h.outbox.queueReply).toHaveBeenCalledWith(conversation, { body: 'ok' });
    expect(h.outbox.queueText).not.toHaveBeenCalled();
  });

  it('a form answer that fails gets the same one line', async () => {
    const h = build();
    h.flowAnswers.handle.mockRejectedValue(new Error('draft failed'));
    await TenantContext.runWithSystemAccess(() =>
      h.service.handleInboundFlow({ waMessageId: 'wamid.F1', from: link.phoneNumber, responseJson: JSON.stringify({ flow_token: 'tok-1', name: 'Rice' }), timestamp: new Date() }),
    );
    await tick();
    expect(h.outbox.queueText).toHaveBeenCalledWith(conversation, REPLIES.failure);
  });
});

describe('Meta delivering the same message twice', () => {
  it('a redelivered text is a quiet no-op, not an error turn', async () => {
    const h = build();
    h.prisma.message.create.mockRejectedValueOnce({ code: 'P2002' });
    await TenantContext.runWithSystemAccess(() => h.service.handleInboundText({ waMessageId: 'wamid.1', from: link.phoneNumber, text: 'what is low?', timestamp: new Date() }));
    await tick();
    expect(h.outbox.queueReply).not.toHaveBeenCalled();
    expect(h.outbox.queueText).not.toHaveBeenCalled();
  });

  it('a redelivered form answer is not consumed again', async () => {
    const h = build();
    h.prisma.message.create.mockRejectedValueOnce({ code: 'P2002' });
    await TenantContext.runWithSystemAccess(() =>
      h.service.handleInboundFlow({ waMessageId: 'wamid.F1', from: link.phoneNumber, responseJson: JSON.stringify({ flow_token: 'tok-1' }), timestamp: new Date() }),
    );
    expect(h.flowSessions.consume).not.toHaveBeenCalled();
    expect(h.flowAnswers.handle).not.toHaveBeenCalled();
  });

  it('a redelivered sticker or video does not get the same help text twice', async () => {
    const h = build();
    h.prisma.message.create.mockRejectedValueOnce({ code: 'P2002' });
    await TenantContext.runWithSystemAccess(() => h.service.handleInboundMedia({ waMessageId: 'wamid.V1', from: link.phoneNumber, mediaType: 'video', timestamp: new Date() }));
    expect(h.outbox.queueText).not.toHaveBeenCalled();
  });

  it('a real save failure is not mistaken for a duplicate', async () => {
    const h = build();
    h.prisma.message.create.mockRejectedValueOnce(new Error('connection reset'));
    await expect(TenantContext.runWithSystemAccess(() => h.service.handleInboundText({ waMessageId: 'wamid.1', from: link.phoneNumber, text: 'hi', timestamp: new Date() }))).rejects.toThrow('connection reset');
  });
});
