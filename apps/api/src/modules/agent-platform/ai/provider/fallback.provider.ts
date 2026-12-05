import { Logger } from '@nestjs/common';
import { TurnBudgetExceeded, isAbort, type AiConversationRequest, type AiConversationResult, type AiProvider } from './ai-provider.interface';

/**
 * Runs a turn on the main provider and, when that fails before any tool has run, once more
 * on a backup provider with the backup's own model (AI_FALLBACK_PROVIDER / AI_FALLBACK_MODEL).
 *
 * A turn that already ran a tool is never replayed: tools can write (a draft, a posted
 * document), and a second run would do it twice. That failure goes to the caller as before.
 */
export class FallbackAiProvider implements AiProvider {
  readonly name: string;

  private readonly logger = new Logger(FallbackAiProvider.name);

  constructor(
    private readonly primary: AiProvider,
    private readonly backup: AiProvider,
    private readonly backupModel: string,
    /** Platform switch (AI Command Center): answer with the backup first, for an outage of the main provider. */
    private readonly preferBackup: () => boolean = () => false,
  ) {
    this.name = `${primary.name}+${backup.name}`;
  }

  /** Streams when the provider that will answer can; the orchestrator buffers otherwise. */
  get supportsStreaming(): boolean {
    return Boolean(this.primary.supportsStreaming && this.backup.supportsStreaming);
  }

  isConfigured(): boolean {
    return this.primary.isConfigured() || this.backup.isConfigured();
  }

  async runConversation(request: AiConversationRequest): Promise<AiConversationResult> {
    if (!this.primary.isConfigured() || (this.preferBackup() && this.backup.isConfigured())) return this.runBackup(request);

    let toolRan = false;
    let streamed = false;
    const onText = request.onText;
    try {
      return await this.primary.runConversation({
        ...request,
        executeTool: (call) => {
          toolRan = true;
          return request.executeTool(call);
        },
        ...(onText
          ? {
              onText: (delta: string) => {
                streamed = true;
                onText(delta);
              },
            }
          : {}),
      });
    } catch (error) {
      // A turn stopped for spending the allowance, or by the user, is not handed to the backup.
      if (toolRan || error instanceof TurnBudgetExceeded || isAbort(error) || !this.backup.isConfigured()) throw error;
      // What the main provider streamed is void: the backup answers from the start.
      if (streamed) request.onReset?.();
      this.logger.warn(
        `AI provider "${this.primary.name}" failed (${error instanceof Error ? error.message : String(error)}); ` +
          `answering this turn with "${this.backup.name}" (${this.backupModel})`,
      );
      return this.runBackup(request);
    }
  }

  private async runBackup(request: AiConversationRequest): Promise<AiConversationResult> {
    // The backup's calls are billed as a second attempt; the main provider's calls before it failed stay billed.
    const onUsage = request.onUsage;
    const result = await this.backup.runConversation({
      ...request,
      model: this.backupModel,
      ...(onUsage ? { onUsage: (usage) => onUsage({ ...usage, attempt: 2 }) } : {}),
    });
    return { ...result, model: this.backupModel };
  }
}
