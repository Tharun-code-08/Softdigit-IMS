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
  preferBackup?: () => boolean,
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
  return new FallbackAiProvider(main, anthropic, backupModel, preferBackup);
}

/** Who reads photos and PDFs attached in Ask AI, with the model it uses. */
export type VisionAi = { provider: AiProvider; model: string };

const VISION_DEFAULT_MODELS: Record<'bedrock' | 'anthropic' | 'nova' | 'kimi', string> = {
  bedrock: 'anthropic.claude-opus-5-5',
  anthropic: 'claude-opus-5-5',
  nova: 'apac.amazon.nova-pro-v1:0',
  // Another one goes through AI_VISION_MODEL first: the server's role has to be allowed to use it before it is the default.
  kimi: 'in.moonshotai.kimi-k3',
};

/**
 * AI_VISION_PROVIDER picks who reads photos and PDFs (AI-3), separately from the chat provider, which may not read
 * them at all (DeepSeek). kimi (Moonshot Kimi), nova (Amazon Nova) and bedrock (Claude) run in the business's AWS account; anthropic is for local testing only (NODE_ENV development or
 * test) and is refused anywhere else, so customer documents only ever go to the AWS account the business runs on. Unset = off.
 */
export function selectVisionProvider(config: Pick<ConfigService, 'get'>, anthropic: AiProvider, bedrock: AiProvider, converse?: AiProvider): VisionAi | null {
  const choice = read(config, 'AI_VISION_PROVIDER').toLowerCase();
  if (!choice) return null;
  if (choice !== 'bedrock' && choice !== 'anthropic' && choice !== 'nova' && choice !== 'kimi') throw new Error(`AI_VISION_PROVIDER "${choice}" has no registered implementation`);
  const env = read(config, 'NODE_ENV') || 'development';
  if (choice === 'anthropic' && env !== 'development' && env !== 'test') {
    logger.warn(`AI_VISION_PROVIDER=anthropic is for local testing only and is ignored with NODE_ENV=${env}: use bedrock`);
    return null;
  }
  const provider = choice === 'nova' || choice === 'kimi' ? converse : choice === 'bedrock' ? bedrock : anthropic;
  if (!provider) throw new Error(`AI_VISION_PROVIDER "${choice}" is not available here`);
  return { provider, model: read(config, 'AI_VISION_MODEL') || VISION_DEFAULT_MODELS[choice] };
}
