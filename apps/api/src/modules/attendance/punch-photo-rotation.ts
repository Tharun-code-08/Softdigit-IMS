import { AuditAction, type PrismaClient } from '@prisma/client';
import { rewrapSecret, VaultUnavailableError, type Keyring } from '../secret-vault/vault-crypto';
import type { RewrapResult } from '../secret-vault/vault-rotation';
import { photoKeyName } from './punch-photo';

const BATCH = 200;

/**
 * Re-seals the keys of the photos that are not under the active vault key; the files stay as they are. One audit line for
 * each company and old key: there are too many photos for one each.
 */
export async function rewrapPhotoKeys(db: Pick<PrismaClient, 'hrPunchPhoto' | 'auditLog'>, keyring: Keyring, companyId?: string): Promise<RewrapResult> {
  const moved = new Map<string, { companyId: string; fromKey: string; photos: number }>();
  let changedMeanwhile = 0;
  const failed: RewrapResult['failed'][number][] = [];
  let after: string | undefined;
  for (;;) {
    const rows = await db.hrPunchPhoto.findMany({
      where: { kekId: { not: keyring.activeId }, ...(companyId ? { companyId } : {}), ...(after ? { id: { gt: after } } : {}) },
      select: { id: true, companyId: true, kekId: true, wrappedKey: true, ciphertext: true },
      orderBy: { id: 'asc' },
      take: BATCH,
    });
    if (!rows.length) break;
    after = rows.at(-1)!.id;
    for (const row of rows) {
      const name = photoKeyName(row.id);
      let sealed;
      try {
        sealed = rewrapSecret(keyring, row.companyId, name, row);
      } catch (err) {
        failed.push({ companyId: row.companyId, name, kekId: row.kekId, reason: err instanceof VaultUnavailableError ? err.message : 'it does not open with its key (corrupt or moved)' });
        continue;
      }
      const { count } = await db.hrPunchPhoto.updateMany({ where: { id: row.id, ciphertext: row.ciphertext }, data: sealed });
      if (!count) {
        // Deleted, or re-sealed by another run.
        changedMeanwhile += 1;
        continue;
      }
      const group = `${row.companyId}:${row.kekId}`;
      const { photos } = moved.get(group) ?? { photos: 0 };
      moved.set(group, { companyId: row.companyId, fromKey: row.kekId, photos: photos + 1 });
    }
  }
  for (const { companyId: owner, fromKey, photos } of moved.values()) {
    await db.auditLog.create({
      data: { companyId: owner, action: AuditAction.SECRET_REWRAPPED, entityType: 'HrPunchPhoto', newValues: { photos, fromKey, toKey: keyring.activeId }, reason: 'vault master key rotation' },
    });
  }
  return { rewrapped: [...moved.values()].reduce((sum, { photos }) => sum + photos, 0), changedMeanwhile, failed };
}
