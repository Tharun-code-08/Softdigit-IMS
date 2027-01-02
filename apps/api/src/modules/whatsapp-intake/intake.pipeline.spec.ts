import { WhatsAppIntakeDocType, WhatsAppIntakeSenderKind, WhatsAppIntakeStatus } from '@prisma/client';
import { IntakeService } from './intake.service';
import { fakePrisma } from './__fixtures__/fake-prisma';
import type { IntakeInboundJob } from './intake.constants';

const COMPANY = '00000000-0000-4000-8000-000000000001';
const FROM = '919840011111';
const staff = { companyId: COMPANY, kind: WhatsAppIntakeSenderKind.STAFF, userId: 'user-1', customerId: null };
const customer = { companyId: COMPANY, kind: WhatsAppIntakeSenderKind.CUSTOMER, userId: null, customerId: 'cust-1' };

function setup(sender: typeof staff | typeof customer = staff, evaluation: { issues?: unknown[]; confidence?: number } = {}) {
  const prisma = fakePrisma();
  void prisma.whatsAppIntakeSettings.create({ data: { companyId: COMPANY, enabled: true, allowCustomers: true, autoConfirmTypes: [] } });
  const sent: Array<{ text: string; buttons?: Array<{ id: string }>; list?: { rows: Array<{ id: string }> } }> = [];
  const graph = { downloadMedia: jest.fn(async () => ({ buffer: Buffer.from('jpegbytes'), mimeType: 'image/jpeg' })) };
  const channels = {
    graphFor: jest.fn(async () => graph),
    send: jest.fn(async (_c: string, _k: string, _to: string, message: (typeof sent)[number]) => {
      sent.push(message);
      return true;
    }),
    webUrl: (p: string) => `https://app.test${p}`,
  };
  const storage = { writeBuffer: jest.fn(async () => undefined) };
  const senders = { identify: jest.fn(async () => sender), requestUser: jest.fn(async () => ({ id: 'user-1', shopId: 'shop-1', permissions: ['*'] })) };
  const extraction = {
    extract: jest.fn(async () => ({ ok: true, data: { name: 'Kumar Motors', phone: '9840012345' }, model: 'claude-test', usage: { inputTokens: 1200, outputTokens: 150, costMicros: 5400 } })),
  };
  const evaluator = {
    evaluate: jest.fn(async () => ({ matches: { kind: 'VISITING_CARD', shopId: 'shop-1', existing: { id: null, score: 1, method: 'none', suggestions: [] } }, issues: evaluation.issues ?? [], confidence: evaluation.confidence ?? 1, summary: 'New customer: Kumar Motors, 9840012345.' })),
  };
  const queue = { add: jest.fn(async () => ({})) };
  const engine = new IntakeService(prisma as never, storage as never, senders as never, channels as never, extraction as never, evaluator as never, {} as never, {} as never, queue as never);
  let n = 0;
  const inbound = (over: Partial<IntakeInboundJob>): IntakeInboundJob => ({ kind: 'inbound', companyId: COMPANY, channelKey: 'platform', waMessageId: `wamid.${++n}`, from: FROM, type: 'image', ...over });
  const doc = () => prisma.whatsAppIntakeDocument.rows[0];
  return { prisma, engine, inbound, sent, queue, storage, graph, extraction, evaluator, doc };
}

describe('WhatsApp document engine: the conversation', () => {
  it('photo first: stores it privately, asks what it is, reads it after the choice, and asks to confirm', async () => {
    const t = setup();
    await t.engine.handleInbound(t.inbound({ type: 'image', mediaId: 'media-1', mimeType: 'image/jpeg', caption: 'card' }));
    expect(t.storage.writeBuffer).toHaveBeenCalledWith(expect.stringMatching(new RegExp(`^tenant-${COMPANY}/whatsapp-intake/[0-9a-f-]+/source\\.jpg$`)), expect.any(Buffer), { companyId: COMPANY, contentType: 'image/jpeg' });
    expect(t.doc()).toMatchObject({ status: WhatsAppIntakeStatus.RECEIVED, mediaMime: 'image/jpeg', mediaBytes: 9 });
    expect(t.sent[0].list?.rows.map((r) => r.id)).toEqual(expect.arrayContaining(['wi:type:PURCHASE_BILL', 'wi:type:PAYMENT_RECEIPT', 'wi:type:VISITING_CARD', 'wi:type:STOCK_COUNT']));

    await t.engine.handleInbound(t.inbound({ type: 'choice', choiceId: 'wi:type:VISITING_CARD' }));
    expect(t.doc()).toMatchObject({ status: WhatsAppIntakeStatus.CLASSIFIED, docType: WhatsAppIntakeDocType.VISITING_CARD });
    expect(t.queue.add).toHaveBeenCalledWith('extract', { kind: 'extract', companyId: COMPANY, documentId: t.doc().id }, expect.anything());

    await t.engine.handleExtract({ kind: 'extract', companyId: COMPANY, documentId: t.doc().id });
    expect(t.doc()).toMatchObject({ status: WhatsAppIntakeStatus.AWAITING_CONFIRMATION, aiModel: 'claude-test', aiInputTokens: 1200, aiOutputTokens: 150 });
    expect(Number(t.doc().aiCostMicros)).toBe(5400);
    const ask = t.sent[t.sent.length - 1];
    expect(ask.text).toContain('New customer: Kumar Motors');
    expect(ask.buttons?.map((b) => b.id)).toEqual([`wi:ok:${t.doc().id}`, `wi:edit:${t.doc().id}`, `wi:no:${t.doc().id}`]);

    // Every status change is kept.
    const trail = t.prisma.whatsAppIntakeEvent.rows.map((e) => e.toStatus);
    expect(trail).toEqual(['RECEIVED', 'CLASSIFIED', 'EXTRACTED', 'VALIDATED', 'AWAITING_CONFIRMATION']);

    await t.engine.handleInbound(t.inbound({ type: 'choice', choiceId: `wi:ok:${t.doc().id}` }));
    expect(t.queue.add).toHaveBeenCalledWith('apply', expect.objectContaining({ documentId: t.doc().id, actorUserId: 'user-1', via: 'WHATSAPP' }), expect.anything());
  });

  it('type first: "bill", choose, then the photo is read straight away', async () => {
    const t = setup();
    await t.engine.handleInbound(t.inbound({ type: 'text', text: 'bill' }));
    expect(t.sent[0].list).toBeDefined();
    await t.engine.handleInbound(t.inbound({ type: 'choice', choiceId: 'wi:type:VISITING_CARD' }));
    expect(t.sent[1].text).toMatch(/Now send the photo/);
    await t.engine.handleInbound(t.inbound({ type: 'image', mediaId: 'm', mimeType: 'image/jpeg' }));
    expect(t.doc()).toMatchObject({ status: WhatsAppIntakeStatus.CLASSIFIED, docType: WhatsAppIntakeDocType.VISITING_CARD });
  });

  it('says a type that is not read yet is coming soon', async () => {
    const t = setup();
    await t.engine.handleInbound(t.inbound({ type: 'choice', choiceId: 'wi:type:STOCK_COUNT' }));
    expect(t.sent[0].text).toMatch(/coming soon/);
  });

  it('cancel drops nothing applied; the Cancel button rejects the document', async () => {
    const t = setup();
    await t.engine.handleInbound(t.inbound({ type: 'image', mediaId: 'm', mimeType: 'image/jpeg' }));
    await t.engine.handleInbound(t.inbound({ type: 'text', text: 'cancel' }));
    expect(t.doc()).toMatchObject({ status: WhatsAppIntakeStatus.REJECTED, rejectedReason: 'Cancelled by the sender' });
  });

  it('sends a low-confidence document to the Inbox instead of asking to confirm', async () => {
    const t = setup(staff, { confidence: 0.7 });
    await t.engine.handleInbound(t.inbound({ type: 'image', mediaId: 'm', mimeType: 'image/jpeg' }));
    await t.engine.handleInbound(t.inbound({ type: 'choice', choiceId: 'wi:type:VISITING_CARD' }));
    await t.engine.handleExtract({ kind: 'extract', companyId: COMPANY, documentId: t.doc().id });
    expect(t.doc().status).toBe(WhatsAppIntakeStatus.NEEDS_REVIEW);
    expect(t.sent[t.sent.length - 1].text).toMatch(/needs a check/);
    expect(t.sent[t.sent.length - 1].buttons).toBeUndefined();
  });

  it('a customer may send only payment receipts, and theirs always go to the Inbox', async () => {
    const t = setup(customer);
    await t.engine.handleInbound(t.inbound({ type: 'choice', choiceId: 'wi:type:PURCHASE_BILL' }));
    expect(t.sent[0].text).toMatch(/only payment receipts/);
    await t.engine.handleInbound(t.inbound({ type: 'document', mediaId: 'm', mimeType: 'application/pdf' }));
    // Only one type is allowed, so it is not even asked.
    expect(t.doc()).toMatchObject({ status: WhatsAppIntakeStatus.CLASSIFIED, docType: WhatsAppIntakeDocType.PAYMENT_RECEIPT });
    await t.engine.handleExtract({ kind: 'extract', companyId: COMPANY, documentId: t.doc().id });
    expect(t.doc().status).toBe(WhatsAppIntakeStatus.NEEDS_REVIEW);
    expect(t.sent[t.sent.length - 1].text).toMatch(/will check it shortly/);
    // A customer's "Confirm" cannot apply anything.
    await t.prisma.whatsAppIntakeDocument.update({ where: { id: t.doc().id }, data: { status: WhatsAppIntakeStatus.AWAITING_CONFIRMATION } });
    await t.engine.handleInbound(t.inbound({ type: 'choice', choiceId: `wi:ok:${t.doc().id}` }));
    expect(t.queue.add).not.toHaveBeenCalledWith('apply', expect.anything(), expect.anything());
  });

  it('a file that cannot be read fails the document and asks for a better photo', async () => {
    const t = setup();
    t.extraction.extract.mockResolvedValueOnce({ ok: false, reason: 'unreadable', message: 'blurry', model: 'claude-test', usage: { inputTokens: 900, outputTokens: 20, costMicros: 3000 } } as never);
    await t.engine.handleInbound(t.inbound({ type: 'image', mediaId: 'm', mimeType: 'image/jpeg' }));
    await t.engine.handleInbound(t.inbound({ type: 'choice', choiceId: 'wi:type:VISITING_CARD' }));
    await t.engine.handleExtract({ kind: 'extract', companyId: COMPANY, documentId: t.doc().id });
    expect(t.doc()).toMatchObject({ status: WhatsAppIntakeStatus.FAILED, error: 'blurry' });
    expect(Number(t.doc().aiCostMicros)).toBe(3000); // the failed reading is still costed
    expect(t.sent[t.sent.length - 1].text).toMatch(/sharper/);
  });

  it('tells the sender in the reader’s own words why a file was not read', async () => {
    const t = setup();
    const words = 'PDFs cannot be read right now. Take a photo of the page.';
    t.extraction.extract.mockResolvedValueOnce({ ok: false, reason: 'unavailable', message: words, reply: words, model: 'claude-test', usage: { inputTokens: 0, outputTokens: 0, costMicros: 0 } } as never);
    await t.engine.handleInbound(t.inbound({ type: 'document', mediaId: 'm', mimeType: 'application/pdf' }));
    await t.engine.handleInbound(t.inbound({ type: 'choice', choiceId: 'wi:type:VISITING_CARD' }));
    await t.engine.handleExtract({ kind: 'extract', companyId: COMPANY, documentId: t.doc().id });
    expect(t.doc()).toMatchObject({ status: WhatsAppIntakeStatus.FAILED, error: words });
    expect(t.sent[t.sent.length - 1].text).toBe(words);
  });

  it('reading twice (a repeated job) reads once', async () => {
    const t = setup();
    await t.engine.handleInbound(t.inbound({ type: 'image', mediaId: 'm', mimeType: 'image/jpeg' }));
    await t.engine.handleInbound(t.inbound({ type: 'choice', choiceId: 'wi:type:VISITING_CARD' }));
    await t.engine.handleExtract({ kind: 'extract', companyId: COMPANY, documentId: t.doc().id });
    await t.engine.handleExtract({ kind: 'extract', companyId: COMPANY, documentId: t.doc().id });
    expect(t.extraction.extract).toHaveBeenCalledTimes(1);
  });

  it('a retry after checking failed checks the saved reading without reading it again', async () => {
    const t = setup();
    await t.engine.handleInbound(t.inbound({ type: 'image', mediaId: 'm', mimeType: 'image/jpeg' }));
    await t.engine.handleInbound(t.inbound({ type: 'choice', choiceId: 'wi:type:VISITING_CARD' }));
    t.evaluator.evaluate.mockRejectedValueOnce(new Error('database restarting'));
    const job = { kind: 'extract' as const, companyId: COMPANY, documentId: t.doc().id };
    await expect(t.engine.handleExtract(job)).rejects.toThrow('database restarting');
    expect(t.doc().status).toBe(WhatsAppIntakeStatus.EXTRACTED);
    await t.engine.handleExtract(job);
    expect(t.extraction.extract).toHaveBeenCalledTimes(1);
    expect(t.doc().status).toBe(WhatsAppIntakeStatus.AWAITING_CONFIRMATION);
    expect(t.sent.filter((m) => m.buttons?.some((b) => b.id.startsWith('wi:ok:')))).toHaveLength(1);
  });

  it('checking does not move a document a person already changed in the Inbox', async () => {
    const t = setup();
    await t.engine.handleInbound(t.inbound({ type: 'image', mediaId: 'm', mimeType: 'image/jpeg' }));
    await t.engine.handleInbound(t.inbound({ type: 'choice', choiceId: 'wi:type:VISITING_CARD' }));
    t.evaluator.evaluate.mockImplementationOnce(async () => {
      t.doc().status = WhatsAppIntakeStatus.REJECTED; // Rejected on the website while the check ran.
      return { matches: {}, issues: [], confidence: 1, summary: 'x' } as never;
    });
    await t.engine.handleExtract({ kind: 'extract', companyId: COMPANY, documentId: t.doc().id });
    expect(t.doc().status).toBe(WhatsAppIntakeStatus.REJECTED);
    expect(t.sent.some((m) => m.buttons?.some((b) => b.id.startsWith('wi:ok:')))).toBe(false);
  });

  it('a repeated inbound job for the same photo makes one document', async () => {
    const t = setup();
    const job = t.inbound({ type: 'image', mediaId: 'm', mimeType: 'image/jpeg' });
    await t.engine.handleInbound(job);
    await t.engine.handleInbound(job);
    expect(t.prisma.whatsAppIntakeDocument.rows).toHaveLength(1);
    expect(t.graph.downloadMedia).toHaveBeenCalledTimes(1);
  });
});
