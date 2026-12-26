import type { PrismaClient } from '@prisma/client';
import { FILE_KEY, rewrapFileKeys } from '../../../common/private-files/file-key-rotation';
import type { Keyring } from '../../secret-vault/vault-crypto';

/** What the seal of the key is bound to, so the key of another file does not open. */
export const payslipKeyName = (versionId: string) => `payslip:${versionId}`;

/** Re-seals the keys of payslips that are not under the active vault key. */
export const rewrapPayslipKeys = (db: Pick<PrismaClient, 'payslipFile' | 'auditLog'>, keyring: Keyring, companyId?: string) => rewrapFileKeys(db, {
  entityType: 'PayslipFile', counted: 'payslips', nameOf: payslipKeyName,
  find: (where, take) => db.payslipFile.findMany({ where, select: FILE_KEY, orderBy: { id: 'asc' }, take }),
  update: (where, data) => db.payslipFile.updateMany({ where, data }),
}, keyring, companyId);
