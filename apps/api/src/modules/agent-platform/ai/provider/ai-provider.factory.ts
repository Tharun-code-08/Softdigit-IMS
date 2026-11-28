import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { AiProvider } from './ai-provider.interface';
import { FallbackAiProvider } from './fallback.provider';

const logger = new Logger('AiProviderFactory');

const read = (config: Pick<ConfigService, 'get'>, key: string): string => (config.get<string>(key) ?? '').trim();

/**
 * Picks the provider behind the AI_PROVIDER token.
 *
 * AI_PROVIDER names the main one. All OpenAI-compatible providers share one client, so a
 * new compatible provider is an entry in env.validation.ts and one here, with no application
 * code changes; Amazon Bedrock's OpenAI-compatible endpoint is `openai` with its AI_BASE_URL.
 *
 * AI_FALLBACK_PROVIDER=anthropic adds Claude as a backup for turns the main provider fails.
 * It needs its own key (ANTHROPIC_API_KEY): the Claude client would otherwise fall back to
 * AI_API_KEY, which is the main provider's key and must never be sent to another company.
 */
export function selectAiProvider(
  config: Pick<ConfigService, 'get'>,
  openAiCompatible: AiProvider,
  anthropic: AiProvider,
): AiProvider {
  const provider = read(config, 'AI_PROVIDER') || 'deepseek';
  const providers: Record<string, AiProvider> = {
    anthropic,
    deepseek: openAiCompatible,
    fireworks: openAiCompatible,
    openai: openAiCompatible,
  };
  const main = providers[provider];
  if (!main) throw new Error(`AI_PROVIDER "${provider}" has no registered implementation`);

  const fallback = read(config, 'AI_FALLBACK_PROVIDER');
  if (!fallback) return main;
  if (fallback !== 'anthropic') throw new Error(`AI_FALLBACK_PROVIDER "${fallback}" has no registered implementation`);
  if (main === anthropic) return main;

  const backupModel = read(config, 'AI_FALLBACK_MODEL');
  if (!read(config, 'ANTHROPIC_API_KEY') || !backupModel) {
    logger.warn('AI_FALLBACK_PROVIDER=anthropic is ignored: it needs ANTHROPIC_API_KEY and AI_FALLBACK_MODEL');
    return main;
  }
  return new FallbackAiProvider(main, anthropic, backupModel);
}
