import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AiModelRole, AiUsagePurpose, SupportSender, SupportStatus, type SupportConversation } from '@prisma/client';
import { randomUUID } from 'crypto';
import { TenantContext } from '@/common/tenant/tenant-context';
import { PrismaService } from '@/prisma/prisma.service';
import { PlatformHealthService } from '../agent-platform/ai/platform-health.service';
import { isAbort, type AiHistoryTurn, type AiProvider, type AiToolCall, type AiToolDef, type AiToolResult } from '../agent-platform/ai/provider/ai-provider.interface';
import { AI_PROVIDER } from '../agent-platform/ai/provider/ai-provider.token';
import { callCostMicros, isPriced, microsToCents } from '../agent-platform/ai/usage/model-cost';
import { UsageLimitService } from '../agent-platform/ai/usage/usage-limit.service';
import { AiSettingsService } from '../agent-platform/settings/ai-settings.service';
import { searchHelp } from './help/help-search';
import { supportConfig } from './support-config';
import { AiGuardrailsService } from '../agent-platform/ai/usage/ai-guardrails.service';
import { SupportNotifierService } from './support-notifier.service';
import { SUPPORT_PROMPT_VERSION, SUPPORT_SYSTEM_PROMPT } from './support-prompt';
import { addEvent, addMessage, lockConversation, SYSTEM_TEXT, transition } from './support-store';

const HISTORY = 20;
const MAX_TOKENS = 1_024;

const TOOLS: AiToolDef[] = [
  {
    name: 'search_help',
    description: 'Search the SoftDigit IMS help articles. Returns up to three articles with their id, title and steps.',
    inputSchema: { type: 'object', properties: { query: { type: 'string', description: 'What the customer wants to do, in a few words' } }, required: ['query'] },
  },
  {
    name: 'account_facts',
    description: "The customer's company plan, subscription status, trial end, number of shops and their own role. Read-only.",
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'escalate',
    description: 'Hand the chat to a person from the SoftDigit team. Use it for the cases in your instructions.',
    inputSchema: {
      type: 'object',
      properties: {
        reason: { type: 'string', description: 'Why, in a few words, for the team (not shown to the customer)' },
        category: { type: 'string', enum: ['billing', 'bug', 'account', 'how-to', 'other'] },
      },
      required: ['reason'],
    },
  },
];

type Outcome = { kind: 'reply'; text: string; citations: string[] } | { kind: 'escalate'; text: string; reason: string; category?: string } | { kind: 'fallback'; reason: string };

/**
 * The support bot. A customer message on a chat the bot owns starts a reply in the background; the customer's panel
 * picks it up by polling. The reply is written only if, when it is ready, the chat is still the bot's and nothing
 * changed its status or owner since the bot started (the version): a take-over in the meantime discards it, so a late
 * bot reply never lands in a chat a person has taken. A take-over also aborts the reply in flight on this server.
 *
 * When the bot cannot answer (no provider, provider down, unpriced model, monthly support budget spent, an error or a
 * timeout), the message is kept and the chat goes to a person with a plain note to the customer.
 */
@Injectable()
export class SupportBotService {
  private readonly logger = new Logger(SupportBotService.name);
  private readonly inFlight = new Map<string, { controller: AbortController; done: Promise<void> }>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    @Inject(AI_PROVIDER) private readonly provider: AiProvider,
    private readonly settings: AiSettingsService,
    private readonly usage: UsageLimitService,
    private readonly health: PlatformHealthService,
    private readonly guardrails: AiGuardrailsService,
    private readonly notifier: SupportNotifierService,
  ) {}

  /** Starts a reply to the latest customer message; a reply already being written for this chat is dropped for it. */
  schedule(conversationId: string): void {
    this.inFlight.get(conversationId)?.controller.abort();
    const controller = new AbortController();
    const done = TenantContext.runWithSystemAccess(() => this.reply(conversationId, controller.signal))
      .catch((err: unknown) => this.logger.error(`Support bot failed for conversation ${conversationId}: ${err instanceof Error ? err.message : String(err)}`))
      .finally(() => {
        if (this.inFlight.get(conversationId)?.controller === controller) this.inFlight.delete(conversationId);
      });
    this.inFlight.set(conversationId, { controller, done });
  }

  /** Stops the reply being written for this chat, if any (a take-over or hand-over). */
  cancel(conversationId: string): void {
    this.inFlight.get(conversationId)?.controller.abort();
  }

  /** Resolves when no reply is being written for this chat (tests, shutdown). */
  async idle(conversationId: string): Promise<void> {
    while (this.inFlight.has(conversationId)) await this.inFlight.get(conversationId)!.done;
  }

  private async reply(conversationId: string, signal: AbortSignal): Promise<void> {
    const conv = await this.prisma.supportConversation.findUnique({ where: { id: conversationId } });
    if (!conv || conv.status !== SupportStatus.BOT) return;
    const startVersion = conv.version;
    const outcome = await this.generate(conv, signal);
    if (signal.aborted) {
      // Superseded by a newer customer message (its own reply follows) or stopped by a take-over.
      await this.noteDiscarded(conv, startVersion, 'stopped');
      return;
    }
    // The latest message is not the customer's (a newer reply already answered it): nothing to do.
    if (outcome.kind === 'fallback' && outcome.reason === 'nothing_to_answer') return;
    await this.prisma.$transaction(async (tx) => {
      const now = await lockConversation(tx, conversationId);
      if (now.status !== SupportStatus.BOT || now.version !== startVersion) {
        // Taken over, handed over or resolved while the bot was writing: the reply is dropped. The event has no text.
        await addEvent(tx, now, 'bot_reply_discarded', null, { reason: 'status_changed', fromVersion: startVersion, toVersion: now.version, status: now.status });
        return;
      }
      const cfg = supportConfig(this.config);
      if (outcome.kind === 'reply') {
        await addMessage(tx, now, { sender: SupportSender.BOT, body: outcome.text, citations: outcome.citations });
        return;
      }
      const text = outcome.kind === 'escalate' ? outcome.text || SYSTEM_TEXT.botEscalated : outcome.reason === 'timeout' ? SYSTEM_TEXT.botSlow : SYSTEM_TEXT.aiUnavailable;
      await addMessage(tx, now, { sender: outcome.kind === 'escalate' ? SupportSender.BOT : SupportSender.SYSTEM, body: text });
      await transition(tx, now, SupportStatus.WAITING_HUMAN, outcome.kind === 'escalate' ? 'bot' : 'system', null, cfg, outcome.kind === 'escalate' && outcome.category ? { category: outcome.category } : {}, {
        reason: outcome.kind === 'escalate' ? outcome.reason.slice(0, 200) : `bot_unavailable:${outcome.reason}`,
      });
    });
    const after = await this.prisma.supportConversation.findUnique({ where: { id: conversationId } });
    if (after?.status === SupportStatus.WAITING_HUMAN && after.version === startVersion + 1) {
      await this.notifier.handover(after, outcome.kind === 'escalate' ? 'the bot handed it over' : 'the assistant was unavailable');
    }
  }

  private async noteDiscarded(conv: SupportConversation, startVersion: number, reason: string) {
    await this.prisma.supportEvent.create({
      data: { conversationId: conv.id, companyId: conv.companyId, type: 'bot_reply_discarded', data: { reason, fromVersion: startVersion } },
    });
  }

  private async generate(conv: SupportConversation, signal: AbortSignal): Promise<Outcome> {
    if (!this.provider.isConfigured()) return { kind: 'fallback', reason: 'not_configured' };
    const model = (await this.settings.forCompany(conv.companyId)).models.reasoning;
    if (!isPriced(model)) return { kind: 'fallback', reason: 'unpriced_model' };
    // Emergency stop, global budget or support budget (AI Command Center): the customer goes to a person instead.
    const gate = await this.guardrails.gate(AiUsagePurpose.SUPPORT, conv.companyId);
    if (!gate.allowed) return { kind: 'fallback', reason: gate.reason === 'stopped' ? 'ai_stopped' : 'budget' };

    const rows = await this.prisma.supportMessage.findMany({
      where: { conversationId: conv.id, sender: { in: [SupportSender.USER, SupportSender.BOT, SupportSender.AGENT] } },
      orderBy: { createdAt: 'desc' },
      take: HISTORY,
      select: { sender: true, body: true },
    });
    const turns = rows.reverse();
    const last = turns.pop();
    if (!last || last.sender !== SupportSender.USER) return { kind: 'fallback', reason: 'nothing_to_answer' };
    const history: AiHistoryTurn[] = turns.map((m) => ({ role: m.sender === SupportSender.USER ? 'user' : 'assistant', text: m.body }));

    const cfg = supportConfig(this.config);
    const timeout = AbortSignal.timeout(cfg.botTimeoutSeconds * 1000);
    const turnId = randomUUID();
    const citations = new Set<string>();
    let escalation: { reason: string; category?: string } | null = null;
    if (signal.aborted) return { kind: 'fallback', reason: 'stopped' };
    const admission = this.health.acquire('ai_provider');
    if (!admission.allowed) return { kind: 'fallback', reason: 'provider_down' };
    let providerCompleted = false;
    try {
      const result = await this.provider.runConversation({
        model,
        system: SUPPORT_SYSTEM_PROMPT,
        maxTokens: MAX_TOKENS,
        history,
        userMessage: last.body,
        tools: TOOLS,
        maxToolRounds: 4,
        signal: AbortSignal.any([signal, timeout]),
        executeTool: async (call) => {
          const result = await this.runTool(conv, call, citations);
          if (call.name === 'escalate') {
            escalation = { reason: String(call.input.reason ?? 'escalated'), category: typeof call.input.category === 'string' ? call.input.category : undefined };
          }
          return result;
        },
        onUsage: (usage) => {
          const priced = callCostMicros(usage.model, usage);
          void this.usage
            .record({
              companyId: conv.companyId,
              userId: conv.userId,
              conversationId: null,
              turnId,
              model: usage.model,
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
              purpose: AiUsagePurpose.SUPPORT,
              toolDurationMs: null,
              toolErrors: 0,
            })
            .catch((err: unknown) => this.logger.error(`Failed to record support AI usage: ${err instanceof Error ? err.message : String(err)}`));
        },
      });
      this.health.recordSuccess('ai_provider', admission);
      providerCompleted = true;
      const text = result.text.trim().slice(0, 4_000);
      const escalated = escalation as { reason: string; category?: string } | null;
      if (escalated) return { kind: 'escalate', text, reason: escalated.reason, category: escalated.category };
      if (!text) return { kind: 'fallback', reason: 'empty_reply' };
      return { kind: 'reply', text, citations: [...citations] };
    } catch (err) {
      if (signal.aborted) {
        if (!providerCompleted) this.health.abandon('ai_provider', admission);
        return { kind: 'fallback', reason: 'stopped' };
      }
      if (timeout.aborted || isAbort(err)) {
        if (!providerCompleted) this.health.recordFailure('ai_provider', admission);
        await this.recordFailedTurn(conv, turnId, model, true);
        return { kind: 'fallback', reason: 'timeout' };
      }
      if (!providerCompleted) this.health.recordFailure('ai_provider', admission);
      await this.recordFailedTurn(conv, turnId, model, false);
      // The error's class only: provider errors can quote the request, and the request holds the customer's words.
      this.logger.warn(`Support bot provider call failed (${err instanceof Error ? err.name : 'unknown'}) for conversation ${conv.id}`);
      return { kind: 'fallback', reason: 'error' };
    }
  }

  /** A zero-cost usage row marking a failed support turn, for the AI Command Center's error and timeout rates. */
  private async recordFailedTurn(conv: SupportConversation, turnId: string, model: string, timedOut: boolean) {
    await this.usage
      .record({
        companyId: conv.companyId,
        userId: conv.userId,
        conversationId: null,
        turnId,
        model,
        role: AiModelRole.REASONING,
        inputTokens: 0,
        outputTokens: 0,
        costMicros: 0,
        costCents: 0,
        promptVersion: SUPPORT_PROMPT_VERSION,
        purpose: AiUsagePurpose.SUPPORT,
        toolDurationMs: null,
        toolErrors: 1,
        timedOut,
        failed: true,
      })
      .catch((err: unknown) => this.logger.error(`Failed to record support AI usage: ${err instanceof Error ? err.message : String(err)}`));
  }

  private async runTool(conv: SupportConversation, call: AiToolCall, citations: Set<string>): Promise<AiToolResult> {
    switch (call.name) {
      case 'search_help': {
        const hits = searchHelp(String(call.input.query ?? '').slice(0, 300));
        hits.forEach((hit) => citations.add(hit.id));
        if (hits.length === 0) return { content: 'No help article matches. Say so; do not guess.' };
        return { content: JSON.stringify(hits.map(({ id, title, steps }) => ({ id, title, steps }))) };
      }
      case 'account_facts':
        return { content: JSON.stringify(await this.accountFacts(conv)) };
      case 'escalate':
        return { content: 'Handed over. Tell the customer, in one or two sentences, that a person from the SoftDigit team will reply in this chat.' };
      default:
        // Only the three tools above exist; anything else is refused.
        return { content: `Unknown tool: ${call.name}`, isError: true };
    }
  }

  /** Facts about the customer's own account, always from the conversation's company and user, never from the model. */
  private async accountFacts(conv: SupportConversation) {
    const [company, membership, shops] = await Promise.all([
      this.prisma.company.findUnique({
        where: { id: conv.companyId },
        select: { companyName: true, subscriptionPlan: true, subscriptionStatus: true, trialEndsAt: true, isActive: true },
      }),
      this.prisma.companyMembership.findFirst({ where: { companyId: conv.companyId, userId: conv.userId }, select: { role: { select: { name: true } } } }),
      this.prisma.shop.count({ where: { companyId: conv.companyId, isActive: true } }),
    ]);
    return {
      company: company?.companyName ?? null,
      plan: company?.subscriptionPlan ?? null,
      subscriptionStatus: company?.subscriptionStatus ?? null,
      trialEndsAt: company?.trialEndsAt?.toISOString().slice(0, 10) ?? null,
      companyActive: company?.isActive ?? null,
      activeShops: shops,
      yourRole: membership?.role.name ?? null,
    };
  }
}
