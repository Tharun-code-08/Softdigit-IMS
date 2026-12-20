import { ChatMessageStatus } from '@prisma/client';
import { ConversationProcessor } from './conversation.processor';

const link = {
  id: 'link-1',
  userId: 'u1',
  companyId: 'c1',
  channel: 'WHATSAPP',
  phoneNumber: '919999000111',
  status: 'ACTIVE',
};

function buildHarness(messageStatus: ChatMessageStatus = ChatMessageStatus.QUEUED) {
  const message = {
    id: 'out-1',
    conversationId: 'conv-1',
    direction: 'OUT',
    type: 'text',
    body: 'reply body',
    payload: null,
    status: messageStatus,
    waMessageId: null,
    error: null,
    conversation: { id: 'conv-1', userChannelLink: link },
  };
  const prisma = {
    message: {
      findUnique: jest.fn().mockResolvedValue(message),
      update: jest.fn().mockResolvedValue(message),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
  };
  const adapter = {
    isConfigured: jest.fn().mockReturnValue(true),
    sendText: jest.fn().mockResolvedValue({ providerMessageId: 'wamid-out-1' }),
    sendInteractive: jest.fn().mockResolvedValue({ providerMessageId: 'wamid-out-1' }),
  };
  const failures = { record: jest.fn().mockResolvedValue(undefined) };
  const metrics = {
    bullJobDuration: { labels: jest.fn().mockReturnValue({ observe: jest.fn() }) },
  };

  const conversations = { applyBufferedDeliveryOnSend: jest.fn().mockResolvedValue(undefined) };
  const processor = new ConversationProcessor(
    conversations as never,
    prisma as never,
    adapter as never,
    failures as never,
    metrics as never,
  );
  return { prisma, adapter, processor, conversations };
}

function makeJob(data: Record<string, unknown> = { messageId: 'out-1' }) {
  return { data, name: 'send-text' } as never;
}

type CallableProcessor = {
  handle: (job: unknown) => Promise<{ sent: boolean; providerMessageId?: string | null }>;
};

/** `handle` is private; tests call it through this narrow typed adapter. */
function callable(processor: ConversationProcessor): CallableProcessor {
  return processor as unknown as CallableProcessor;
}

describe('ConversationProcessor outbound reliability (fix #8)', () => {
  it('skips messages already in a terminal delivery status', async () => {
    const h = buildHarness(ChatMessageStatus.READ);
    const result = await callable(h.processor).handle(makeJob());
    expect(result.sent).toBe(false);
    expect(h.adapter.sendText).not.toHaveBeenCalled();
  });

  it('stops retrying and records DELIVERY_UNKNOWN when the send outcome is unknown (timeout)', async () => {
    const h = buildHarness();
    h.adapter.sendText.mockRejectedValueOnce(Object.assign(new Error('The operation was aborted'), { name: 'AbortError' }));
    await expect(callable(h.processor).handle(makeJob())).rejects.toThrow();

    expect(h.prisma.message.update).toHaveBeenCalledWith({
      where: { id: 'out-1' },
      data: {
        status: ChatMessageStatus.DELIVERY_UNKNOWN,
        error: expect.stringContaining('Send outcome unknown'),
      },
    });
    // Never resent: the terminal-state skip includes DELIVERY_UNKNOWN.
    const terminal = buildHarness(ChatMessageStatus.DELIVERY_UNKNOWN);
    expect(await callable(terminal.processor).handle(makeJob())).toEqual({ sent: false });
    expect(terminal.adapter.sendText).not.toHaveBeenCalled();
  });

  it('never downgrades a reconciled state on late job-failure callbacks', async () => {
    const h = buildHarness();
    await h.processor.onFailed(
      { data: { messageId: 'out-1' }, processedOn: Date.now() } as never,
      new Error('bullmq stall'),
    );
    // The guard excludes the terminal reconciliation state from failing.
    expect(h.prisma.message.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'out-1',
        status: {
          notIn: [
            ChatMessageStatus.SENT,
            ChatMessageStatus.DELIVERED,
            ChatMessageStatus.READ,
            ChatMessageStatus.DELIVERY_UNKNOWN,
          ],
        },
      },
      data: expect.objectContaining({ status: ChatMessageStatus.FAILED }),
    });
  });

  it('treats a network-level fetch failure as ambiguous', async () => {
    const h = buildHarness();
    h.adapter.sendText.mockRejectedValueOnce(new TypeError('fetch failed'));
    await expect(callable(h.processor).handle(makeJob())).rejects.toThrow(/outcome unknown/i);
    expect(h.prisma.message.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: ChatMessageStatus.DELIVERY_UNKNOWN }),
      }),
    );
  });

  it('lets a definite provider rejection propagate for normal retry', async () => {
    const h = buildHarness();
    h.adapter.sendText.mockRejectedValueOnce(new Error('Meta send failed (500): boom'));
    await expect(callable(h.processor).handle(makeJob())).rejects.toThrow(/Meta send failed/);
    expect(h.prisma.message.update).not.toHaveBeenCalled();
  });

  it('marks SENT on a successful send', async () => {
    const h = buildHarness();
    const result = await callable(h.processor).handle(makeJob());
    expect(result.sent).toBe(true);
    expect(h.prisma.message.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: ChatMessageStatus.SENT, waMessageId: 'wamid-out-1' }),
      }),
    );
  });
});
