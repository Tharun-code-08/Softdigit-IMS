import type { Logger } from '@nestjs/common';
import type Anthropic from '@anthropic-ai/sdk';
import { isAbort, turnAborted, type AiAttachment, type AiCallUsage, type AiConversationRequest, type AiConversationResult, type AiToolResult } from './ai-provider.interface';

export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';
export const EFFORTS: readonly Effort[] = ['low', 'medium', 'high', 'xhigh', 'max'];

/** Models that take the server-side refusal fallback (`fallbacks: "default"`). */
const FALLBACK_MODELS = /^claude-(fable-5-[12]|opus-5(-5)?|sonnet-5-5)$/;
/** Models that accept a `role: "system"` message inside `messages` (the operator channel). */
const OPERATOR_MESSAGE_MODELS = /^claude-(opus-(5|5-5|4-8)|fable-5(-[12])?|mythos-5(-[12])?|sonnet-5-5|haiku-5-5)$/;
const FALLBACK_BETA = 'server-side-fallback-2026-07-01';

/** The model's own name without a platform prefix: "anthropic.claude-opus-5-5" and "global.anthropic.…" → "claude-opus-5-5". */
export function baseModelId(model: string): string {
  return model.replace(/^(?:[a-z]{2,6}\.)?anthropic\./, '');
}

/** The Messages endpoint of an Anthropic client: the first-party API, or Claude in Amazon Bedrock. */
export type ClaudeMessages = Pick<Anthropic['beta']['messages'], 'create' | 'stream'>;

export type ClaudeLoopOptions = {
  /** The provider's name, for usage rows ("anthropic", "bedrock"). */
  provider: string;
  effort: Effort | null;
  /** The server-side refusal fallback: first-party API only (not on Bedrock). */
  serverFallback: boolean;
  logger: Logger;
};

/** An attached photo or PDF as a content block, placed before the user's words. */
function attachmentBlock(file: AiAttachment): Anthropic.Beta.BetaContentBlockParam {
  if (file.kind === 'pdf') {
    return { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: file.data }, title: file.name.slice(0, 200) };
  }
  return { type: 'image', source: { type: 'base64', media_type: file.mediaType as 'image/jpeg' | 'image/png' | 'image/webp' | 'image/gif', data: file.data } };
}

/**
 * The tool loop over the Messages API, shared by the Anthropic and Bedrock providers. The orchestrator hands over
 * tools and an `executeTool` callback, and owns permission checks.
 *
 * - Thinking is left to the model's default (adaptive on current models); `effort` when set.
 * - Refusals: with `serverFallback` on models that support it the API retries on a fallback model; a refusal that
 *   still stands returns stopReason "refusal" and no text, so the caller answers.
 * - `request.operatorNote` is a mid-conversation system message after the user's message on models that accept
 *   one, so it outranks anything the user, an attachment or a tool result says; other models get it at the end of
 *   the system prompt.
 * - `request.attachments` (photos, PDFs) go in the user's message, before their words.
 */
export async function runClaudeConversation(messagesApi: ClaudeMessages, request: AiConversationRequest, options: ClaudeLoopOptions): Promise<AiConversationResult> {
  const usage = { inputTokens: 0, outputTokens: 0 };
  let toolCallCount = 0;
  let toolErrorCount = 0;
  let rounds = 0;

  const model = baseModelId(request.model);
  const operatorChannel = Boolean(request.operatorNote) && OPERATOR_MESSAGE_MODELS.test(model);
  const system = request.operatorNote && !operatorChannel ? `${request.system}\n\n${request.operatorNote}` : request.system;
  const tools: Anthropic.Beta.BetaTool[] = request.tools.map((tool) => ({
    name: tool.name,
    description: tool.description,
    input_schema: { type: 'object', ...tool.inputSchema } as Anthropic.Beta.BetaTool.InputSchema,
  }));
  const attachments = request.attachments ?? [];
  const messages: Anthropic.Beta.BetaMessageParam[] = [
    ...normalizeHistory(request.history),
    {
      role: 'user',
      content: attachments.length ? [...attachments.map(attachmentBlock), { type: 'text', text: request.userMessage }] : request.userMessage,
    },
  ];
  if (operatorChannel) messages.push({ role: 'system', content: request.operatorNote! });

  const fallback = options.serverFallback && FALLBACK_MODELS.test(model);
  const effort = request.effort ?? options.effort;

  const report = (call: ReturnType<typeof callUsage>, estimated: boolean) => {
    usage.inputTokens += call.inputTokens + call.cacheReadTokens + call.cacheWrite5mTokens + call.cacheWrite1hTokens;
    usage.outputTokens += call.outputTokens;
    request.onUsage?.({ model: request.model, provider: options.provider, attempt: 1, round: rounds, ...call, estimated });
  };

  for (;;) {
    if (request.signal?.aborted) throw turnAborted();
    const params = {
      model: request.model,
      max_tokens: request.maxTokens,
      system: [{ type: 'text' as const, text: system, cache_control: { type: 'ephemeral' as const } }],
      messages,
      ...(tools.length ? { tools } : {}),
      ...(effort || request.responseSchema
        ? { output_config: { ...(effort ? { effort } : {}), ...(request.responseSchema ? { format: { type: 'json_schema' as const, schema: request.responseSchema } } : {}) } }
        : {}),
      ...(fallback ? { betas: [FALLBACK_BETA], fallbacks: 'default' as const } : {}),
    };
    const requestOptions = request.signal || request.timeoutMs ? { ...(request.signal ? { signal: request.signal } : {}), ...(request.timeoutMs ? { timeout: request.timeoutMs } : {}) } : undefined;
    let response: Anthropic.Beta.BetaMessage;
    if (request.onText) {
      const stream = messagesApi.stream(params, requestOptions);
      let streamed = '';
      stream.on('text', (delta) => {
        streamed += delta;
        request.onText!(delta);
      });
      try {
        response = await stream.finalMessage();
      } catch (error) {
        // Stopped or broken mid-reply: bill what the stream reported. Input and cache counts come with the first event;
        // output is counted only at the end, so it is estimated from the text received (4 characters a token).
        const partial = stream.currentMessage?.usage;
        if (partial) report({ ...callUsage(partial), outputTokens: Math.max(partial.output_tokens, Math.ceil(streamed.length / 4)) }, true);
        throw error;
      }
    } else {
      try {
        response = await messagesApi.create(params, requestOptions);
      } catch (error) {
        // Stopped while the model worked on it: no usage came back, so what it was given is estimated (4 characters a token).
        // Not for photos, whose size says nothing about their tokens.
        if (request.signal?.aborted && isAbort(error) && !attachments.length) {
          const inputTokens = Math.ceil(JSON.stringify([system, messages, tools]).length / 4);
          report({ inputTokens, outputTokens: 0, cacheReadTokens: 0, cacheWrite5mTokens: 0, cacheWrite1hTokens: 0 }, true);
        }
        throw error;
      }
    }
    report(callUsage(response.usage), false);

    const stopReason = response.stop_reason;
    const text = response.content
      .filter((block): block is Anthropic.Beta.BetaTextBlock => block.type === 'text')
      .map((block) => block.text)
      .join('')
      .trim();

    if (stopReason === 'refusal') {
      options.logger.warn(`Claude declined a request (category: ${response.stop_details?.category ?? 'none'})`);
      return { text: '', usage, toolCallCount, toolErrorCount, toolRounds: rounds, stopReason };
    }

    if (stopReason === 'pause_turn') {
      messages.push({ role: 'assistant', content: response.content });
      continue;
    }

    const toolUses = response.content.filter((block): block is Anthropic.Beta.BetaToolUseBlock => block.type === 'tool_use');
    // A tool call cut off by max_tokens may be incomplete: never run it.
    if (stopReason !== 'tool_use' || toolUses.length === 0 || rounds >= request.maxToolRounds) {
      return { text, usage, toolCallCount, toolErrorCount, toolRounds: rounds, stopReason };
    }

    // The whole assistant content goes back, thinking blocks included, unchanged.
    messages.push({ role: 'assistant', content: response.content });
    request.onRoundEnd?.({ toolNames: toolUses.map((use) => use.name) });
    const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
    for (const call of toolUses) {
      // Stop means no new tool starts (a running database query cannot be cancelled).
      if (request.signal?.aborted) throw turnAborted();
      toolCallCount += 1;
      const result = await runTool(request, call);
      if (result.isError) toolErrorCount += 1;
      results.push({ type: 'tool_result', tool_use_id: call.id, content: result.content, ...(result.isError ? { is_error: true } : {}) });
    }
    // All results of one round go back in a single user message.
    messages.push({ role: 'user', content: results });
    rounds += 1;
  }
}

/**
 * Tokens of one Messages API response, split the way they are billed. `cache_creation` gives the writes by lifetime;
 * without it (older API shapes, some platforms) every write is counted at the 5-minute rate.
 */
export function callUsage(usage: Anthropic.Beta.BetaUsage): Pick<AiCallUsage, 'inputTokens' | 'outputTokens' | 'cacheReadTokens' | 'cacheWrite5mTokens' | 'cacheWrite1hTokens'> {
  const writes = usage.cache_creation_input_tokens ?? 0;
  const byTtl = usage.cache_creation as { ephemeral_5m_input_tokens?: number; ephemeral_1h_input_tokens?: number } | null | undefined;
  const write1h = byTtl?.ephemeral_1h_input_tokens ?? 0;
  const write5m = byTtl ? (byTtl.ephemeral_5m_input_tokens ?? Math.max(0, writes - write1h)) : writes;
  return {
    inputTokens: usage.input_tokens,
    outputTokens: usage.output_tokens,
    cacheReadTokens: usage.cache_read_input_tokens ?? 0,
    cacheWrite5mTokens: write5m,
    cacheWrite1hTokens: write1h,
  };
}

async function runTool(request: AiConversationRequest, call: Anthropic.Beta.BetaToolUseBlock): Promise<AiToolResult> {
  const input = call.input;
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { content: `Invalid input for tool ${call.name}`, isError: true };
  }
  return request.executeTool({ id: call.id, name: call.name, input: input as Record<string, unknown> });
}

/**
 * Earlier turns as Messages API params: the first must be the user's, and turns of
 * the same role in a row are merged so the roles alternate.
 */
export function normalizeHistory(history: AiConversationRequest['history']): Anthropic.Beta.BetaMessageParam[] {
  const out: Array<{ role: 'user' | 'assistant'; content: string }> = [];
  for (const turn of history) {
    const text = turn.text.trim();
    if (!text) continue;
    if (out.length === 0 && turn.role !== 'user') continue;
    const last = out[out.length - 1];
    if (last && last.role === turn.role) last.content = `${last.content}\n\n${text}`;
    else out.push({ role: turn.role, content: text });
  }
  return out;
}

export function effortFrom(value: string | undefined): Effort | null {
  const v = value?.trim().toLowerCase();
  return v && (EFFORTS as readonly string[]).includes(v) ? (v as Effort) : null;
}
