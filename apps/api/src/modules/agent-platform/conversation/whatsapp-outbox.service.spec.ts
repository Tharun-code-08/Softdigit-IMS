import { BUTTON_BODY_LIMIT, TEXT_LIMIT, WhatsAppOutboxService, splitMessage } from './whatsapp-outbox.service';

describe('splitMessage', () => {
  it('leaves a short message whole', () => {
    expect(splitMessage('hello')).toEqual(['hello']);
  });

  it('cuts a long list at line ends, never inside a line, and loses nothing', () => {
    const lines = Array.from({ length: 300 }, (_, i) => `${i + 1}. Sugar 50kg bag — 10 bag × ₹2,100 = ₹21,000`);
    const parts = splitMessage(lines.join('\n'));
    expect(parts.length).toBeGreaterThan(1);
    for (const part of parts) expect(part.length).toBeLessThanOrEqual(TEXT_LIMIT);
    expect(parts.join('\n').split('\n')).toEqual(lines);
  });

  it('breaks a single huge line at spaces', () => {
    const words = Array.from({ length: 2000 }, (_, i) => `word${i}`).join(' ');
    const parts = splitMessage(words, 500);
    for (const part of parts) expect(part.length).toBeLessThanOrEqual(500);
    expect(parts.join(' ')).toBe(words);
  });

  it('breaks an unbroken run of characters as a last resort', () => {
    const parts = splitMessage('x'.repeat(1200), 500);
    expect(parts.map((p) => p.length)).toEqual([500, 500, 200]);
  });
});

describe('WhatsAppOutboxService', () => {
  function build() {
    let n = 0;
    const created: Array<{ type: string; body: string; payload?: unknown }> = [];
    const prisma = {
      message: {
        create: jest.fn(async ({ data }: { data: { type: string; body: string; payload?: unknown } }) => {
          created.push(data);
          return { id: `m${++n}` };
        }),
      },
    };
    const queue = { add: jest.fn().mockResolvedValue(undefined) };
    return { service: new WhatsAppOutboxService(prisma as never, queue as never), created, queue };
  }
  const conversation = { id: 'conv1' } as never;
  const buttons: [{ id: string; title: string }, ...{ id: string; title: string }[]] = [{ id: 'approve #4', title: 'Approve' }, { id: 'cancel #4', title: 'Cancel' }];

  it('sends a short reply with buttons as one message with the buttons', async () => {
    const { service, created, queue } = build();
    await service.queueReply(conversation, { body: 'Approve?', buttons, payload: { readings: [{ number: 1 }] } });
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({ type: 'interactive', body: 'Approve?', payload: { readings: [{ number: 1 }], buttons } });
    expect(queue.add).toHaveBeenCalledWith('send-interactive', { messageId: 'm1' });
  });

  it('sends a long reply with buttons as text first, in order, then a short question with the buttons', async () => {
    const { service, created, queue } = build();
    const body = Array.from({ length: 80 }, (_, i) => `${i + 1}. Rice 25kg: 10 bag at ₹1,200`).join('\n');
    expect(body.length).toBeGreaterThan(BUTTON_BODY_LIMIT);
    await service.queueReply(conversation, { body, buttons, prompt: 'Task #4: approve it?', payload: { readings: [{ number: 9 }] } });
    expect(created.map((c) => c.type)).toEqual(['text', 'interactive']);
    expect(created[0]).toMatchObject({ payload: { readings: [{ number: 9 }] } });
    expect(created[1]).toMatchObject({ body: 'Task #4: approve it?', payload: { buttons } });
    expect(queue.add.mock.calls.map((c) => c[0])).toEqual(['send-text', 'send-interactive']);
  });

  it('splits a long plain reply into several texts and keeps the saved readings on the first', async () => {
    const { service, created } = build();
    const body = Array.from({ length: 400 }, (_, i) => `${i + 1}. Some product name here: 10 pcs at ₹100`).join('\n');
    await service.queueReply(conversation, { body, payload: { readings: [{ number: 2 }] } });
    expect(created.length).toBeGreaterThan(1);
    expect(created.every((c) => c.type === 'text')).toBe(true);
    expect(created[0]!.payload).toEqual({ readings: [{ number: 2 }] });
    expect(created[1]!.payload).toBeUndefined();
  });
  const list = { buttonText: 'Open menu', rows: [{ id: 'menu:reports', title: 'Reports' }], sectionTitle: 'Softdigit' };

  it('sends a short reply with a list as one list message', async () => {
    const { service, created, queue } = build();
    await service.queueReply(conversation, { body: 'What would you like to do?', list });
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({ type: 'interactive-list', body: 'What would you like to do?', payload: { list } });
    expect(queue.add).toHaveBeenCalledWith('send-list', { messageId: 'm1' });
  });

  it('keeps at most 10 rows, and sends a long body as text first, then the list with its short question', async () => {
    const { service, created, queue } = build();
    const many = { ...list, rows: Array.from({ length: 14 }, (_, i) => ({ id: `d:${i}`, title: `Row ${i}` })), prompt: 'Which one?' };
    const body = Array.from({ length: 80 }, (_, i) => `${i + 1}. Invoice INV-${i} for Kumar Stores`).join('\n');
    await service.queueReply(conversation, { body, list: many });
    expect(created.map((c) => c.type)).toEqual(['text', 'interactive-list']);
    expect(created[1]).toMatchObject({ body: 'Which one?' });
    expect((created[1]!.payload as { list: { rows: unknown[] } }).list.rows).toHaveLength(10);
    expect(queue.add.mock.calls.map((c) => c[0])).toEqual(['send-text', 'send-list']);
  });

  it('queues a document by what it is, not by its bytes, with the reply text as its caption', async () => {
    const { service, created, queue } = build();
    await service.queueReply(conversation, { body: 'Invoice INV-42', document: { kind: 'invoice', id: 'inv-1' } });
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({ type: 'document', body: 'Invoice INV-42', payload: { document: { kind: 'invoice', id: 'inv-1' } } });
    expect(queue.add).toHaveBeenCalledWith('send-document', { messageId: 'm1' });
  });

  it('sends a caption too long for a document as text, and the document without one', async () => {
    const { service, created } = build();
    await service.queueReply(conversation, { body: 'x '.repeat(700), document: { kind: 'purchase-order', id: 'po-1' } });
    expect(created.map((c) => c.type)).toEqual(['text', 'document']);
    expect(created[1]!.body).toBeNull();
  });
  const flow = { flowKey: 'add_product', flowId: '123', token: 'tok', cta: 'Add product', screen: 'ADD_PRODUCT', data: { init_name: 'Rice' } };

  it('queues a form with what it needs to be sent, as one message', async () => {
    const { service, created, queue } = build();
    await service.queueReply(conversation, { body: 'Fill in the product details.', flow });
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({ type: 'flow', body: 'Fill in the product details.', payload: { flow } });
    expect(queue.add).toHaveBeenCalledWith('send-flow', { messageId: 'm1' });
  });

  it('sends a long body as text first, then the form under a short line', async () => {
    const { service, created } = build();
    await service.queueReply(conversation, { body: 'x '.repeat(700), flow });
    expect(created.map((c) => c.type)).toEqual(['text', 'flow']);
    expect(created[1]!.body).toBe('Open the form to continue.');
  });
  it('sends an attachment after the reply, never instead of it, as an optional copy with its own caption', async () => {
    const { service, created, queue } = build();
    await service.queueReply(conversation, { body: '✅ Purchase order *PO-00042* created.', attachment: { kind: 'purchase-order', id: 'po-1', filename: 'Purchase order PO-00042.pdf', caption: 'Purchase order PO-00042' } });
    expect(created.map((c) => c.type)).toEqual(['text', 'document']);
    expect(created[0]!.body).toBe('✅ Purchase order *PO-00042* created.');
    expect(created[1]).toMatchObject({ body: 'Purchase order PO-00042', payload: { document: { kind: 'purchase-order', id: 'po-1', filename: 'Purchase order PO-00042.pdf', optional: true } } });
    expect(queue.add.mock.calls.map((c) => c[0])).toEqual(['send-text', 'send-document']);
  });

  it('an attachment follows whatever kind of reply it is with, and no attachment changes nothing', async () => {
    const { service, created } = build();
    await service.queueReply(conversation, { body: 'Done', buttons, attachment: { kind: 'invoice', id: 'i1' } });
    expect(created.map((c) => c.type)).toEqual(['interactive', 'document']);
    const plain = build();
    await plain.service.queueReply(conversation, { body: 'Done' });
    expect(plain.created.map((c) => c.type)).toEqual(['text']);
  });
});
