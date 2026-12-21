import { Inject, Injectable, Logger } from '@nestjs/common';
import { AiModelRole, AiUsagePurpose, type SupportConversation } from '@prisma/client';
import { randomUUID } from 'crypto';
import { PrismaService } from '@/prisma/prisma.service';
import { AI_PROVIDER } from '../agent-platform/ai/provider/ai-provider.token';
import type { AiProvider, AiHistoryTurn } from '../agent-platform/ai/provider/ai-provider.interface';
import { isAbort } from '../agent-platform/ai/provider/ai-provider.interface';
import { callCostMicros, microsToCents } from '../agent-platform/ai/usage/model-cost';
import { UsageLimitService } from '../agent-platform/ai/usage/usage-limit.service';
import { AiSettingsService } from '../agent-platform/settings/ai-settings.service';
import { SUPPORT_PROMPT_VERSION } from './support-prompt';
import { contextBlock, mergeFacts, type ThreadFact } from './support-thread-memory';

export const BRIEF_REFRESH_EVERY = 6;
const BRIEF_MAX_TOKENS = 400;
const BRIEF_TIMEOUT_MS = 20_000;
const OLDER_TAKE = 60;
/** The turns the bot keeps in view; the memory summarizes what falls behind this window. */
const TURN_WINDOW = 20;

export const BRIEF_PROMPT = `You summarize the earlier, older part of a support chat so the next answer can still account for it.
Write at most six short lines: what the customer's problem is, the facts established (order numbers, SKUs, shops),
what was already tried, and where the chat stands now. Plain text. Use only the messages below.`;

/** What a turn passes through the memory: the facts its diagnostic calls established. */
export type TurnFacts = Array<{ key: string; value: string }>;

/**
 * The thread's memory: facts harvested from the bot's own tool calls, and a rolling brief of the transcript that has
 * fallen behind the context window. Reads happen before a turn, writes happen after one; both under the bot's own
 * system access, so this service does no tenancy work of its own.
 */
@Injectable()
export class SupportMemoryService {
  private readonly logger = new Logger(SupportMemoryService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: AiSettingsService,
    private readonly usage: UsageLimitService,
    @Inject(AI_PROVIDER) private readonly provider: AiProvider,
  ) {}

  /** The context lines for this turn: the established facts, the earlier story, and how often it has escalated. */
  async contextFor(conv: SupportConversation): Promise<string> {
    try {
      const [row, escalations, tickets] = await Promise.all([
        this.prisma.supportThreadMemory.findUnique({ where: { conversationId: conv.id }, select: { facts: true, brief: true } }),
        this.prisma.supportEscalation.count({ where: { conversationId: conv.id, resolvedAt: null } }),
        this.prisma.supportEscalation.findFirst({ where: { conversationId: conv.id, resolvedAt: null, incident: { status: 'OPEN' } }, select: { incident: { select: { signature: true } } } }),
      ]);
      return contextBlock({ facts: factsOf(row?.facts), brief: row?.brief ?? null, escalations, incident: tickets?.incident?.signature ?? null });
    } catch (err) {
      // Memory is an upgrade, never a gate: a failed read answers with the transcript alone.
      this.logger.warn(`Thread memory not read for conversation ${conv.id}: ${err instanceof Error ? err.message : String(err)}`);
      return '';
    }
  }

  /** The established facts as a plain object, for the escalation packet's environment block. */
  async factsFor(conv: SupportConversation): Promise<Record<string, string>> {
    try {
      const row = await this.prisma.supportThreadMemory.findUnique({ where: { conversationId: conv.id }, select: { facts: true } });
      return Object.fromEntries(factsOf(row?.facts).map((fact) => [fact.key, fact.value]));
    } catch (err) {
      this.logger.warn(`Thread facts not read for conversation ${conv.id}: ${err instanceof Error ? err.message : String(err)}`);
      return {};
    }
  }

  /** Adds a turn's facts to the memory (newest per key, at most a dozen). */  async recordFacts(conv: SupportConversation, facts: TurnFacts, now = new Date()): Promise<void> {
    if (facts.length === 0) return;
    try {
      const row = await this.prisma.supportThreadMemory.findUnique({ where: { conversationId: conv.id }, select: { facts: true } });
      const merged = mergeFacts(row?.facts, facts, now.toISOString());
      await this.prisma.supportThreadMemory.upsert({
        where: { conversationId: conv.id },
        create: { conversationId: conv.id, companyId: conv.companyId, facts: merged },
        update: { facts: merged },
      });
    } catch (err) {
      this.logger.warn(`Thread memory not saved for conversation ${conv.id}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /**
   * The brief for the next turn: everything older than the context window, summarized once and refreshed only after
   * six or more new messages. Called after a reply lands, so the cost never sits between the customer and this turn's
   * answer. Quietly skips itself when there is little out of view yet.
   */
  async refreshBrief(conv: SupportConversation): Promise<void> {
    try {
      const count = await this.prisma.supportMessage.count({ where: { conversationId: conv.id } });
      if (count <= TURN_WINDOW + BRIEF_REFRESH_EVERY) return;
      const row = await this.prisma.supportThreadMemory.findUnique({ where: { conversationId: conv.id }, select: { briefAtCount: true } });
      if (row && row.briefAtCount > 0 && count - row.briefAtCount < BRIEF_REFRESH_EVERY) return;
      // The turns just behind the window: no more than sixty of them, oldest first for the summary's reader.
      const older = await this.prisma.supportMessage.findMany({
        where: { conversationId: conv.id, sender: { in: ['USER', 'BOT', 'AGENT'] } },
        orderBy: { createdAt: 'desc' },
        skip: TURN_WINDOW,
        take: OLDER_TAKE,
        select: { sender: true, body: true },
      });
      const turns = older.reverse().map((m) => ({ role: m.sender === 'USER' ? ('user' as const) : ('assistant' as const), text: m.body }));
      if (turns.length === 0) return;
      const brief = await this.writeBrief(conv, turns);
      if (!brief) return;
      await this.prisma.supportThreadMemory.upsert({
        where: { conversationId: conv.id },
        create: { conversationId: conv.id, companyId: conv.companyId, brief, briefAtCount: count },
        update: { brief, briefAtCount: count },
      });
    } catch (err) {
      if (isAbort(err)) return;
      this.logger.warn(`Thread brief not refreshed for conversation ${conv.id}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /** The brief's own capped provider call; on any failure the next turn runs without a brief, not without an answer. */
  private async writeBrief(conv: SupportConversation, turns: AiHistoryTurn[]): Promise<string | null> {
    try {
      const model = (await this.settings.forCompany(conv.companyId)).models.reasoning;
      const turnId = randomUUID();
      const result = await this.provider.runConversation({
        model,
        system: BRIEF_PROMPT,
        maxTokens: BRIEF_MAX_TOKENS,
        history: [],
        userMessage: turns.map((turn) => `${turn.role === 'user' ? 'Customer' : 'Assistant'}: ${turn.text}`).join('\n'),
        tools: [],
        executeTool: async () => ({ content: '' }),
        maxToolRounds: 0,
        signal: AbortSignal.timeout(BRIEF_TIMEOUT_MS),
        onUsage: (usage) => {
          const priced = callCostMicros(usage.model, usage);
          void this.usage
            .record({
              companyId: conv.companyId,
              userId: conv.userId,
              conversationId: null,
              turnId,
              model: usage.model,
              purpose: AiUsagePurpose.SUPPORT,
              role: AiModelRole.REASONING,
              provider: usage.provider,
              attempt: usage.attempt,
              round: usage.round,
              inputTokens: usage.inputTokens,
              outputTokens: usage.outputTokens,
              cacheReadTokens: usage.cacheReadTokens,
              cacheWrite5mTokens: usage.cacheWrite5mTokens,
              cacheWrite1hTokens: usage.cacheWrite1hTokens,
              costMicros: priced.micros,
              costCents: microsToCents(priced.micros),
              estimated: usage.estimated || priced.estimated,
              promptVersion: SUPPORT_PROMPT_VERSION,
              toolDurationMs: null,
              toolErrors: 0,
            })
            .catch((err: unknown) => this.logger.error(`Failed to record support AI usage: ${err instanceof Error ? err.message : String(err)}`));
        },
      });
      return result.text.trim() || null;
    } catch (err) {
      if (isAbort(err)) return null;
      this.logger.warn(`Support brief call failed: ${err instanceof Error ? err.message : String(err)}`);
      return null;
    }
  }
}

function factsOf(raw: unknown): ThreadFact[] {
  return Array.isArray(raw) ? raw.filter((f): f is ThreadFact => typeof f === 'object' && f !== null && typeof (f as ThreadFact).key === 'string') : [];
}
