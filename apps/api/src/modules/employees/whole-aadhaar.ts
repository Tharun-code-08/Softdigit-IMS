import type { Prisma } from '@prisma/client';
import { isFullAadhaar, openEmployeeSecret } from './employee-secrets';

/**
 * Who still has a whole Aadhaar number saved as another ID, from before they were refused. Null while one of the numbers
 * cannot be read: then nobody can say. The numbers never leave this function.
 */
export async function savedWholeAadhaar(db: Pick<Prisma.TransactionClient, 'employee'>, companyId: string): Promise<Set<string> | null> {
  const people = await db.employee.findMany({
    where: { companyId, OR: [{ idProofNumber: { not: null } }, { secrets: { some: { kind: 'ID_PROOF' } } }] },
    select: { id: true, idProofNumber: true, secrets: { where: { kind: 'ID_PROOF' } } },
  });
  try {
    return new Set(people.filter(({ idProofNumber, secrets: [secret] }) => isFullAadhaar(idProofNumber ?? openEmployeeSecret(secret))).map(({ id }) => id));
  } catch {
    return null;
  }
}
