import { cacheableAnswer, cacheableQuestion, ownWords } from './answer-cache.eligibility';
import { AnswerCacheService } from './answer-cache.service';
import { similarity, toBytes } from './embedding.service';

describe('what may be remembered', () => {
  it.each(['how do I change the invoice format', 'where can I see deleted products', 'gst report kaise nikale', 'what is a goods receipt'])(
    'keeps the general question %p',
    (q) => {
      expect(cacheableQuestion(q)).not.toBeNull();
    },
  );

  it.each([
    'how do I do that',
    'and where is it',
    'how do I cancel invoice INV-204',
    'how do I mail ravi@shop.in',
    'why did sales drop',
    'how much sugar is there for 2 days',
    'how so',
    'make a purchase order',
  ])('keeps nothing of %p', (q) => {
    expect(cacheableQuestion(q)).toBeNull();
  });

  it('keeps numbered steps', () => {
    expect(cacheableAnswer('1. Open Settings.\n2. Choose Document templates.')).toBe(true);
  });

  it.each([
    'You have 42 pens.',
    'It costs ₹ a lot.',
    'Mail help@example.com.',
    'See https://example.com',
    'Which invoice do you mean?',
    'Sorry, I cannot help with that.',
    'x'.repeat(1300),
    '',
  ])('keeps no answer like %p', (a) => {
    expect(cacheableAnswer(a)).toBe(false);
  });

  it("notices a name, a product or a place that the app's own words do not cover", () => {
    expect(ownWords('how do i add ravi as a customer')).toBe('ravi');
    expect(ownWords('how do i add a customer')).toBe('');
  });
});

describe('AnswerCacheService', () => {
  const unit = (x: number, y: number) => Float32Array.from([x, y]);
  const near = unit(0.99, Math.sqrt(1 - 0.99 ** 2));
  type Row = Record<string, unknown>;

  function harness(mode: string | undefined = 'enforce') {
    const rows: Row[] = [];
    const match = (row: Row, where: Row) => ['companyId', 'language', 'promptVersion', 'id'].every((k) => where[k] === undefined || row[k] === where[k]);
    const aiAnswerCache = {
      findMany: jest.fn(async ({ where }: { where: Row }) => rows.filter((r) => match(r, where))),
      findFirst: jest.fn(async () => null),
      count: jest.fn(async () => rows.length),
      createMany: jest.fn(async ({ data }: { data: Row[] }) => {
        for (const d of data) rows.push({ id: `e${rows.length + 1}`, status: 'CANDIDATE', seen: 1, hits: 0, ...d });
      }),
      updateMany: jest.fn(async ({ where, data }: { where: Row; data: Row }) => {
        for (const row of rows.filter((r) => match(r, where))) {
          for (const [k, v] of Object.entries(data)) if (!(v && typeof v === 'object' && 'increment' in v)) row[k] = v;
        }
      }),
    };
    const embeddings = { embed: jest.fn(async (text: string) => (text.includes('format') ? unit(1, 0) : text.includes('layout') ? near : unit(0, 1))) };
    const guardrails = { controls: jest.fn().mockResolvedValue({ assistantStopped: false }) };
    const config = { get: jest.fn((key: string) => (key === 'FREE_ANSWER_CACHE_MODE' ? mode : undefined)) };
    const cache = new AnswerCacheService({ aiAnswerCache } as never, embeddings as never, guardrails as never, config as never);
    const keep = (question: string, companyId = 'c1') =>
      cache.consider({ companyId, question, answer: 'Open Settings and choose Document templates.', promptVersion: 'v1' });
    return { cache, rows, keep, guardrails, embeddings, aiAnswerCache };
  }

  const QUESTION = 'how do I change the invoice format';

  it('serves a workspace its own answer from the second time it is asked', async () => {
    const h = harness();
    await h.keep(QUESTION);
    await expect(h.cache.lookup('c1', QUESTION, 'v1')).resolves.toBeNull();
    await h.keep(QUESTION);
    await expect(h.cache.lookup('c1', `${QUESTION}?`, 'v1')).resolves.toMatchObject({ answer: expect.stringContaining('Document templates'), shared: false });
    // Another wording with the same meaning.
    await expect(h.cache.lookup('c1', 'where do I change the invoice layout', 'v1')).resolves.not.toBeNull();
  });

  it("never serves another workspace's entry, an older prompt's, or a question with a new word in it", async () => {
    const h = harness();
    await h.keep(QUESTION);
    await h.keep(QUESTION);
    await expect(h.cache.lookup('c2', QUESTION, 'v1')).resolves.toBeNull();
    await expect(h.cache.lookup('c1', QUESTION, 'v2')).resolves.toBeNull();
    await expect(h.cache.lookup('c1', `${QUESTION} for Ravi`, 'v1')).resolves.toBeNull();
  });

  it.each([[''], ['shadow'], ['off']])('serves nothing in mode %p', async (mode) => {
    const h = harness(mode);
    await h.keep(QUESTION);
    await h.keep(QUESTION);
    await expect(h.cache.lookup('c1', QUESTION, 'v1')).resolves.toBeNull();
    expect(h.rows).toHaveLength(mode === 'off' ? 0 : 1);
  });

  it('stops serving under the emergency stop', async () => {
    const h = harness();
    await h.keep(QUESTION);
    await h.keep(QUESTION);
    h.guardrails.controls.mockResolvedValue({ assistantStopped: true });
    await expect(h.cache.lookup('c1', QUESTION, 'v1')).resolves.toBeNull();
  });

  it('does not learn a retired answer again', async () => {
    const h = harness();
    await h.keep(QUESTION);
    h.rows[0]!.status = 'RETIRED';
    await h.keep(QUESTION);
    expect(h.rows).toHaveLength(1);
    expect(h.rows[0]!.status).toBe('RETIRED');
  });

  it('records no comparison when there are no embeddings to compare', async () => {
    const h = harness('shadow');
    h.embeddings.embed.mockResolvedValue(null as never);
    for (let i = 0; i < 3; i += 1) await h.keep(QUESTION);
    for (const [call] of h.aiAnswerCache.updateMany.mock.calls) expect(call.data).not.toHaveProperty('shadowHits');
  });

  it('reads vectors back from their stored bytes', () => {
    expect(similarity(toBytes(unit(1, 0)), unit(1, 0))).toBeCloseTo(1);
    expect(similarity(null, unit(1, 0))).toBe(0);
  });
});
