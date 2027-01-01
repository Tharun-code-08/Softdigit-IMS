import type { Prisma } from '@prisma/client';
import type { RequestUser } from '../../../common/types/request-user';
import { keyReused } from '../../../common/utils/idempotency';
import { holdSave, rememberSave, savedId, saveSlot, type SaveSlot } from '../../../common/utils/saves';

/**
 * A step somebody takes on a record that is there (a call, a note, a follow-up, a stage), once for each key. The phone app
 * keeps what was done without a signal and sends it until it gets an answer, so the same step can arrive twice. Without a
 * key a step is taken as often as it is sent, as before.
 */
type Db = Prisma.TransactionClient;

export const stepSlot = (user: RequestUser, key: string | undefined): SaveSlot | undefined => saveSlot('crm-step', user, key);

/** A key belongs to one record: under another one it would hide that nothing was done there. */
function isTheSame(saved: string | null, recordId: string): boolean {
  if (saved !== null && saved !== recordId) throw keyReused();
  return saved !== null;
}

/** Asked before anything is checked: the record may have been closed or given away since the step was taken. */
export const wasTaken = async (db: Db, slot: SaveSlot | undefined, recordId: string): Promise<boolean> => isTheSame(await savedId(db, slot), recordId);

/** Inside the transaction: of two that arrive at once the second waits here, and then finds the first. */
export const holdStep = async (tx: Db, slot: SaveSlot | undefined, recordId: string): Promise<boolean> => isTheSame(await holdSave(tx, slot), recordId);

/** In the same transaction, so a step that is refused leaves its key free to be sent again. */
export const rememberStep = (tx: Db, slot: SaveSlot | undefined, recordId: string): Promise<void> => rememberSave(tx, slot, recordId);
