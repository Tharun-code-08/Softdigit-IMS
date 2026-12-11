import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AI_VISION } from '../ai/provider/ai-provider.token';
import type { VisionAi } from '../ai/provider/ai-provider.factory';
import type { AiAttachment, AiCallUsage } from '../ai/provider/ai-provider.interface';
import { EFFORTS, type Effort } from '../ai/provider/claude-messages';
import { isPriced } from '../ai/usage/model-cost';
import { prepareImages, type ImageLimits, type IncomingFile, type PreparedImage } from './image-prep';
import { READING_SYSTEM_PROMPT, readingUserMessage } from './reading.prompt';
import { READING_JSON_SCHEMA, parseReading, type ParsedReading } from './reading.schema';

export type ReadOutcome =
  | { ok: true; parsed: ParsedReading; model: string }
  /**
   * unavailable: not set up or no price. unreadable: no usable answer. too_long: the answer was cut off (too many
   * lines for one reading). blocked: the model declined. `message` is what the person is told.
   */
  | { ok: false; reason: 'unavailable' | 'unreadable' | 'too_long' | 'blocked'; message: string };

export type ReadOptions = {
  /** Called for every provider call (the caller bills it against the person's allowance and the company's limits). */
  onUsage?: (usage: AiCallUsage) => void;
  signal?: AbortSignal;
};

const DEFAULTS = { maxTokens: 16_000, timeoutMs: 120_000, maxImages: 4, maxImageBytes: 12 * 1024 * 1024, retryMs: 1_500 };

/**
 * Reads photos of notes, bills and lists: one call to the vision model with no tools, its answer forced into the
 * reading schema. Matching to the workspace's records, drafting and saving are done by the callers, in code.
 *
 * Settings (all optional): AI_READING_MODEL (default AI_VISION_MODEL), AI_READING_EFFORT (high), AI_READING_MAX_TOKENS,
 * AI_READING_TIMEOUT_MS, AI_READING_MAX_IMAGES, AI_READING_MAX_IMAGE_BYTES.
 */
@Injectable()
export class ReadingService {
  private readonly logger = new Logger(ReadingService.name);

  constructor(
    private readonly config: ConfigService,
    @Optional() @Inject(AI_VISION) private readonly vision: VisionAi | null = null,
  ) {}

  /** The model that reads: AI_READING_MODEL, else the vision model. */
  model(): string | null {
    if (!this.vision) return null;
    return this.config.get<string>('AI_READING_MODEL')?.trim() || this.vision.model;
  }

  available(): boolean {
    const model = this.model();
    return Boolean(this.vision?.provider.isConfigured() && this.vision.provider.supportsAttachments && model && isPriced(model));
  }

  limits(): ImageLimits {
    return {
      maxFiles: this.number('AI_READING_MAX_IMAGES', DEFAULTS.maxImages),
      maxBytes: this.number('AI_READING_MAX_IMAGE_BYTES', DEFAULTS.maxImageBytes),
    };
  }

  prepare(files: IncomingFile[]): Promise<PreparedImage[]> {
    return prepareImages(files, this.limits());
  }

  async read(images: AiAttachment[], note: string, options: ReadOptions = {}): Promise<ReadOutcome> {
    const model = this.model();
    if (!this.vision || !model || !this.available()) {
      return { ok: false, reason: 'unavailable', message: 'Reading photos is not available right now. Please type the details, or try again later.' };
    }
    const provider = this.vision.provider;
    const request = (): Parameters<typeof provider.runConversation>[0] => ({
        model,
        system: READING_SYSTEM_PROMPT,
        maxTokens: this.number('AI_READING_MAX_TOKENS', DEFAULTS.maxTokens),
        history: [],
        userMessage: readingUserMessage(note),
        tools: [],
        executeTool: async () => ({ content: 'No tools are available.', isError: true }),
        maxToolRounds: 0,
        // Only what the provider needs: not the stored copy of the image.
        attachments: images.map((a) => ({ kind: a.kind, mediaType: a.mediaType, data: a.data, name: a.name })),
        responseSchema: READING_JSON_SCHEMA,
        effort: this.effort(),
        timeoutMs: this.number('AI_READING_TIMEOUT_MS', DEFAULTS.timeoutMs),
        ...(options.onUsage ? { onUsage: options.onUsage } : {}),
        ...(options.signal ? { signal: options.signal } : {}),
    });
    let result;
    // One more try when the provider fails (a timeout, a busy moment): the person would otherwise have to send the photo again.
    for (let attempt = 1; ; attempt += 1) {
      try {
        result = await provider.runConversation(request());
        break;
      } catch (err) {
        // A budget stop or an abort belongs to the caller.
        if (err instanceof Error && (err.name === 'TurnBudgetExceeded' || err.name === 'AbortError')) throw err;
        this.logger.error(`Reading failed (try ${attempt}): ${err instanceof Error ? err.message : String(err)}`);
        if (attempt >= 2) return { ok: false, reason: 'unavailable', message: 'I could not read the photo just now. Please try again in a minute.' };
        await new Promise((resolve) => setTimeout(resolve, this.number('AI_READING_RETRY_MS', DEFAULTS.retryMs)));
      }
    }
    if (result.stopReason === 'refusal') {
      return { ok: false, reason: 'blocked', message: 'I cannot read that picture. Please send a photo of a note, bill or list.' };
    }
    try {
      return { ok: true, parsed: parseReading(result.text), model: result.model ?? model };
    } catch (err) {
      const cut = result.stopReason === 'max_tokens';
      this.logger.warn(`The reading was not usable (${cut ? 'cut off' : 'invalid'}): ${err instanceof Error ? err.message.slice(0, 200) : String(err)}`);
      return cut
        ? { ok: false, reason: 'too_long', message: 'That note is too long to read in one go. Please send it in two or more parts, a page at a time.' }
        : { ok: false, reason: 'unreadable', message: 'I could not read that photo clearly. Please send a sharper, straight photo in good light.' };
    }
  }

  private effort(): Effort {
    const raw = this.config.get<string>('AI_READING_EFFORT')?.trim().toLowerCase();
    return (EFFORTS as readonly string[]).includes(raw ?? '') ? (raw as Effort) : 'high';
  }

  private number(key: string, fallback: number): number {
    const value = Number(this.config.get(key));
    return Number.isFinite(value) && value > 0 ? value : fallback;
  }
}
