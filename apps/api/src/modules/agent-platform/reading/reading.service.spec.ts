import type { ConfigService } from '@nestjs/config';
import sharp from 'sharp';
import type { AiAttachment, AiConversationRequest, AiConversationResult, AiProvider } from '../ai/provider/ai-provider.interface';
import { TurnBudgetExceeded } from '../ai/provider/ai-provider.interface';
import type { VisionAi } from '../ai/provider/ai-provider.factory';
import { MODEL_MAX_EDGE, ReadingInputError, prepareImages } from './image-prep';
import { ReadingService } from './reading.service';

const config = (values: Record<string, string> = {}) => ({ get: (key: string) => values[key] }) as unknown as ConfigService;

const goodReading = JSON.stringify({
  kind: 'PURCHASE_ORDER',
  language: 'en',
  legibility: 'clear',
  party: { name: 'Ravi Traders', phone: null, gstin: null, role: 'supplier' },
  date: null,
  reference: null,
  total: null,
  lines: [{ written: 'Sugar 50kg 10 bag', english: 'Sugar 50kg', code: null, quantity: 10, unit: 'bag', rate: 2100, amount: null, mrp: null, crossedOut: false, note: null, unclear: [] }],
  transcript: 'Sugar 50kg 10 bag',
  notes: null,
});

const result = (over: Partial<AiConversationResult> = {}): AiConversationResult => ({
  text: goodReading,
  usage: { inputTokens: 100, outputTokens: 50 },
  toolCallCount: 0,
  toolErrorCount: 0,
  toolRounds: 0,
  stopReason: 'end_turn',
  model: 'claude-opus-5-5',
  ...over,
});

function build(steps: Array<AiConversationResult | Error>, env: Record<string, string> = {}, over: Partial<AiProvider> = {}) {
  const queue = [...steps];
  const run = jest.fn(async (_request: AiConversationRequest) => {
    const next = queue.shift();
    if (next instanceof Error) throw next;
    return next ?? result();
  });
  const provider = { name: 'anthropic', isConfigured: () => true, supportsAttachments: true, runConversation: run, ...over } as unknown as AiProvider;
  const vision: VisionAi = { provider, model: 'claude-opus-5-5' };
  return { service: new ReadingService(config({ AI_READING_RETRY_MS: '1', ...env }), vision), run };
}

const image: AiAttachment = { kind: 'image', mediaType: 'image/jpeg', data: 'AAAA', name: 'note.jpg' };
const pdf: AiAttachment = { kind: 'pdf', mediaType: 'application/pdf', data: 'JVBERg==', name: 'bill.pdf' };

describe('ReadingService.read', () => {
  it('asks once, with the schema, the effort and no tools, and returns the parsed reading', async () => {
    const { service, run } = build([result()]);
    const out = await service.read([image], 'make a PO');
    expect(out).toMatchObject({ ok: true, model: 'claude-opus-5-5', parsed: { reading: { kind: 'PURCHASE_ORDER' } } });
    const request = run.mock.calls[0]![0];
    expect(request).toMatchObject({ tools: [], maxToolRounds: 0, effort: 'high', history: [] });
    expect(request.responseSchema).toBeDefined();
    expect(request.attachments).toEqual([image]);
    expect(request.userMessage).toContain('make a PO');
  });

  it('tries once more when the provider fails, then says so plainly when it fails again', async () => {
    const recovered = build([new Error('timeout'), result()]);
    expect(await recovered.service.read([image], '')).toMatchObject({ ok: true });
    expect(recovered.run).toHaveBeenCalledTimes(2);

    const down = build([new Error('timeout'), new Error('still down')]);
    expect(await down.service.read([image], '')).toMatchObject({ ok: false, reason: 'unavailable', message: expect.stringMatching(/try again in a minute/) });
    expect(down.run).toHaveBeenCalledTimes(2);
  });

  it('does not try a refused model again, and does not say that a minute helps', async () => {
    const refusals = [
      Object.assign(new Error('This model version has reached the end of its life.'), { name: 'ResourceNotFoundException' }),
      Object.assign(new Error('not authorized to perform: bedrock:InvokeModel'), { name: 'AccessDeniedException' }),
      Object.assign(new Error('The provided model identifier is invalid.'), { name: 'ValidationException' }),
      Object.assign(new Error('404 model not found'), { status: 404 }),
    ];
    for (const refusal of refusals) {
      const { service, run } = build([refusal]);
      const out = await service.read([image], '');
      expect(out).toMatchObject({ ok: false, reason: 'unavailable', message: expect.stringMatching(/not available right now/) });
      expect(out).not.toMatchObject({ message: expect.stringMatching(/in a minute/) });
      expect(run).toHaveBeenCalledTimes(1);
    }
    // Another fault of the same name, or the provider's own trouble, is tried again as before.
    for (const passing of [Object.assign(new Error('Input is too long'), { name: 'ValidationException' }), Object.assign(new Error('503'), { status: 503 })]) {
      const { service, run } = build([passing, result()]);
      expect(await service.read([image], '')).toMatchObject({ ok: true });
      expect(run).toHaveBeenCalledTimes(2);
    }
  });

  it('says that a PDF cannot be read, and calls nothing, when the model takes photos only', async () => {
    const photosOnly = build([], { AI_READING_MODEL: 'in.moonshotai.kimi-k3.1' }, { readsPdfs: (model) => !model.includes('kimi') });
    for (const pages of [[pdf], [image, pdf]]) {
      expect(await photosOnly.service.read(pages, '')).toEqual({ ok: false, reason: 'input', message: 'PDFs cannot be read right now. Take a photo of the page.' });
    }
    expect(photosOnly.run).not.toHaveBeenCalled();
    expect(await photosOnly.service.read([image], '')).toMatchObject({ ok: true });

    const both = build([result()]);
    expect(await both.service.read([pdf], '')).toMatchObject({ ok: true });
    expect([photosOnly.service.readsPdfs(), both.service.readsPdfs()]).toEqual([false, true]);
  });

  it('leaves the effort to a model read through Converse until the setting names one', async () => {
    const asked = async (env: Record<string, string>) => {
      const { service, run } = build([result()], env, { name: 'bedrock-converse' });
      await service.read([image], '');
      return run.mock.calls[0]![0];
    };
    expect(await asked({})).not.toHaveProperty('effort');
    expect(await asked({ AI_READING_EFFORT: 'medium' })).toMatchObject({ effort: 'medium' });
  });

  it('never retries a budget stop or an abort: they belong to the caller', async () => {
    const budget = build([new TurnBudgetExceeded()]);
    await expect(budget.service.read([image], '')).rejects.toBeInstanceOf(TurnBudgetExceeded);
    expect(budget.run).toHaveBeenCalledTimes(1);
    const abort = Object.assign(new Error('stopped'), { name: 'AbortError' });
    const stopped = build([abort]);
    await expect(stopped.service.read([image], '')).rejects.toThrow('stopped');
    expect(stopped.run).toHaveBeenCalledTimes(1);
  });

  it('says what went wrong when the answer is declined, cut off or not a reading', async () => {
    expect(await build([result({ stopReason: 'refusal', text: '' })]).service.read([image], '')).toMatchObject({ ok: false, reason: 'blocked' });
    expect(await build([result({ stopReason: 'max_tokens', text: '{"kind":' })]).service.read([image], '')).toMatchObject({ ok: false, reason: 'too_long' });
    expect(await build([result({ text: 'sorry, I cannot' })]).service.read([image], '')).toMatchObject({ ok: false, reason: 'unreadable' });
  });

  it('is unavailable without a vision provider, or with a model that has no price', async () => {
    expect(await new ReadingService(config(), null).read([image], '')).toMatchObject({ ok: false, reason: 'unavailable' });
    const unpriced = build([result()], { AI_READING_MODEL: 'no-such-model' });
    expect(unpriced.service.available()).toBe(false);
    expect(await unpriced.service.read([image], '')).toMatchObject({ ok: false, reason: 'unavailable' });
    expect(unpriced.run).not.toHaveBeenCalled();
  });

  it('takes the model, effort and limits from settings', async () => {
    const { service, run } = build([result()], { AI_READING_MODEL: 'claude-sonnet-5-5', AI_READING_EFFORT: 'medium', AI_READING_MAX_IMAGES: '2', AI_READING_TIMEOUT_MS: '5000' });
    expect(service.model()).toBe('claude-sonnet-5-5');
    expect(service.limits()).toMatchObject({ maxFiles: 2 });
    await service.read([image], '');
    expect(run.mock.calls[0]![0]).toMatchObject({ model: 'claude-sonnet-5-5', effort: 'medium', timeoutMs: 5000 });
  });
});

describe('ReadingService.pickMatches', () => {
  const items = [
    { line: 1, written: 'parleg 100', english: 'Parle-G 100g', candidates: ['Parle-G 100g', 'Parle-G 250g'] },
    { line: 2, written: 'oil', english: 'Oil', candidates: ['Sunflower oil 1L', 'Groundnut oil 1L'] },
  ];

  it('keeps only picks that name one of that line\'s own candidates', async () => {
    const h = build([result({ text: JSON.stringify({ picks: [{ line: 1, pick: 1 }, { line: 2, pick: 0 }, { line: 9, pick: 1 }, { line: 2, pick: 3 }] }) })]);
    expect([...(await h.service.pickMatches(items))]).toEqual([[1, 0]]);
    expect(h.run.mock.calls[0]![0]).toMatchObject({ tools: [], effort: 'low' });
  });

  it('leaves the person to pick when the check fails, but still stops at the budget', async () => {
    expect((await build([new Error('down')]).service.pickMatches(items)).size).toBe(0);
    await expect(build([new TurnBudgetExceeded()]).service.pickMatches(items)).rejects.toThrow(TurnBudgetExceeded);
  });
});

describe('prepareImages', () => {
  const limits = { maxFiles: 4, maxBytes: 12 * 1024 * 1024 };
  const png = (width: number, height: number, background = '#336699') => sharp({ create: { width, height, channels: 3, background } }).png().toBuffer();

  it('shrinks a big photo to what the model can use and keeps it a JPEG', async () => {
    const [out] = await prepareImages([{ buffer: await png(5200, 3000), mimeType: 'image/png', name: 'big.png' }], limits);
    expect(out).toMatchObject({ kind: 'image', mediaType: 'image/jpeg', name: 'big.png' });
    expect(Math.max(out!.width!, out!.height!)).toBe(MODEL_MAX_EDGE);
    expect(out!.width! / out!.height!).toBeCloseTo(5200 / 3000, 1);
  });

  it('turns a sideways phone photo upright using its own orientation', async () => {
    const sideways = await sharp({ create: { width: 800, height: 400, channels: 3, background: '#fff' } }).jpeg().withMetadata({ orientation: 6 }).toBuffer();
    const [out] = await prepareImages([{ buffer: sideways, mimeType: 'image/jpeg', name: 'p.jpg' }], limits);
    expect([out!.width, out!.height]).toEqual([400, 800]);
  });

  it('reads the same photo sent twice once, and passes a PDF through', async () => {
    const one = await png(100, 100);
    const pdf = Buffer.from('%PDF-1.4 test');
    const out = await prepareImages([{ buffer: one, mimeType: 'image/png', name: 'a.png' }, { buffer: one, mimeType: 'image/png', name: 'copy.png' }, { buffer: pdf, mimeType: 'application/pdf', name: 'b.pdf' }], limits);
    expect(out.map((o) => [o.kind, o.name])).toEqual([['image', 'a.png'], ['pdf', 'b.pdf']]);
  });

  it('tells the person plainly what it cannot take', async () => {
    const fail = (files: Array<{ buffer: Buffer; mimeType: string; name: string }>, max = limits) => prepareImages(files, max).catch((e: ReadingInputError) => e);
    const a = Buffer.from('a');
    expect(await fail([])).toMatchObject({ code: 'empty' });
    expect(await fail(Array.from({ length: 5 }, (_, i) => ({ buffer: Buffer.from(`x${i}`), mimeType: 'image/png', name: `${i}.png` })))).toMatchObject({ code: 'too_many', message: expect.stringContaining('up to 4') });
    expect(await fail([{ buffer: a, mimeType: 'image/heic', name: 'i.heic' }])).toMatchObject({ code: 'heic' });
    expect(await fail([{ buffer: a, mimeType: 'application/msword', name: 'n.doc' }])).toMatchObject({ code: 'unsupported' });
    expect(await fail([{ buffer: Buffer.alloc(0), mimeType: 'image/png', name: 'e.png' }])).toMatchObject({ code: 'empty' });
    expect(await fail([{ buffer: Buffer.alloc(2000), mimeType: 'image/png', name: 'l.png' }], { maxFiles: 4, maxBytes: 1000 })).toMatchObject({ code: 'too_large' });
    expect(await fail([{ buffer: Buffer.from('not a picture'), mimeType: 'image/png', name: 'bad.png' }])).toMatchObject({ code: 'unreadable' });
  });
});
