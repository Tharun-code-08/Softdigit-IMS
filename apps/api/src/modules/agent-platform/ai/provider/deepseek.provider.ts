import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type {
  AiConversationRequest,
  AiConversationResult,
  AiProvider,
  AiToolResult,
} from './ai-provider.interface';
import { isAbort, turnAborted } from './ai-provider.interface';
import { readCompletionStream, type StreamedCompletion } from './openai-stream';
import { EMPTY_REPLY_NOTE, TOOL_MARKUP_RETRY_NOTE, ToolMarkupReplyError, hasToolCallMarkup } from './tool-markup';

/** OpenAI-compatible chat-completions wire types (the subset DeepSeek uses). */
type WireToolCall = {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
};

type WireMessage = {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_calls?: WireToolCall[];
  tool_call_id?: string;
};

type WireResponse = {
  choices?: Array<{
    message?: {
      content?: string | null;
      tool_calls?: WireToolCall[];
    };
    finish_reason?: string | null;
  }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number };
  error?: { message?: string; type?: string };
};

/** The endpoint found something wrong with the request itself (400, 422): a field that it or the model does not take, for one. */
class RequestRefusedError extends Error {}

function requestFailed(status: number, payload: WireResponse): Error {
  const message = `DeepSeek request failed (${status}): ${payload.error?.message ?? 'unknown error'}`;
  return status === 400 || status === 422 ? new RequestRefusedError(message) : new Error(message);
}

/**
 * DeepSeek provider — first production implementation of `AiProvider`.
 * DeepSeek exposes an OpenAI-compatible chat-completions API with function
 * calling, so this is plain `fetch` against `{AI_BASE_URL}/chat/completions`
 * (no SDK dependency). Reads the provider-neutral AI_* env keys. The agentic
 * tool loop lives here; tool execution is delegated back to the orchestrator
 * via `executeTool`.
 */
@Injectable()
export class DeepSeekProvider implements AiProvider {
  readonly name = 'deepseek';
  readonly supportsStreaming = true;

  private readonly logger = new Logger(DeepSeekProvider.name);

  /** Models that refused `tool_choice`: it is not sent to them again while this server runs. */
  private readonly withoutToolChoice = new Set<string>();

  constructor(private readonly config: ConfigService) {}

  /**
   * How random the model may be. A business assistant that reads figures and picks a tool should answer the same thing
   * to the same question, so the default is low (0.2); AI_TEMPERATURE sets it (0 to 2), or "off" leaves it to the model.
   */
  private temperature(): number | undefined {
    const raw = this.config.get<string | number>('AI_TEMPERATURE');
    if (raw === undefined || raw === null || String(raw).trim() === '') return 0.2;
    if (String(raw).trim().toLowerCase() === 'off') return undefined;
    const value = Number(raw);
    return Number.isFinite(value) && value >= 0 && value <= 2 ? value : 0.2;
  }

  isConfigured(): boolean {
    return Boolean(this.apiKey());
  }

  async runConversation(request: AiConversationRequest): Promise<AiConversationResult> {
    const apiKey = this.apiKey();
    if (!apiKey) {
      throw new Error('DeepSeek provider is not configured (AI_API_KEY missing)');
    }

    const usage = { inputTokens: 0, outputTokens: 0 };
    let toolCallCount = 0;
    let toolErrorCount = 0;
    let rounds = 0;
    /** A reply that wrote a tool call as text is asked again once per turn. */
    let markupRetried = false;
    /** A turn that ends with nothing said is asked once more per turn. */
    let emptyRetried = false;
    /** After the lookup limit, the one more call is for words: no tools. */
    let wordsOnly = false;
    /** Only the first call is made to use a tool: made to on every one, the model could never answer. */
    let mustUseTool = Boolean(request.mustUseTool) && request.tools.length > 0 && !this.withoutToolChoice.has(request.model);

    const tools = request.tools.map((tool) => ({
      type: 'function' as const,
      function: {
        name: tool.name,
        description: tool.description,
        parameters: tool.inputSchema,
      },
    }));
    const messages: WireMessage[] = [
      {
        role: 'system',
        content: request.operatorNote ? `${request.system}

${request.operatorNote}` : request.system,
      },
      ...request.history.map((turn) => ({ role: turn.role, content: turn.text })),
      { role: 'user', content: request.userMessage },
    ];

    for (;;) {
      if (request.signal?.aborted) throw turnAborted();
      const body: Record<string, unknown> = {
        model: request.model,
        max_tokens: request.maxTokens,
        messages,
        ...(this.temperature() === undefined ? {} : { temperature: this.temperature() }),
        ...(tools.length && !wordsOnly ? { tools } : {}),
      };
      const response = mustUseTool ? await this.toolCompletion(body, request, rounds) : await this.completion(body, request, rounds);
      mustUseTool = false;
      const choice = response.choices?.[0];
      const toolCalls = choice?.message?.tool_calls ?? [];
      const call = this.callUsage(response, messages, choice?.message);
      usage.inputTokens += call.inputTokens;
      usage.outputTokens += call.outputTokens;
      request.onUsage?.({ model: request.model, provider: this.name, attempt: 1, round: rounds, ...call });

      if (toolCalls.length === 0 || rounds >= request.maxToolRounds) {
        const text = (choice?.message?.content ?? '').trim();
        if (!text && !emptyRetried) {
          // Nothing was said (after lookups, or at the lookup limit). Ask once more so the person is never left with silence:
          // at the limit with words only, otherwise with the tools still on (it may now be ready to draft).
          emptyRetried = true;
          wordsOnly = toolCalls.length > 0;
          this.logger.warn(`${request.model} said nothing (round ${rounds}${wordsOnly ? ', at the lookup limit' : ''}); asking once more`);
          if (request.onText) request.onReset?.();
          messages.push({ role: 'system', content: EMPTY_REPLY_NOTE });
          continue;
        }
        if (hasToolCallMarkup(text)) {
          // The model wrote its tool call into the reply instead of calling the tool. Never send that: ask once more,
          // with a note, without keeping the bad reply in the conversation.
          if (!markupRetried && toolCalls.length === 0) {
            markupRetried = true;
            this.logger.warn(`${request.model} wrote a tool call as text (round ${rounds}); asking once more`);
            if (request.onText) request.onReset?.();
            messages.push({ role: 'system', content: TOOL_MARKUP_RETRY_NOTE });
            continue;
          }
          this.logger.warn(`${request.model} wrote a tool call as text again (round ${rounds}); the reply is withheld`);
          // Nothing has run yet: a backup provider (or the caller's failure reply) can take the whole turn safely.
          if (toolCallCount === 0) throw new ToolMarkupReplyError(this.name);
          // A tool has run (a draft may be waiting): keep that work, and let the caller say what it has without the markup.
          if (request.onText) request.onReset?.();
          return { text: '', usage, toolCallCount, toolErrorCount, toolRounds: rounds, stopReason: 'tool_markup' };
        }
        return {
          text,
          usage,
          toolCallCount,
          toolErrorCount,
          toolRounds: rounds,
          stopReason: choice?.finish_reason ?? null,
        };
      }

      // Replay only the fields the API accepts back (never reasoning traces).
      messages.push({
        role: 'assistant',
        content: choice?.message?.content ?? null,
        tool_calls: toolCalls,
      });

      request.onRoundEnd?.({ toolNames: toolCalls.map((call) => call.function.name) });
      for (const call of toolCalls) {
        // Stop means no new tool starts.
        if (request.signal?.aborted) throw turnAborted();
        toolCallCount += 1;
        const result = await this.executeToolCall(request, call);
        if (result.isError) toolErrorCount += 1;
        messages.push({ role: 'tool', tool_call_id: call.id, content: result.content });
      }
      rounds += 1;
    }
  }

  /**
   * What one call used. Every prompt token is counted as uncached input: the cache-hit discount is not applied, so the
   * cost is never under the real one. A response without usage is estimated from its length (4 characters a token).
   */
  private callUsage(response: WireResponse, messages: WireMessage[], reply: { content?: string | null; tool_calls?: WireToolCall[] } | undefined) {
    const prompt = response.usage?.prompt_tokens;
    const completion = response.usage?.completion_tokens;
    const estimated = typeof prompt !== 'number' || typeof completion !== 'number';
    const guess = (text: string) => Math.ceil(text.length / 4);
    return {
      inputTokens: typeof prompt === 'number' ? prompt : guess(JSON.stringify(messages)),
      outputTokens: typeof completion === 'number' ? completion : guess((reply?.content ?? '') + JSON.stringify(reply?.tool_calls ?? [])),
      cacheReadTokens: 0,
      cacheWrite5mTokens: 0,
      cacheWrite1hTokens: 0,
      estimated,
    };
  }

  private async executeToolCall(
    request: AiConversationRequest,
    call: WireToolCall,
  ): Promise<AiToolResult> {
    let input: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(call.function.arguments || '{}');
      input = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
    } catch {
      return {
        content: `Invalid JSON arguments for tool ${call.function.name}`,
        isError: true,
      };
    }
    return request.executeTool({ id: call.id, name: call.function.name, input });
  }

  private completion(body: Record<string, unknown>, request: AiConversationRequest, round: number): Promise<WireResponse> {
    return request.onText ? this.streamedCompletion(body, request, round) : this.wholeCompletion(body, request, round);
  }

  /**
   * One call that has to end in a tool call. Which models take `tool_choice: "required"` differs, and one that does not fails the whole
   * request: the same call is then made once without it. Any other failure is thrown as ever.
   */
  private async toolCompletion(body: Record<string, unknown>, request: AiConversationRequest, round: number): Promise<WireResponse> {
    try {
      return await this.completion({ ...body, tool_choice: 'required' }, request, round);
    } catch (error) {
      if (!(error instanceof RequestRefusedError)) throw error;
      const response = await this.completion(body, request, round);
      // The same call went through without the field, so the field was what was refused.
      this.withoutToolChoice.add(request.model);
      this.logger.warn(`${request.model} does not take tool_choice "required" (${error.message}); it is not sent again`);
      return response;
    }
  }

  /**
   * One streamed call, returned in the shape of a whole response. Usage comes in the last chunk only when asked for
   * with `stream_options.include_usage`, which is sent only to DeepSeek (not every compatible endpoint accepts it);
   * elsewhere, and when a stream is stopped part way, usage is estimated and marked so.
   */
  private async streamedCompletion(body: Record<string, unknown>, request: AiConversationRequest, round: number): Promise<WireResponse> {
    const askUsage = this.config.get<string>('AI_PROVIDER') === 'deepseek';
    const state: StreamedCompletion = { content: '', toolCalls: [], finishReason: null };
    const { res, done } = await this.post({ ...body, stream: true, ...(askUsage ? { stream_options: { include_usage: true } } : {}) }, request.signal);
    try {
      if (!res.ok || !res.body) {
        const payload = (await res.json().catch(() => ({}))) as WireResponse;
        throw requestFailed(res.status, payload);
      }
      await readCompletionStream(res.body as unknown as AsyncIterable<Uint8Array>, request.onText!, state);
    } catch (error) {
      if (state.content || state.toolCalls.length) {
        // Stopped or broken part way: bill an estimate of what was used.
        const message = { content: state.content, tool_calls: state.toolCalls };
        request.onUsage?.({ model: request.model, provider: this.name, attempt: 1, round, ...this.callUsage({}, body.messages as WireMessage[], message), estimated: true });
      }
      throw error;
    } finally {
      done();
    }
    return {
      choices: [{ message: { content: state.content, ...(state.toolCalls.length ? { tool_calls: state.toolCalls } : {}) }, finish_reason: state.finishReason }],
      ...(state.usage ? { usage: state.usage } : {}),
    };
  }

  /** One whole call. Stopped while the model works on it, it sends no usage: what it was given is then billed by an estimate. */
  private async wholeCompletion(body: Record<string, unknown>, request: AiConversationRequest, round: number): Promise<WireResponse> {
    try {
      return await this.chatCompletion(body, request.signal);
    } catch (error) {
      if (request.signal?.aborted && isAbort(error)) {
        request.onUsage?.({ model: request.model, provider: this.name, attempt: 1, round, ...this.callUsage({}, body.messages as WireMessage[], undefined) });
      }
      throw error;
    }
  }

  /** POSTs to chat/completions with the request timeout, and the turn's stop signal when there is one. */
  private async post(body: Record<string, unknown>, signal?: AbortSignal): Promise<{ res: Response; done: () => void }> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.requestTimeoutMs());
    const res = await fetch(`${this.baseUrl()}/chat/completions`, {
      method: 'POST',
      signal: signal ? AbortSignal.any([controller.signal, signal]) : controller.signal,
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${this.apiKey()}`,
      },
      body: JSON.stringify(body),
    }).catch((error: unknown) => {
      clearTimeout(timeout);
      throw error;
    });
    return { res, done: () => clearTimeout(timeout) };
  }

  private async chatCompletion(body: Record<string, unknown>, signal?: AbortSignal): Promise<WireResponse> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.requestTimeoutMs());
    try {
      const res = await fetch(`${this.baseUrl()}/chat/completions`, {
        method: 'POST',
        signal: signal ? AbortSignal.any([controller.signal, signal]) : controller.signal,
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${this.apiKey()}`,
        },
        body: JSON.stringify(body),
      });
      const payload = (await res.json().catch(() => ({}))) as WireResponse;
      if (!res.ok) {
        throw requestFailed(res.status, payload);
      }
      return payload;
    } finally {
      clearTimeout(timeout);
    }
  }

  private baseUrl(): string {
    return (
      this.config.get<string>('AI_BASE_URL')?.trim().replace(/\/+$/, '') ||
      'https://api.deepseek.com'
    );
  }

  private apiKey(): string {
    return this.config.get<string>('AI_API_KEY')?.trim() ?? '';
  }

  private requestTimeoutMs(): number {
    return Number(this.config.get('AI_REQUEST_TIMEOUT_MS') ?? 60_000);
  }
}
