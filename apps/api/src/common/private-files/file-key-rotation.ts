import { AuditAction, type PrismaClient } from '@prisma/client';
import { rewrapSecret, VaultUnavailableError, type Keyring, type SealedSecret } from '../../modules/secret-vault/vault-crypto';
import type { RewrapResult } from '../../modules/secret-vault/vault-rotation';

const BATCH = 200;

type FileKey = SealedSecret & { id: string; companyId: string };

/** A table with one sealed key for each file. */
export type FileKeys = {
  entityType: string;
  /** What the log counts. */
  counted: string;
  /** What the seal of a row is bound to. */
  nameOf: (id: string) => string;
  /** By id, from the lowest on. */
  find: (where: { kekId: { not: string }; companyId?: string; id?: { gt: string } }, take: number) => Promise<FileKey[]>;
  update: (where: { id: string; ciphertext: string }, sealed: SealedSecret) => Promise<{ count: number }>;
};

/** Of a query on such a table. */
export const FILE_KEY = { id: true, companyId: true, kekId: true, wrappedKey: true, ciphertext: true } as const;

/**
 * Re-seals the keys of files that are not under the active vault key; the files stay as they are. One audit line for each
 * company and old key: there are too many files for one each.
 */
export async function rewrapFileKeys(db: Pick<PrismaClient, 'auditLog'>, { entityType, counted, nameOf, find, update }: FileKeys, keyring: Keyring, companyId?: string): Promise<RewrapResult> {
  const moved = new Map<string, { companyId: string; fromKey: string; files: number }>();
  let changedMeanwhile = 0;
  const failed: RewrapResult['failed'][number][] = [];
  let after: string | undefined;
  for (;;) {
    const rows = await find({ kekId: { not: keyring.activeId }, ...(companyId ? { companyId } : {}), ...(after ? { id: { gt: after } } : {}) }, BATCH);
    if (!rows.length) break;
    after = rows.at(-1)!.id;
    for (const row of rows) {
      const name = nameOf(row.id);
      let sealed;
      try {
        sealed = rewrapSecret(keyring, row.companyId, name, row);
      } catch (err) {
        failed.push({ companyId: row.companyId, name, kekId: row.kekId, reason: err instanceof VaultUnavailableError ? err.message : 'it does not open with its key (corrupt or moved)' });
        continue;
      }
      const { count } = await update({ id: row.id, ciphertext: row.ciphertext }, sealed);
      if (!count) {
        // Deleted, or re-sealed by another run.
        changedMeanwhile += 1;
        continue;
      }
      const group = `${row.companyId}:${row.kekId}`;
      const { files } = moved.get(group) ?? { files: 0 };
      moved.set(group, { companyId: row.companyId, fromKey: row.kekId, files: files + 1 });
    }
  }
  for (const { companyId: owner, fromKey, files } of moved.values()) {
    await db.auditLog.create({
      data: { companyId: owner, action: AuditAction.SECRET_REWRAPPED, entityType, newValues: { [counted]: files, fromKey, toKey: keyring.activeId }, reason: 'vault master key rotation' },
    });
  }
  return { rewrapped: [...moved.values()].reduce((sum, { files }) => sum + files, 0), changedMeanwhile, failed };
}
