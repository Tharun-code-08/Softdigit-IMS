import { createHash } from 'node:crypto';
import { Injectable, Logger, Optional } from '@nestjs/common';
import { TurnBudgetExceeded, type AiAttachment, type AiCallUsage } from '../ai/provider/ai-provider.interface';
import { callCostMicros } from '../ai/usage/model-cost';
import { ReadingMatchService } from './reading-match.service';
import { renderReading } from './reading-render';
import { ReadingStoreService } from './reading-store.service';
import { ReadingProgressService, type ReadingStage } from './reading-progress.service';
import { ReadingService } from './reading.service';
import { ReadingInputError, type IncomingFile } from './image-prep';
import type { MatchedReading, ReadingKind } from './reading.types';
import { MAX_UPLOAD_PHOTO_BYTES, MAX_UPLOAD_PHOTOS } from '../assistant/attachment-inspection';

/** What one paper may be sent as: how many pages, how large each, and whether as a PDF. */
export type PhotoLimits = { pages: number; bytesEach: number; pdf: boolean };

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
  /** Provider/message IDs that supplied the original attachments. */
  sourceMessageIds?: string[];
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
    @Optional() private readonly progress?: ReadingProgressService,
  ) {}

  available(): boolean {
    return this.reader.available();
  }

  /** Most photos read together as one paper (AI_READING_MAX_IMAGES, default 4). */
  maxPhotos(): number {
    return this.reader.limits().maxFiles;
  }

  /** What the app may send: what the reader takes, and no more than an upload may hold. */
  photoLimits(): PhotoLimits {
    const { maxFiles, maxBytes } = this.reader.limits();
    return { pages: Math.min(maxFiles, MAX_UPLOAD_PHOTOS), bytesEach: Math.min(maxBytes, MAX_UPLOAD_PHOTO_BYTES), pdf: this.reader.readsPdfs() };
  }

  async read(input: ReadTurnInput): Promise<ReadTurnResult> {
    if (input.reuseTurn) {
      const made = await this.store.findByTurn(input.companyId, input.turnId);
      if (made) {
        if (input.source === 'WEB') await this.progress?.set(input.turnId, { step: 'answering', lines: made.matched.lines.length });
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

    // What the person waiting on the web is shown.
    const stage = async (step: ReadingStage['step'], lines?: number) => {
      if (input.source === 'WEB') await this.progress?.set(input.turnId, { step, ...(lines === undefined ? {} : { lines }) });
    };
    await stage('reading');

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

    await stage('matching', outcome.parsed.reading.lines.length);
    const matched = await this.matcher.match(input.companyId, outcome.parsed);
    // Lines that are close to something but not surely it get a second, small look (never one that stops the turn).
    const unsure = matched.lines.filter((l) => !l.crossedOut && !l.match.productId && l.match.suggestions.length);
    if (unsure.length && !overBudget) {
      await stage('checking', unsure.length);
      try {
        const picks = await this.reader.pickMatches(
          unsure.map((l) => ({ line: l.index, written: l.written, english: l.english, candidates: l.match.suggestions.map((s) => s.label) })),
          {
            ...(input.signal ? { signal: input.signal } : {}),
            onUsage: (usage) => {
              costMicros += callCostMicros(usage.model, usage).micros;
              input.onUsage(usage);
            },
          },
        );
        for (const line of unsure) {
          const choice = picks.get(line.index);
          const product = choice === undefined ? undefined : line.match.suggestions[choice];
          if (!product) continue;
          line.match = { ...line.match, productId: product.id, label: product.label, score: product.score, method: 'ai' };
          line.issues = line.issues.filter((i) => i.code !== 'no_product_match');
        }
      } catch (err) {
        if (!(err instanceof TurnBudgetExceeded)) throw err;
        overBudget = true;
      }
    }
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
      derivation: 'VISION_MODEL',
      sourceMessageIds: input.sourceMessageIds ?? [],
      inputSha256: files.map((file) => createHash('sha256').update(file.buffer).digest('hex')),
    });
    await stage('answering', matched.lines.length);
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
