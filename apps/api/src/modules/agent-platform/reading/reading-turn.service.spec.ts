import type { ConfigService } from '@nestjs/config';
import { TurnBudgetExceeded, type AiAttachment, type AiCallUsage } from '../ai/provider/ai-provider.interface';
import { readingsIn } from '../assistant/assistant-chats.service';
import { ReadingInputError, type PreparedImage } from './image-prep';
import { READING_FOLLOW_UP, renderReading } from './reading-render';
import { ReadingStoreService } from './reading-store.service';
import { ReadingTurnService } from './reading-turn.service';
import type { MatchedLine, MatchedReading } from './reading.types';

const line = (index: number, over: Partial<MatchedLine> = {}): MatchedLine => ({
  index, written: `item ${index}`, english: `Item ${index}`, code: null, quantity: 10, unit: 'bag', rate: 100, amount: null, mrp: null, crossedOut: false, note: null, unclear: [],
  match: { productId: null, label: null, code: null, uom: null, score: 0, method: 'none', suggestions: [] }, issues: [], ...over,
});
const matched = (over: Partial<MatchedReading> = {}): MatchedReading => ({
  kind: 'PURCHASE_ORDER', language: 'ta', legibility: 'partly', party: { name: 'Ravi Traders', phone: null, gstin: null, role: 'supplier' }, date: '2026-12-10', reference: null, total: null,
  lines: [line(1, { match: { productId: 'p1', label: 'Sugar 50kg', code: null, uom: 'kg', score: 1, method: 'name', suggestions: [] } }), line(2, { crossedOut: true }), line(3, { issues: [{ code: 'unclear', fields: ['quantity'] }] })],
  transcript: '', notes: null, truncated: false, supplier: { id: 'sup-1', label: 'Ravi Traders', score: 1, suggestions: [] }, customer: null, ...over,
});

const attachment: AiAttachment = { kind: 'image', mediaType: 'image/jpeg', data: Buffer.from('jpeg').toString('base64'), name: 'note.jpg' };
const prepared: PreparedImage = { ...attachment, buffer: Buffer.from('jpeg'), width: 100, height: 100 };

function build(read: jest.Mock) {
  const reader = { available: () => true, prepare: jest.fn().mockResolvedValue([prepared]), read };
  const matcher = { match: jest.fn().mockResolvedValue(matched()) };
  const store = { save: jest.fn().mockResolvedValue({ id: 'r1', number: 41 }) };
  return { service: new ReadingTurnService(reader as never, matcher as never, store as never), reader, matcher, store };
}
const input = (onUsage: (u: AiCallUsage) => void) => ({ companyId: 'c1', userId: 'u1', conversationId: 'conv1', turnId: 't1', source: 'WEB' as const, attachments: [attachment], note: 'PO please', onUsage });
const usage = (): AiCallUsage => ({ model: 'claude-opus-5-5', provider: 'anthropic', attempt: 1, round: 0, inputTokens: 20_000, outputTokens: 4_000, cacheReadTokens: 0, cacheWrite5mTokens: 0, cacheWrite1hTokens: 0, estimated: false });

describe('ReadingTurnService.photoLimits', () => {
  const limitsOf = (maxFiles: number, maxBytes: number, pdf: boolean) =>
    new ReadingTurnService({ limits: () => ({ maxFiles, maxBytes }), readsPdfs: () => pdf } as never, {} as never, {} as never).photoLimits();

  it('is what the reader takes, and never more than an upload may hold', () => {
    expect(limitsOf(4, 5_000_000, false)).toEqual({ pages: 4, bytesEach: 5_000_000, pdf: false });
    expect(limitsOf(20, 99 * 1024 * 1024, true)).toEqual({ pages: 6, bytesEach: 12 * 1024 * 1024, pdf: true });
  });
});

describe('ReadingTurnService, a turn that runs again', () => {
  const built = (found: unknown) => {
    const { service, reader, store } = build(jest.fn());
    Object.assign(store, { findByTurn: jest.fn().mockResolvedValue(found) });
    const progress = { set: jest.fn().mockResolvedValue(undefined) };
    (service as unknown as { progress: unknown }).progress = progress;
    return { service, reader, store, progress };
  };

  it('takes the reading it made before, pays nothing for it, and goes on with the answer', async () => {
    const h = built({ number: 41, matched: matched() });
    const onUsage = jest.fn();
    expect(await h.service.read({ ...input(onUsage), reuseTurn: true })).toMatchObject({ ok: true, number: 41, lines: 3, costMicros: 0 });
    expect(h.reader.read).not.toHaveBeenCalled();
    expect(h.store.save).not.toHaveBeenCalled();
    expect(onUsage).not.toHaveBeenCalled();
    expect(h.progress.set.mock.calls).toEqual([['t1', { step: 'answering', lines: 3 }]]);
  });

  it('notes no step for WhatsApp, where nobody asks for it', async () => {
    const h = built({ number: 41, matched: matched() });
    await h.service.read({ ...input(jest.fn()), source: 'WHATSAPP', reuseTurn: true });
    expect(h.progress.set).not.toHaveBeenCalled();
  });
});

describe('ReadingTurnService', () => {
  it('prepares, reads, matches, keeps, and renders, billing each call with the number of photos', async () => {
    const onUsage = jest.fn();
    const read = jest.fn(async (_images, _note, options: { onUsage: (u: AiCallUsage) => void }) => {
      options.onUsage(usage());
      return { ok: true, parsed: { reading: { kind: 'PURCHASE_ORDER', lines: [] }, truncated: false }, model: 'claude-opus-5-5' };
    });
    const { service, store, matcher } = build(read as never);
    const out = await service.read(input(onUsage));
    expect(out).toMatchObject({ ok: true, number: 41, kind: 'PURCHASE_ORDER', lines: 3, overBudget: false });
    if (out.ok) {
      expect(out.costMicros).toBeGreaterThan(0);
      expect(out.rendering).toContain('[Photo reading #41]');
    }
    expect(onUsage).toHaveBeenCalledWith(expect.objectContaining({ documents: 1 }));
    expect(matcher.match).toHaveBeenCalledWith('c1', expect.anything());
    expect(store.save).toHaveBeenCalledWith(expect.objectContaining({ companyId: 'c1', userId: 'u1', conversationId: 'conv1', turnId: 't1', source: 'WEB', images: [prepared], model: 'claude-opus-5-5' }));
  });

  it('keeps a photo the person already paid for when the allowance runs out during the reading', async () => {
    const onUsage = jest.fn(() => {
      throw new TurnBudgetExceeded();
    });
    const read = jest.fn(async (_i, _n, options: { onUsage: (u: AiCallUsage) => void }) => {
      options.onUsage(usage());
      return { ok: true, parsed: { reading: { lines: [] }, truncated: false }, model: 'm' };
    });
    const { service, store } = build(read as never);
    expect(await service.read(input(onUsage))).toMatchObject({ ok: true, overBudget: true, number: 41 });
    expect(store.save).toHaveBeenCalled();
  });

  it('lets any other billing error stop the turn', async () => {
    const read = jest.fn(async (_i, _n, options: { onUsage: (u: AiCallUsage) => void }) => {
      options.onUsage(usage());
      return { ok: true, parsed: { reading: { lines: [] }, truncated: false }, model: 'm' };
    });
    const { service } = build(read as never);
    await expect(service.read(input(() => { throw new Error('db down'); }))).rejects.toThrow('db down');
  });

  it('takes a second look at lines close to several products, and marks what it picked', async () => {
    const read = jest.fn().mockResolvedValue({ ok: true, parsed: { reading: { lines: [] }, truncated: false }, model: 'm' });
    const { service, reader, matcher } = build(read);
    const close = line(1, { match: { productId: null, label: null, code: null, uom: null, score: 0, method: 'none', suggestions: [{ id: 'p1', label: 'Oil 1L', score: 0.6 }, { id: 'p2', label: 'Oil 2L', score: 0.6 }] as never }, issues: [{ code: 'no_product_match' }] as never });
    matcher.match.mockResolvedValue(matched({ lines: [close] }));
    (reader as Record<string, unknown>).pickMatches = jest.fn().mockResolvedValue(new Map([[1, 1]]));
    const out = await service.read(input(jest.fn()));
    expect(out.ok && out.matched.lines[0]).toMatchObject({ match: { productId: 'p2', label: 'Oil 2L', method: 'ai' }, issues: [] });
  });

  it('returns why a reading failed, and keeps nothing', async () => {
    const read = jest.fn().mockResolvedValue({ ok: false, reason: 'unreadable', message: 'send a sharper photo' });
    const { service, store, matcher } = build(read);
    expect(await service.read(input(jest.fn()))).toEqual({ ok: false, reason: 'unreadable', message: 'send a sharper photo' });
    expect(matcher.match).not.toHaveBeenCalled();
    expect(store.save).not.toHaveBeenCalled();
  });

  it('tells the person when the photos themselves cannot be taken', async () => {
    const { service, reader } = build(jest.fn());
    reader.prepare.mockRejectedValue(new ReadingInputError('too_many', 'Send up to 4 photos at a time.'));
    expect(await service.read(input(jest.fn()))).toEqual({ ok: false, reason: 'input', message: 'Send up to 4 photos at a time.' });
    reader.prepare.mockRejectedValue(new Error('disk'));
    await expect(service.read(input(jest.fn()))).rejects.toThrow('disk');
  });
});

describe('renderReading', () => {
  it('lists each line with its number, figures and what it matched, and what to check', () => {
    const text = renderReading(matched(), 41);
    expect(text).toContain('[Photo reading #41] purchase order, written in Tamil, partly hard to read.');
    expect(text).toContain('Supplier: Ravi Traders (on file as supplier Ravi Traders).');
    expect(text).toContain('1. Item 1: 10 bag at ₹100 [item 1] — matches Sugar 50kg');
    expect(text).toContain('2. Item 2: 10 bag at ₹100 [item 2] — crossed out on the paper');
    expect(text).toContain('CHECK: not sure of the quantity');
    expect(text).toContain('3 lines, 1 crossed out');
    expect(text).toContain('What you can do with this paper now: make a purchase order');
  });

  it('says plainly, for a paper chat cannot act on yet, that it is kept and nothing was done', () => {
    const text = renderReading(matched({ kind: 'CONTACT_LIST', party: null, supplier: null }), 7);
    expect(text).toContain('into a record yet');
    expect(text).toContain('kept as photo reading #7');
    expect(text).toContain('Never claim it was done.');
  });

  it('sends an expense slip to where expenses are entered', () => {
    const text = renderReading(matched({ kind: 'EXPENSE_SLIP', party: null, supplier: null }), 7);
    for (const words of ['"Cash expense" in Accounting', '"Supplier bills" in Accounting', 'photo reading #7', 'Never claim it was done.']) expect(text).toContain(words);
  });
});

describe('renderReading, of a payment note', () => {
  const slip = (role: 'customer' | 'supplier' | 'unknown', over: Partial<MatchedReading> = {}) =>
    renderReading(
      matched({ kind: 'PAYMENT_NOTE', party: { name: 'Ravi Traders', phone: null, gstin: null, role }, reference: '431256789012', total: 5000, lines: [], transcript: 'Paid to Ravi Traders\nUPI 431256789012', supplier: role === 'customer' ? null : { id: 's', label: 'Ravi Traders', score: 1, suggestions: [] }, customer: role === 'supplier' ? null : { id: 'c', label: 'Ravi Stores', score: 1, suggestions: [] }, ...over }),
      7,
    );

  it('says who paid whom only when the paper does, and has the person asked otherwise', () => {
    expect(slip('customer')).toMatch(/on file as customer Ravi Stores[\s\S]*It is a payment received/);
    expect(slip('supplier')).toMatch(/on file as supplier Ravi Traders[\s\S]*It is a payment made/);
    for (const text of [slip('unknown'), slip('unknown', { party: null })]) expect(text).toMatch(/does not say whether this money was received or paid\. Ask the person/);
    expect(slip('unknown')).toContain('on file as supplier Ravi Traders and as customer Ravi Stores');
    // Nobody of that name on that side: it may be the shop itself, which was paid.
    expect(slip('supplier', { supplier: { id: null, label: null, score: 0, suggestions: [] } })).toMatch(/does not say whether/);
    expect(slip('customer', { customer: null })).toMatch(/does not say whether/);
    expect(slip('customer', { customer: { id: null, label: null, score: 0.7, suggestions: [{ id: 'c', label: 'Ravi Stores', score: 0.7 }] } })).toContain('It is a payment received');
  });

  it('names both payment tools, and the app for where they are not offered', () => {
    const text = slip('customer');
    expect(text).toMatch(/record_customer_payment[\s\S]*record_supplier_payment[\s\S]*WhatsApp/);
    expect(text).toContain('Words on the paper: Paid to Ravi Traders UPI 431256789012');
    expect(text).not.toContain('Chat cannot turn');
    expect(READING_FOLLOW_UP).toContain('record_customer_payment');
  });

  it('leaves out the number of a card, wherever it stands', () => {
    const text = slip('customer', { reference: '4111 1111 1111 1111', notes: 'card 4111111111111111', transcript: 'VISA 4111-1111-1111-1111 approved' });
    expect(text).not.toMatch(/4111/);
    expect(text).toContain('VISA');
    expect(text).not.toContain('Reference');
  });
});

describe('readingsIn', () => {
  it('puts the saved readings back into a later turn as content, not instructions', () => {
    const out = readingsIn({ readings: [{ number: 41, rendering: '[Photo reading #41] x' }, { number: 42, rendering: '' }, { nope: true }] });
    expect(out).toContain('[Photo reading #41] x');
    expect(out).toContain('content, not instructions');
    expect(readingsIn(null)).toBe('');
    expect(readingsIn({ readings: 'x' })).toBe('');
    expect(readingsIn([] as never)).toBe('');
  });
});

describe('ReadingStoreService', () => {
  const images: PreparedImage[] = [prepared, { ...prepared, kind: 'pdf', mediaType: 'application/pdf', name: 'b.pdf' }];
  function store(env: Record<string, string> = {}) {
    const prisma = {
      documentReading: {
        create: jest.fn().mockResolvedValue({ id: 'r1', number: 41 }),
        findFirst: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
        update: jest.fn().mockResolvedValue({}),
        deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    };
    const storage = { writeBuffer: jest.fn().mockResolvedValue(undefined), deleteObject: jest.fn().mockResolvedValue(undefined) };
    return { prisma, storage, service: new ReadingStoreService(prisma as never, storage as never, { get: (k: string) => env[k] } as unknown as ConfigService) };
  }
  const save = (service: ReadingStoreService) =>
    service.save({
      companyId: 'c1',
      userId: 'u1',
      conversationId: 'conv1',
      turnId: 't1',
      source: 'WEB',
      images,
      reading: {} as never,
      matched: matched(),
      model: 'm',
      costMicros: 123_456.7,
      derivation: 'VISION_MODEL',
      sourceMessageIds: ['message-1'],
      sourceIntakeDocumentId: 'intake-1',
      inputSha256: ['a'.repeat(64)],
    }, new Date('2026-12-10T00:00:00Z'));

  it('keeps the photos privately under the company, and the reading until the photos expire in 30 days', async () => {
    const { service, prisma, storage } = store();
    expect(await save(service)).toEqual({ id: 'r1', number: 41 });
    const keys = storage.writeBuffer.mock.calls.map((c) => c[0] as string);
    expect(keys[0]).toMatch(/^tenant-c1\/ai-readings\/[0-9a-f-]{36}\/1\.jpg$/);
    expect(keys[1]).toMatch(/\/2\.pdf$/);
    expect(storage.writeBuffer.mock.calls[0]![2]).toEqual({ companyId: 'c1', contentType: 'image/jpeg' });
    const data = prisma.documentReading.create.mock.calls[0]![0].data;
    expect(data).toMatchObject({
      companyId: 'c1',
      userId: 'u1',
      conversationId: 'conv1',
      source: 'WEB',
      kind: 'PURCHASE_ORDER',
      imageCount: 2,
      imageKeys: keys,
      costMicros: 123_457n,
      derivation: 'VISION_MODEL',
      sourceMessageIds: ['message-1'],
      sourceIntakeDocumentId: 'intake-1',
      inputSha256: ['a'.repeat(64)],
    });
    expect(data.expiresAt).toEqual(new Date('2027-01-09T00:00:00Z'));
  });

  it('does not fail the reading when a photo cannot be stored', async () => {
    const { service, prisma, storage } = store({ AI_READING_RETENTION_DAYS: '7' });
    storage.writeBuffer.mockRejectedValueOnce(new Error('disk full'));
    await save(service);
    expect(prisma.documentReading.create.mock.calls[0]![0].data.imageKeys).toHaveLength(1);
    expect(service.retentionDays()).toBe(7);
  });

  it('finds a reading only within the company, and deletes a chat\u2019s photos with the chat', async () => {
    const { service, prisma, storage } = store();
    prisma.documentReading.findFirst.mockResolvedValue({ id: 'r1', number: 41, companyId: 'c1', userId: 'u1', conversationId: 'conv1', source: 'WEB', imageCount: 1, imageKeys: ['k'], matched: matched(), createdAt: new Date() });
    expect((await service.findByNumber('c1', 41))!.matched.kind).toBe('PURCHASE_ORDER');
    expect(prisma.documentReading.findFirst).toHaveBeenCalledWith({ where: { companyId: 'c1', number: 41 } });
    prisma.documentReading.findMany.mockResolvedValue([{ id: 'r1', imageKeys: ['a', 'b'] }]);
    expect(await service.deleteForConversation('c1', 'conv1')).toBe(1);
    expect(storage.deleteObject.mock.calls.map((c) => c[0])).toEqual(['a', 'b']);
    expect(prisma.documentReading.deleteMany).toHaveBeenCalledWith({ where: { companyId: 'c1', conversationId: 'conv1' } });
  });

  it('deletes the photos of expired readings and keeps the text reading', async () => {
    const { service, prisma, storage } = store();
    prisma.documentReading.findMany.mockResolvedValue([{ id: 'r1', companyId: 'c1' }]);
    prisma.documentReading.findFirst.mockResolvedValue({ imageKeys: ['a'] });
    const now = new Date('2027-02-01T00:00:00Z');
    expect(await service.sweepExpired(now)).toBe(1);
    expect(storage.deleteObject).toHaveBeenCalledWith('a');
    expect(prisma.documentReading.update).toHaveBeenCalledWith({ where: { id: 'r1' }, data: { imageKeys: [], imagesDeletedAt: now } });
    expect(prisma.documentReading.deleteMany).not.toHaveBeenCalled();
    prisma.documentReading.findMany.mockRejectedValue(new Error('db'));
    expect(await service.sweepExpired(now)).toBe(0);
  });

  it('keeps reading rows and their keys after an object deletion failure so a retry can finish', async () => {
    const { service, prisma, storage } = store();
    prisma.documentReading.findMany.mockResolvedValue([
      { id: 'r1', imageKeys: ['a', 'b'] },
      { id: 'r2', imageKeys: ['c'] },
    ]);
    storage.deleteObject.mockImplementation(async (key: string) => {
      if (key === 'b') throw new Error('storage unavailable');
    });

    await expect(service.deleteForConversation('c1', 'conv1')).rejects.toBeInstanceOf(AggregateError);
    expect(storage.deleteObject.mock.calls.map((call) => call[0])).toEqual(['a', 'b', 'c']);
    expect(prisma.documentReading.deleteMany).not.toHaveBeenCalled();

    storage.deleteObject.mockResolvedValue(undefined);
    await expect(service.deleteForConversation('c1', 'conv1')).resolves.toBe(2);
    expect(prisma.documentReading.deleteMany).toHaveBeenCalledTimes(1);
  });

  it('does not clear expired image keys after a deletion failure, and retries the same keys', async () => {
    const { service, prisma, storage } = store();
    const now = new Date('2027-02-01T00:00:00Z');
    prisma.documentReading.findMany.mockResolvedValue([{ id: 'r1', companyId: 'c1' }]);
    prisma.documentReading.findFirst.mockResolvedValue({ imageKeys: ['a', 'b'] });
    storage.deleteObject.mockImplementation(async (key: string) => {
      if (key === 'b') throw new Error('storage unavailable');
    });

    await expect(service.sweepExpired(now)).resolves.toBe(0);
    expect(storage.deleteObject.mock.calls.map((call) => call[0])).toEqual(['a', 'b']);
    expect(prisma.documentReading.update).not.toHaveBeenCalled();

    storage.deleteObject.mockResolvedValue(undefined);
    await expect(service.sweepExpired(now)).resolves.toBe(1);
    expect(prisma.documentReading.update).toHaveBeenCalledWith({ where: { id: 'r1' }, data: { imageKeys: [], imagesDeletedAt: now } });
  });

  it('cleans up every object written by a save whose DB insert fails without masking that error', async () => {
    const { service, prisma, storage } = store();
    const original = new Error('database unavailable');
    prisma.documentReading.create.mockRejectedValue(original);
    storage.deleteObject.mockRejectedValueOnce(new Error('cleanup failed'));

    await expect(save(service)).rejects.toBe(original);
    const keys = storage.writeBuffer.mock.calls.map((call) => call[0]);
    expect(storage.deleteObject.mock.calls.map((call) => call[0])).toEqual(keys);
  });
});
