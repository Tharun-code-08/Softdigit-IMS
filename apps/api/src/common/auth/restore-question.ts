import type { ConfigService } from '@nestjs/config';
import { createHmac, randomBytes, timingSafeEqual } from 'crypto';

/**
 * The question a phone's key signs, when it is made and when it brings a sign-in back. Nothing is stored for it, as nobody
 * is known yet when it is asked: it carries its own time and the server's mark. It is random, one purpose cannot stand in
 * for the other, and it can be tied to what it was asked for. Whoever takes the answer makes sure that it counts once.
 */
export type RestoreQuestionPurpose = 'make' | 'use';
export const RESTORE_QUESTION_TTL_MS = 5 * 60_000;

const RANDOM_BYTES = 16;
const TIME_BYTES = 6;
const BODY_BYTES = RANDOM_BYTES + TIME_BYTES;
const MARK_BYTES = 32;

/** Made from JWT_SECRET, never JWT_SECRET itself: a question is no token, and a token no question. */
function markOf(config: ConfigService, purpose: RestoreQuestionPurpose, askedFor: string, body: Buffer): Buffer {
  const secret = createHmac('sha256', config.getOrThrow<string>('JWT_SECRET')).update('mobile-restore-question-v1').digest();
  return createHmac('sha256', secret).update(`${purpose}\n${askedFor}\n`).update(body).digest();
}

export function askRestoreQuestion(config: ConfigService, purpose: RestoreQuestionPurpose, askedFor = ''): string {
  const body = Buffer.alloc(BODY_BYTES);
  randomBytes(RANDOM_BYTES).copy(body);
  body.writeUIntBE(Date.now(), RANDOM_BYTES, TIME_BYTES);
  return Buffer.concat([body, markOf(config, purpose, askedFor, body)]).toString('base64url');
}

/** When the question was asked; null when it is not one of ours, was asked for something else, or is too old. */
export function restoreQuestionTime(config: ConfigService, purpose: RestoreQuestionPurpose, question: string, askedFor = ''): Date | null {
  const bytes = Buffer.from(question, 'base64url');
  if (bytes.length !== BODY_BYTES + MARK_BYTES) return null;
  const body = bytes.subarray(0, BODY_BYTES);
  if (!timingSafeEqual(bytes.subarray(BODY_BYTES), markOf(config, purpose, askedFor, body))) return null;
  const askedAt = body.readUIntBE(RANDOM_BYTES, TIME_BYTES);
  return Date.now() - askedAt <= RESTORE_QUESTION_TTL_MS ? new Date(askedAt) : null;
}
