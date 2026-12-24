import { ConflictException } from '@nestjs/common';
import type { StorageService } from '../storage/storage.service';
import { Turns, within } from './turns';

/** For one file. Whoever waits for it gives up after a minute, and the files of the whole company wait behind it. */
const STORE_ANSWERS_WITHIN = 30_000;

const drawing = new Turns();
const storing = new Turns();

/** One picture can need most of the memory of the server, so all of them are drawn one after the other: of all companies, and whatever they are for. */
export const inDrawingTurn = <T>(draw: () => Promise<T>): Promise<T> => drawing.take('', draw);

/**
 * One file of a company after the other. The store books each one on the space of the company, and that gives up when many
 * come at the same moment, as when a shop opens. A file that comes too late must have a row, so that a daily job finds it.
 */
export const onStoreOf = <T>(companyId: string, work: () => Promise<T>): Promise<T> => storing.take(companyId, () => within(STORE_ANSWERS_WITHIN, work()));

export const readStored = (storage: Pick<StorageService, 'readBuffer'>, storageKey: string): Promise<Buffer> => within(STORE_ANSWERS_WITHIN, storage.readBuffer(storageKey));

/** Also when it is gone already. As the company: its space is free again. */
export function removeFile(storage: Pick<StorageService, 'deleteObject' | 'exists'>, companyId: string, storageKey: string): Promise<void> {
  return onStoreOf(companyId, async () => {
    try {
      await storage.deleteObject(storageKey);
    } catch (error) {
      // The accounting of the store refuses while it does not know how a write ended. Then there may be no file at all.
      if (!(error instanceof ConflictException) || (await storage.exists(storageKey))) throw error;
    }
  });
}
