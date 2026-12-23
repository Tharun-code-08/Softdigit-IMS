import { Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AssistantFeedbackValue, AuditAction, Prisma } from '@prisma/client';
import { TenantContext } from '@/common/tenant/tenant-context';
import type { RequestUser } from '@/common/types/request-user';
import { PrismaService } from '@/prisma/prisma.service';
import { AnswerCacheService } from '../agent-platform/free-answers/answer-cache.service';
import { FREE_ANSWER_CONTROLS_KEY, FreeAnswerControlsService, parseFreeAnswerControls } from '../agent-platform/free-answers/free-answer-controls.service';
import { PlatformAuditService } from '../platform/platform-audit.service';
import type { FreeAnswerControlsDto, RetireAnswerDto } from './platform-ai.dto';

const SHARED_SHOWN = 200;

/**
 * The admin side of free answers. Only shared entries are ever returned with their text: a company's own questions and
 * answers are counted, never read. Both changes take a reason and are audited; setting the same value twice, or
 * retiring a retired answer, changes nothing further.
 */
@Injectable()
export class PlatformAnswersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly controls: FreeAnswerControlsService,
    private readonly audit: PlatformAuditService,
    private readonly cache: AnswerCacheService,
  ) {}

  private sys<T>(fn: () => Promise<T>): Promise<T> {
    return TenantContext.runWithSystemAccess(fn);
  }

  view() {
    return this.sys(async () => {
      const [row, own, shadow, shared] = await Promise.all([
        this.prisma.systemSetting.findUnique({ where: { key: FREE_ANSWER_CONTROLS_KEY }, select: { value: true } }),
        this.prisma.aiAnswerCache.count({ where: { companyId: { not: null }, status: { not: 'RETIRED' } } }),
        this.prisma.aiAnswerCache.aggregate({ _sum: { shadowHits: true, shadowAgreement: true, hits: true } }),
        this.prisma.aiAnswerCache.findMany({
          where: { companyId: null },
          orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
          take: SHARED_SHOWN,
          select: { id: true, question: true, answer: true, language: true, status: true, seen: true, hits: true, createdAt: true },
        }),
      ]);
      const downRows = shared.length
        ? await this.prisma.$queryRaw<Array<{ entry: string; votes: number }>>(Prisma.sql`
            SELECT m.payload->>'cacheEntryId' AS entry, count(*)::int AS votes
            FROM assistant_feedback f JOIN messages m ON m.id = f.message_id
            WHERE f.value::text = ${AssistantFeedbackValue.DOWN} AND m.payload->>'cacheEntryId' = ANY(${shared.map((s) => s.id)}::text[])
            GROUP BY 1`)
        : [];
      const downs = new Map(downRows.map((row) => [row.entry, row.votes]));
      const compared = shadow._sum.shadowHits ?? 0;
      return {
        controls: parseFreeAnswerControls(row?.value),
        defaultLearned: String(this.config.get('FREE_ANSWER_CACHE_MODE') || 'shadow'),
        stats: {
          companyEntries: own,
          served: shadow._sum.hits ?? 0,
          compared,
          /** How alike a stored answer and a fresh one were, on average; null before the first comparison. */
          agreement: compared ? Math.round(((shadow._sum.shadowAgreement ?? 0) / compared) * 100) / 100 : null,
        },
        shared: shared.map((s) => ({ ...s, createdAt: s.createdAt.toISOString(), downVotes: downs.get(s.id) ?? 0 })),
      };
    });
  }

  async setControls(admin: RequestUser, dto: FreeAnswerControlsDto) {
    const value = parseFreeAnswerControls(dto);
    const before = await this.sys(async () => {
      const row = await this.prisma.systemSetting.findUnique({ where: { key: FREE_ANSWER_CONTROLS_KEY }, select: { value: true } });
      await this.prisma.systemSetting.upsert({
        where: { key: FREE_ANSWER_CONTROLS_KEY },
        create: { key: FREE_ANSWER_CONTROLS_KEY, value: value as unknown as Prisma.InputJsonValue, updatedById: admin.id },
        update: { value: value as unknown as Prisma.InputJsonValue, updatedById: admin.id },
      });
      return parseFreeAnswerControls(row?.value);
    });
    this.controls.clearCache();
    await this.sys(() =>
      this.audit.logPlatformAction({
        userId: admin.id,
        adminEmail: admin.email,
        action: 'platform_ai_free_answers_set',
        auditAction: AuditAction.UPDATE,
        entityType: 'AiControls',
        entityId: FREE_ANSWER_CONTROLS_KEY,
        reason: dto.reason,
        oldValues: before as unknown as Record<string, unknown>,
        extra: { newValues: value },
      }),
    );
    return { controls: value };
  }

  async retire(admin: RequestUser, id: string, dto: RetireAnswerDto) {
    if (!(await this.cache.retireShared(id))) throw new NotFoundException('No shared answer with that id.');
    await this.sys(() =>
      this.audit.logPlatformAction({
        userId: admin.id,
        adminEmail: admin.email,
        action: 'platform_ai_answer_retired',
        auditAction: AuditAction.UPDATE,
        entityType: 'AiAnswerCache',
        entityId: id,
        reason: dto.reason,
      }),
    );
    return { id, status: 'RETIRED' };
  }
}
