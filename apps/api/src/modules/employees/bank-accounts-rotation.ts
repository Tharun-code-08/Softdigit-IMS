import type { PrismaClient } from '@prisma/client';
import type { Keyring } from '../secret-vault/vault-crypto';
import { rewrapNumbers, type SealedNumber } from './employee-secrets-rotation';

/** Re-seals the account numbers in the lines of the bank accounts, past ones too, that are not under the active vault key. */
export const rewrapBankAccounts = (db: Pick<PrismaClient, 'hrBankAccount' | 'auditLog'>, keyring: Keyring, companyId?: string) => rewrapNumbers(db, {
  entityType: 'HrBankAccount',
  // The query finds only lines with a key, and those have a number.
  find: async (where, take) => (await db.hrBankAccount.findMany({ where, orderBy: { id: 'asc' }, take })).map((line) => ({ ...line, kind: 'BANK_ACCOUNT' }) as SealedNumber),
  update: (where, data) => db.hrBankAccount.updateMany({ where, data }),
}, keyring, companyId);
