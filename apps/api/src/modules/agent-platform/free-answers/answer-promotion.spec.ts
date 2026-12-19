import { readFileSync } from 'fs';
import { resolve } from 'path';
import { answerHashOf } from './answer-cache.service';
import { findPromotions, type Learnt } from './answer-promotion';
import { AnswerPromotionService } from './answer-promotion.service';
import { parseFreeAnswerControls } from './free-answer-controls.service';

const QUESTION = 'how do i change the invoice format';
const ANSWER = 'Open Settings and choose Document templates.';

const entry = (companyId: string, over: Partial<Learnt> = {}): Learnt => ({
  id: `${companyId}-${over.question ?? QUESTION}`,
  companyId,
  question: QUESTION,
  questionHash: over.question ?? QUESTION,
  language: 'en',
  promptVersion: 'v1',
  contextHash: 'context-a',
  embedding: null,
  answer: ANSWER,
  answerEmbedding: null,
  ...over,
});

const names = () => ['ravi stores'];
const run = (entries: Learnt[], shared: Learnt[] = []) => findPromotions(entries, shared, 0.92, names);

describe('sharing an answer with every workspace', () => {
  it('needs three workspaces that were given the same answer', () => {
    expect(run([entry('a'), entry('b')])).toHaveLength(0);
    const [promotion] = run([entry('a'), entry('b'), entry('c')]);
    expect(promotion!.entry.answer).toBe(ANSWER);
    expect(promotion!.sources).toHaveLength(3);
  });

  it('counts workspaces, not entries', () => {
    expect(run([entry('a'), entry('a', { id: 'a2' }), entry('b')])).toHaveLength(0);
  });

  it('does not share answers that disagree', () => {
    expect(run([entry('a'), entry('b', { answer: 'Open Products.' }), entry('c', { answer: 'Open Reports.' })])).toHaveLength(0);
  });

  it('never shares a question carrying a word that is not the app’s', () => {
    const q = { question: 'how do i add zubeida as a customer' };
    expect(run([entry('a', q), entry('b', q), entry('c', q)])).toHaveLength(0);
  });

  it('never picks an answer with a word only one workspace was given, or a company name', () => {
    const only = `${ANSWER} Ask Zubeida.`;
    const picked = run([entry('a', { answer: only, answerEmbedding: null }), entry('b'), entry('c'), entry('d')]);
    expect(picked[0]!.entry.answer).toBe(ANSWER);
    const named = `${ANSWER} Ravi Stores uses the second one.`;
    expect(run(['a', 'b', 'c'].map((c) => entry(c, { answer: named })))).toHaveLength(0);
  });

  it('leaves alone what is already shared, or was retired', () => {
    expect(run([entry('a'), entry('b'), entry('c')], [entry('x', { companyId: null })])).toHaveLength(0);
  });

  it('treats a shared answer in another context as a separate candidate', () => {
    expect(run([entry('a'), entry('b'), entry('c')], [entry('x', { companyId: null, contextHash: 'context-b' })])).toHaveLength(1);
  });

  it('does not combine sources with incompatible context, prompt, language, or question keys', () => {
    expect(run([entry('a'), entry('b'), entry('c', { contextHash: 'context-b' })])).toHaveLength(0);
    expect(run([entry('a'), entry('b'), entry('c', { promptVersion: 'v2' })])).toHaveLength(0);
    expect(run([entry('a'), entry('b'), entry('c', { language: 'hi' })])).toHaveLength(0);
    const other = { question: 'how do i change the invoice design', questionHash: 'different-question' };
    expect(run([entry('a'), entry('b'), entry('c', other)])).toHaveLength(0);
  });
});

describe('promotion lineage', () => {
  it('records source ancestry and retains contributing company rows', async () => {
    const ids = [
      '0fb4a3c1-90f1-4b0f-b62b-e41b168cf001',
      '0fb4a3c1-90f1-4b0f-b62b-e41b168cf002',
      '0fb4a3c1-90f1-4b0f-b62b-e41b168cf003',
    ];
    const sources = ['a', 'b', 'c'].map((companyId, index) => entry(companyId, { id: ids[index] }));
    const aiAnswerCache = {
      findMany: jest.fn(async ({ where }: { where: { companyId: unknown } }) => (where.companyId === null ? [] : sources)),
      create: jest.fn(async ({ data }: { data: unknown }) => data),
      deleteMany: jest.fn(),
    };
    const tx = {
      $executeRaw: jest.fn().mockResolvedValue(1),
      aiAnswerCache,
      company: {
        findMany: jest.fn(async () => ['a', 'b', 'c'].map((id) => ({ id, companyName: `Company ${id}`, shops: [] }))),
      },
    };
    const prisma = { $transaction: jest.fn(async (work: (transaction: unknown) => unknown) => work(tx)) };
    const service = new AnswerPromotionService(
      prisma as never,
      { mode: jest.fn().mockResolvedValue('enforce') } as never,
      { get: jest.fn().mockResolvedValue({ enabled: true, sharing: true }) } as never,
      { get: jest.fn().mockReturnValue(undefined) } as never,
    );

    await expect(service.run('v1')).resolves.toBe(1);
    expect(aiAnswerCache.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ companyId: { not: null }, promptVersion: 'v1', contextHash: { not: '0'.repeat(64) } }) }),
    );
    expect(aiAnswerCache.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        companyId: null,
        contextHash: 'context-a',
        answerHash: answerHashOf(ANSWER),
        provenance: { derivation: 'promotion', sourceCacheEntryIds: ids },
      }),
    });
    expect(aiAnswerCache.deleteMany).not.toHaveBeenCalled();
  });
});

describe('context-bound cache migration', () => {
  const root = resolve(__dirname, '../../../..');
  const schema = readFileSync(resolve(root, 'prisma/schema.prisma'), 'utf8');
  const migration = readFileSync(resolve(root, 'prisma/migrations/20270629000000_agent_reliability_controls/migration.sql'), 'utf8');

  it('bounds context hashes and replaces the exact old unique key', () => {
    expect(schema).toContain('contextHash          String    @map("context_hash") @db.VarChar(64)');
    expect(schema).toContain('@@unique([companyId, questionHash, language, promptVersion, contextHash], map: "ai_answer_cache_company_question_prompt_context_key")');
    expect(migration).toContain('DROP INDEX "ai_answer_cache_company_id_question_hash_language_prompt_ve_key"');
    expect(migration).toContain('("company_id", "question_hash", "language", "prompt_version", "context_hash")');
  });

  it('marks legacy rows nonmatching and uniquely keys shared rows by context without replacing RLS', () => {
    expect(migration).toContain("SET \"context_hash\" = '0000000000000000000000000000000000000000000000000000000000000000'");
    expect(migration).toContain('CREATE UNIQUE INDEX "ai_answer_cache_shared_question_prompt_context_key"');
    expect(migration).toContain('WHERE "company_id" IS NULL');
    expect(migration).not.toContain('DISABLE ROW LEVEL SECURITY');
    expect(migration).not.toContain('DROP POLICY');
  });
});

describe('free answer controls', () => {
  it('defaults to on, sharing, and the environment’s cache mode', () => {
    expect(parseFreeAnswerControls(undefined)).toEqual({ enabled: true, learned: null, sharing: true });
    expect(parseFreeAnswerControls({ enabled: false, learned: 'enforce', sharing: false })).toEqual({ enabled: false, learned: 'enforce', sharing: false });
    expect(parseFreeAnswerControls({ learned: 'always' }).learned).toBeNull();
  });
});
