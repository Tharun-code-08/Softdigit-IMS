import { Logger } from '@nestjs/common';
import { TurnBudgetExceeded, type AiConversationRequest, type AiConversationResult, type AiProvider } from './ai-provider.interface';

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
  ) {
    this.name = `${primary.name}+${backup.name}`;
  }

  isConfigured(): boolean {
    return this.primary.isConfigured() || this.backup.isConfigured();
  }

  async runConversation(request: AiConversationRequest): Promise<AiConversationResult> {
    if (!this.primary.isConfigured()) return this.runBackup(request);

    let toolRan = false;
    try {
      return await this.primary.runConversation({
        ...request,
        executeTool: (call) => {
          toolRan = true;
          return request.executeTool(call);
        },
      });
    } catch (error) {
      // A turn stopped for spending the allowance is not handed to the backup.
      if (toolRan || error instanceof TurnBudgetExceeded || !this.backup.isConfigured()) throw error;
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
