import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { PrismaService } from '@/prisma/prisma.service';
import type { RequestUser } from '@/common/types/request-user';
import { getIdempotentResult, idempotencyFingerprint, keyReused, trySetIdempotentResult } from '@/common/utils/idempotency';
import type { InAppReply } from '../ai/ai-orchestrator.service';
import type { ReplacedDraft } from './in-app-drafts.service';

/** How long the answer to an upload is given back to a resend of it. */
const ANSWER_SECONDS = 24 * 60 * 60;

export type DocumentAnswer = InAppReply & { replacedDraft?: ReplacedDraft };

/** A paper uploaded outside a saved chat: what its answer is filed under, and the turn it is read in. */
export type DocumentUpload = { key: string; scope: string; fingerprint: string; turnId: string };

/** The same person, key, file and note give the same turn, so a resend finds what the first try read. */
export function documentUpload(user: RequestUser, key: string, file: Buffer, note: string): DocumentUpload {
  const scope = `assistant-file:${user.companyId}:${user.id}`;
  const fingerprint = idempotencyFingerprint([createHash('sha256').update(file).digest('hex'), note]);
  const hex = createHash('sha256').update(`${scope}:${key}:${fingerprint}`).digest('hex');
  // Shaped as a UUID, which is what turn ids are stored as.
  const turnId = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
  return { key, scope, fingerprint, turnId };
}

@Injectable()
export class DocumentAnswersService {
  constructor(private readonly prisma: PrismaService) {}

  /** The answer already given for this upload; a key that was used for another file or note is refused (409). */
  async find(upload: DocumentUpload): Promise<DocumentAnswer | null> {
    const kept = await this.prisma.$transaction((tx) => getIdempotentResult<{ fingerprint: string; answer: DocumentAnswer }>(tx, upload.key, upload.scope));
    if (!kept) return null;
    if (kept.fingerprint !== upload.fingerprint) throw keyReused();
    return kept.answer;
  }

  /** Keeping the answer must not lose it: a failure here only means a resend is answered again. */
  async keep(user: RequestUser, upload: DocumentUpload, answer: DocumentAnswer): Promise<void> {
    const value = { fingerprint: upload.fingerprint, answer } as unknown as Prisma.InputJsonValue;
    await this.prisma.$transaction((tx) => trySetIdempotentResult(tx, upload.key, value, user.id, upload.scope, ANSWER_SECONDS)).catch(() => undefined);
  }
}
