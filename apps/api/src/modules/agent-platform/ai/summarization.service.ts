import { Inject, Injectable, Logger } from '@nestjs/common';
import { AiModelRole, AiUsagePurpose, MessageDirection } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import type { AiProvider } from './provider/ai-provider.interface';
import { AI_PROVIDER } from './provider/ai-provider.token';
import { withoutFailures } from './reply-guard';
import { AiSettingsService } from '../settings/ai-settings.service';
import { PlatformHealthService } from './platform-health.service';
import { UsageLimitService } from './usage/usage-limit.service';
import { callCostMicros, isPriced, microsToCents } from './usage/model-cost';
import { UserAllowanceService } from './usage/user-allowance.service';
import { AiGuardrailsService } from './usage/ai-guardrails.service';
import type { AiCallUsage, AiConversationResult } from './provider/ai-provider.interface';
import { hasToolCallMarkup } from './provider/tool-markup';

const SUMMARIZE_AFTER = 14; // trigger when history reaches this many messages
export const SUMMARY_PROMPT_VERSION = '2026-12a';
const SUMMARIZE_SYSTEM = `You are a conversation summarizer for an ERP WhatsApp assistant.
Produce a concise 3–6 bullet summary of the conversation below. Focus on:
- ERP operations discussed (stock checks, POs, SOs, invoices, transfers)
- Decisions made or pending (tasks approved/cancelled)
- Key figures mentioned (amounts, quantities, product names, dates)
- User preferences expressed (notification settings, etc.)
Omit greetings, thanks, and generic AI replies. Output only the bullet list, no preamble.`;

@Injectable()
export class SummarizationService {
  private readonly logger = new Logger(SummarizationService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(AI_PROVIDER) private readonly provider: AiProvider,
    private readonly settings: AiSettingsService,
    private readonly usage: UsageLimitService,
    private readonly health: PlatformHealthService,
    private readonly allowance: UserAllowanceService,
    private readonly guardrails: AiGuardrailsService,
  ) {}

  /**
   * If the conversation has enough messages, generate a rolling summary and
   * store it on the Conversation row. Fire-and-forget — never throws to caller.
   */
  async maybeSummarize(conversationId: string, companyId: string): Promise<void> {
    try {
      const count = await this.prisma.message.count({ where: { conversationId } });
      if (count < SUMMARIZE_AFTER) return;

      // Only re-summarize every SUMMARIZE_AFTER messages to avoid AI spam.
      if (count % SUMMARIZE_AFTER !== 0) return;

      const rows = await this.prisma.message.findMany({
        where: { conversationId, body: { not: null } },
        orderBy: { createdAt: 'desc' },
        take: SUMMARIZE_AFTER,
        select: { id: true, direction: true, body: true, createdAt: true },
      });
      if (!rows.length) return;
      const sourceWatermark = rows[0]!.createdAt.toISOString();

      // Without the assistant's failures: a summary that says a product is not there would be believed for the rest of the chat.
      const history = withoutFailures(
        rows.reverse().map((r) => ({
          role: r.direction === MessageDirection.IN ? ('user' as const) : ('assistant' as const),
          text: r.body ?? '',
        })),
      );

      const resolved = await this.settings.forCompany(companyId);
      // Summaries use the same paid provider: respect the tenant's quota and
      // the provider circuit breaker, and meter what they spend.
      const gate = await this.guardrails.gate(AiUsagePurpose.WHATSAPP, companyId);
      if (!gate.allowed) return;
      const quota = await this.usage.check(companyId, this.guardrails.tighten(resolved, gate.tenant));
      if (!quota.allowed) return;
      const model = resolved.models.reasoning;
      if (!isPriced(model)) return;
      // Billed to the person whose conversation it is; skipped (not refused) once their allowance is used up.
      const owner = await this.prisma.conversation.findFirst({
        where: { id: conversationId, companyId, deletedAt: null },
        select: { summaryVersion: true, userChannelLink: { select: { userId: true } } },
      });
      if (!owner) return;
      const expectedVersion = owner.summaryVersion;
      const userId = owner.userChannelLink?.userId ?? null;
      if (userId && !(await this.allowance.hasRoom(userId))) return;
      const startedAt = Date.now();
      const calls: AiCallUsage[] = [];
      const admission = this.health.acquire('ai_provider');
      if (!admission.allowed) return;
      let result: AiConversationResult;
      try {
        result = await this.provider.runConversation({
          model: resolved.models.reasoning,
          system: SUMMARIZE_SYSTEM,
          maxTokens: 512,
          history,
          userMessage: 'Summarize the conversation above.',
          tools: [],
          executeTool: async () => ({ content: '' }),
          maxToolRounds: 0,
          onUsage: (usage) => calls.push(usage),
        });
      } catch (err) {
        this.health.recordFailure('ai_provider', admission);
        throw err;
      }
      this.health.recordSuccess('ai_provider', admission);
      const generatedAt = new Date().toISOString();
      // One row per call, as for questions (a backup provider's call included).
      for (const [i, usage] of calls.entries()) {
        const cost = callCostMicros(usage.model, usage);
        await this.usage.record({
          companyId,
          conversationId,
          userId,
          model: usage.model,
          provider: usage.provider,
          attempt: usage.attempt,
          round: usage.round,
          role: AiModelRole.REASONING,
          inputTokens: usage.inputTokens,
          outputTokens: usage.outputTokens,
          cacheReadTokens: usage.cacheReadTokens,
          cacheWrite5mTokens: usage.cacheWrite5mTokens,
          cacheWrite1hTokens: usage.cacheWrite1hTokens,
          costMicros: cost.micros,
          costCents: microsToCents(cost.micros),
          estimated: usage.estimated || cost.estimated,
          purpose: AiUsagePurpose.WHATSAPP,
          toolDurationMs: null,
          toolErrors: 0,
          durationMs: i === 0 ? Date.now() - startedAt : null,
        });
      }

      // A summary is put into later prompts: one that wrote a tool call as text is not kept.
      if (result.text?.trim() && !hasToolCallMarkup(result.text)) {
        const lastCall = calls[calls.length - 1];
        const saved = await this.prisma.conversation.updateMany({
          where: { id: conversationId, summaryVersion: expectedVersion, deletedAt: null },
          data: {
            summary: result.text.trim(),
            summaryVersion: { increment: 1 },
            summaryProvenance: {
              sourceMessageIds: rows.map((row) => row.id),
              sourceWatermark,
              model: result.model ?? lastCall?.model ?? model,
              provider: lastCall?.provider ?? this.provider.name,
              promptVersion: SUMMARY_PROMPT_VERSION,
              generatedAt,
              summaryVersion: expectedVersion,
            },
          },
        });
        if (saved.count) this.logger.debug(`Summarized conversation ${conversationId} (${count} messages)`);
      }
    } catch (err) {
      this.logger.warn(`Summarization failed for ${conversationId}: ${(err as Error).message}`);
    }
  }
}
