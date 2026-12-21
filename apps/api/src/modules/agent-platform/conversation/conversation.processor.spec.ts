import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { UnrecoverableError, type Job } from 'bullmq';
import { ConversationProcessor } from './conversation.processor';

const link = { id: 'link1', companyId: 'c1', phoneNumber: '919876543210', userId: 'u1' };
const user = { id: 'u1', companyId: 'c1', permissions: ['shop:read'] };

function build(options: { windowOpen?: boolean; message?: Record<string, unknown>; render?: jest.Mock } = {}) {
  const message = { id: 'm1', status: 'QUEUED', type: 'text', body: 'hello', payload: null, conversation: { userChannelLink: link }, ...options.message };
  const prisma = {
    message: {
      findUnique: jest.fn().mockResolvedValue(message),
      update: jest.fn().mockResolvedValue(undefined),
      findFirst: jest.fn().mockResolvedValue(options.windowOpen === false ? null : { id: 'in1' }),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
  };
  const adapter = {
    isConfigured: jest.fn().mockReturnValue(true),
    sendText: jest.fn().mockResolvedValue({ providerMessageId: 'wamid.T' }),
    sendInteractive: jest.fn().mockResolvedValue({ providerMessageId: 'wamid.I' }),
    sendList: jest.fn().mockResolvedValue({ providerMessageId: 'wamid.L' }),
    sendDocument: jest.fn().mockResolvedValue({ providerMessageId: 'wamid.D' }),
    sendFlow: jest.fn().mockResolvedValue({ providerMessageId: 'wamid.F' }),
  };
  const links = { buildRequestUser: jest.fn().mockResolvedValue(user) };
  const pdfs = { renderPdf: options.render ?? jest.fn().mockResolvedValue({ buffer: Buffer.from('%PDF'), filename: 'INV-42.pdf', contentType: 'application/pdf' }) };
  const redis = { set: jest.fn().mockResolvedValue('OK'), del: jest.fn().mockResolvedValue(1) };
  const processor = new ConversationProcessor(prisma as never, adapter as never, { record: jest.fn() } as never, { bullJobDuration: { labels: () => ({ observe: jest.fn() }) } } as never, links as never, pdfs as never, redis as never);
  const run = (name: string) => processor.process({ name, data: { messageId: 'm1' } } as Job<{ messageId: string }>);
  return { run, prisma, adapter, links, pdfs, redis, processor };
}

describe('ConversationProcessor: list messages', () => {
  const list = { buttonText: 'Open menu', rows: [{ id: 'menu:reports', title: 'Reports' }], sectionTitle: 'Softdigit' };

  it('sends the list and marks the message sent', async () => {
    const h = build({ message: { type: 'interactive-list', body: 'What next?', payload: { list } } });
    await expect(h.run('send-list')).resolves.toEqual({ sent: true, providerMessageId: 'wamid.L' });
    expect(h.adapter.sendList).toHaveBeenCalledWith({ to: link.phoneNumber, body: 'What next?', buttonText: 'Open menu', rows: list.rows, sectionTitle: 'Softdigit' });
    expect(h.prisma.message.update).toHaveBeenCalledWith({ where: { id: 'm1' }, data: expect.objectContaining({ status: 'SENT', waMessageId: 'wamid.L' }) });
  });

  it('does not retry when Meta’s 24-hour window is closed', async () => {
    const h = build({ windowOpen: false, message: { type: 'interactive-list', body: 'What next?', payload: { list } } });
    await expect(h.run('send-list')).rejects.toBeInstanceOf(UnrecoverableError);
    expect(h.adapter.sendList).not.toHaveBeenCalled();
  });

  it('falls back to text when the list has no rows', async () => {
    const h = build({ message: { type: 'interactive-list', body: 'What next?', payload: { list: { buttonText: 'x', rows: [] } } } });
    await h.run('send-list');
    expect(h.adapter.sendText).toHaveBeenCalledWith({ to: link.phoneNumber, body: 'What next?' });
  });
});

describe('ConversationProcessor: documents', () => {
  const document = { kind: 'invoice', id: 'inv-1' };
  const message = { type: 'document', body: 'Invoice INV-42', payload: { document } };

  it('makes the PDF as the linked person and sends it with its caption', async () => {
    const h = build({ message });
    await expect(h.run('send-document')).resolves.toEqual({ sent: true, providerMessageId: 'wamid.D' });
    expect(h.links.buildRequestUser).toHaveBeenCalledWith(link);
    expect(h.pdfs.renderPdf).toHaveBeenCalledWith(user, 'invoice', 'inv-1');
    expect(h.adapter.sendDocument).toHaveBeenCalledWith({ to: link.phoneNumber, buffer: Buffer.from('%PDF'), filename: 'INV-42.pdf', mimeType: 'application/pdf', caption: 'Invoice INV-42' });
  });

  it('checks the window before making anything', async () => {
    const h = build({ windowOpen: false, message });
    await expect(h.run('send-document')).rejects.toBeInstanceOf(UnrecoverableError);
    expect(h.pdfs.renderPdf).not.toHaveBeenCalled();
    expect(h.adapter.sendDocument).not.toHaveBeenCalled();
  });

  it('tells the person in a line, and does not retry, when they may not open the document', async () => {
    const h = build({ message, render: jest.fn().mockRejectedValue(new ForbiddenException('Missing permission')) });
    await expect(h.run('send-document')).rejects.toBeInstanceOf(UnrecoverableError);
    expect(h.adapter.sendText).toHaveBeenCalledWith({ to: link.phoneNumber, body: expect.stringContaining('may not open that document') });
    expect(h.adapter.sendDocument).not.toHaveBeenCalled();
  });

  it('an optional copy the person may not open is dropped without a word: the success was already said', async () => {
    const h = build({ message: { ...message, payload: { document: { ...document, optional: true } } }, render: jest.fn().mockRejectedValue(new ForbiddenException('Missing permission')) });
    await expect(h.run('send-document')).rejects.toBeInstanceOf(UnrecoverableError);
    expect(h.adapter.sendText).not.toHaveBeenCalled();
    expect(h.adapter.sendDocument).not.toHaveBeenCalled();
  });

  it('an optional copy is sent like any other when the person may open it', async () => {
    const h = build({ message: { ...message, payload: { document: { ...document, optional: true } } } });
    await expect(h.run('send-document')).resolves.toEqual({ sent: true, providerMessageId: 'wamid.D' });
  });

  it('says so when the document is gone', async () => {
    const h = build({ message, render: jest.fn().mockRejectedValue(new NotFoundException()) });
    await expect(h.run('send-document')).rejects.toBeInstanceOf(UnrecoverableError);
    expect(h.adapter.sendText).toHaveBeenCalledWith({ to: link.phoneNumber, body: expect.stringContaining('could not be found') });
  });

  it('lets an unexpected failure through so the send is retried', async () => {
    const h = build({ message, render: jest.fn().mockRejectedValue(new Error('browser crashed')) });
    await expect(h.run('send-document')).rejects.toThrow('browser crashed');
    expect(h.adapter.sendText).not.toHaveBeenCalled();
  });

  it('does not send for an account that is no longer active', async () => {
    const h = build({ message });
    h.links.buildRequestUser.mockResolvedValue(null);
    await expect(h.run('send-document')).rejects.toBeInstanceOf(UnrecoverableError);
    expect(h.pdfs.renderPdf).not.toHaveBeenCalled();
    expect(h.adapter.sendText).toHaveBeenCalledWith({ to: link.phoneNumber, body: expect.stringContaining('not active') });
  });
});

describe('ConversationProcessor: plain messages are unchanged', () => {
  it('still sends text as text and skips a message already sent', async () => {
    const h = build();
    await expect(h.run('send-text')).resolves.toEqual({ sent: true, providerMessageId: 'wamid.T' });
    const sent = build({ message: { status: 'SENT' } });
    await expect(sent.run('send-text')).resolves.toEqual({ sent: false });
  });

  it('does not retry when Meta’s 24-hour window is closed', async () => {
    const h = build({ windowOpen: false });
    await expect(h.run('send-text')).rejects.toBeInstanceOf(UnrecoverableError);
    expect(h.adapter.sendText).not.toHaveBeenCalled();
  });

  it('does not retry buttons outside the 24-hour window either', async () => {
    const h = build({ windowOpen: false, message: { type: 'interactive', body: 'What next?', payload: { buttons: [{ id: 'ok', text: 'OK' }] } } });
    await expect(h.run('send-interactive')).rejects.toBeInstanceOf(UnrecoverableError);
    expect(h.adapter.sendInteractive).not.toHaveBeenCalled();
    expect(h.adapter.sendText).not.toHaveBeenCalled();
  });

  it('one in-flight send claims the message, and a second worker waits instead of racing it', async () => {
    const h = build();
    h.redis.set.mockResolvedValueOnce('OK').mockResolvedValueOnce(null);
    await expect(h.run('send-text')).resolves.toEqual({ sent: true, providerMessageId: 'wamid.T' });
    await expect(h.run('send-text')).rejects.toThrow('still in flight');
    expect(h.adapter.sendText).toHaveBeenCalledTimes(1);
    expect(h.redis.del).toHaveBeenCalledWith('wa-send-inflight:m1');
  });

  it('still sends when Redis is unreachable', async () => {
    const h = build();
    h.redis.set.mockRejectedValue(new Error('redis down'));
    await expect(h.run('send-text')).resolves.toEqual({ sent: true, providerMessageId: 'wamid.T' });
  });
});

describe('ConversationProcessor: forms', () => {
  const flow = { flowKey: 'add_product', flowId: '123', token: 'secret-token', cta: 'Add product', screen: 'ADD_PRODUCT', data: { init_name: 'Rice', categories: [{ id: 'a', title: 'A' }] } };
  const message = { type: 'flow', body: 'Fill in the product details.', payload: { flow } };

  it('sends the form to the person’s number', async () => {
    const h = build({ message });
    await expect(h.run('send-flow')).resolves.toEqual({ sent: true, providerMessageId: 'wamid.F' });
    expect(h.adapter.sendFlow).toHaveBeenCalledWith({ ...flow, to: link.phoneNumber, body: 'Fill in the product details.' });
  });

  it('keeps no token and no data in the saved message once it is sent: only which form it was', async () => {
    const h = build({ message });
    await h.run('send-flow');
    const update = h.prisma.message.update.mock.calls[0][0];
    expect(update.data.status).toBe('SENT');
    expect(update.data.payload).toEqual({ flow: { flowKey: 'add_product', flowId: '123', screen: 'ADD_PRODUCT' } });
    expect(JSON.stringify(update.data.payload)).not.toContain('secret-token');
  });

  it('does not retry when Meta’s 24-hour window is closed', async () => {
    const h = build({ windowOpen: false, message });
    await expect(h.run('send-flow')).rejects.toBeInstanceOf(UnrecoverableError);
    expect(h.adapter.sendFlow).not.toHaveBeenCalled();
  });

  it('a form message with nothing to send is not retried', async () => {
    const h = build({ message: { ...message, payload: {} } });
    await expect(h.run('send-flow')).rejects.toBeInstanceOf(UnrecoverableError);
  });

  it('a form that could not be sent keeps no token either, and is marked failed', async () => {
    const h = build({ message });
    await h.processor.onFailed({ name: 'send-flow', data: { messageId: 'm1' }, processedOn: Date.now(), attemptsMade: 5, opts: { attempts: 5 } } as never, new Error('Meta send failed (400): boom'));
    const update = h.prisma.message.update.mock.calls[0][0];
    expect(update.data).toMatchObject({ status: 'FAILED', error: 'Meta send failed (400): boom' });
    expect(JSON.stringify(update.data.payload)).not.toContain('secret-token');
    expect(update.data.payload).toEqual({ flow: { flowKey: 'add_product', flowId: '123', screen: 'ADD_PRODUCT' } });
  });

  it('a form still being retried keeps its token and says nothing of failure yet', async () => {
    const h = build({ message });
    await h.processor.onFailed({ name: 'send-flow', data: { messageId: 'm1' }, processedOn: Date.now(), attemptsMade: 1, opts: { attempts: 5 } } as never, new Error('Meta send failed (503): try again'));
    expect(h.prisma.message.update).not.toHaveBeenCalled();
  });

  it('a failure with no attempts left is final even early in the count', async () => {
    const h = build({ message });
    await h.processor.onFailed({ name: 'send-flow', data: { messageId: 'm1' }, processedOn: Date.now(), attemptsMade: 2, opts: { attempts: 5 } } as never, new UnrecoverableError('window closed'));
    expect(h.prisma.message.update).toHaveBeenCalledWith({ where: { id: 'm1' }, data: expect.objectContaining({ status: 'FAILED' }) });
  });
});
