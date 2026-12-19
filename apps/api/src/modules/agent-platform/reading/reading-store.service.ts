import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { runJobAsCompany } from '@/common/tenant/job-tenant';
import { TenantContext } from '@/common/tenant/tenant-context';
import { StorageService } from '@/common/storage/storage.service';
import { PrismaService } from '@/prisma/prisma.service';
import type { PreparedImage } from './image-prep';
import { READING_PROMPT_VERSION } from './reading.prompt';
import type { MatchedReading, Reading } from './reading.types';

const SWEEP_MS = 6 * 3_600_000;
const SWEEP_BATCH = 200;

export type SaveReadingInput = {
  companyId: string;
  userId: string;
  conversationId: string | null;
  turnId: string | null;
  source: 'WEB' | 'WHATSAPP';
  images: PreparedImage[];
  reading: Reading;
  matched: MatchedReading;
  model: string;
  costMicros: number;
  derivation?: 'VISION_MODEL' | 'USER_TEXT' | 'USER_FORM';
  sourceMessageIds?: string[];
  sourceIntakeDocumentId?: string;
  /** SHA-256 of each original attachment, before image conversion and model extraction. */
  inputSha256?: string[];
};

export type StoredReading = {
  id: string;
  number: number;
  companyId: string;
  userId: string;
  conversationId: string | null;
  turnId: string | null;
  source: string;
  imageCount: number;
  imageKeys: string[];
  matched: MatchedReading;
  createdAt: Date;
};

/**
 * Keeps what was read: the reading and its matches in `document_readings`, the photos privately in storage under the
 * company's own folder for AI_READING_RETENTION_DAYS (30), then deleted by a sweep (the text reading stays). A chat
 * deleted by its owner takes its photos with it. A photo that cannot be stored never fails the reading.
 */
@Injectable()
export class ReadingStoreService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ReadingStoreService.name);
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly config: ConfigService,
  ) {}

  onModuleInit(): void {
    // Runs outside any request, across every company: system access is explicit (as the link-token sweep does).
    this.timer = setInterval(() => void TenantContext.runWithSystemAccess(() => this.sweepExpired()), SWEEP_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  retentionDays(): number {
    const days = Number(this.config.get('AI_READING_RETENTION_DAYS'));
    return Number.isFinite(days) && days > 0 ? Math.floor(days) : 30;
  }

  async save(input: SaveReadingInput, now = new Date()): Promise<{ id: string; number: number }> {
    const id = randomUUID();
    const keys: string[] = [];
    for (const [i, image] of input.images.entries()) {
      const ext = image.kind === 'pdf' ? 'pdf' : 'jpg';
      const key = `tenant-${input.companyId}/ai-readings/${id}/${i + 1}.${ext}`;
      try {
        await this.storage.writeBuffer(key, image.buffer, { companyId: input.companyId, contentType: image.mediaType });
        keys.push(key);
      } catch (err) {
        this.logger.warn(`Could not keep photo ${i + 1} of reading ${id}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    try {
      return await this.prisma.documentReading.create({
        data: {
          id,
          companyId: input.companyId,
          userId: input.userId,
          conversationId: input.conversationId,
          turnId: input.turnId,
          source: input.source,
          kind: input.matched.kind,
          imageCount: input.images.length,
          imageKeys: keys,
          reading: input.reading as unknown as Prisma.InputJsonValue,
          matched: input.matched as unknown as Prisma.InputJsonValue,
          model: input.model,
          promptVersion: READING_PROMPT_VERSION,
          derivation: input.derivation ?? 'VISION_MODEL',
          sourceMessageIds: input.sourceMessageIds ?? [],
          sourceIntakeDocumentId: input.sourceIntakeDocumentId ?? null,
          inputSha256: input.inputSha256 ?? [],
          costMicros: BigInt(Math.max(0, Math.round(input.costMicros))),
          expiresAt: new Date(now.getTime() + this.retentionDays() * 86_400_000),
        },
        select: { id: true, number: true },
      });
    } catch (err) {
      await this.deleteObjects(keys).catch((cleanupErr: unknown) => {
        this.logger.warn(`Could not clean up photos of unsaved reading ${id}: ${cleanupErr instanceof Error ? cleanupErr.message : String(cleanupErr)}`);
      });
      throw err;
    }
  }

  /** One kept photo of a reading, for the person who sent it only; null when it is gone (older than the retention) or not theirs. */
  async photo(companyId: string, userId: string, number: number, index: number): Promise<{ buffer: Buffer; contentType: string } | null> {
    const reading = await this.findByNumber(companyId, number);
    const key = reading && reading.userId === userId ? reading.imageKeys[index] : undefined;
    if (!key) return null;
    const ext = key.split('.').pop()?.toLowerCase();
    const contentType = ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : ext === 'pdf' ? 'application/pdf' : 'image/jpeg';
    try {
      return { buffer: await this.storage.readBuffer(key), contentType };
    } catch {
      return null;
    }
  }

  /** One reading of this company by its number ("photo reading #421"). */
  async findByNumber(companyId: string, number: number): Promise<StoredReading | null> {
    const row = await this.prisma.documentReading.findFirst({ where: { companyId, number } });
    return row ? this.toStored(row) : null;
  }

  /** The reading a turn already made (a retried turn finds it and does not read, or charge, twice). */
  async findByTurn(companyId: string, turnId: string): Promise<StoredReading | null> {
    const row = await this.prisma.documentReading.findFirst({ where: { companyId, turnId }, orderBy: { createdAt: 'asc' } });
    return row ? this.toStored(row) : null;
  }

  /** The newest reading of a chat, for "make a PO from that". */
  async latestInConversation(companyId: string, conversationId: string): Promise<StoredReading | null> {
    const row = await this.prisma.documentReading.findFirst({ where: { companyId, conversationId }, orderBy: { createdAt: 'desc' } });
    return row ? this.toStored(row) : null;
  }

  /** A deleted chat takes its photos and readings with it. */
  async deleteForConversation(companyId: string, conversationId: string): Promise<number> {
    const rows = await this.prisma.documentReading.findMany({ where: { companyId, conversationId }, select: { id: true, imageKeys: true } });
    await this.deleteObjects(rows.flatMap((row) => row.imageKeys));
    await this.prisma.documentReading.deleteMany({ where: { companyId, conversationId } });
    return rows.length;
  }

  /** Deletes the photos of readings past their retention, one company at a time. The text reading stays. */
  async sweepExpired(now = new Date()): Promise<number> {
    try {
      const due = await this.prisma.documentReading.findMany({
        where: { expiresAt: { lte: now }, imagesDeletedAt: null, NOT: { imageKeys: { isEmpty: true } } },
        orderBy: { expiresAt: 'asc' },
        take: SWEEP_BATCH,
        select: { id: true, companyId: true },
      });
      let done = 0;
      for (const row of due) {
        await runJobAsCompany(
          'ai-reading photo sweep',
          () => row.companyId,
          async () => {
            const reading = await this.prisma.documentReading.findFirst({ where: { id: row.id }, select: { imageKeys: true } });
            if (!reading) return;
            await this.deleteObjects(reading.imageKeys);
            await this.prisma.documentReading.update({ where: { id: row.id }, data: { imageKeys: [], imagesDeletedAt: now } });
            done += 1;
          },
          this.logger,
        ).catch((err: Error) => this.logger.warn(`Could not delete the photos of reading ${row.id}: ${err.message}`));
      }
      if (done > 0) this.logger.log(`Deleted the photos of ${done} reading(s) past ${this.retentionDays()} days`);
      return done;
    } catch (err) {
      this.logger.warn(`Photo sweep failed: ${err instanceof Error ? err.message : String(err)}`);
      return 0;
    }
  }

  private async deleteObjects(keys: string[]): Promise<void> {
    const failures: unknown[] = [];
    for (const key of keys) {
      try {
        await this.storage.deleteObject(key);
      } catch (err) {
        failures.push(err);
        this.logger.warn(`Could not delete ${key}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    if (failures.length) throw new AggregateError(failures, `Could not delete ${failures.length} reading photo(s)`);
  }

  private toStored(row: {
    id: string;
    number: number;
    companyId: string;
    userId: string;
    conversationId: string | null;
    turnId: string | null;
    source: string;
    imageCount: number;
    imageKeys: string[];
    matched: Prisma.JsonValue;
    createdAt: Date;
  }): StoredReading {
    return { ...row, matched: row.matched as unknown as MatchedReading };
  }
}
