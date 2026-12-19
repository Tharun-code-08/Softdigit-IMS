import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TenantContext } from '@/common/tenant/tenant-context';
import { PrismaService } from '@/prisma/prisma.service';
import { IN_APP_PROMPT_VERSION } from '../ai/ai-orchestrator.service';
import { AnswerCacheService, answerHashOf, DEFAULT_MATCH, LEGACY_CONTEXT_HASH, validatedProvenance } from './answer-cache.service';
import { findPromotions } from './answer-promotion';
import { FreeAnswerControlsService } from './free-answer-controls.service';
import { normalizeQuestion } from './normalize';

const SWEEP_MS = 30 * 60_000;
const LOCK = 'free-answers.promotion';
const SCAN_LIMIT = 5_000;

/**
 * Shares, with every workspace, the answers that several of them were given to the same general question (see
 * answer-promotion.ts for what qualifies). No model is called: one of the answers already given is used. Runs on a
 * timer in each API instance; a database lock lets one do the work at a time.
 */
@Injectable()
export class AnswerPromotionService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AnswerPromotionService.name);
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: AnswerCacheService,
    private readonly controls: FreeAnswerControlsService,
    private readonly config: ConfigService,
  ) {}

  onModuleInit() {
    this.timer = setInterval(() => void this.sweep(), SWEEP_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  /** Clearing out goes on whether or not sharing is switched on. */
  private async sweep() {
    try {
      await this.cache.purge(IN_APP_PROMPT_VERSION);
      await this.run();
    } catch (err) {
      this.logger.warn(`Sharing answers failed: ${(err as Error).message}`);
    }
  }

  /** Returns how many answers were shared. */
  async run(promptVersion: string = IN_APP_PROMPT_VERSION): Promise<number> {
    const controls = await this.controls.get();
    if (!controls.enabled || !controls.sharing || (await this.cache.mode()) === 'off') return 0;
    const match = Number(this.config.get('FREE_ANSWER_MATCH') ?? DEFAULT_MATCH);
    // Across every company: system access is explicit (#239).
    return TenantContext.runWithSystemAccess(async () =>
      this.prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${LOCK}, 0))`;
        const [entries, shared] = await Promise.all([
          tx.aiAnswerCache.findMany({ where: { companyId: { not: null }, promptVersion, contextHash: { not: LEGACY_CONTEXT_HASH }, status: { not: 'RETIRED' } }, orderBy: { createdAt: 'asc' }, take: SCAN_LIMIT }),
          // Retired ones too: what was found wrong is not shared again.
          tx.aiAnswerCache.findMany({ where: { companyId: null, promptVersion } }),
        ]);
        const companyIds = [...new Set(entries.map((e) => e.companyId!))];
        const companies = await tx.company.findMany({
          where: { id: { in: companyIds } },
          select: { id: true, companyName: true, shops: { select: { shopName: true } } },
        });
        const namesOf = (ids: string[]) =>
          companies.filter((c) => ids.includes(c.id)).flatMap((c) => [c.companyName, ...c.shops.map((s) => s.shopName)].map(normalizeQuestion));
        const promotions = findPromotions(entries, shared, match, namesOf);
        for (const { entry, sources } of promotions) {
          await tx.aiAnswerCache.create({
            data: {
              companyId: null,
              question: entry.question,
              questionHash: entry.questionHash,
              language: entry.language,
              promptVersion,
              contextHash: entry.contextHash,
              embedding: entry.embedding,
              answer: entry.answer,
              answerHash: answerHashOf(entry.answer),
              answerEmbedding: entry.answerEmbedding,
              provenance: validatedProvenance({ derivation: 'promotion', sourceCacheEntryIds: sources.map((s) => s.id) }),
              status: 'ACTIVE',
              seen: sources.length,
            },
          });
        }
        if (promotions.length) this.logger.log(`Shared ${promotions.length} answer(s) with every workspace`);
        return promotions.length;
      }),
    );
  }
}
