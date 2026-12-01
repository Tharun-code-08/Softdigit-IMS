import type { Prisma } from '@prisma/client';

/**
 * Every new shop gets one storage location, so stock can be received there straight away. A goods receipt line
 * needs a storage location; without one a new workspace (the free trial) could not receive anything until a
 * location was made on the website. More locations (bins, racks) are added as before.
 */
export function createDefaultLocation(tx: Prisma.TransactionClient, shopId: string, createdById: string | null) {
  return tx.storageLocation.create({ data: { shopId, code: 'MAIN', name: 'Main store', createdById } });
}
