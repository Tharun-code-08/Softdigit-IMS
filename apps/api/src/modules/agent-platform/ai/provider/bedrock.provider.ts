import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AnthropicBedrockMantle } from '@anthropic-ai/bedrock-sdk';
import type { AiConversationRequest, AiConversationResult, AiProvider } from './ai-provider.interface';
import { effortFrom, runClaudeConversation } from './claude-messages';

/**
 * Claude in Amazon Bedrock (the Mantle Messages endpoint), for reading photos and PDFs in production (AI-3).
 * Same tool loop as the Anthropic provider, without the server-side refusal fallback (not offered on Bedrock).
 *
 * - Region: BEDROCK_REGION, else AWS_REGION. The provider counts as set up once a region is known.
 * - Credentials: the default AWS chain (the server's IAM role in production), or AWS_BEARER_TOKEN_BEDROCK. No key
 *   is read from this app's settings, so none is ever logged or sent elsewhere.
 * - Model IDs carry Bedrock's prefix, e.g. anthropic.claude-opus-5-5 (AI_VISION_MODEL).
 */
@Injectable()
export class BedrockProvider implements AiProvider {
  readonly name = 'bedrock';
  /** The Mantle endpoint serves the Messages API, streaming included; to be confirmed on AWS at staging. */
  readonly supportsStreaming = true;
  readonly supportsAttachments = true;

  private readonly logger = new Logger(BedrockProvider.name);
  private client: AnthropicBedrockMantle | null = null;
  private clientRegion = '';

  constructor(private readonly config: ConfigService) {}

  isConfigured(): boolean {
    return Boolean(this.region());
  }

  async runConversation(request: AiConversationRequest): Promise<AiConversationResult> {
    return runClaudeConversation(this.getClient().beta.messages, request, {
      provider: this.name,
      effort: effortFrom(this.config.get<string>('AI_EFFORT')),
      serverFallback: false,
      logger: this.logger,
    });
  }

  private getClient(): AnthropicBedrockMantle {
    const region = this.region();
    if (!region) throw new Error('Bedrock is not configured (BEDROCK_REGION or AWS_REGION missing)');
    if (!this.client || this.clientRegion !== region) {
      this.client = new AnthropicBedrockMantle({ awsRegion: region, timeout: Number(this.config.get('AI_REQUEST_TIMEOUT_MS') ?? 60_000), maxRetries: 2 });
      this.clientRegion = region;
    }
    return this.client;
  }

  private region(): string {
    return this.config.get<string>('BEDROCK_REGION')?.trim() || this.config.get<string>('AWS_REGION')?.trim() || '';
  }
}
