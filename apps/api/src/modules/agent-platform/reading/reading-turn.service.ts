import { Injectable, Logger } from '@nestjs/common';
import { TurnBudgetExceeded, type AiAttachment, type AiCallUsage } from '../ai/provider/ai-provider.interface';
import { callCostMicros } from '../ai/usage/model-cost';
import { ReadingMatchService } from './reading-match.service';
import { renderReading } from './reading-render';
import { ReadingStoreService } from './reading-store.service';
import { ReadingService } from './reading.service';
import { ReadingInputError, type IncomingFile } from './image-prep';
import type { MatchedReading, ReadingKind } from './reading.types';

export type ReadTurnInput = {
  companyId: string;
  userId: string;
  conversationId: string | null;
  turnId: string;
  source: 'WEB' | 'WHATSAPP';
  attachments: AiAttachment[];
  /** What the person wrote with the photos. */
  note: string;
  /** Bills each provider call (usage row, allowance). May throw to stop the turn; see `overBudget`. */
  onUsage: (usage: AiCallUsage) => void;
  signal?: AbortSignal;
  /** A turn that may run again (a queued job retried): a reading it already made is reused, not read and billed twice. */
  reuseTurn?: boolean;
};

export type ReadTurnResult =
  | { ok: true; number: number; kind: ReadingKind; lines: number; rendering: string; matched: MatchedReading; costMicros: number; overBudget: boolean }
  | { ok: false; reason: 'unavailable' | 'unreadable' | 'too_long' | 'blocked' | 'input'; message: string };

/**
 * One reading of the photos of a turn, end to end: prepare the images, read them, match what was read to the
 * company's records, keep the reading and the photos, and render it for the assistant's next step. The caller owns
 * limits and billing: it checks the company's quota and the person's allowance first, and `onUsage` bills each call.
 * A photo already paid for is never thrown away: if the allowance runs out during the reading, it is kept and
 * `overBudget` says so.
 */
@Injectable()
export class ReadingTurnService {
  private readonly logger = new Logger(ReadingTurnService.name);

  constructor(
    private readonly reader: ReadingService,
    private readonly matcher: ReadingMatchService,
    private readonly store: ReadingStoreService,
  ) {}

  available(): boolean {
    return this.reader.available();
  }

  /** Most photos read together as one paper (AI_READING_MAX_IMAGES, default 4). */
  maxPhotos(): number {
    return this.reader.limits().maxFiles;
  }

  async read(input: ReadTurnInput): Promise<ReadTurnResult> {
    if (input.reuseTurn) {
      const made = await this.store.findByTurn(input.companyId, input.turnId);
      if (made) {
        return {
          ok: true,
          number: made.number,
          kind: made.matched.kind,
          lines: made.matched.lines.length,
          rendering: renderReading(made.matched, made.number),
          matched: made.matched,
          costMicros: 0,
          overBudget: false,
        };
      }
    }
    const files: IncomingFile[] = input.attachments.map((a) => ({ buffer: Buffer.from(a.data, 'base64'), mimeType: a.mediaType, name: a.name }));
    let images;
    try {
      images = await this.reader.prepare(files);
    } catch (err) {
      if (err instanceof ReadingInputError) return { ok: false, reason: 'input', message: err.message };
      throw err;
    }

    let costMicros = 0;
    let overBudget = false;
    const outcome = await this.reader.read(images, input.note, {
      ...(input.signal ? { signal: input.signal } : {}),
      onUsage: (usage) => {
        costMicros += callCostMicros(usage.model, usage).micros;
        try {
          input.onUsage({ ...usage, documents: images.length });
        } catch (err) {
          // The allowance ran out during the reading: the photo is paid for, so it is kept and read; the turn stops after.
          if (err instanceof TurnBudgetExceeded) overBudget = true;
          else throw err;
        }
      },
    });
    if (!outcome.ok) return outcome;

    const matched = await this.matcher.match(input.companyId, outcome.parsed);
    const saved = await this.store.save({
      companyId: input.companyId,
      userId: input.userId,
      conversationId: input.conversationId,
      turnId: input.turnId,
      source: input.source,
      images,
      reading: outcome.parsed.reading,
      matched,
      model: outcome.model,
      costMicros,
    });
    this.logger.log(`Read ${images.length} photo(s) as ${matched.kind} with ${matched.lines.length} line(s) (reading #${saved.number})`);
    return {
      ok: true,
      number: saved.number,
      kind: matched.kind,
      lines: matched.lines.length,
      rendering: renderReading(matched, saved.number),
      matched,
      costMicros,
      overBudget,
    };
  }
}
