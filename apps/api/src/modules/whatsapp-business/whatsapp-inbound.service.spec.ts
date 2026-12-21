import { consentReply, failureReason, keywordText, statusesBefore, WhatsAppInboundService } from './whatsapp-inbound.service';

const COMPANY = '11111111-1111-4111-8111-111111111111';

function setup() {
  const prisma = {
    documentWhatsAppOutbox: {
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findMany: jest.fn().mockResolvedValue([{ customerId: 'cust-1' }]),
      findFirst: jest.fn().mockResolvedValue(null),
      count: jest.fn().mockResolvedValue(0),
    },
    channelAccount: { findMany: jest.fn().mockResolvedValue([]) },
    whatsAppDocumentSettings: {
      findUnique: jest.fn().mockResolvedValue({ optedOutNumbers: ['910000000001'] }),
      upsert: jest.fn().mockResolvedValue({}),
    },
    customerContactChannel: {
      findMany: jest.fn().mockResolvedValue([]),
      findUnique: jest.fn().mockResolvedValue(null),
      upsert: jest.fn().mockResolvedValue({}),
    },
    company: { findUnique: jest.fn().mockResolvedValue({ companyName: 'Ram Stores' }), findMany: jest.fn().mockResolvedValue([]) },
  };
  const business = {
    workspaceOfNumber: jest.fn().mockResolvedValue(COMPANY),
    isSharedNumber: jest.fn((id: string) => id === '7000007'),
    platformSender: jest.fn().mockReturnValue(null),
    sharedCredentials: jest.fn().mockResolvedValue({ phoneNumberId: '7000007', accessToken: 'shared-token' }),
    credentialsFor: jest.fn().mockResolvedValue({ companyId: COMPANY, wabaId: 'w', phoneNumberId: '2000002', accessToken: 'token' }),
  };
  const graph = { sendText: jest.fn().mockResolvedValue('wamid.reply') };
  return {
    service: new WhatsAppInboundService(prisma as never, business as never, graph as never, (() => {
      const store = new Map<string, string>();
      return {
        get: async (k: string) => store.get(k) ?? null,
        set: async (k: string, v: string) => {
          store.set(k, v);
          return 'OK';
        },
        del: async (k: string) => {
          store.delete(k);
          return 1;
        },
      };
    })() as never),
    prisma,
    business,
    graph,
  };
}

describe('delivery report helpers', () => {
  it('never moves a message back', () => {
    expect(statusesBefore('DELIVERED')).toEqual(['QUEUED', 'SENT']);
    expect(statusesBefore('READ')).toEqual(['QUEUED', 'SENT', 'DELIVERED']);
    expect(statusesBefore('SENT')).toEqual(['QUEUED']);
    expect(statusesBefore('FAILED')).toEqual(['QUEUED', 'SENT']);
  });

  it('uses Meta’s most specific reason', () => {
    expect(failureReason({ errors: [{ code: 131026, title: 'Message undeliverable', error_data: { details: 'Not on WhatsApp' } }] })).toBe('Not on WhatsApp (131026)');
    expect(failureReason({})).toBe('WhatsApp could not deliver the message.');
  });

  it('reads keywords from text and quick-reply buttons', () => {
    expect(keywordText({ type: 'text', text: { body: 'STOP' } })).toBe('STOP');
    expect(keywordText({ type: 'button', button: { text: 'Stop' } })).toBe('Stop');
    expect(keywordText({ type: 'image' })).toBeNull();
    expect(consentReply('OPT_OUT', 'Ram Stores')).toContain('Reply START');
  });
});

describe('WhatsAppInboundService', () => {
  it('ticks a send as delivered, only from an earlier state', async () => {
    const { service, prisma } = setup();
    await service.handleChange({ metadata: { phone_number_id: '2000002' }, statuses: [{ id: 'wamid.1', status: 'delivered', timestamp: '1796465529' }] });
    expect(prisma.documentWhatsAppOutbox.updateMany).toHaveBeenCalledWith({
      where: { companyId: COMPANY, providerMessageId: 'wamid.1', status: { in: ['QUEUED', 'SENT'] } },
      data: { status: 'DELIVERED', deliveredAt: new Date(1796465529 * 1000) },
    });
  });

  it('records why Meta could not deliver', async () => {
    const { service, prisma } = setup();
    await service.recordStatus(COMPANY, { id: 'wamid.1', status: 'failed', errors: [{ code: 131049, message: 'Not delivered to keep engagement healthy' }] });
    expect(prisma.documentWhatsAppOutbox.updateMany.mock.calls[0][0].data).toEqual({ status: 'FAILED', lastError: 'Not delivered to keep engagement healthy (131049)' });
  });

  it('ignores numbers that are no workspace’s', async () => {
    const { service, prisma, business } = setup();
    business.workspaceOfNumber.mockResolvedValue(null);
    await service.handleChange({ metadata: { phone_number_id: '9' }, statuses: [{ id: 'wamid.1', status: 'read' }] });
    expect(prisma.documentWhatsAppOutbox.updateMany).not.toHaveBeenCalled();
  });

  it('opts the customer out on STOP and confirms it to them', async () => {
    const { service, prisma, graph } = setup();
    await service.handleChange({ metadata: { phone_number_id: '2000002' }, messages: [{ from: '919876543210', type: 'text', text: { body: ' stop ' } }] });
    expect(prisma.customerContactChannel.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { customerId_channel: { customerId: 'cust-1', channel: 'WHATSAPP' } },
        create: expect.objectContaining({ consentState: 'OPTED_OUT', address: '919876543210', companyId: COMPANY }),
      }),
    );
    expect(graph.sendText).toHaveBeenCalledWith('2000002', 'token', '919876543210', expect.stringContaining('no longer get messages from Ram Stores'));
  });

  it('leaves ordinary messages and unknown senders alone', async () => {
    const { service, prisma, graph } = setup();
    await service.handleMessage(COMPANY, { from: '919876543210', type: 'text', text: { body: 'Thanks, received' } });
    prisma.documentWhatsAppOutbox.findMany.mockResolvedValue([]);
    await service.handleMessage(COMPANY, { from: '910000000000', type: 'text', text: { body: 'STOP' } });
    expect(prisma.customerContactChannel.upsert).not.toHaveBeenCalled();
    expect(graph.sendText).not.toHaveBeenCalled();
  });

  it('keeps a walk-in buyer’s STOP and START by number', async () => {
    const { service, prisma, graph } = setup();
    prisma.documentWhatsAppOutbox.findMany.mockResolvedValue([]);
    prisma.documentWhatsAppOutbox.count.mockResolvedValue(1);
    await service.handleMessage(COMPANY, { from: '919488300000', type: 'text', text: { body: 'STOP' } });
    expect(prisma.whatsAppDocumentSettings.upsert.mock.calls[0][0].update).toEqual({ optedOutNumbers: ['910000000001', '919488300000'] });
    expect(prisma.customerContactChannel.upsert).not.toHaveBeenCalled();
    expect(graph.sendText).toHaveBeenCalledTimes(1);
    prisma.whatsAppDocumentSettings.findUnique.mockResolvedValue({ optedOutNumbers: ['910000000001', '919488300000'] });
    await service.handleMessage(COMPANY, { from: '919488300000', type: 'text', text: { body: 'START' } });
    expect(prisma.whatsAppDocumentSettings.upsert.mock.calls[1][0].update).toEqual({ optedOutNumbers: ['910000000001'] });
  });

  it('never throws into the webhook', async () => {
    const { service, business } = setup();
    business.workspaceOfNumber.mockRejectedValue(new Error('database down'));
    await expect(service.handleChange({ metadata: { phone_number_id: '2000002' } })).resolves.toBeUndefined();
  });
});

describe('WhatsAppInboundService on the default sender', () => {
  const SHOP_A = '33333333-3333-4333-8333-333333333333';
  const SHOP_B = '44444444-4444-4444-8444-444444444444';
  const OWN_NUMBER_SHOP = '55555555-5555-4555-8555-555555555555';
  const metadata = { phone_number_id: '7000007' };

  it('ticks a delivery on the send of whichever workspace made it', async () => {
    const { service, prisma, business } = setup();
    prisma.documentWhatsAppOutbox.findFirst.mockResolvedValue({ companyId: SHOP_B });
    await service.handleChange({ metadata, statuses: [{ id: 'wamid.7', status: 'read', timestamp: '1796465529' }] });
    expect(prisma.documentWhatsAppOutbox.updateMany.mock.calls[0][0].where).toMatchObject({ companyId: SHOP_B, providerMessageId: 'wamid.7' });
    // Not the number's owner.
    expect(business.workspaceOfNumber).not.toHaveBeenCalled();
  });

  it('ignores a report for a message no workspace sent', async () => {
    const { service, prisma } = setup();
    await service.handleChange({ metadata, statuses: [{ id: 'wamid.unknown', status: 'read' }] });
    expect(prisma.documentWhatsAppOutbox.updateMany).not.toHaveBeenCalled();
  });

  it('applies a STOP to every shop that reached the person from it, and confirms once', async () => {
    const { service, prisma, graph } = setup();
    prisma.documentWhatsAppOutbox.findMany.mockImplementation(({ distinct }: { distinct?: string[] }) =>
      Promise.resolve(
        distinct?.[0] === 'companyId'
          ? [{ companyId: SHOP_A }, { companyId: SHOP_B }, { companyId: OWN_NUMBER_SHOP }]
          : [{ customerId: 'cust-1' }],
      ),
    );
    // This one sends from its own number, so a reply to the shared one is not about it.
    prisma.channelAccount.findMany.mockResolvedValue([{ companyId: OWN_NUMBER_SHOP }]);
    prisma.company.findMany.mockResolvedValue([{ companyName: 'Ram Stores' }, { companyName: 'Sri Traders' }]);

    await service.handleChange({ metadata, messages: [{ from: '919876543210', type: 'text', text: { body: 'STOP' } }] });

    const created = prisma.customerContactChannel.upsert.mock.calls.map((call) => call[0].create.companyId);
    expect(created).toEqual([SHOP_A, SHOP_B]);
    expect(prisma.company.findMany.mock.calls[0][0].where).toEqual({ id: { in: [SHOP_A, SHOP_B] } });
    expect(graph.sendText).toHaveBeenCalledTimes(1);
    expect(graph.sendText).toHaveBeenCalledWith('7000007', 'shared-token', '919876543210', expect.stringContaining('from Ram Stores, Sri Traders'));
  });

  it('says nothing to someone no shop has messaged', async () => {
    const { service, prisma, graph } = setup();
    prisma.documentWhatsAppOutbox.findMany.mockResolvedValue([]);
    await service.handleChange({ metadata, messages: [{ from: '910000000000', type: 'text', text: { body: 'STOP' } }] });
    expect(prisma.customerContactChannel.upsert).not.toHaveBeenCalled();
    expect(graph.sendText).not.toHaveBeenCalled();
  });
});
