import { ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { assertIdempotentPayload, forgetIdempotentResult, getIdempotentResult, lockIdempotencyKey, setIdempotentResult } from '../../common/utils/idempotency';
import type { SaveSlot } from '../../common/utils/saves';
import { SENDER_SMTP_SEND_MS } from '../email-senders/email-sender.constants';

/**
 * An invitation is sent once for each key. Its mail goes out after the invitation is kept, and may take minutes, so the key
 * says which of the two it is: it has an `id`, which the look-up of a save goes by, only once the mail has gone.
 */
type Kept = { fingerprint: string; sendingSince?: string; id?: string; expiresAt?: string };
/** Without a slot nothing is remembered, and an invitation goes out as often as it is asked for. */
export type InvitationSave = { slot: SaveSlot | undefined; fingerprint: string };
export type SentInvitation = { id: string; expiresAt: Date };

/** Longer than any send takes. One that has said nothing for so long was cut off, and its key may be used again. */
const CUT_OFF_AFTER_MS = SENDER_SMTP_SEND_MS + 60_000;

/** What an earlier send with this key sent, if any. Refuses while that send is still at it, and for other contents. */
export async function sentBefore(db: Prisma.TransactionClient, { slot, fingerprint }: InvitationSave): Promise<SentInvitation | null> {
  if (!slot) return null;
  const kept = await getIdempotentResult<Kept>(db, slot.key, slot.scope);
  assertIdempotentPayload(kept, fingerprint);
  if (kept?.id && kept.expiresAt) return { id: kept.id, expiresAt: new Date(kept.expiresAt) };
  if (kept?.sendingSince && Date.now() - Date.parse(kept.sendingSince) < CUT_OFF_AFTER_MS) {
    throw new ConflictException({ code: 'SAVE_IN_PROGRESS', message: 'This is still being sent. Check again in a moment.' });
  }
  return null;
}

/** Inside the transaction that keeps the invitation: two sends with one key run one after the other. */
export async function holdSend(tx: Prisma.TransactionClient, save: InvitationSave): Promise<SentInvitation | null> {
  if (save.slot) await lockIdempotencyKey(tx, save.slot.key, save.slot.scope);
  return sentBefore(tx, save);
}

async function keep(tx: Prisma.TransactionClient, { slot, fingerprint }: InvitationSave, what: Omit<Kept, 'fingerprint'>): Promise<void> {
  if (slot) await setIdempotentResult(tx, slot.key, { fingerprint, ...what }, slot.userId, slot.scope);
}

/** In the same transaction: its mail is about to go out. */
export const markSending = (tx: Prisma.TransactionClient, save: InvitationSave): Promise<void> => keep(tx, save, { sendingSince: new Date().toISOString() });

export const markSent = (tx: Prisma.TransactionClient, save: InvitationSave, { id, expiresAt }: SentInvitation): Promise<void> =>
  keep(tx, save, { id, expiresAt: expiresAt.toISOString() });

/** The mail did not go: the same key may be sent again. */
export const forgetSend = (tx: Prisma.TransactionClient, { slot }: InvitationSave): Promise<void> => forgetIdempotentResult(tx, slot?.key, slot?.scope);
