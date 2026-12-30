import type { PrismaClient } from '@prisma/client';
import { FILE_KEY, rewrapFileKeys } from '../../common/private-files/file-key-rotation';
import type { Keyring } from '../secret-vault/vault-crypto';
import { faceKeyName } from './face-key';

/** Re-seals the keys of registered pictures that are not under the active vault key. */
export const rewrapFaceKeys = (db: Pick<PrismaClient, 'hrFace' | 'auditLog'>, keyring: Keyring, companyId?: string) => rewrapFileKeys(db, {
  entityType: 'HrFace', counted: 'pictures', nameOf: faceKeyName,
  find: (where, take) => db.hrFace.findMany({ where, select: FILE_KEY, orderBy: { id: 'asc' }, take }),
  update: (where, data) => db.hrFace.updateMany({ where, data }),
}, keyring, companyId);
