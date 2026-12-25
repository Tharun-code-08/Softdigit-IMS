import { AuditAction, type EmployeeSecret, type PrismaClient } from '@prisma/client';
import { rewrapSecret, VaultUnavailableError, type Keyring, type SealedSecret } from '../secret-vault/vault-crypto';
import type { RewrapResult } from '../secret-vault/vault-rotation';
import { secretNameOf } from './employee-secrets';

const BATCH = 200;

export type SealedNumber = SealedSecret & Pick<EmployeeSecret, 'id' | 'companyId' | 'employeeId' | 'kind'>;

/** A table with sealed numbers of staff. */
type SealedNumbers = {
  entityType: string;
  /** By id, from the lowest on. */
  find: (where: { kekId: { not: string }; companyId?: string; id?: { gt: string } }, take: number) => Promise<SealedNumber[]>;
  update: (where: { id: string; ciphertext: string }, sealed: SealedSecret) => Promise<{ count: number }>;
};

/** Re-seals bank and ID numbers that are not under the active vault key, like rewrapStaleSecrets does for the vault. */
export const rewrapEmployeeSecrets = (db: Pick<PrismaClient, 'employeeSecret' | 'auditLog'>, keyring: Keyring, companyId?: string) => rewrapNumbers(db, {
  entityType: 'EmployeeSecret',
  find: (where, take) => db.employeeSecret.findMany({ where, orderBy: { id: 'asc' }, take }),
  update: (where, data) => db.employeeSecret.updateMany({ where, data }),
}, keyring, companyId);

/** The same for any table with such numbers. */
export async function rewrapNumbers(db: Pick<PrismaClient, 'auditLog'>, { entityType, find, update }: SealedNumbers, keyring: Keyring, companyId?: string): Promise<RewrapResult> {
  let rewrapped = 0;
  let changedMeanwhile = 0;
  const failed: RewrapResult['failed'][number][] = [];
  let after: string | undefined;
  for (;;) {
    const rows = await find({ kekId: { not: keyring.activeId }, ...(companyId ? { companyId } : {}), ...(after ? { id: { gt: after } } : {}) }, BATCH);
    if (!rows.length) return { rewrapped, changedMeanwhile, failed };
    after = rows.at(-1)!.id;
    for (const row of rows) {
      const name = secretNameOf(row);
      let sealed;
      try {
        sealed = rewrapSecret(keyring, row.companyId, name, row);
      } catch (err) {
        failed.push({ companyId: row.companyId, name, kekId: row.kekId, reason: err instanceof VaultUnavailableError ? err.message : 'it does not open with its key (corrupt or moved)' });
        continue;
      }
      // Only if nobody typed a new number meanwhile: that one is already under the active key.
      const { count } = await update({ id: row.id, ciphertext: row.ciphertext }, sealed);
      if (!count) {
        changedMeanwhile += 1;
        continue;
      }
      rewrapped += 1;
      await db.auditLog.create({
        data: { companyId: row.companyId, action: AuditAction.SECRET_REWRAPPED, entityType, entityId: row.id, newValues: { kind: row.kind, fromKey: row.kekId, toKey: keyring.activeId }, reason: 'vault master key rotation' },
      });
    }
  }
}
