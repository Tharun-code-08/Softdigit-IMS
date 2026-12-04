import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Anthropic from '@anthropic-ai/sdk';
import type { AiConversationRequest, AiConversationResult, AiProvider } from './ai-provider.interface';
import { effortFrom, runClaudeConversation } from './claude-messages';

/**
 * Claude (Anthropic Messages API) implementation of `AiProvider`, through the
 * official SDK. The tool loop is shared with the Bedrock provider (claude-messages.ts).
 *
 * - Key: ANTHROPIC_API_KEY (falls back to the provider-neutral AI_API_KEY).
 * - Thinking is left to the model's default (adaptive on current models); effort
 *   comes from AI_EFFORT when set.
 * - Refusals: models that support it get the server-side fallback; a refusal that
 *   still stands returns stopReason "refusal" and no text, so the caller answers.
 * - Photos and PDFs (`request.attachments`) are read natively.
 */
@Injectable()
export class AnthropicProvider implements AiProvider {
  readonly name = 'anthropic';
  readonly supportsStreaming = true;
  readonly supportsAttachments = true;

  private readonly logger = new Logger(AnthropicProvider.name);
  private client: Anthropic | null = null;
  private clientKey = '';

  constructor(private readonly config: ConfigService) {}

  isConfigured(): boolean {
    return Boolean(this.apiKey());
  }

  async runConversation(request: AiConversationRequest): Promise<AiConversationResult> {
    return runClaudeConversation(this.getClient().beta.messages, request, {
      provider: this.name,
      effort: effortFrom(this.config.get<string>('AI_EFFORT')),
      serverFallback: true,
      logger: this.logger,
    });
  }

  private getClient(): Anthropic {
    const apiKey = this.apiKey();
    if (!apiKey) throw new Error('Anthropic provider is not configured (ANTHROPIC_API_KEY missing)');
    if (!this.client || this.clientKey !== apiKey) {
      this.client = new Anthropic({ apiKey, timeout: this.requestTimeoutMs(), maxRetries: 2 });
      this.clientKey = apiKey;
    }
    return this.client;
  }

  private apiKey(): string {
    return (
      this.config.get<string>('ANTHROPIC_API_KEY')?.trim() ||
      this.config.get<string>('AI_API_KEY')?.trim() ||
      ''
    );
  }

  private requestTimeoutMs(): number {
    return Number(this.config.get('AI_REQUEST_TIMEOUT_MS') ?? 60_000);
  }
}
