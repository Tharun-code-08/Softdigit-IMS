import type { CommentedRecordType, Prisma } from '@prisma/client';

/** Which of these records somebody wrote a comment on, a deleted comment included: it shows that they worked on it. */
export async function commentedRecords(tx: Prisma.TransactionClient, companyId: string, recordType: CommentedRecordType, ids: string[]): Promise<Set<string>> {
  const rows = await tx.recordComment.findMany({ where: { companyId, recordType, recordId: { in: ids } }, select: { recordId: true }, distinct: ['recordId'] });
  return new Set(rows.map((row) => row.recordId));
}
