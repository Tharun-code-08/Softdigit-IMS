import { UnauthorizedException } from '@nestjs/common';
import { WhatsAppIntakeSenderKind } from '@prisma/client';
import { createHmac } from 'crypto';
import { WhatsAppWebhookController } from '../agent-platform/channels/whatsapp/whatsapp-webhook.controller';
import { IntakeService } from './intake.service';
import { fakePrisma, type FakePrisma } from './__fixtures__/fake-prisma';
import imagePayload from './__fixtures__/meta-image-message.json';
import listReplyPayload from './__fixtures__/meta-list-reply.json';
import shopPayload from './__fixtures__/meta-shop-number-image.json';
import unknownPayload from './__fixtures__/meta-unknown-number.json';

const SECRET = 'test-app-secret';
const COMPANY = '00000000-0000-4000-8000-000000000001';
const STAFF = '919840011111';
const CUSTOMER = '919840033333';

function sign(raw: Buffer, secret = SECRET) {
  return `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`;
}

/** The real webhook controller and engine, with an in-memory database and the queue and senders faked. */
function setup(options: { enabled?: boolean } = {}) {
  const prisma: FakePrisma = fakePrisma();
  void prisma.whatsAppIntakeSettings.create({ data: { companyId: COMPANY, enabled: options.enabled ?? true, allowCustomers: true, autoConfirmTypes: [] } });
  const queue = { add: jest.fn().mockResolvedValue({}) };
  const senders = {
    identify: jest.fn(async (channelKey: string, phone: string, companyId: string | null) => {
      if (channelKey === 'platform' && phone === STAFF) return { companyId: COMPANY, kind: WhatsAppIntakeSenderKind.STAFF, userId: 'user-1', customerId: null };
      if (channelKey === '222' && companyId === COMPANY && phone === CUSTOMER) return { companyId: COMPANY, kind: WhatsAppIntakeSenderKind.CUSTOMER, userId: null, customerId: 'cust-1' };
      return null;
    }),
  };
  const engine = new IntakeService(prisma as never, {} as never, senders as never, {} as never, {} as never, {} as never, {} as never, {} as never, queue as never);
  const config = { get: (key: string) => ({ WHATSAPP_APP_SECRET: SECRET, WHATSAPP_PHONE_NUMBER_ID: '111' })[key] };
  const conversations = { handleInboundText: jest.fn(), handleInboundFile: jest.fn(), handleInboundMedia: jest.fn() };
  const inbound = {
    handleChange: jest.fn(),
    workspaceOf: jest.fn(async (id: string) => (id === '222' ? COMPANY : null)),
    recordPlatformStatuses: jest.fn(),
    claimPlatformConsent: jest.fn().mockResolvedValue(false),
  };
  // The CRM inbox is not part of this setup: only the engine is found.
  const moduleRef = { get: jest.fn((token: { name?: string }) => (token?.name === 'IntakeService' ? engine : null)) };
  const controller = new WhatsAppWebhookController(config as never, conversations as never, inbound as never, moduleRef as never);
  const deliver = (payload: unknown, signature?: string) => {
    const raw = Buffer.from(JSON.stringify(payload));
    return controller.receive({ rawBody: raw, body: JSON.parse(raw.toString()) } as never, signature ?? sign(raw));
  };
  return { prisma, queue, senders, conversations, inbound, deliver };
}

describe('WhatsApp document engine: webhook (recorded Meta payloads)', () => {
  it('takes a signed photo from a linked staff number and queues it, answering Meta at once', async () => {
    const { deliver, queue, conversations, prisma } = setup();
    await expect(deliver(imagePayload)).resolves.toEqual({ received: true });
    expect(queue.add).toHaveBeenCalledTimes(1);
    expect(queue.add).toHaveBeenCalledWith(
      'inbound',
      expect.objectContaining({ kind: 'inbound', type: 'image', mediaId: '1479537139650973', mimeType: 'image/jpeg', from: STAFF, channelKey: 'platform', companyId: COMPANY }),
      expect.objectContaining({ jobId: expect.not.stringContaining(':') }),
    );
    // Not also handed to the assistant, and nothing slow (download, AI) ran in the webhook.
    expect(conversations.handleInboundFile).not.toHaveBeenCalled();
    expect(prisma.whatsAppIntakeDocument.rows).toHaveLength(0);
    expect(prisma.whatsAppIntakeMessage.rows).toHaveLength(1);
  });

  it('refuses a payload whose signature does not match, before reading it', async () => {
    const { deliver, queue, conversations } = setup();
    const raw = Buffer.from(JSON.stringify(imagePayload));
    await expect(deliver(imagePayload, sign(raw, 'wrong-secret'))).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(deliver(imagePayload, 'sha256=00')).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(deliver(imagePayload, '')).rejects.toBeInstanceOf(UnauthorizedException);
    expect(queue.add).not.toHaveBeenCalled();
    expect(conversations.handleInboundFile).not.toHaveBeenCalled();
  });

  it('drops a webhook retry of the same message (one job, one document)', async () => {
    const { deliver, queue } = setup();
    await deliver(imagePayload);
    await deliver(imagePayload);
    await deliver(imagePayload);
    expect(queue.add).toHaveBeenCalledTimes(1);
  });

  it('never processes a photo from an unknown number (it goes where it went before)', async () => {
    const { deliver, queue, conversations, prisma } = setup();
    await deliver(unknownPayload);
    expect(queue.add).not.toHaveBeenCalled();
    expect(prisma.whatsAppIntakeMessage.rows).toHaveLength(0);
    // The assistant's own unknown-number handling answers it, as before the engine.
    expect(conversations.handleInboundFile).toHaveBeenCalledTimes(1);
  });

  it('leaves photos to the assistant while the workspace has the engine switched off', async () => {
    const { deliver, queue, conversations } = setup({ enabled: false });
    await deliver(imagePayload);
    expect(queue.add).not.toHaveBeenCalled();
    expect(conversations.handleInboundFile).toHaveBeenCalledTimes(1);
  });

  it('takes a tap on the "What is this?" list', async () => {
    const { deliver, queue, conversations } = setup();
    await deliver(listReplyPayload);
    expect(queue.add).toHaveBeenCalledWith('inbound', expect.objectContaining({ type: 'choice', choiceId: 'wi:type:PURCHASE_BILL' }), expect.anything());
    expect(conversations.handleInboundText).not.toHaveBeenCalled();
  });

  it('on a shop’s own number, takes a customer’s receipt and leaves STOP and delivery reports as before', async () => {
    const { deliver, queue, inbound } = setup();
    await deliver(shopPayload);
    expect(queue.add).toHaveBeenCalledWith('inbound', expect.objectContaining({ channelKey: '222', type: 'document', mimeType: 'application/pdf', from: CUSTOMER }), expect.anything());
    expect(inbound.handleChange).toHaveBeenCalledTimes(1);
    const passed = inbound.handleChange.mock.calls[0][0];
    expect(passed.messages.map((m: { type: string }) => m.type)).toEqual(['text']);
    expect(passed.statuses).toHaveLength(1);
  });

  it('stops reading a number that sends too much (per-number rate limit)', async () => {
    const { deliver, queue } = setup();
    for (let i = 0; i < 35; i++) {
      const payload = JSON.parse(JSON.stringify(imagePayload));
      payload.entry[0].changes[0].value.messages[0].id = `wamid.burst${i}`;
      await deliver(payload);
    }
    expect(queue.add).toHaveBeenCalledTimes(30);
  });
});
