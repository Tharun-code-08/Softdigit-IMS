import { BedrockRuntimeClient, ConverseCommand, type ContentBlock, type ConverseCommandInput } from '@aws-sdk/client-bedrock-runtime';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { turnAborted, type AiAttachment, type AiConversationRequest, type AiConversationResult, type AiProvider } from './ai-provider.interface';

/** Nova Pro answers with at most this many tokens. */
const NOVA_MAX_OUTPUT_TOKENS = 10_000;
/** The tool the model is asked to call when the reply has to be JSON of a given shape. */
const ANSWER_TOOL = 'give_answer';
const IMAGE_FORMAT = { 'image/jpeg': 'jpeg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' } as const;

/** It is read as it was measured: at its own effort. */
const KIMI_K3 = 'in.moonshotai.kimi-k3';

/**
 * Amazon Nova or Moonshot Kimi through Bedrock's Converse API, for reading photos (Nova: PDFs too). One call in, one answer out: reading is
 * the only thing this provider is for, so there is no tool loop and a request that brings tools is refused.
 *
 * - Region: BEDROCK_REGION, else AWS_REGION. Credentials: the default AWS chain (the server's IAM role).
 * - Model IDs are inference profiles, e.g. in.moonshotai.kimi-k3.1 or apac.amazon.nova-pro-v1:0 (AI_VISION_MODEL).
 * - `responseSchema` is met with a tool: its input is the reply. Nova is made to call it; Kimi refuses a forced
 *   tool choice (and a temperature), so it is only offered the tool, and a reply written as text is read as JSON.
 * - `effort` goes to Kimi only, from K3.1 on; without one Kimi thinks at its own default, the highest. Converse takes the value without
 *   checking it, so only the tokens of a reply show whether it did anything (`npm run ai:eval:reading`).
 * - Converse refuses a PDF for every Kimi model.
 */
@Injectable()
export class BedrockConverseProvider implements AiProvider {
  readonly name = 'bedrock-converse';
  readonly supportsAttachments = true;

  private client: BedrockRuntimeClient | null = null;
  private clientRegion = '';

  constructor(private readonly config: ConfigService) {}

  isConfigured(): boolean {
    return Boolean(this.region());
  }

  readsPdfs(model: string): boolean {
    return !isKimi(model);
  }

  async runConversation(request: AiConversationRequest): Promise<AiConversationResult> {
    if (request.tools.length) throw new Error('The Converse provider reads photos; it does not run tools');
    if (request.signal?.aborted) throw turnAborted();
    const timeout = AbortSignal.timeout(request.timeoutMs ?? Number(this.config.get('AI_REQUEST_TIMEOUT_MS') ?? 60_000));
    const response = await this.getClient()
      .send(new ConverseCommand(this.input(request)), { abortSignal: request.signal ? AbortSignal.any([request.signal, timeout]) : timeout })
      .catch((err: unknown): never => {
        // The AWS client calls both an abort. Only the person stops a turn; a call that took too long is a failure, and may be tried again.
        if (timeout.aborted && !request.signal?.aborted) throw Object.assign(new Error('The model did not answer in time'), { name: 'TimeoutError' });
        throw err;
      });

    const usage = response.usage;
    const inputTokens = usage?.inputTokens ?? 0;
    const outputTokens = usage?.outputTokens ?? 0;
    request.onUsage?.({
      model: request.model,
      provider: this.name,
      attempt: 1,
      round: 0,
      inputTokens,
      outputTokens,
      cacheReadTokens: usage?.cacheReadInputTokens ?? 0,
      cacheWrite5mTokens: usage?.cacheWriteInputTokens ?? 0,
      cacheWrite1hTokens: 0,
      estimated: !usage,
    });

    const content = response.output?.message?.content ?? [];
    const given = request.responseSchema ? content.find((b) => b.toolUse)?.toolUse?.input : undefined;
    const written = unfenced(content.map((b) => b.text ?? '').join(''));
    const answer = request.responseSchema ? (given ?? jsonIn(written)) : undefined;
    const text = answer === undefined ? written : JSON.stringify(withNulls(request.responseSchema!, answer));
    const stop = response.stopReason ?? null;
    return {
      text,
      usage: { inputTokens, outputTokens },
      toolCallCount: 0,
      toolErrorCount: 0,
      toolRounds: 0,
      // The reading service knows a refusal by this word.
      stopReason: stop === 'content_filtered' || stop === 'guardrail_intervened' ? 'refusal' : stop,
    };
  }

  private input(request: AiConversationRequest): ConverseCommandInput {
    const content: ContentBlock[] = [...(request.attachments ?? []).map(block), { text: request.userMessage }];
    const system = [request.system, request.operatorNote].filter(Boolean).join('\n\n');
    const kimi = isKimi(request.model);
    return {
      modelId: request.model,
      system: [{ text: system }],
      messages: [
        ...request.history.map((turn) => ({ role: turn.role, content: [{ text: turn.text }] })),
        { role: 'user' as const, content },
      ],
      // Copying what is on a paper: no creativity wanted.
      inferenceConfig: kimi ? { maxTokens: request.maxTokens } : { maxTokens: Math.min(request.maxTokens, NOVA_MAX_OUTPUT_TOKENS), temperature: 0 },
      ...(kimi && request.model !== KIMI_K3 && request.effort ? { additionalModelRequestFields: { reasoning_effort: request.effort } } : {}),
      ...(request.responseSchema
        ? {
            toolConfig: {
              tools: [{ toolSpec: { name: ANSWER_TOOL, description: 'Give your answer.', inputSchema: { json: request.responseSchema as never } } }],
              ...(kimi ? {} : { toolChoice: { tool: { name: ANSWER_TOOL } } }),
            },
          }
        : {}),
    };
  }

  private getClient(): BedrockRuntimeClient {
    const region = this.region();
    if (!region) throw new Error('Bedrock Converse is not configured (BEDROCK_REGION or AWS_REGION missing)');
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

function block(attachment: AiAttachment, index: number): ContentBlock {
  const bytes = Buffer.from(attachment.data, 'base64');
  // A document's name may hold only letters, digits, spaces, hyphens and brackets, so the file's own is not used.
  if (attachment.kind === 'pdf') return { document: { format: 'pdf', name: `paper ${index + 1}`, source: { bytes } } };
  return { image: { format: IMAGE_FORMAT[attachment.mediaType as keyof typeof IMAGE_FORMAT], source: { bytes } } };
}

const isKimi = (model: string) => model.includes('moonshotai.kimi');

/** The JSON object in a reply written as text, or nothing when there is none. */
function jsonIn(text: string): unknown {
  try {
    return JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
  } catch {
    return undefined;
  }
}

type Shape = { type?: string; anyOf?: Shape[]; properties?: Record<string, Shape>; items?: Shape };

/**
 * A model may leave out a field that has no value, even when the shape requires it. A field that may be null is put back as
 * null; any other missing field stays missing, so a broken answer is still refused.
 */
function withNulls(schema: Shape, value: unknown): unknown {
  const nullable = schema.anyOf?.some((s) => s.type === 'null');
  const shape = nullable ? schema.anyOf!.find((s) => s.type !== 'null')! : schema;
  if (Array.isArray(value)) return shape.items ? value.map((v) => withNulls(shape.items!, v)) : value;
  if (!value || typeof value !== 'object' || !shape.properties) return value;
  const out: Record<string, unknown> = { ...(value as Record<string, unknown>) };
  for (const [key, child] of Object.entries(shape.properties)) {
    if (out[key] !== undefined) out[key] = withNulls(child, out[key]);
    else if (child.anyOf?.some((s) => s.type === 'null')) out[key] = null;
  }
  return out;
}

/** A model may wrap JSON it was asked for as plain text in a code fence. */
function unfenced(text: string): string {
  return text.trim().replace(/^```(?:json)?\s*\n([\s\S]*?)\n?```$/i, '$1');
}
