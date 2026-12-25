import type { PrismaClient } from '@prisma/client';
import { FILE_KEY, rewrapFileKeys } from '../../common/private-files/file-key-rotation';
import type { Keyring } from '../secret-vault/vault-crypto';
import { documentKeyName } from './document-file';

/** Re-seals the keys of documents of staff that are not under the active vault key. */
export const rewrapDocumentKeys = (db: Pick<PrismaClient, 'hrDocumentFile' | 'auditLog'>, keyring: Keyring, companyId?: string) => rewrapFileKeys(db, {
  entityType: 'HrDocumentFile', counted: 'documents', nameOf: documentKeyName,
  find: (where, take) => db.hrDocumentFile.findMany({ where, select: FILE_KEY, orderBy: { id: 'asc' }, take }),
  update: (where, data) => db.hrDocumentFile.updateMany({ where, data }),
}, keyring, companyId);
