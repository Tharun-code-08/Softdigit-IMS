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
import { HelpStoreService } from './help/help-store.service';
import { factOfToolCall } from './support-thread-memory';
import { SupportAssignmentService } from './support-assignment.service';
import { SupportIncidentService } from './support-incident.service';
import { SupportMemoryService, type TurnFacts } from './support-memory.service';
import { supportConfig } from './support-config';
import { DIAGNOSTIC_TOOLS, SupportDiagnosticsService } from './support-diagnostics.service';
import { AiGuardrailsService } from '../agent-platform/ai/usage/ai-guardrails.service';
import { SupportRoutingService } from './support-routing.service';
import { SupportNotifierService } from './support-notifier.service';
import { SUPPORT_PROMPT_VERSION, SUPPORT_SYSTEM_PROMPT } from './support-prompt';
import { agentSummary, contextOf, environmentOf, ticketRefOf, toTraceEntry, type ToolTraceEntry } from './support-ticket';
import { addEvent, addMessage, lockConversation, openTicket, SYSTEM_TEXT, transition } from './support-store';

const HISTORY = 20;
const MAX_TOKENS = 1_024;
/** The hand-over summary's budget and time cap: it must never hold up the ticket. */
const SUMMARY_MAX_TOKENS = 400;
const SUMMARY_TIMEOUT_MS = 20_000;

/** The unavailability fallbacks that hand the chat over (a timeout and a provider error are handled apart). */
const AI_FALLBACK_REASONS = new Set(['not_configured', 'provider_down', 'unpriced_model', 'ai_stopped', 'budget', 'empty_reply']);

/** A second, capped call: what the human taking the chat over should read first. */
const HANDOVER_SUMMARY_PROMPT = `You prepare hand-over notes for the SoftDigit IMS support team. Below is a customer's conversation with the assistant,
which was escalated. Write the note the person taking it over should read first: at most eight short lines covering
what the customer's problem is, the facts established (order numbers, SKUs, shops, users), what was already checked,
and what you suggest looking at first. Plain text. Use only what the conversation supports; write "unclear" where it
does not establish something. Never promise refunds, discounts, deadlines or fixes.`;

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
        context: { type: 'string', description: 'Key facts for the team: the order, SKU, shop or user involved, and what you checked. A sentence or two.' },
        open_questions: { type: 'array', items: { type: 'string' }, description: 'What is still unclear, for the person to ask about first. Up to five short items.' },
      },
      required: ['reason'],
    },
  },
  ...DIAGNOSTIC_TOOLS,
];

/** A turn's end: what to write in the chat, and when it is a hand-over, everything the ticket needs. */
type Outcome =
  | { kind: 'reply'; text: string; citations: string[] }
  | {
      kind: 'escalate';
      text: string;
      reason: string;
      category?: string;
      context: string | null;
      questions: string[];
      trace: ToolTraceEntry[];
      citations: string[];
    }
  | { kind: 'fallback'; reason: string; trace?: ToolTraceEntry[]; citations?: string[] };

/** What opened a ticket: the routed team's name for the customer, and the packet for the row. */
type HandoverPlan = { teamName: string | null; ticketInput: Parameters<typeof openTicket>[2] };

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
    private readonly diagnostics: SupportDiagnosticsService,
    private readonly help: HelpStoreService,
    private readonly memory: SupportMemoryService,
    private readonly incidents: SupportIncidentService,
    private readonly assignment: SupportAssignmentService,
    private readonly notifier: SupportNotifierService,
    private readonly routing: SupportRoutingService,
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
    if (outcome.kind === 'reply') {
      const landed = await this.prisma.$transaction(async (tx) => {
        const now = await lockConversation(tx, conversationId);
        if (now.status !== SupportStatus.BOT || now.version !== startVersion) {
          // Taken over, handed over or resolved while the bot was writing: the reply is dropped. The event has no text.
          await addEvent(tx, now, 'bot_reply_discarded', null, { reason: 'status_changed', fromVersion: startVersion, toVersion: now.version, status: now.status });
          return null;
        }
        return (await addMessage(tx, now, { sender: SupportSender.BOT, body: outcome.text, citations: outcome.citations })).message;
      });
      if (landed) this.notifier.assistantReplied(conv, landed.createdAt);
      // A landed reply: the background brief keeps the older story ready for the turns after this one.
      void this.memory.refreshBrief(conv).catch(() => undefined);
      return;
    }
    // A hand-over: route the ticket and assemble its packet first (cheap, cached or capped reads) so the transaction only writes.
    const handing = outcome.kind === 'escalate' || outcome.reason === 'timeout' || outcome.reason === 'error' || AI_FALLBACK_REASONS.has(outcome.reason);
    const plan = handing ? await this.planTicket(conv, outcome) : null;
    const handed = await this.prisma.$transaction<null | { ref: string; team: string | null }>(async (tx) => {
      const now = await lockConversation(tx, conversationId);
      if (now.status !== SupportStatus.BOT || now.version !== startVersion) {
        // Taken over, handed over or resolved while the bot was writing: the reply is dropped. The event has no text.
        await addEvent(tx, now, 'bot_reply_discarded', null, { reason: 'status_changed', fromVersion: startVersion, toVersion: now.version, status: now.status });
        return null;
      }
      const cfg = supportConfig(this.config);
      // The hand-over: the bot's own goodbye (an escalation's text) as its message, then the ticket's message with the
      // request ID. The ticket row exists before the message, so the sequence number it shows is final.
      if (outcome.kind === 'escalate' && outcome.text) await addMessage(tx, now, { sender: SupportSender.BOT, body: outcome.text });
      await transition(tx, now, SupportStatus.WAITING_HUMAN, outcome.kind === 'escalate' ? 'bot' : 'system', null, cfg, outcome.kind === 'escalate' && outcome.category ? { category: outcome.category } : {}, {
        reason: outcome.kind === 'escalate' ? outcome.reason.slice(0, 200) : `bot_unavailable:${outcome.reason}`,
      });
      const ticket = await openTicket(tx, now, plan!.ticketInput);
      await addMessage(tx, now, { sender: SupportSender.SYSTEM, body: SYSTEM_TEXT.ticket(ticketRefOf(ticket.seq), plan!.teamName) });
      return { ref: ticketRefOf(ticket.seq), team: plan!.teamName ?? null };
    });
    const after = await this.prisma.supportConversation.findUnique({ where: { id: conversationId } });
    if (after?.status === SupportStatus.WAITING_HUMAN && after.version === startVersion + 1) {
      const why = outcome.kind === 'escalate' ? 'the bot handed it over' : 'the assistant was unavailable';
      await this.notifier.handover(after, why, handed ? { ref: handed.ref, team: handed.team } : undefined);
      await this.assignment.onHandover(after);
    }
  }

  /**
   * Routes the hand-over and assembles the ticket's packet: the reason and category from the bot (or the unavailability
   * note), the environment facts and identifiers, what was checked, and the AI-written summary. The summary is best
   * effort: when it cannot be written the packet opens with the reason instead, so the agent gets everything else
   * immediately. Routing is a cached read (a minute old at most); the summary's provider call is capped separately so a
   * slow one holds up neither the customer's message nor the agent's ticket.
   */
  private async planTicket(conv: SupportConversation, outcome: Outcome): Promise<HandoverPlan> {
    const escalated = outcome.kind === 'escalate' ? outcome : null;
    const fallback = outcome.kind === 'fallback' ? outcome : null;
    const reason = escalated ? escalated.reason : `Assistant unavailable: ${fallback!.reason}`;
    const category = escalated ? (escalated.category ?? null) : null;
    const [route, facts, established, incidentId] = await Promise.all([
      this.routing.route({ category, reason }),
      this.accountFacts(conv).catch(() => ({})),
      this.memory.factsFor(conv).catch(() => ({} as Record<string, string>)),
      this.incidents.matchFreshTicket(reason).catch(() => null),
    ]);
    const summary = escalated ? await this.writeSummary(conv, reason, category).catch(() => null) : null;
    return {
      teamName: route.team?.name ?? null,
      ticketInput: {
        teamId: route.team?.id ?? null,
        category,
        reason: escalated ? reason : `bot_unavailable:${fallback!.reason}`,
        priority: route.priority,
        summary: agentSummary(summary, reason),
        // The environment names the account, the chat's identifiers, and what the lookups established along the way.
        environment: environmentOf({ ...facts, ...established }, escalated ? escalated.context : null),
        // What was checked this turn, in order (the tool calls); empty for a turn that never got started.
        trace: escalated ? escalated.trace : (fallback!.trace ?? []),
        cited: escalated ? escalated.citations : (fallback!.citations ?? []),
        questions: escalated ? escalated.questions : [],
        incidentId,
      },
    };
  }

  /**
   * The hand-over note for the team, from the same chat the customer saw. Its own provider call, so the packet can be
   * written even when the reply turn ran out; on any failure the packet opens with the reason instead.
   */
  private async writeSummary(conv: SupportConversation, reason: string, category: string | null): Promise<string | null> {
    const rows = await this.prisma.supportMessage.findMany({
      where: { conversationId: conv.id, sender: { in: [SupportSender.USER, SupportSender.BOT, SupportSender.AGENT] } },
      orderBy: { createdAt: 'desc' },
      take: HISTORY,
      select: { sender: true, body: true },
    });
    const history: AiHistoryTurn[] = rows.reverse().map((m) => ({ role: m.sender === SupportSender.USER ? 'user' : 'assistant', text: m.body }));
    const model = (await this.settings.forCompany(conv.companyId)).models.reasoning;
    const turnId = randomUUID();
    const result = await this.provider.runConversation({
      model,
      system: HANDOVER_SUMMARY_PROMPT,
      maxTokens: SUMMARY_MAX_TOKENS,
      history,
      userMessage: `Escalation reason: ${reason}${category ? ` (category: ${category})` : ''}. Write the hand-over summary for the team now.`,
      tools: [],
      executeTool: async () => ({ content: 'No tools are available for this call.' }),
      maxToolRounds: 0,
      signal: AbortSignal.timeout(SUMMARY_TIMEOUT_MS),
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
    return result.text.trim() || null;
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

    // What the thread already established, and how the old part of the chat was summarized: context for this turn.
    const memoryContext = await this.memory.contextFor(conv);

    const cfg = supportConfig(this.config);
    const timeout = AbortSignal.timeout(cfg.botTimeoutSeconds * 1000);
    const turnId = randomUUID();
    const citations = new Set<string>();
    const trace: ToolTraceEntry[] = [];
    const turnFacts: TurnFacts = [];
    let escalation: { reason: string; category?: string; context: string | null; questions: string[] } | null = null;
    if (signal.aborted) return { kind: 'fallback', reason: 'stopped' };
    const admission = this.health.acquire('ai_provider');
    if (!admission.allowed) return { kind: 'fallback', reason: 'provider_down' };
    let providerCompleted = false;
    try {
      const result = await this.provider.runConversation({
        model,
        system: SUPPORT_SYSTEM_PROMPT + memoryContext,
        maxTokens: MAX_TOKENS,
        history,
        userMessage: last.body,
        tools: TOOLS,
        maxToolRounds: 6,
        signal: AbortSignal.any([signal, timeout]),
        executeTool: async (call) => {
          const started = new Date().toISOString();
          const result = await this.runTool(conv, call, citations);
          // What a diagnostic call established — the thread remembers it for the turns after this one.
          turnFacts.push(...factOfToolCall(call.name, call.input));
          // Every diagnostic call is kept for the ticket's context packet; the hand-over call itself is not a check.
          if (call.name !== 'escalate') trace.push(toTraceEntry(call.name, call.input, result.content, !result.isError, started));
          if (call.name === 'escalate') {
            escalation = {
              reason: String(call.input.reason ?? 'escalated'),
              category: typeof call.input.category === 'string' ? call.input.category : undefined,
              context: contextOf(call.input.context),
              questions: Array.isArray(call.input.open_questions) ? call.input.open_questions.map(String).slice(0, 5) : [],
            };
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
      await this.memory.recordFacts(conv, turnFacts);
      const text = result.text.trim().slice(0, 4_000);
      const escalated = escalation as { reason: string; category?: string; context: string | null; questions: string[] } | null;
      if (escalated) return { kind: 'escalate', text, reason: escalated.reason, category: escalated.category, context: escalated.context, questions: escalated.questions, trace, citations: [...citations] };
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
        // The lookups still established their facts; the memory keeps them for the retry's turn.
        await this.memory.recordFacts(conv, turnFacts);
        return { kind: 'fallback', reason: 'timeout', trace, citations: [...citations] };
      }
      if (!providerCompleted) this.health.recordFailure('ai_provider', admission);
      await this.recordFailedTurn(conv, turnId, model, false);
      // The error's class only: provider errors can quote the request, and the request holds the customer's words.
      this.logger.warn(`Support bot provider call failed (${err instanceof Error ? err.name : 'unknown'}) for conversation ${conv.id}`);
      await this.memory.recordFacts(conv, turnFacts);
      return { kind: 'fallback', reason: 'error', trace, citations: [...citations] };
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
        const hits = await this.help.search(String(call.input.query ?? '').slice(0, 300));
        hits.forEach((hit) => citations.add(hit.id));
        if (hits.length === 0) return { content: 'No help article matches. Say so; do not guess.' };
        return { content: JSON.stringify(hits.map(({ id, title, steps }) => ({ id, title, steps }))) };
      }
      case 'account_facts':
        return { content: JSON.stringify(await this.accountFacts(conv)) };
      case 'escalate':
        return { content: 'Handed over. Tell the customer, in one or two sentences, that a person from the SoftDigit team will reply in this chat.' };
      default:
        // The diagnostics (lookup_order, stock_level, …) are read-only lookups in the customer's own company.
        if (DIAGNOSTIC_TOOLS.some((tool) => tool.name === call.name)) return this.diagnostics.run(conv, call.name, call.input);
        // Anything else is refused.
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
