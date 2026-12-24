import type { PrismaClient } from '@prisma/client';
import { FILE_KEY, rewrapFileKeys } from '../../common/private-files/file-key-rotation';
import type { Keyring } from '../secret-vault/vault-crypto';
import { photoKeyName } from './punch-photo';

/** Re-seals the keys of check-in photos that are not under the active vault key. */
export const rewrapPhotoKeys = (db: Pick<PrismaClient, 'hrPunchPhoto' | 'auditLog'>, keyring: Keyring, companyId?: string) => rewrapFileKeys(db, {
  entityType: 'HrPunchPhoto', counted: 'photos', nameOf: photoKeyName,
  find: (where, take) => db.hrPunchPhoto.findMany({ where, select: FILE_KEY, orderBy: { id: 'asc' }, take }),
  update: (where, data) => db.hrPunchPhoto.updateMany({ where, data }),
}, keyring, companyId);
