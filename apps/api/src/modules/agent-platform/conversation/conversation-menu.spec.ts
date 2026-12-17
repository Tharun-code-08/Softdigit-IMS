import { ChannelLinkStatus } from '@prisma/client';
import { ConversationService } from './conversation.service';

const link = { id: 'link-1', companyId: 'c1', userId: 'u1', status: ChannelLinkStatus.ACTIVE, phoneNumber: '919800000001' };
const conversation = { id: 'conv-1', userChannelLinkId: 'link-1' };

type Handle = jest.Mock<Promise<unknown>, [unknown, string]>;

function build(options: { pending?: unknown; freeAnswer?: unknown; handle?: Handle } = {}) {
  const orchestrator = { switchedOff: jest.fn().mockResolvedValue(false), respond: jest.fn().mockResolvedValue('AI answer'), busy: jest.fn().mockResolvedValue(false) };
  const tasks = { findPending: jest.fn().mockResolvedValue(options.pending ?? null) };
  const taskFlow = { decide: jest.fn().mockResolvedValue(null), pendingReminder: jest.fn().mockReturnValue('Task #5 needs your approval') };
  const intents = { match: jest.fn().mockReturnValue(null), resolveButtonId: jest.fn((t: string) => t) };
  const freeAnswers = { tryAnswer: jest.fn().mockResolvedValue(options.freeAnswer ?? null) };
  const menus = { handle: options.handle ?? (jest.fn().mockResolvedValue(null) as Handle), mainMenu: jest.fn().mockResolvedValue({ body: 'menu body', list: { buttonText: 'Open menu', rows: [{ id: 'm:products', title: 'Products' }] } }) };
  const listDrafts = { handle: jest.fn().mockResolvedValue(null) };
  const service = new ConversationService(
    { message: { findFirst: jest.fn() } } as never,
    { buildRequestUser: jest.fn() } as never,
    intents as never,
    orchestrator as never,
    tasks as never,
    taskFlow as never,
    { detect: () => null } as never,
    {} as never,
    {} as never,
    {} as never,
    { detect: () => false } as never,
    {} as never,
    { hasWaitingPhotos: jest.fn() } as never,
    listDrafts as never,
    freeAnswers as never,
    menus as never,
  );
  const reply = (text: string) => (service as unknown as { buildReply: (...a: unknown[]) => Promise<Record<string, unknown>> }).buildReply(link, conversation, text, 'msg-1');
  return { service, reply, orchestrator, tasks, taskFlow, freeAnswers, menus, listDrafts };
}

describe('ConversationService: the menu', () => {
  it('answers a menu tap with the list, before any waiting draft, free answer or AI call', async () => {
    const list = { body: 'What would you like to do?', list: { buttonText: 'Open menu', rows: [{ id: 'm:invoices', title: 'Invoices' }] } };
    const h = build({ pending: { taskNumber: 5 }, handle: jest.fn().mockResolvedValue({ reply: list }) });
    await expect(h.reply('m:main')).resolves.toBe(list);
    expect(h.tasks.findPending).not.toHaveBeenCalled();
    expect(h.freeAnswers.tryAnswer).not.toHaveBeenCalled();
    expect(h.orchestrator.respond).not.toHaveBeenCalled();
  });

  it('sends a document the same way: the reply carries it', async () => {
    const doc = { body: 'Invoice INV-42', document: { kind: 'invoice', id: 'i1' } };
    const h = build({ handle: jest.fn().mockResolvedValue({ reply: doc }) });
    await expect(h.reply('send invoice 42')).resolves.toBe(doc);
    expect(h.orchestrator.respond).not.toHaveBeenCalled();
  });

  it('tells the menu which chat the tap is in, so a form can find its way back', async () => {
    const h = build({ handle: jest.fn().mockResolvedValue({ reply: { body: 'x' } }) });
    await h.reply('a:products.add');
    expect(h.menus.handle).toHaveBeenCalledWith(link, 'a:products.add', 'conv-1');
  });

  it('is not asked about ordinary messages', async () => {
    const h = build({ freeAnswer: { body: 'Hi!' } });
    await h.reply('stock of sugar');
    expect(h.menus.handle).not.toHaveBeenCalled();
  });

  it('a report that is a typed question (sales this month, top sellers) is answered while a draft waits, and the draft keeps waiting', async () => {
    for (const text of ['sales this month', 'yesterday sales', 'top selling this month', 'top selling products']) {
      const h = build({ pending: { taskNumber: 5 }, handle: jest.fn().mockResolvedValue({ rewrite: text }), freeAnswer: { body: '📈 report', live: true } });
      const out = await h.reply('a:reports.month');
      expect(out).toMatchObject({ body: '📈 report' });
      expect(h.freeAnswers.tryAnswer).toHaveBeenCalledWith(expect.objectContaining({ text }));
      expect(h.tasks.findPending).not.toHaveBeenCalled();
      expect(h.taskFlow.pendingReminder).not.toHaveBeenCalled();
    }
  });

  it('a row that only carries on as a request to the assistant is still a reply to the waiting draft', async () => {
    const h = build({ pending: { taskNumber: 5 }, handle: jest.fn().mockResolvedValue({ rewrite: 'I want to create a purchase order.' }) });
    await h.reply('a:purchase.create');
    expect(h.tasks.findPending).toHaveBeenCalled();
  });

  it('the reminder under a waiting list draft that still needs something offers Fill in, not Approve', async () => {
    const blocked = { taskNumber: 5, payload: { reading: true, version: 1, action: 'stocktake', shop: { id: 's1' }, supplier: { id: null, name: null }, requires: [], lines: [{ index: 1, name: 'Sugar', productId: 'p1', quantity: null, removed: false, isNew: false, doubts: [], suggestions: [] }] } };
    const h = build({ pending: blocked });
    const out = await h.reply('hello again');
    expect(out).toMatchObject({ buttons: [{ id: 'fill #5' }, { id: 'edit #5' }, { id: 'cancel #5' }] });
    const other = build({ pending: { taskNumber: 6, payload: { goodsReceiptId: 'g' } } });
    expect(await other.reply('hello again')).toMatchObject({ buttons: [{ id: 'approve #6' }, { id: 'cancel #6' }] });
  });

  it('a report row is answered as if typed, and is answered even while a draft is waiting, which keeps waiting', async () => {
    const h = build({ pending: { taskNumber: 5 }, handle: jest.fn().mockResolvedValue({ rewrite: 'snapshot' }), freeAnswer: { body: '📊 Snapshot', live: true } });
    const out = await h.reply('a:reports.snapshot');
    expect(out).toMatchObject({ body: '📊 Snapshot' });
    expect(h.freeAnswers.tryAnswer).toHaveBeenCalledWith(expect.objectContaining({ text: 'snapshot' }));
    expect(h.tasks.findPending).not.toHaveBeenCalled();
    expect(h.taskFlow.pendingReminder).not.toHaveBeenCalled();
  });

  it('a "create" row carries on as the typed sentence and goes to the assistant', async () => {
    const h = build({ handle: jest.fn().mockResolvedValue({ rewrite: 'I want to create a purchase order.' }) });
    const out = await h.reply('a:purchase.create');
    expect(h.orchestrator.respond).toHaveBeenCalledWith(link, conversation, 'I want to create a purchase order.', 'msg-1');
    expect(out).toMatchObject({ body: 'AI answer' });
  });

  it('a "create" row does not start a second draft over one that is waiting', async () => {
    const h = build({ pending: { taskNumber: 5 }, handle: jest.fn().mockResolvedValue({ rewrite: 'I want to create a purchase order.' }) });
    const out = await h.reply('a:purchase.create');
    expect(out).toMatchObject({ body: 'Task #5 needs your approval' });
    expect(h.orchestrator.respond).not.toHaveBeenCalled();
  });

  it('a greeting opens the menu, under the greeting’s own words', async () => {
    const h = build({ freeAnswer: { body: '👋 Hi! What shall we check today?', buttons: [{ id: 'snapshot', title: 'Snapshot' }] } });
    const out = await h.reply('hi');
    expect(h.menus.mainMenu).toHaveBeenCalledWith(link, '👋 Hi! What shall we check today?');
    expect(out).toMatchObject({ body: 'menu body', list: { buttonText: 'Open menu' } });
  });

  it('"help" and "menu" open it too', async () => {
    for (const word of ['help', 'menu']) {
      const h = build({ freeAnswer: { body: 'Here’s what I can do' } });
      await h.reply(word);
      expect(h.menus.mainMenu).toHaveBeenCalledTimes(1);
    }
  });

  it('a "thanks" is not turned into a menu', async () => {
    const h = build({ freeAnswer: { body: 'Anytime! 👍' } });
    await expect(h.reply('thanks')).resolves.toEqual({ body: 'Anytime! 👍' });
    expect(h.menus.mainMenu).not.toHaveBeenCalled();
  });

  it('keeps the greeting as it was when the menu cannot be made', async () => {
    const h = build({ freeAnswer: { body: '👋 Hi!', buttons: [{ id: 'snapshot', title: 'Snapshot' }] } });
    h.menus.mainMenu.mockResolvedValue(null);
    await expect(h.reply('hello')).resolves.toMatchObject({ body: '👋 Hi!', buttons: [{ id: 'snapshot' }] });
  });
});

describe('ConversationService: words after a photo', () => {
  it('a menu id or a document request is not the caption of photos waiting to be read', () => {
    const { service } = build();
    const isNote = (text: string) => (service as unknown as { isNoteText: (t: string) => boolean }).isNoteText(text);
    expect(isNote('m:reports')).toBe(false);
    expect(isNote('a:products.add')).toBe(false);
    expect(isNote('send invoice 42')).toBe(false);
    expect(isNote('make a PO')).toBe(true);
  });
});

describe('ConversationService: an approval that made a purchase order sends its PDF after the confirmation', () => {
  const pendingTask = (type: string) => ({ taskNumber: 61, type, payload: {} });

  it('attaches the purchase order, by its id and number', async () => {
    const h = build({ pending: pendingTask('reading.po') });
    h.taskFlow.decide.mockResolvedValue({ reply: '✅ Purchase order *PO-00042* created.', result: { id: 'po-1', poNumber: 'PO-00042', totalValue: 5000 } });
    const reply = await h.reply('approve #61');
    expect(reply).toEqual({ body: '✅ Purchase order *PO-00042* created.', buttons: [{ id: 'p:po-1', title: '✔ Confirm order' }], prompt: 'Confirm the order now?', attachment: { kind: 'purchase-order', id: 'po-1', filename: 'Purchase order PO-00042.pdf', caption: 'Purchase order PO-00042' } });
    expect(h.taskFlow.decide).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ taskNumber: 61 }), 'approve #61');
  });

  it('the assistant’s own purchase order task does the same', async () => {
    const h = build({ pending: pendingTask('purchase.create_po') });
    h.taskFlow.decide.mockResolvedValue({ reply: '✅ done', result: { id: 'po-2', poNumber: 'PO-7' } });
    expect(await h.reply('approve')).toMatchObject({ attachment: { kind: 'purchase-order', id: 'po-2' } });
  });

  it('a sales order, made from the form or by the assistant, comes with its PDF and a Confirm order button, a separate approval', async () => {
    const SO = '3f2b8f0e-6c1a-4d3e-9a55-1d2b3c4d5e91';
    for (const type of ['reading.so', 'sales.create_so']) {
      const h = build({ pending: pendingTask(type) });
      h.taskFlow.decide.mockResolvedValue({ reply: '✅ Sales order *SO-00007* created as a draft.', result: { id: SO, soNumber: 'SO-00007', status: 'DRAFT' } });
      await expect(h.reply('approve #61')).resolves.toEqual({
        body: '✅ Sales order *SO-00007* created as a draft.',
        buttons: [{ id: `c:${SO}`, title: '✔ Confirm order' }],
        prompt: 'Confirm the order now?',
        attachment: { kind: 'sales-order', id: SO, filename: 'Sales order SO-00007.pdf', caption: 'Sales order SO-00007' },
      });
    }
  });

  it('a confirmed order comes with its PDF and an Invoice it button; an invoice with its PDF and nothing more', async () => {
    const SO = '3f2b8f0e-6c1a-4d3e-9a55-1d2b3c4d5e91';
    const confirmed = build({ pending: pendingTask('sales.confirm_so') });
    confirmed.taskFlow.decide.mockResolvedValue({ reply: '✅ Sales order *SO-00007* confirmed.', result: { id: SO, soNumber: 'SO-00007', status: 'CONFIRMED' } });
    await expect(confirmed.reply('approve')).resolves.toMatchObject({ buttons: [{ id: `i:${SO}`, title: '🧾 Invoice it' }], prompt: 'Invoice this order now?', attachment: { kind: 'sales-order', id: SO } });
    const invoice = build({ pending: pendingTask('sales.create_invoice') });
    invoice.taskFlow.decide.mockResolvedValue({ reply: '✅ Invoice *INV-00042* issued.', result: { id: 'inv-1', invoiceNumber: 'INV-00042', status: 'ISSUED' } });
    const reply = await invoice.reply('approve');
    expect(reply).toEqual({ body: '✅ Invoice *INV-00042* issued.', attachment: { kind: 'invoice', id: 'inv-1', filename: 'Invoice INV-00042.pdf', caption: 'Invoice INV-00042' } });
  });

  it('a goods receipt just saved as a draft comes with its PDF and a Post to stock button, a separate approval', async () => {
    const GR = '3f2b8f0e-6c1a-4d3e-9a55-1d2b3c4d5e81';
    for (const type of ['purchase.receive_po', 'purchase.create_gr']) {
      const h = build({ pending: pendingTask(type) });
      h.taskFlow.decide.mockResolvedValue({ reply: '✅ Goods receipt *GR-00007* created as a draft.', result: { id: GR, grNumber: 'GR-00007', status: 'DRAFT' } });
      await expect(h.reply('approve #61')).resolves.toEqual({
        body: '✅ Goods receipt *GR-00007* created as a draft.',
        buttons: [{ id: `g:${GR}`, title: '📦 Post to stock' }],
        prompt: 'Put these goods into stock now?',
        attachment: { kind: 'goods-receipt', id: GR, filename: 'Goods receipt GR-00007.pdf', caption: 'Goods receipt GR-00007' },
      });
    }
  });

  it('a posted receipt sends its PDF again, with no button', async () => {
    const h = build({ pending: pendingTask('purchase.post_gr') });
    h.taskFlow.decide.mockResolvedValue({ reply: '✅ posted', result: { id: 'gr-1', grNumber: 'GR-00007', status: 'POSTED' } });
    const reply = await h.reply('approve');
    expect(reply).toMatchObject({ body: '✅ posted', attachment: { kind: 'goods-receipt', id: 'gr-1' } });
    expect(reply).not.toHaveProperty('buttons');
  });

  it('a stock transfer saved as a draft comes with a Post transfer button and no document; a write-off comes with neither', async () => {
    const ST = '3f2b8f0e-6c1a-4d3e-9a55-1d2b3c4d5ea1';
    const h = build({ pending: pendingTask('inventory.create_stock_transfer') });
    h.taskFlow.decide.mockResolvedValue({ reply: '✅ Stock transfer *ST-00001* created as a draft.', result: { id: ST, transferNumber: 'ST-00001', status: 'DRAFT', items: [{}] } });
    const reply = await h.reply('approve #61');
    expect(reply).toEqual({ body: '✅ Stock transfer *ST-00001* created as a draft.', buttons: [{ id: `t:${ST}`, title: '🔄 Post transfer' }], prompt: 'Move the stock now?' });
    const off = build({ pending: pendingTask('inventory.write_off') });
    off.taskFlow.decide.mockResolvedValue({ reply: '✅ Write-off posted.', result: { id: 'dm-1', status: 'POSTED' } });
    expect(await off.reply('approve')).toEqual({ body: '✅ Write-off posted.' });
  });

  it('a task that made nothing to send, a failed approval and a cancel send no document', async () => {
    const other = build({ pending: pendingTask('catalog.create_product') });
    other.taskFlow.decide.mockResolvedValue({ reply: '✅ product', result: { id: 'p1' } });
    expect(await other.reply('approve')).toEqual({ body: '✅ product' });

    const failed = build({ pending: pendingTask('reading.po') });
    failed.taskFlow.decide.mockResolvedValue({ reply: '❌ failed' });
    expect(await failed.reply('approve')).toEqual({ body: '❌ failed' });

    const cancelled = build({ pending: pendingTask('reading.po') });
    cancelled.taskFlow.decide.mockResolvedValue({ reply: '🗑️ cancelled' });
    expect(await cancelled.reply('cancel')).toEqual({ body: '🗑️ cancelled' });
  });
});
