import { createHmac } from 'crypto';
import { isPlatformNumber, WhatsAppWebhookController } from './whatsapp-webhook.controller';

describe('isPlatformNumber', () => {
  it('passes events received on the platform number to the assistant', () => {
    expect(isPlatformNumber('111', '111')).toBe(true);
  });

  it('keeps events for a workspace’s own number away from the assistant', () => {
    expect(isPlatformNumber('222', '111')).toBe(false);
    expect(isPlatformNumber('222', '')).toBe(false);
  });

  it('treats an event without a receiving number as the platform’s', () => {
    expect(isPlatformNumber(undefined, '111')).toBe(true);
  });
});

describe('WhatsAppWebhookController.receive', () => {
  function call(value: Record<string, unknown>) {
    const body = { object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value }] }] };
    const raw = Buffer.from(JSON.stringify(body));
    const signature = `sha256=${createHmac('sha256', 'secret').update(raw).digest('hex')}`;
    const config = { get: (key: string) => ({ WHATSAPP_APP_SECRET: 'secret', WHATSAPP_PHONE_NUMBER_ID: '111' })[key] };
    const conversations = { handleInboundText: jest.fn(), handleInboundFlow: jest.fn() };
    const inbound = {
      handleChange: jest.fn(),
      recordPlatformStatuses: jest.fn(),
      claimPlatformConsent: jest.fn().mockImplementation(async (message: { text?: { body?: string } }) => message.text?.body === 'STOP'),
    };
    const controller = new WhatsAppWebhookController(config as never, conversations as never, inbound as never);
    return { run: () => controller.receive({ rawBody: raw, body } as never, signature), conversations, inbound };
  }

  it('hands a workspace number’s events to customer documents, not the assistant', async () => {
    const value = { metadata: { phone_number_id: '222' }, messages: [{ from: '919876543210', type: 'text', text: { body: 'STOP' } }] };
    const { run, conversations, inbound } = call(value);
    await run();
    expect(inbound.handleChange).toHaveBeenCalledWith(value);
    expect(conversations.handleInboundText).not.toHaveBeenCalled();
  });

  it('keeps the platform number’s messages for the assistant', async () => {
    const { run, conversations, inbound } = call({ metadata: { phone_number_id: '111' }, messages: [{ from: '91', type: 'text', text: { body: 'hi' } }] });
    await run();
    expect(conversations.handleInboundText).toHaveBeenCalled();
    expect(inbound.handleChange).not.toHaveBeenCalled();
  });
  it('passes delivery reports on the platform number to documents, and keeps a claimed STOP from the assistant', async () => {
    const statuses = [{ id: 'wamid.doc', status: 'delivered' }];
    const { run, conversations, inbound } = call({ metadata: { phone_number_id: '111' }, statuses, messages: [{ from: '91', type: 'text', text: { body: 'STOP' } }] });
    await run();
    expect(inbound.recordPlatformStatuses).toHaveBeenCalledWith(statuses);
    expect(conversations.handleInboundText).not.toHaveBeenCalled();
  });

  it('delivers a row picked from a list like a button tap: its id is the text', async () => {
    const { run, conversations } = call({
      metadata: { phone_number_id: '111' },
      messages: [{ id: 'wamid.1', from: '91', type: 'interactive', interactive: { type: 'list_reply', list_reply: { id: 'menu:reports', title: 'Reports' } } }],
    });
    await run();
    expect(conversations.handleInboundText).toHaveBeenCalledWith(expect.objectContaining({ waMessageId: 'wamid.1', from: '91', text: 'menu:reports' }));
  });

  it('still delivers a button tap by its id', async () => {
    const { run, conversations } = call({
      metadata: { phone_number_id: '111' },
      messages: [{ id: 'wamid.2', from: '91', type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: 'approve #4', title: 'Approve' } } }],
    });
    await run();
    expect(conversations.handleInboundText).toHaveBeenCalledWith(expect.objectContaining({ text: 'approve #4' }));
  });

  it('ignores a list pick with no id', async () => {
    const { run, conversations } = call({ metadata: { phone_number_id: '111' }, messages: [{ from: '91', type: 'interactive', interactive: { type: 'list_reply', list_reply: {} } }] });
    await run();
    expect(conversations.handleInboundText).not.toHaveBeenCalled();
  });
  it('hands a finished form to the conversation, with the answer exactly as Meta sent it', async () => {
    const responseJson = JSON.stringify({ flow_token: 'tok-1', name: 'Rice' });
    const { run, conversations } = call({
      metadata: { phone_number_id: '111' },
      messages: [{ id: 'wamid.F', from: '91', type: 'interactive', interactive: { type: 'nfm_reply', nfm_reply: { name: 'flow', body: 'Sent', response_json: responseJson } } }],
    });
    await run();
    expect(conversations.handleInboundFlow).toHaveBeenCalledWith(expect.objectContaining({ waMessageId: 'wamid.F', from: '91', responseJson }));
    expect(conversations.handleInboundText).not.toHaveBeenCalled();
  });

  it('ignores a form reply with no answer in it', async () => {
    const { run, conversations } = call({ metadata: { phone_number_id: '111' }, messages: [{ from: '91', type: 'interactive', interactive: { type: 'nfm_reply', nfm_reply: { name: 'flow' } } }] });
    await run();
    expect(conversations.handleInboundFlow).not.toHaveBeenCalled();
  });
});
