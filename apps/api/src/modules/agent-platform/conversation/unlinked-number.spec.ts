import { ConversationService, LINK_FAILED_REPLY } from './conversation.service';
import { WhatsAppOutboxService } from './whatsapp-outbox.service';

/** Messages from a number with no account: a failed link try gets help, anything else stays unanswered. */
function build(redeemed: unknown = null) {
  const prisma = {
    message: { findUnique: jest.fn().mockResolvedValue(null), create: jest.fn().mockResolvedValue({ id: 'm1' }) },
    userChannelLink: { findUnique: jest.fn().mockResolvedValue(null) },
    conversation: { findFirst: jest.fn().mockResolvedValue({ id: 'conv1' }), create: jest.fn(), update: jest.fn().mockResolvedValue({ id: 'conv1' }) },
    $executeRaw: jest.fn().mockResolvedValue(0),
    $transaction: jest.fn(((arg: unknown) => (typeof arg === 'function' ? (arg as (tx: unknown) => unknown)(prisma) : Promise.all(arg as Promise<unknown>[]))) as never),
  };
  const links = { redeemLinkToken: jest.fn().mockResolvedValue(redeemed) };
  const queue = { add: jest.fn() };
  const adapter = { isConfigured: jest.fn(() => true), sendText: jest.fn().mockResolvedValue({ providerMessageId: 'w1' }) };
  const none = {} as never;
  const outbox = new WhatsAppOutboxService(prisma as never, queue as never);
  const service = new ConversationService(prisma as never, links as never, none, none, none, none, none, none, adapter as never, none, none, outbox, none, none);
  return { service, links, adapter, queue };
}

const inbound = (text: string) => ({ waMessageId: `wamid.${text}`, from: '919876543210', text });

describe('Messages from a number that is not linked', () => {
  it('replies with help when the link code does not work', async () => {
    const { service, links, adapter } = build(null);
    await service.handleInboundText(inbound('LINK V1-ABCD2345'));
    expect(links.redeemLinkToken).toHaveBeenCalledWith('919876543210', 'V1-ABCD2345');
    expect(adapter.sendText).toHaveBeenCalledWith({ to: '919876543210', body: LINK_FAILED_REPLY });
  });

  it('replies with help when "LINK" is followed by something that is not a code', async () => {
    const { service, links, adapter } = build(null);
    await service.handleInboundText(inbound('link my number please'));
    expect(links.redeemLinkToken).not.toHaveBeenCalled();
    expect(adapter.sendText).toHaveBeenCalledWith({ to: '919876543210', body: LINK_FAILED_REPLY });
  });

  it('stays silent for anything else, so strangers learn nothing', async () => {
    const { service, adapter } = build(null);
    await service.handleInboundText(inbound('hello'));
    await service.handleInboundText(inbound('LINKED?'));
    expect(adapter.sendText).not.toHaveBeenCalled();
  });

  it('does not fail the webhook when the reply cannot be sent', async () => {
    const { service, adapter } = build(null);
    adapter.sendText.mockRejectedValueOnce(new Error('Meta down'));
    await expect(service.handleInboundText(inbound('LINK V1-ABCD2345'))).resolves.toBeUndefined();
  });

  it('a working code still links and greets through the conversation', async () => {
    const { service, adapter, queue } = build({ device: { id: 'd1' }, link: { id: 'l1', userId: 'u1', companyId: 'c1' } });
    await service.handleInboundText(inbound('LINK V1-ABCD2345'));
    expect(adapter.sendText).not.toHaveBeenCalled();
    expect(queue.add).toHaveBeenCalledWith('send-text', expect.anything());
  });
});
