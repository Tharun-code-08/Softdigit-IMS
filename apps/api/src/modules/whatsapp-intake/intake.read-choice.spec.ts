import { WhatsAppIntakeSenderKind, WhatsAppIntakeStatus } from '@prisma/client';
import { IntakeService } from './intake.service';
import { fakePrisma } from './__fixtures__/fake-prisma';
import { parseChoice, photoIntent, readChoiceId, typeChoiceId, type IntakeInboundJob } from './intake.constants';
import { photoIntent as readingIntent } from '../agent-platform/reading/photo-intent';
import type { MatchedReading } from '../agent-platform/reading/reading.types';

const COMPANY = '00000000-0000-4000-8000-000000000001';
const FROM = '919840011111';
const staff = { companyId: COMPANY, kind: WhatsAppIntakeSenderKind.STAFF, userId: 'user-1', customerId: null };
const customer = { companyId: COMPANY, kind: WhatsAppIntakeSenderKind.CUSTOMER, userId: null, customerId: 'cust-1' };

function setup(sender: typeof staff | typeof customer = staff, withAssistant = true) {
  const prisma = fakePrisma();
  void prisma.whatsAppIntakeSettings.create({ data: { companyId: COMPANY, enabled: true, allowCustomers: true, autoConfirmTypes: [] } });
  const sent: Array<{ text: string; list?: { rows: Array<{ id: string; title: string }> } }> = [];
  const graph = { downloadMedia: jest.fn(async () => ({ buffer: Buffer.from('jpegbytes'), mimeType: 'image/jpeg' })) };
  const channels = { graphFor: jest.fn(async () => graph), send: jest.fn(async (_c: string, _k: string, _to: string, m: (typeof sent)[number]) => (sent.push(m), true)), webUrl: (p: string) => p };
  const storage = { writeBuffer: jest.fn(async () => undefined) };
  const senders = { identify: jest.fn(async () => sender) };
  const queue = { add: jest.fn(async () => ({})) };
  const assistant = { handOffPhoto: jest.fn(async () => true) };
  const engine = new IntakeService(prisma as never, storage as never, senders as never, channels as never, {} as never, {} as never, {} as never, {} as never, queue as never, (withAssistant ? assistant : undefined) as never);
  let n = 0;
  const inbound = (over: Partial<IntakeInboundJob>): IntakeInboundJob => ({ kind: 'inbound', companyId: COMPANY, channelKey: 'platform', waMessageId: `wamid.${++n}`, from: FROM, type: 'image', ...over });
  return { prisma, engine, inbound, sent, queue, assistant, doc: () => prisma.whatsAppIntakeDocument.rows[0] };
}

describe('WhatsApp document menu: list choices that go to the assistant', () => {
  it('reads and writes the choice ids', () => {
    expect(readChoiceId('po')).toBe('wi:read:po');
    expect(parseChoice('wi:read:products')).toEqual({ action: 'read', read: 'products' });
    expect(parseChoice('wi:read:other')).toBeNull();
  });

  it('shows the two list rows to staff only, and only when the assistant is there', async () => {
    const t = setup();
    await t.engine.handleInbound(t.inbound({ type: 'image', mediaId: 'm', mimeType: 'image/jpeg' }));
    expect(t.sent[0].list?.rows.map((r) => r.id)).toEqual(expect.arrayContaining(['wi:read:po', 'wi:read:products']));
    expect(t.sent[0].list!.rows.every((r) => r.title.length <= 24)).toBe(true);
    expect(t.sent[0].list!.rows.length).toBeLessThanOrEqual(10);

    const c = setup(customer);
    await c.engine.handleInbound(c.inbound({ type: 'choice', choiceId: 'wi:read:po' }));
    expect(c.sent[0].text).toMatch(/Only staff/);
    expect(c.assistant.handOffPhoto).not.toHaveBeenCalled();

    const off = setup(staff, false);
    await off.engine.handleInbound(off.inbound({ type: 'image', mediaId: 'm', mimeType: 'image/jpeg' }));
    expect(off.sent[0].list?.rows.map((r) => r.id)).not.toContain('wi:read:po');
  });

  it('photo first: choosing "make PO" hands the stored photo to the assistant with the words, and frees the engine', async () => {
    const t = setup();
    await t.engine.handleInbound(t.inbound({ type: 'image', mediaId: 'm', mimeType: 'image/jpeg', caption: 'for Ravi' }));
    const doc = t.doc();
    await t.engine.handleInbound(t.inbound({ type: 'choice', choiceId: 'wi:read:po' }));
    expect(t.assistant.handOffPhoto).toHaveBeenCalledWith({
      companyId: COMPANY, from: FROM, waMessageId: doc.waMessageId, storageKey: doc.mediaKey, mimeType: 'image/jpeg', caption: 'make a purchase order. for Ravi',
    });
    expect(t.doc()).toMatchObject({ status: WhatsAppIntakeStatus.REJECTED, rejectedReason: 'Read as a list by the assistant' });
    expect(t.queue.add).not.toHaveBeenCalledWith('extract', expect.anything(), expect.anything());
  });

  it('choice first: waits for the photo, then hands that over (and cancel clears the wait)', async () => {
    const t = setup();
    await t.engine.handleInbound(t.inbound({ type: 'choice', choiceId: 'wi:read:products' }));
    expect(t.sent[0].text).toMatch(/Now send the photo of the product list/);
    await t.engine.handleInbound(t.inbound({ type: 'image', mediaId: 'm', mimeType: 'image/jpeg' }));
    expect(t.assistant.handOffPhoto).toHaveBeenCalledWith(expect.objectContaining({ caption: 'add these as new products' }));
    expect(t.sent).toHaveLength(1); // no "what is this?" question

    const u = setup();
    await u.engine.handleInbound(u.inbound({ type: 'choice', choiceId: 'wi:read:po' }));
    await u.engine.handleInbound(u.inbound({ type: 'text', text: 'cancel' }));
    await u.engine.handleInbound(u.inbound({ type: 'image', mediaId: 'm', mimeType: 'image/jpeg' }));
    expect(u.assistant.handOffPhoto).not.toHaveBeenCalled();
    expect(u.sent[u.sent.length - 1].list).toBeDefined(); // asked what it is, as before
  });

  it('words typed after the photo answer "what is this?": a product list goes to the assistant', async () => {
    const t = setup();
    await t.engine.handleInbound(t.inbound({ type: 'image', mediaId: 'm', mimeType: 'image/jpeg' }));
    expect(t.sent[0].list).toBeDefined();
    const doc = t.doc();
    // The webhook claims these words only because a photo is waiting; they would otherwise go to the assistant's chat.
    await expect(t.engine.claim('platform', null, { from: FROM, id: 'wamid.words', type: 'text', text: { body: "Product's need to add" } } as never)).resolves.toBe(true);
    await t.engine.handleInbound(t.inbound({ type: 'text', text: "Product's need to add" }));
    expect(t.assistant.handOffPhoto).toHaveBeenCalledWith(expect.objectContaining({ waMessageId: doc.waMessageId, caption: "add these as new products. Product's need to add" }));
  });

  it('leaves ordinary words to the assistant, and words with no waiting photo too', async () => {
    const t = setup();
    await expect(t.engine.claim('platform', null, { from: FROM, id: 'wamid.a', type: 'text', text: { body: 'show my products' } } as never)).resolves.toBe(false);
    await t.engine.handleInbound(t.inbound({ type: 'image', mediaId: 'm', mimeType: 'image/jpeg' }));
    await expect(t.engine.claim('platform', null, { from: FROM, id: 'wamid.b', type: 'text', text: { body: 'how much stock of rice?' } } as never)).resolves.toBe(false);
    await expect(t.engine.claim('platform', null, { from: FROM, id: 'wamid.c', type: 'text', text: { body: 'show overdue invoices' } } as never)).resolves.toBe(false);
    await expect(t.engine.claim('platform', null, { from: FROM, id: 'wamid.d', type: 'text', text: { body: 'what items are low' } } as never)).resolves.toBe(false);
  });

  it('a caption that says what the photo is is not asked about', async () => {
    const t = setup();
    await t.engine.handleInbound(t.inbound({ type: 'image', mediaId: 'm', mimeType: 'image/jpeg', caption: 'make PO' }));
    expect(t.assistant.handOffPhoto).toHaveBeenCalledWith(expect.objectContaining({ caption: 'make a purchase order. make PO' }));
    expect(t.sent.some((m) => m.list)).toBe(false);
  });

  it('tells the person to link the number when the assistant has no link for it', async () => {
    const t = setup();
    t.assistant.handOffPhoto.mockResolvedValueOnce(false);
    await t.engine.handleInbound(t.inbound({ type: 'image', mediaId: 'm', mimeType: 'image/jpeg' }));
    await t.engine.handleInbound(t.inbound({ type: 'choice', choiceId: 'wi:read:po' }));
    expect(t.sent[t.sent.length - 1].text).toMatch(/Link this number/);
    expect(t.doc().status).toBe(WhatsAppIntakeStatus.RECEIVED);
  });
});

describe('WhatsApp document menu: stock count and return are read by the assistant', () => {
  const image = { type: 'image' as const, mediaId: 'm', mimeType: 'image/jpeg' };

  it('are not offered as "coming soon" to staff, without adding rows', async () => {
    const t = setup();
    await t.engine.handleInbound(t.inbound(image));
    const rows = t.sent[0].list!.rows as Array<{ id: string; title: string; description?: string }>;
    for (const id of [typeChoiceId('STOCK_COUNT'), typeChoiceId('RETURN')]) expect(rows.find((r) => r.id === id)?.description).not.toMatch(/coming soon/);
    expect(rows.find((r) => r.id === typeChoiceId('SALES_BILL'))?.description).toMatch(/coming soon/);
    expect(rows.length).toBeLessThanOrEqual(10);
  });

  it.each([
    ['STOCK_COUNT' as const, 'record this as a stock count'],
    ['RETURN' as const, 'this is a goods return note'],
  ])('photo first: tapping %s hands the stored photo to the assistant', async (type, caption) => {
    const t = setup();
    await t.engine.handleInbound(t.inbound(image));
    const doc = t.doc();
    await t.engine.handleInbound(t.inbound({ type: 'choice', choiceId: typeChoiceId(type) }));
    expect(t.assistant.handOffPhoto).toHaveBeenCalledWith(expect.objectContaining({ waMessageId: doc.waMessageId, caption }));
    expect(t.queue.add).not.toHaveBeenCalledWith('extract', expect.anything(), expect.anything());
  });

  it('choice first: waits for the photo, then hands it over', async () => {
    const t = setup();
    await t.engine.handleInbound(t.inbound({ type: 'choice', choiceId: typeChoiceId('STOCK_COUNT') }));
    expect(t.sent[0].text).toMatch(/Now send the photo of the stock count sheet/);
    await t.engine.handleInbound(t.inbound(image));
    expect(t.assistant.handOffPhoto).toHaveBeenCalledWith(expect.objectContaining({ caption: 'record this as a stock count' }));
    expect(t.sent).toHaveLength(1);
  });

  it('stays "coming soon" without the assistant', async () => {
    const t = setup(staff, false);
    await t.engine.handleInbound(t.inbound({ type: 'choice', choiceId: typeChoiceId('STOCK_COUNT') }));
    expect(t.sent[0].text).toMatch(/coming soon/);
  });

  it('takes the words for them', () => {
    expect(photoIntent('stock count')).toEqual({ read: 'count' });
    expect(photoIntent('sales return')).toEqual({ read: 'return' });
    expect(photoIntent('make PO')).toEqual({ read: 'po' });
  });

  it('the words handed over decide the draft, even when the reading took the paper for a list', () => {
    const paper = (kind: string, role?: string) => ({ kind, lines: [{ n: 1, crossedOut: false, match: {} }], party: role ? { role } : null }) as unknown as MatchedReading;
    expect(readingIntent(paper('PRODUCT_LIST'), 'record this as a stock count')).toEqual({ kind: 'draft', action: 'stocktake' });
    expect(readingIntent(paper('PRODUCT_LIST', 'customer'), 'this is a goods return note')).toEqual({ kind: 'draft', action: 'customer_return' });
    expect(readingIntent(paper('RETURN_NOTE', 'supplier'), 'this is a goods return note')).toEqual({ kind: 'draft', action: 'supplier_return' });
    expect(readingIntent(paper('PRODUCT_LIST'), 'this is a goods return note')).toEqual({ kind: 'chat' });
  });
});
