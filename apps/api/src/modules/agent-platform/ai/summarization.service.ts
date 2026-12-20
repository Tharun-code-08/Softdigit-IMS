import { Inject, Injectable, Logger } from '@nestjs/common';
import { AiModelRole, MessageDirection } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import type { AiProvider } from './provider/ai-provider.interface';
import { AI_PROVIDER } from './provider/ai-provider.token';
import { AiSettingsService } from '../settings/ai-settings.service';
import { PlatformHealthService } from './platform-health.service';
import { UsageLimitService } from './usage/usage-limit.service';
import { estimateCostCents } from './usage/model-cost';

const SUMMARIZE_AFTER_NEW = 12; // new turns since the watermark
const SUMMARIZE_MAX_TOKENS = 512;

/**
 * Merged-summary prompt (PR-5 hierarchical memory, layer 2): the previous
 * long-term summary is an INPUT — decisions and preferences carried forward,
 * new turns folded in — so memory grows instead of sliding out of the window.
 */
const SUMMARY_MERGE_SYSTEM = `You are the conversation memory for an ERP WhatsApp assistant.
You receive the current long-term summary (it may be empty) and the new conversation turns written since it was created.
Produce an UPDATED summary of at most 8 bullet points by MERGING:
- carry forward anything still unresolved or relevant (pending approvals, corrections, promises, preferences),
- fold in key facts from the new turns: ERP operations discussed (stock checks, POs, SOs, invoices, transfers), decisions made, key figures (amounts, quantities, product/customer names, dates),
- omit greetings, thanks, small talk, and generic assistant replies.
Output only the bullet list, no preamble.`;

@Injectable()
export class SummarizationService {
  private readonly logger = new Logger(SummarizationService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(AI_PROVIDER) private readonly provider: AiProvider,
    private readonly settings: AiSettingsService,
    private readonly usage: UsageLimitService,
    private readonly health: PlatformHealthService,
  ) {}

  /**
   * Merge new turns into the rolling summary when enough material has
   * accumulated since the watermark. Fire-and-forget — never throws to the
   * caller; provider failures count toward the circuit breaker (#16).
   */
  async maybeSummarize(conversationId: string, companyId: string): Promise<void> {
    try {
      const conversation = await this.prisma.conversation.findUnique({
        where: { id: conversationId },
        select: { summary: true, summaryUpToDate: true },
      });

      const newTurns = await this.prisma.message.findMany({
        where: {
          conversationId,
          body: { not: null },
          ...(conversation?.summaryUpToDate
            ? { createdAt: { gt: conversation.summaryUpToDate } }
            : {}),
        },
        orderBy: { createdAt: 'asc' },
        take: SUMMARIZE_AFTER_NEW,
        select: { direction: true, body: true, createdAt: true },
      });

      // Exact watermark trigger (#10): no modulo races — a summary runs only
      // when a full page of new material exists after the last one.
      if (newTurns.length < SUMMARIZE_AFTER_NEW) return;

      const history = newTurns.map((t) => ({
        role: t.direction === MessageDirection.IN ? ('user' as const) : ('assistant' as const),
        text: t.body ?? '',
      }));
      const currentSummary = conversation?.summary ?? null;

      const resolved = await this.settings.forCompany(companyId);
      if (await this.health.isOpen('ai_provider')) return;
      const quota = await this.usage.check(companyId, resolved);
      if (!quota.allowed) return;

      const startedAt = Date.now();
      const result = await this.provider.runConversation({
        // Cost routing (PR-6 #21): summarization uses the fast/cheap model —
        // it never needs the strongest reasoning model. Usage is metered as
        // the INTENT role, separating fast-model spend in analytics.
        model: resolved.models.intent,
        system: SUMMARY_MERGE_SYSTEM,
        maxTokens: SUMMARIZE_MAX_TOKENS,
        history,
        userMessage:
          'Current long-term summary:\n' +
          `${currentSummary?.trim() || '(none)'}\n\nNew conversation turns since it was written:\n` +
          'Summarize the conversation by merging the current summary with these new turns.',
        tools: [],
        executeTool: async () => ({ content: '' }),
        maxToolRounds: 0,
      });

      await this.usage.record({
        companyId,
        conversationId,
        model: resolved.models.intent,
        role: AiModelRole.INTENT,
        inputTokens: result.usage.inputTokens,
        outputTokens: result.usage.outputTokens,
        costCents: estimateCostCents(
          resolved.models.intent,
          result.usage.inputTokens,
          result.usage.outputTokens,
        ),
        toolDurationMs: null,
        toolErrors: 0,
        durationMs: Date.now() - startedAt,
      });

      void this.health
        .recordSuccess('ai_provider')
        .catch((err: Error) => this.logger.warn(`circuit success recording failed: ${err.message}`));

      if (result.text?.trim()) {        // Watermark = the newest message included now. Under a race the last
        // finisher wins; a regressed watermark only means one overlapping
        // re-summarization next cycle — harmless.
        await this.prisma.conversation.update({
          where: { id: conversationId },
          data: {
            summary: result.text.trim(),
            summaryUpToDate: newTurns[newTurns.length - 1].createdAt,
          },
        });
        this.logger.debug(`Merged summary updated for conversation ${conversationId}`);
      }
    } catch (err) {
      // Summarization failures used to vanish silently; a provider outage
      // seen only here must still trip the circuit breaker (#16).
      this.health.recordFailure('ai_provider');
      this.logger.warn(`Summarization failed for ${conversationId}: ${(err as Error).message}`);
    }
  }
}
