import { MOBILE_APP_CLIENT } from '@/common/auth/app-session';
import { RequestContextStore } from '@/common/context/request-context';
import { cacheableAnswer, cacheableQuestion, ownWords } from './answer-cache.eligibility';
import { AnswerCacheService, answerHashOf, LEGACY_CONTEXT_HASH, type CacheContextInput } from './answer-cache.service';
import { findPromotions, type Learnt } from './answer-promotion';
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
  const CONTEXT = 'a'.repeat(64);
  const unit = (x: number, y: number) => Float32Array.from([x, y]);
  const near = unit(0.99, Math.sqrt(1 - 0.99 ** 2));
  type Row = Record<string, unknown>;

  function harness(mode: string | undefined = 'enforce') {
    const rows: Row[] = [];
    const match = (row: Row, where: Row) => ['companyId', 'language', 'promptVersion', 'contextHash', 'questionHash', 'id'].every((k) => where[k] === undefined || row[k] === where[k]);
    const aiAnswerCache = {
      findMany: jest.fn(async ({ where }: { where: Row }) => rows.filter((r) => match(r, where))),
      findFirst: jest.fn(async ({ where }: { where: Row }) => rows.find((r) => match(r, where)) ?? null),
      count: jest.fn(async () => rows.length),
      createMany: jest.fn(async ({ data }: { data: Row[] }) => {
        for (const d of data) rows.push({ id: `e${rows.length + 1}`, status: 'CANDIDATE', seen: 1, hits: 0, ...d });
      }),
      updateMany: jest.fn(async ({ where, data }: { where: Row; data: Row }) => {
        for (const row of rows.filter((r) => match(r, where))) {
          for (const [k, v] of Object.entries(data)) {
            if (v && typeof v === 'object' && 'increment' in v) row[k] = Number(row[k] ?? 0) + Number(v.increment);
            else row[k] = v;
          }
        }
      }),
    };
    const embeddings = {
      embed: jest.fn(async (text: string) => (text.includes('format') ? unit(1, 0) : text.includes('layout') ? near : unit(0, 1))),
      context: jest.fn(() => ({ model: 'amazon.titan-embed-text-v2:0', dimensions: 256, normalize: true, enabled: true })),
    };
    const guardrails = { controls: jest.fn().mockResolvedValue({ assistantStopped: false }) };
    const config = { get: jest.fn((key: string) => (key === 'FREE_ANSWER_CACHE_MODE' ? mode : undefined)) };
    const cache = new AnswerCacheService({ aiAnswerCache } as never, embeddings as never, guardrails as never, config as never);
    const keep = (question: string, companyId = 'c1', answer = 'Open Settings and choose Document templates.', contextHash = CONTEXT) =>
      cache.consider({ companyId, question, answer, promptVersion: 'v1', contextHash });
    return { cache, rows, keep, guardrails, embeddings, aiAnswerCache };
  }

  const QUESTION = 'how do I change the invoice format';

  const contextInput = (companyId = 'c1', shops = ['s1', 's2']): CacheContextInput => ({
    channel: 'ASSISTANT',
    drafting: false,
    user: {
      id: 'u1',
      email: 'u@example.com',
      role: 'OWNER',
      shopId: shops[0],
      homeShopId: shops[0],
      companyId,
      tenantShopIds: [...shops],
      accessibleShopIds: [...shops],
      permissions: ['report:view', 'product:read'],
      shopPermissions: { [shops[1] ?? shops[0]!]: ['report:view'] },
    },
    settings: {
      provider: 'deepseek',
      models: { intent: 'deepseek-chat', reasoning: 'deepseek-chat', escalation: 'deepseek-chat' },
      featureFlags: { stock: true, sales: true, purchase: true },
      dailyRequestLimit: null,
      monthlyTokenLimit: null,
      monthlyCostCentsLimit: null,
      systemPrompt: 'Tenant prompt secret',
      promptVersion: 4,
    },
  });

  it('serves a workspace its own answer from the second time it is asked', async () => {
    const h = harness();
    await h.keep(QUESTION);
    await expect(h.cache.lookup('c1', QUESTION, 'v1', CONTEXT)).resolves.toBeNull();
    await h.keep(QUESTION);
    await expect(h.cache.lookup('c1', `${QUESTION}?`, 'v1', CONTEXT)).resolves.toMatchObject({ answer: expect.stringContaining('Document templates'), shared: false });
    // Another wording with the same meaning.
    await expect(h.cache.lookup('c1', 'where do I change the invoice layout', 'v1', CONTEXT)).resolves.not.toBeNull();
  });

  it('activates only after repeated observation of the identical answer hash', async () => {
    const h = harness();
    await h.keep(QUESTION);
    expect(h.rows[0]).toMatchObject({
      status: 'CANDIDATE',
      seen: 1,
      answerHash: answerHashOf('Open Settings and choose Document templates.'),
    });
    await h.keep(QUESTION);
    expect(h.rows[0]).toMatchObject({ status: 'ACTIVE', seen: 2 });
    expect(answerHashOf('Open Settings.')).not.toBe(answerHashOf('Open Settings. '));
  });

  it('resets an active entry to an unseen candidate when its answer content changes', async () => {
    const h = harness();
    await h.keep(QUESTION);
    await h.keep(QUESTION);
    h.rows[0]!.shadowHits = 4;
    h.rows[0]!.shadowAgreement = 3.8;

    const changed = 'Open Settings and choose Templates.';
    await h.keep(QUESTION, 'c1', changed);
    expect(h.rows[0]).toMatchObject({
      answer: changed,
      answerHash: answerHashOf(changed),
      status: 'CANDIDATE',
      seen: 1,
      shadowHits: 0,
      shadowAgreement: 0,
    });
    await expect(h.cache.lookup('c1', QUESTION, 'v1', CONTEXT)).resolves.toBeNull();

    await h.keep(QUESTION, 'c1', changed);
    expect(h.rows[0]).toMatchObject({ status: 'ACTIVE', seen: 2, answerHash: answerHashOf(changed) });
  });

  it('uses exact content for legacy null hashes and backfills the hash', async () => {
    const h = harness();
    await h.keep(QUESTION);
    await h.keep(QUESTION);
    h.rows[0]!.answerHash = null;
    h.rows[0]!.seen = 4;

    await h.keep(QUESTION);
    expect(h.rows[0]).toMatchObject({
      answerHash: answerHashOf('Open Settings and choose Document templates.'),
      status: 'ACTIVE',
      seen: 5,
    });

    h.rows[0]!.answerHash = null;
    await h.keep(QUESTION, 'c1', 'Open Settings and choose Templates.');
    expect(h.rows[0]).toMatchObject({ status: 'CANDIDATE', seen: 1, shadowHits: 0, shadowAgreement: 0 });
  });

  it('stores only validated lineage fields', async () => {
    const h = harness();
    const sourceConversationId = '7a0ee8a6-93a8-4f4d-a4ed-2a98c4d17a01';
    const sourceTurnId = 'd55a06eb-0ea0-4f9e-94ed-4637c82c001f';
    const sourceMessageId = '5ac96803-fc92-4c5a-a41d-9a9f33dd1fc2';
    await h.cache.consider({
      companyId: 'c1',
      question: QUESTION,
      answer: 'Open Settings and choose Document templates.',
      promptVersion: 'v1',
      contextHash: CONTEXT,
      sourceConversationId,
      provenance: {
        sourceTurnId,
        sourceMessageId,
        model: 'test-model',
        provider: 'test-provider',
        rawPayload: { secret: 'do not store' },
      } as never,
    });
    expect(h.rows[0]).toMatchObject({
      sourceConversationId,
      provenance: { derivation: 'model', sourceTurnId, sourceMessageId, model: 'test-model', provider: 'test-provider' },
    });
    expect(JSON.stringify(h.rows[0]!.provenance)).not.toContain('do not store');
  });

  it("never serves another workspace's entry, an older prompt's, or a question with a new word in it", async () => {
    const h = harness();
    await h.keep(QUESTION);
    await h.keep(QUESTION);
    await expect(h.cache.lookup('c2', QUESTION, 'v1', CONTEXT)).resolves.toBeNull();
    await expect(h.cache.lookup('c1', QUESTION, 'v2', CONTEXT)).resolves.toBeNull();
    await expect(h.cache.lookup('c1', `${QUESTION} for Ravi`, 'v1', CONTEXT)).resolves.toBeNull();
  });

  it.each([[''], ['shadow'], ['off']])('serves nothing in mode %p', async (mode) => {
    const h = harness(mode);
    await h.keep(QUESTION);
    await h.keep(QUESTION);
    await expect(h.cache.lookup('c1', QUESTION, 'v1', CONTEXT)).resolves.toBeNull();
    expect(h.rows).toHaveLength(mode === 'off' ? 0 : 1);
  });

  it('stops serving under the emergency stop', async () => {
    const h = harness();
    await h.keep(QUESTION);
    await h.keep(QUESTION);
    h.guardrails.controls.mockResolvedValue({ assistantStopped: true });
    await expect(h.cache.lookup('c1', QUESTION, 'v1', CONTEXT)).resolves.toBeNull();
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

  it('serves a company-local answer across compatible shop contexts', async () => {
    const h = harness();
    const original = contextInput('c1', ['00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000a2']);
    const otherShop = contextInput('c1', ['00000000-0000-4000-8000-0000000000b1', '00000000-0000-4000-8000-0000000000b2']);
    const originalHash = h.cache.contextHash(original);
    const otherShopHash = h.cache.contextHash(otherShop);
    expect(otherShopHash).toBe(originalHash);

    await h.keep(QUESTION, 'c1', undefined, originalHash);
    await h.keep(QUESTION, 'c1', undefined, originalHash);
    await expect(h.cache.lookup('c1', QUESTION, 'v1', otherShopHash)).resolves.toMatchObject({ shared: false });
  });

  it('gives the phone app no answer that the website got, and the website none of the phone’s', async () => {
    const h = harness();
    const input = contextInput('c1', ['00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000a2']);
    const website = h.cache.contextHash(input);
    const phone = RequestContextStore.run({ requestId: 'r1', client: MOBILE_APP_CLIENT }, () => h.cache.contextHash(input));
    for (let i = 0; i < 2; i += 1) await h.keep(QUESTION, 'c1', 'Press Ctrl+K and type it.', website);
    await expect(h.cache.lookup('c1', QUESTION, 'v1', website)).resolves.toMatchObject({ answer: 'Press Ctrl+K and type it.' });
    await expect(h.cache.lookup('c1', QUESTION, 'v1', phone)).resolves.toBeNull();
  });

  it('promotes three companies with different shop IDs and serves their shared answer elsewhere', async () => {
    const h = harness();
    const inputs = [
      contextInput('c1', ['00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000a2']),
      contextInput('c2', ['00000000-0000-4000-8000-0000000000b1', '00000000-0000-4000-8000-0000000000b2']),
      contextInput('c3', ['00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-0000000000c2']),
    ];
    const hashes = inputs.map((input) => h.cache.contextHash(input));
    expect(new Set(hashes)).toHaveProperty('size', 1);
    for (const [index, contextHash] of hashes.entries()) {
      await h.keep(QUESTION, `c${index + 1}`, undefined, contextHash);
      await h.keep(QUESTION, `c${index + 1}`, undefined, contextHash);
    }

    const promotions = findPromotions(h.rows as unknown as Learnt[], [], 0.92, () => []);
    expect(promotions).toHaveLength(1);
    expect(promotions[0]!.sources).toHaveLength(3);
    h.rows.push({ ...promotions[0]!.entry, id: 'shared', companyId: null, status: 'ACTIVE' });

    const compatible = contextInput('c4', ['00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000d2']);
    expect(h.cache.contextHash(compatible)).toBe(hashes[0]);
    await expect(h.cache.lookup('c4', QUESTION, 'v1', hashes[0]!)).resolves.toMatchObject({ id: 'shared', shared: true });
  });

  it('does not mix different role-in-shop permission values during promotion or shared lookup', async () => {
    const h = harness();
    const inputs = [
      contextInput('c1', ['00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000a2']),
      contextInput('c2', ['00000000-0000-4000-8000-0000000000b1', '00000000-0000-4000-8000-0000000000b2']),
      contextInput('c3', ['00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-0000000000c2']),
    ];
    inputs[2]!.user.shopPermissions = { '00000000-0000-4000-8000-0000000000c2': ['product:read'] };
    const hashes = inputs.map((input) => h.cache.contextHash(input));
    expect(hashes[1]).toBe(hashes[0]);
    expect(hashes[2]).not.toBe(hashes[0]);
    for (const [index, contextHash] of hashes.entries()) {
      await h.keep(QUESTION, `c${index + 1}`, undefined, contextHash);
      await h.keep(QUESTION, `c${index + 1}`, undefined, contextHash);
    }
    expect(findPromotions(h.rows as unknown as Learnt[], [], 0.92, () => [])).toHaveLength(0);

    const equivalent = contextInput('c4', ['00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000d2']);
    equivalent.user.shopPermissions = {
      '00000000-0000-4000-8000-0000000000d1': ['report:view', 'report:view'],
      '00000000-0000-4000-8000-0000000000d2': ['report:view'],
    };
    expect(h.cache.contextHash(equivalent)).toBe(hashes[0]);

    h.rows.push({ ...h.rows[0]!, id: 'shared', companyId: null, status: 'ACTIVE' });
    await expect(h.cache.lookup('c4', QUESTION, 'v1', hashes[2]!)).resolves.toBeNull();
  });

  const contextChanges: Array<[string, (input: CacheContextInput) => CacheContextInput]> = [
    ['channel', (input) => ({ ...input, channel: 'WHATSAPP' })],
    ['drafting prompt', (input) => ({ ...input, drafting: true })],
    ['permissions', (input) => ({ ...input, user: { ...input.user, permissions: [...input.user.permissions, 'invoice:write'] } })],
    ['shop role', (input) => ({ ...input, user: { ...input.user, shopPermissions: { s2: ['product:read'] } } })],
    ['feature flags', (input) => ({ ...input, settings: { ...input.settings, featureFlags: { ...input.settings.featureFlags, stock: false } } })],
    ['tenant prompt content', (input) => ({ ...input, settings: { ...input.settings, systemPrompt: 'A different tenant prompt' } })],
    ['tenant prompt version', (input) => ({ ...input, settings: { ...input.settings, promptVersion: 5 } })],
    ['reasoning provider', (input) => ({ ...input, settings: { ...input.settings, provider: 'bedrock' } })],
    ['reasoning model', (input) => ({ ...input, settings: { ...input.settings, models: { ...input.settings.models, reasoning: 'deepseek-reasoner' } } })],
  ];

  it.each(contextChanges)('a changed %s is a miss and a separate candidate', async (_label, change) => {
    const h = harness();
    const original = contextInput();
    const originalHash = h.cache.contextHash(original);
    const changedHash = h.cache.contextHash(change(original));
    expect(originalHash).toMatch(/^[0-9a-f]{64}$/);
    expect(changedHash).not.toBe(originalHash);

    await h.keep(QUESTION, 'c1', undefined, originalHash);
    await h.keep(QUESTION, 'c1', undefined, originalHash);
    await expect(h.cache.lookup('c1', QUESTION, 'v1', changedHash)).resolves.toBeNull();
    await h.keep(QUESTION, 'c1', undefined, changedHash);
    expect(h.rows).toHaveLength(2);
    expect(h.rows[1]).toMatchObject({ contextHash: changedHash, status: 'CANDIDATE' });
  });

  it('includes the embedding identity in the context', async () => {
    const h = harness();
    const original = contextInput();
    const originalHash = h.cache.contextHash(original);
    h.embeddings.context.mockReturnValue({ model: 'amazon.titan-embed-text-v1', dimensions: 256, normalize: true, enabled: true });
    const changedHash = h.cache.contextHash(original);
    expect(changedHash).not.toBe(originalHash);

    await h.keep(QUESTION, 'c1', undefined, originalHash);
    await h.keep(QUESTION, 'c1', undefined, originalHash);
    await expect(h.cache.lookup('c1', QUESTION, 'v1', changedHash)).resolves.toBeNull();
  });

  it('canonicalizes sorted sets without storing their raw values or tenant prompt', async () => {
    const h = harness();
    const original = contextInput();
    const reordered = contextInput();
    reordered.user.permissions.reverse();
    reordered.user.tenantShopIds.reverse();
    reordered.user.accessibleShopIds!.reverse();
    reordered.settings.featureFlags = { purchase: true, sales: true, stock: true };
    const contextHash = h.cache.contextHash(original);
    expect(h.cache.contextHash(reordered)).toBe(contextHash);

    await h.keep(QUESTION, 'c1', undefined, contextHash);
    expect(JSON.stringify(h.rows[0])).not.toContain('Tenant prompt secret');
    expect(JSON.stringify(h.rows[0])).not.toContain('report:view');
    expect(h.rows[0]).toMatchObject({ contextHash });
  });

  it('never serves a legacy row under a computed context', async () => {
    const h = harness();
    await h.keep(QUESTION);
    await h.keep(QUESTION);
    h.rows[0]!.contextHash = LEGACY_CONTEXT_HASH;
    const current = h.cache.contextHash(contextInput());
    expect(current).not.toBe(LEGACY_CONTEXT_HASH);
    await expect(h.cache.lookup('c1', QUESTION, 'v1', current)).resolves.toBeNull();
    expect(h.aiAnswerCache.findMany).toHaveBeenCalledWith({ where: expect.objectContaining({ contextHash: current }), take: expect.any(Number) });
  });

  it('reads vectors back from their stored bytes', () => {
    expect(similarity(toBytes(unit(1, 0)), unit(1, 0))).toBeCloseTo(1);
    expect(similarity(null, unit(1, 0))).toBe(0);
  });
});
