import type { CommentedRecordType, Prisma } from '@prisma/client';

/** Old record id to new record id, per kind of record. */
export type RecordIdMaps = Partial<Record<CommentedRecordType, ReadonlyMap<string, string>>>;

/** Moves comments to the new ids of records that were made again, as a restore does. */
export async function repointComments(tx: Prisma.TransactionClient, companyId: string, maps: RecordIdMaps): Promise<void> {
  // Only records that have comments: a restore can bring back thousands that have none.
  const commented = await tx.recordComment.findMany({
    where: { companyId },
    select: { recordType: true, recordId: true },
    distinct: ['recordType', 'recordId'],
  });
  for (const { recordType, recordId } of commented) {
    const to = maps[recordType]?.get(recordId);
    if (!to || to === recordId) continue;
    await tx.recordComment.updateMany({ where: { companyId, recordType, recordId }, data: { recordId: to, orphanedAt: null } });
  }
}
