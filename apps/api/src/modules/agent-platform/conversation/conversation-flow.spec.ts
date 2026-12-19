import { ChannelLinkStatus } from '@prisma/client';
import { TenantContext } from '@/common/tenant/tenant-context';
import { ConversationService } from './conversation.service';

const link = { id: 'link-1', companyId: 'c1', userId: 'u1', status: ChannelLinkStatus.ACTIVE, phoneNumber: '919800000001' };
const conversation = { id: 'conv-1', userChannelLinkId: 'link-1' };
const response = (over: Record<string, unknown> = {}) => JSON.stringify({ flow_token: 'tok-1', name: 'Rice', selling_price: '450', ...over });
const tick = async () => {
  for (let i = 0; i < 6; i += 1) await new Promise((resolve) => setImmediate(resolve));
};

function build(options: { seen?: boolean; link?: unknown; taken?: unknown; withFlows?: boolean } = {}) {
  const created: Array<Record<string, unknown>> = [];
  const prisma: Record<string, unknown> = {
    $transaction: jest.fn(async (arg: unknown) => (typeof arg === 'function' ? await (arg as (tx: unknown) => unknown)(prisma) : await Promise.all(arg as Promise<unknown>[]))),
    $executeRaw: jest.fn().mockResolvedValue(0),
    message: {
      findUnique: jest.fn().mockResolvedValue(options.seen ? { id: 'old' } : null),
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
        created.push(data);
        return { id: 'msg-1' };
      }),
    },
    userChannelLink: { findUnique: jest.fn().mockResolvedValue(options.link === undefined ? link : options.link) },
    conversation: { findFirst: jest.fn().mockResolvedValue(conversation), update: jest.fn().mockResolvedValue(conversation), create: jest.fn().mockResolvedValue(conversation) },
  };
  const links = { touchLastSeen: jest.fn().mockResolvedValue(undefined) };
  const session = { id: 's1', companyId: 'c1', flowKey: 'add_product' };
  const flowSessions = { consume: jest.fn().mockResolvedValue(options.taken ?? { ok: true, session }) };
  const seenContext: Array<ReturnType<typeof TenantContext.get>> = [];
  const flowAnswers = {
    handle: jest.fn(async () => {
      seenContext.push(TenantContext.get());
      return { body: '🆕 New product draft' };
    }),
  };
  const service = new ConversationService(
    prisma as never, links as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never, null, null,
    ...(options.withFlows === false ? [null, null] : [flowSessions as never, flowAnswers as never]),
  );
  const queued = jest.fn().mockResolvedValue(undefined);
  (service as unknown as { queueReply: unknown }).queueReply = queued;
  const inbound = (over: Record<string, unknown> = {}) => TenantContext.runWithSystemAccess(async () => {
    await service.handleInboundFlow({ waMessageId: 'wamid.F1', from: link.phoneNumber, responseJson: response(), timestamp: new Date(), ...over });
    await tick();
  });
  return { inbound, prisma: prisma as { message: { create: jest.Mock } }, created, flowSessions, flowAnswers, seenContext, queued, session };
}

describe('ConversationService.handleInboundFlow', () => {
  it('takes the form once, then makes the draft inside the person’s company with no system access, and replies', async () => {
    const h = build();
    await h.inbound();
    expect(h.flowSessions.consume).toHaveBeenCalledWith('tok-1', link.phoneNumber);
    expect(h.flowAnswers.handle).toHaveBeenCalledWith(link, conversation, h.session, { name: 'Rice', selling_price: '450' });
    expect(h.seenContext[0]).toEqual({ companyId: 'c1', inRLSTx: false, systemAccess: false });
    expect(h.queued).toHaveBeenCalledWith(conversation, { body: '🆕 New product draft' });
  });

  it('keeps in the chat only that a form came in, never what was in it', async () => {
    const h = build();
    await h.inbound();
    expect(h.created[0]).toMatchObject({ body: '[form answered]', waMessageId: 'wamid.F1' });
    expect(JSON.stringify(h.created)).not.toContain('tok-1');
    expect(JSON.stringify(h.created)).not.toContain('Rice');
  });

  it('a message Meta delivers twice is taken once', async () => {
    const h = build({ seen: true });
    await h.inbound();
    expect(h.flowSessions.consume).not.toHaveBeenCalled();
    expect(h.flowAnswers.handle).not.toHaveBeenCalled();
    expect(h.queued).not.toHaveBeenCalled();
  });

  it('an unknown or inactive number is ignored, and says nothing', async () => {
    for (const unknown of [null, { ...link, status: ChannelLinkStatus.REVOKED }]) {
      const h = build({ link: unknown });
      await h.inbound();
      expect(h.flowSessions.consume).not.toHaveBeenCalled();
      expect(h.queued).not.toHaveBeenCalled();
    }
  });

  it('something that is not a form’s answer gets a line, and uses up no session', async () => {
    const h = build();
    await h.inbound({ responseJson: 'not json' });
    expect(h.flowSessions.consume).not.toHaveBeenCalled();
    expect(h.queued).toHaveBeenCalledWith(conversation, { body: expect.stringContaining('start again') });
  });

  it.each([
    ['unknown', 'start again'],
    ['expired', 'too long'],
    ['cancelled', 'newer form'],
  ])('a form that is %s is told so, and no draft is made', async (reason, words) => {
    const h = build({ taken: { ok: false, reason } });
    await h.inbound();
    expect(h.flowAnswers.handle).not.toHaveBeenCalled();
    expect(h.queued).toHaveBeenCalledWith(conversation, { body: expect.stringContaining(words) });
  });

  it.each(['used', 'other_number'])('a form that is %s gets no reply at all', async (reason) => {
    const h = build({ taken: { ok: false, reason } });
    await h.inbound();
    expect(h.flowAnswers.handle).not.toHaveBeenCalled();
    expect(h.queued).not.toHaveBeenCalled();
  });

  it('does nothing when forms are not set up', async () => {
    const h = build({ withFlows: false });
    await h.inbound();
    expect(h.prisma.message.create).not.toHaveBeenCalled();
    expect(h.queued).not.toHaveBeenCalled();
  });
});
