import { createHash } from 'crypto';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AssistantFeedbackValue, type AiAnswerCache, type Prisma } from '@prisma/client';
import { TenantContext } from '@/common/tenant/tenant-context';
import { PrismaService } from '@/prisma/prisma.service';
import { AiGuardrailsService } from '../ai/usage/ai-guardrails.service';
import { cacheableAnswer, cacheableQuestion, languageOf, ownWords } from './answer-cache.eligibility';
import { EmbeddingService, similarity, toBytes } from './embedding.service';
import { FreeAnswerControlsService } from './free-answer-controls.service';

/** off: nothing is kept or served. shadow: kept and measured, the model still answers. enforce: served. */
export type CacheMode = 'off' | 'shadow' | 'enforce';

const DAY_MS = 86_400_000;
/** How long an entry lives without being asked for. */
const COMPANY_DAYS = 30;
const SHARED_DAYS = 90;
/** Sightings in one workspace before its own answer is reused. */
export const SIGHTINGS_TO_SERVE = 2;
export const COMPANY_ENTRY_LIMIT = 300;
const SHARED_ENTRY_LIMIT = 5_000;
export const DEFAULT_MATCH = 0.92;

/** Thumbs-down that retire an entry: one for a company's own, two for one every workspace sees. */
export const DOWNS_TO_RETIRE = { own: 1, shared: 2 } as const;

export type CacheHit = { id: string; answer: string; shared: boolean };

export type PaidTurn = {
  companyId: string;
  question: string;
  answer: string;
  promptVersion: string;
};

type Asked = { question: string; hash: string; language: string; words: string };

/** Asked or written within the last `days` days. */
const fresh = (days: number) => {
  const since = new Date(Date.now() - days * DAY_MS);
  return { OR: [{ lastHitAt: { gte: since } }, { updatedAt: { gte: since } }] };
};

const hashOf = (question: string) => createHash('sha256').update(question).digest('hex');

/**
 * Answers the model has already given, reused for the same question. A company's own entries are its alone (row-level
 * security); entries with no company are shared with every workspace and only the platform writes them.
 */
@Injectable()
export class AnswerCacheService {
  private readonly logger = new Logger(AnswerCacheService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly embeddings: EmbeddingService,
    private readonly guardrails: AiGuardrailsService,
    private readonly config: ConfigService,
    @Optional() @Inject(FreeAnswerControlsService) private readonly controls: FreeAnswerControlsService | null = null,
  ) {}


  async mode(): Promise<CacheMode> {
    // The emergency stop stops stored model answers too.
    if ((await this.guardrails.controls()).assistantStopped) return 'off';
    const set = await this.controls?.get();
    if (set && !set.enabled) return 'off';
    const raw = set?.learned ?? String(this.config.get('FREE_ANSWER_CACHE_MODE') ?? '').trim().toLowerCase();
    return raw === 'off' || raw === 'enforce' ? raw : 'shadow';
  }

  private asked(text: string): Asked | null {
    const question = cacheableQuestion(text);
    return question ? { question, hash: hashOf(question), language: languageOf(question), words: ownWords(question) } : null;
  }

  /** A stored answer for this question, when serving is on. */
  async lookup(companyId: string, text: string, promptVersion: string): Promise<CacheHit | null> {
    const asked = this.asked(text);
    if (!asked || (await this.mode()) !== 'enforce') return null;
    const entries = await this.candidates(companyId, asked, promptVersion);
    const entry = this.best(entries, asked, await this.embeddings.embed(asked.question), ['ACTIVE']);
    if (!entry) return null;
    await this.count(entry.id, { hits: { increment: 1 }, lastHitAt: new Date() }).catch(() => undefined);
    return { id: entry.id, answer: entry.answer, shared: entry.companyId === null };
  }

  /**
   * After a paid turn that read no data and had no earlier turns (the caller's part of the rule): keep the answer for
   * this workspace, or, when one is already kept, note how close the fresh answer came to it. Never throws.
   */
  async consider(turn: PaidTurn): Promise<void> {
    try {
      const asked = this.asked(turn.question);
      if (!asked || !cacheableAnswer(turn.answer) || (await this.mode()) === 'off') return;
      const vector = await this.embeddings.embed(asked.question);
      const answerVector = await this.embeddings.embed(turn.answer);
      const entries = await this.candidates(turn.companyId, asked, turn.promptVersion);
      // An entry that lapsed is no longer matched, but still holds this exact question's place: it is revived.
      const known =
        this.best(entries, asked, vector, ['ACTIVE', 'CANDIDATE', 'RETIRED']) ??
        (await this.prisma.aiAnswerCache.findFirst({
          where: { companyId: turn.companyId, questionHash: asked.hash, language: asked.language, promptVersion: turn.promptVersion },
        }));
      // Retired means someone found it wrong: it is not learnt again until the prompt changes.
      if (known?.status === 'RETIRED') return;
      // Without both vectors there is nothing to compare: a 0 would read as "the answers differ".
      if (known?.status === 'ACTIVE' && known.answerEmbedding && answerVector) {
        const agreement = similarity(known.answerEmbedding, answerVector);
        await this.count(known.id, { shadowHits: { increment: 1 }, shadowAgreement: { increment: agreement } });
        this.logger.log(`Answer cache matched entry ${known.id}; fresh answer similarity ${agreement.toFixed(2)}`);
      }
      if (known && known.companyId === null) return;
      const answer = { answer: turn.answer, answerEmbedding: answerVector ? toBytes(answerVector) : null };
      if (known) {
        const seen = known.seen + 1;
        await this.prisma.aiAnswerCache.updateMany({
          where: { id: known.id },
          data: { ...answer, seen, status: seen >= SIGHTINGS_TO_SERVE ? 'ACTIVE' : 'CANDIDATE' },
        });
        return;
      }
      const inUse = { companyId: turn.companyId, promptVersion: turn.promptVersion, status: { not: 'RETIRED' }, ...fresh(COMPANY_DAYS) };
      if ((await this.prisma.aiAnswerCache.count({ where: inUse })) >= COMPANY_ENTRY_LIMIT) return;
      await this.prisma.aiAnswerCache.createMany({
        data: [
          {
            companyId: turn.companyId,
            question: asked.question,
            questionHash: asked.hash,
            language: asked.language,
            promptVersion: turn.promptVersion,
            embedding: vector ? toBytes(vector) : null,
            ...answer,
          },
        ],
        skipDuplicates: true,
      });
    } catch (err) {
      this.logger.warn(`Could not keep an answer for company ${turn.companyId}: ${(err as Error).message}`);
    }
  }

  /** Tallies only. System access, because a company cannot write a shared row; nothing of the text changes. */
  private count(id: string, data: Prisma.AiAnswerCacheUpdateManyMutationInput) {
    return TenantContext.runWithSystemAccess(async () => this.prisma.aiAnswerCache.updateMany({ where: { id }, data }));
  }

  /** After a thumbs-up or down on a stored answer: retire it once enough people found it wrong. */
  async vote(entryId: string): Promise<void> {
    try {
      await TenantContext.runWithSystemAccess(async () => {
        const entry = await this.prisma.aiAnswerCache.findUnique({ where: { id: entryId }, select: { companyId: true, status: true } });
        if (!entry || entry.status === 'RETIRED') return;
        const downs = await this.prisma.assistantFeedback.count({
          where: { value: AssistantFeedbackValue.DOWN, message: { payload: { path: ['cacheEntryId'], equals: entryId } } },
        });
        if (downs < (entry.companyId ? DOWNS_TO_RETIRE.own : DOWNS_TO_RETIRE.shared)) return;
        await this.prisma.aiAnswerCache.updateMany({ where: { id: entryId }, data: { status: 'RETIRED' } });
        this.logger.log(`Retired stored answer ${entryId} after ${downs} thumbs-down`);
      });
    } catch (err) {
      this.logger.warn(`Could not count a vote on stored answer ${entryId}: ${(err as Error).message}`);
    }
  }

  /** A platform admin stops one shared answer. False when there is no shared entry with that id. */
  async retireShared(id: string): Promise<boolean> {
    return TenantContext.runWithSystemAccess(async () => {
      const changed = await this.prisma.aiAnswerCache.updateMany({ where: { id, companyId: null }, data: { status: 'RETIRED' } });
      return changed.count > 0;
    });
  }

  /** Deletes what can no longer be served: entries of older prompts, and lapsed ones. Retired entries stay retired. */
  async purge(promptVersion: string): Promise<number> {
    const lapsed = (days: number): Prisma.AiAnswerCacheWhereInput => {
      const before = new Date(Date.now() - days * DAY_MS);
      return { updatedAt: { lt: before }, OR: [{ lastHitAt: null }, { lastHitAt: { lt: before } }] };
    };
    return TenantContext.runWithSystemAccess(async () => {
      const gone = await this.prisma.aiAnswerCache.deleteMany({
        where: {
          OR: [
            { promptVersion: { not: promptVersion } },
            { status: { not: 'RETIRED' }, companyId: { not: null }, ...lapsed(COMPANY_DAYS) },
            { status: { not: 'RETIRED' }, companyId: null, ...lapsed(SHARED_DAYS) },
          ],
        },
      });
      return gone.count;
    });
  }

  private async candidates(companyId: string, asked: Asked, promptVersion: string): Promise<AiAnswerCache[]> {
    const same = { language: asked.language, promptVersion };
    const [own, shared] = await Promise.all([
      this.prisma.aiAnswerCache.findMany({ where: { ...same, companyId, ...fresh(COMPANY_DAYS) }, take: COMPANY_ENTRY_LIMIT }),
      this.prisma.aiAnswerCache.findMany({ where: { ...same, companyId: null, ...fresh(SHARED_DAYS) }, take: SHARED_ENTRY_LIMIT }),
    ]);
    return [...own, ...shared];
  }

  /** The closest entry of a wanted status: the same words, or the same meaning with no new name or thing in it. */
  private best(entries: AiAnswerCache[], asked: Asked, vector: Float32Array | null, statuses: string[]): AiAnswerCache | null {
    const threshold = Number(this.config.get('FREE_ANSWER_MATCH') ?? DEFAULT_MATCH);
    let best: { entry: AiAnswerCache; score: number } | null = null;
    for (const entry of entries) {
      if (!statuses.includes(entry.status)) continue;
      const score = entry.questionHash === asked.hash ? 2 : ownWords(entry.question) === asked.words ? similarity(entry.embedding, vector) : 0;
      if (score >= threshold && (!best || score > best.score)) best = { entry, score };
    }
    return best?.entry ?? null;
  }
}
