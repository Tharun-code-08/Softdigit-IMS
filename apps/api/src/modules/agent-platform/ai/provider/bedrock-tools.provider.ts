import { BedrockRuntimeClient, ConverseCommand, type ContentBlock, type Message } from '@aws-sdk/client-bedrock-runtime';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { turnAborted, type AiConversationRequest, type AiConversationResult, type AiProvider } from './ai-provider.interface';

/**
 * A chat model with tools through Bedrock's Converse API (Claude, Nova, Kimi and others that take tools there), signed as
 * the account's IAM identity (`bedrock:InvokeModel`), so it needs none of the Messages endpoint's permissions.
 *
 * - Region: BEDROCK_REGION, else AWS_REGION. Credentials: the default AWS chain; set AWS_BEARER_TOKEN_BEDROCK to use a
 *   Bedrock API key instead (the SDK reads it).
 * - Model IDs are inference profiles or models, e.g. global.anthropic.claude-sonnet-4-6.
 * - The same loop as the other providers: the model asks for tools, `executeTool` runs them, and the results go back,
 *   up to `maxToolRounds`. A turn that runs out of rounds ends with what the model said last (possibly nothing).
 * - Not wired into the app's provider factory yet: used by the golden-set script to compare models.
 */
@Injectable()
export class BedrockToolsProvider implements AiProvider {
  readonly name = 'bedrock-tools';

  private readonly logger = new Logger(BedrockToolsProvider.name);
  private client: BedrockRuntimeClient | null = null;
  private clientRegion = '';

  constructor(private readonly config: ConfigService) {}

  isConfigured(): boolean {
    return Boolean(this.region());
  }

  async runConversation(request: AiConversationRequest): Promise<AiConversationResult> {
    // Converse wants the roles to alternate, so an earlier message that got no reply is read together with this one.
    const earlier = turnsToMessages(request.history);
    const unanswered = earlier.at(-1)?.role === 'user' ? earlier.pop()!.content ?? [] : [];
    const messages: Message[] = [...earlier, { role: 'user', content: [...unanswered, { text: request.userMessage }] }];
    const system = [{ text: request.operatorNote ? `${request.system}\n\n${request.operatorNote}` : request.system }];
    const toolConfig = request.tools.length
      ? { tools: request.tools.map((t) => ({ toolSpec: { name: t.name, description: t.description, inputSchema: { json: t.inputSchema as never } } })) }
      : undefined;

    let inputTokens = 0;
    let outputTokens = 0;
    let toolCallCount = 0;
    let toolErrorCount = 0;
    let round = 0;
    let text = '';
    let stopReason: string | null = null;

    for (;;) {
      if (request.signal?.aborted) throw turnAborted();
      const timeout = AbortSignal.timeout(request.timeoutMs ?? Number(this.config.get('AI_REQUEST_TIMEOUT_MS') ?? 60_000));
      const response = await this.getClient().send(
        new ConverseCommand({ modelId: request.model, system, messages, ...(toolConfig ? { toolConfig } : {}), inferenceConfig: { maxTokens: request.maxTokens } }),
        { abortSignal: request.signal ? AbortSignal.any([request.signal, timeout]) : timeout },
      );
      const usage = response.usage;
      inputTokens += usage?.inputTokens ?? 0;
      outputTokens += usage?.outputTokens ?? 0;
      request.onUsage?.({
        model: request.model,
        provider: this.name,
        attempt: 1,
        round,
        inputTokens: usage?.inputTokens ?? 0,
        outputTokens: usage?.outputTokens ?? 0,
        cacheReadTokens: usage?.cacheReadInputTokens ?? 0,
        cacheWrite5mTokens: usage?.cacheWriteInputTokens ?? 0,
        cacheWrite1hTokens: 0,
        estimated: !usage,
      });

      const content = response.output?.message?.content ?? [];
      stopReason = response.stopReason ?? null;
      text = content.map((b) => b.text ?? '').join('').trim();
      const uses = content.filter((b) => b.toolUse).map((b) => b.toolUse!);
      if (stopReason !== 'tool_use' || uses.length === 0) break;
      if (round >= request.maxToolRounds) {
        this.logger.warn(`${request.model} was still asking for tools after ${round} rounds; the turn ends here`);
        text = '';
        break;
      }

      messages.push({ role: 'assistant', content });
      const results: ContentBlock[] = [];
      for (const use of uses) {
        toolCallCount++;
        const result = await request.executeTool({ id: use.toolUseId ?? `t${toolCallCount}`, name: use.name ?? '', input: (use.input ?? {}) as Record<string, unknown> });
        if (result.isError) toolErrorCount++;
        results.push({ toolResult: { toolUseId: use.toolUseId, content: [{ text: result.content }], status: result.isError ? 'error' : 'success' } });
      }
      messages.push({ role: 'user', content: results });
      round++;
    }

    return { text, usage: { inputTokens, outputTokens }, toolCallCount, toolErrorCount, toolRounds: round, stopReason };
  }

  private getClient(): BedrockRuntimeClient {
    const region = this.region();
    if (!region) throw new Error('Bedrock is not configured (BEDROCK_REGION or AWS_REGION missing)');
    if (!this.client || this.clientRegion !== region) {
      this.client = new BedrockRuntimeClient({ region, maxAttempts: 3 });
      this.clientRegion = region;
    }
    return this.client;
  }

  private region(): string {
    return this.config.get<string>('BEDROCK_REGION')?.trim() || this.config.get<string>('AWS_REGION')?.trim() || '';
  }
}

/** Earlier turns as messages that start with the user and alternate, as Converse requires. */
function turnsToMessages(history: AiConversationRequest['history']): Message[] {
  const out: Message[] = [];
  for (const turn of history) {
    const text = turn.text.trim();
    if (!text) continue;
    const last = out[out.length - 1];
    if (last?.role === turn.role) last.content = [{ text: `${last.content?.[0]?.text ?? ''}\n\n${text}` }];
    else out.push({ role: turn.role, content: [{ text }] });
  }
  while (out.length && out[0]!.role !== 'user') out.shift();
  return out;
}
