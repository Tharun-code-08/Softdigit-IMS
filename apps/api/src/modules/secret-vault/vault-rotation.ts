import { AuditAction, type PrismaClient } from '@prisma/client';
import { rewrapPhotoKeys } from '../attendance/punch-photo-rotation';
import { rewrapBankAccounts, rewrapPayChanges } from '../employees/bank-accounts-rotation';
import { rewrapEmployeeSecrets } from '../employees/employee-secrets-rotation';
import { rewrapFaceKeys } from '../hr-face/face-rotation';
import { rewrapDocumentKeys } from '../hr-documents/document-file-rotation';
import { rewrapPayslipKeys } from '../payroll/payslips/payslip-file-rotation';
import { rewrapSecret, VaultUnavailableError, type Keyring } from './vault-crypto';

/** What the rotation reads and writes: the CLI passes a bare PrismaClient, the service its PrismaService. */
export type RotationDb = Pick<PrismaClient, 'tenantSecret' | 'auditLog'> & Partial<Pick<PrismaClient, 'webhookEndpoint' | 'employeeSecret' | 'hrBankAccount' | 'hrPayChange' | 'hrPunchPhoto' | 'hrFace' | 'hrDocumentFile' | 'payslipFile'>>;

export interface RewrapResult {
  /** Secrets now sealed under the active key. */
  readonly rewrapped: number;
  /** Secrets whose value was rotated while this ran; that write already used the active key. */
  readonly changedMeanwhile: number;
  /** Secrets that could not be opened, e.g. because their key is no longer configured. Never their values. */
  readonly failed: readonly { readonly companyId: string; readonly name: string; readonly kekId: string; readonly reason: string }[];
}

/** Rows read per batch, so a large vault is not loaded at once. */
const BATCH = 200;

/**
 * Re-seals every secret that is not under the active master key, so an old key can be removed
 * from SECRET_VAULT_KEYS (#195). Each value is opened with its own key and sealed again under the
 * active one with a fresh data key; the value itself does not change.
 *
 * A row is written only if it still has the key and version it was read with. If the tenant
 * rotated the value in between, that write already used the active key, and this must not put
 * the old value back. Each re-wrap is audited as SECRET_REWRAPPED for the secret's company.
 * `companyId` limits the run to one company; without it, the caller needs access to every tenant.
 */
export async function rewrapStaleSecrets(db: RotationDb, keyring: Keyring, companyId?: string): Promise<RewrapResult> {
  let rewrapped = 0;
  let changedMeanwhile = 0;
  const failed: RewrapResult['failed'][number][] = [];
  const skip = new Set<string>();
  for (;;) {
    const rows = await db.tenantSecret.findMany({
      where: { kekId: { not: keyring.activeId }, ...(companyId ? { companyId } : {}), ...(skip.size ? { id: { notIn: [...skip] } } : {}) },
      select: { id: true, companyId: true, name: true, kekId: true, wrappedKey: true, ciphertext: true, version: true },
      orderBy: { id: 'asc' },
      take: BATCH,
    });
    if (!rows.length) break;
    for (const row of rows) {
      let sealed;
      try {
        sealed = rewrapSecret(keyring, row.companyId, row.name, row);
      } catch (err) {
        // Not retried in this run: skip it from the next batches and report it.
        skip.add(row.id);
        const reason = err instanceof VaultUnavailableError ? err.message : 'it does not open with its key (corrupt or moved)';
        failed.push({ companyId: row.companyId, name: row.name, kekId: row.kekId, reason });
        continue;
      }
      const { count } = await db.tenantSecret.updateMany({ where: { id: row.id, kekId: row.kekId, version: row.version }, data: sealed });
      if (!count) {
        // Rotated meanwhile: that write sealed it, so leave it (and never loop on it).
        skip.add(row.id);
        changedMeanwhile += 1;
        continue;
      }
      rewrapped += 1;
      await db.auditLog.create({
        data: {
          companyId: row.companyId,
          action: AuditAction.SECRET_REWRAPPED,
          entityType: 'TenantSecret',
          entityId: row.id,
          newValues: { name: row.name, version: row.version, fromKey: row.kekId, toKey: keyring.activeId },
          reason: 'vault master key rotation',
        },
      });
    }
  }
  // B6.2b: webhook signing secrets are sealed the same way (company + "webhook:<id>"), on their endpoint rows.
  if (db.webhookEndpoint) {
    const webhooks = await rewrapWebhookSecrets(db as RotationDb & Pick<PrismaClient, 'webhookEndpoint'>, keyring, companyId);
    rewrapped += webhooks.rewrapped;
    changedMeanwhile += webhooks.changedMeanwhile;
    failed.push(...webhooks.failed);
  }
  if (db.employeeSecret) {
    const staff = await rewrapEmployeeSecrets(db as RotationDb & Pick<PrismaClient, 'employeeSecret'>, keyring, companyId);
    rewrapped += staff.rewrapped;
    changedMeanwhile += staff.changedMeanwhile;
    failed.push(...staff.failed);
  }
  if (db.hrBankAccount) {
    const accounts = await rewrapBankAccounts(db as RotationDb & Pick<PrismaClient, 'hrBankAccount'>, keyring, companyId);
    rewrapped += accounts.rewrapped;
    changedMeanwhile += accounts.changedMeanwhile;
    failed.push(...accounts.failed);
  }
  if (db.hrPayChange) {
    const changes = await rewrapPayChanges(db as RotationDb & Pick<PrismaClient, 'hrPayChange'>, keyring, companyId);
    rewrapped += changes.rewrapped;
    changedMeanwhile += changes.changedMeanwhile;
    failed.push(...changes.failed);
  }
  if (db.hrPunchPhoto) {
    const photos = await rewrapPhotoKeys(db as RotationDb & Pick<PrismaClient, 'hrPunchPhoto'>, keyring, companyId);
    rewrapped += photos.rewrapped;
    changedMeanwhile += photos.changedMeanwhile;
    failed.push(...photos.failed);
  }
  if (db.hrFace) {
    const faces = await rewrapFaceKeys(db as RotationDb & Pick<PrismaClient, 'hrFace'>, keyring, companyId);
    rewrapped += faces.rewrapped;
    changedMeanwhile += faces.changedMeanwhile;
    failed.push(...faces.failed);
  }
  if (db.hrDocumentFile) {
    const documents = await rewrapDocumentKeys(db as RotationDb & Pick<PrismaClient, 'hrDocumentFile'>, keyring, companyId);
    rewrapped += documents.rewrapped;
    changedMeanwhile += documents.changedMeanwhile;
    failed.push(...documents.failed);
  }
  if (db.payslipFile) {
    const payslips = await rewrapPayslipKeys(db as RotationDb & Pick<PrismaClient, 'payslipFile'>, keyring, companyId);
    rewrapped += payslips.rewrapped;
    changedMeanwhile += payslips.changedMeanwhile;
    failed.push(...payslips.failed);
  }
  return { rewrapped, changedMeanwhile, failed };
}

/** Re-seals webhook endpoint signing secrets not under the active key (written only if the row still has the key it was read with). */
async function rewrapWebhookSecrets(db: Pick<PrismaClient, 'webhookEndpoint' | 'auditLog'>, keyring: Keyring, companyId?: string): Promise<RewrapResult> {
  let rewrapped = 0;
  let changedMeanwhile = 0;
  const failed: RewrapResult['failed'][number][] = [];
  const skip = new Set<string>();
  for (;;) {
    const rows = await db.webhookEndpoint.findMany({
      where: { secretKekId: { not: keyring.activeId }, ...(companyId ? { companyId } : {}), ...(skip.size ? { id: { notIn: [...skip] } } : {}) },
      select: { id: true, companyId: true, secretKekId: true, secretWrappedKey: true, secretCiphertext: true },
      orderBy: { id: 'asc' },
      take: BATCH,
    });
    if (!rows.length) break;
    for (const row of rows) {
      const name = `webhook:${row.id}`;
      let sealed;
      try {
        sealed = rewrapSecret(keyring, row.companyId, name, { kekId: row.secretKekId, wrappedKey: row.secretWrappedKey, ciphertext: row.secretCiphertext });
      } catch (err) {
        skip.add(row.id);
        failed.push({ companyId: row.companyId, name, kekId: row.secretKekId, reason: err instanceof VaultUnavailableError ? err.message : 'it does not open with its key (corrupt or moved)' });
        continue;
      }
      const { count } = await db.webhookEndpoint.updateMany({
        where: { id: row.id, secretKekId: row.secretKekId, secretCiphertext: row.secretCiphertext },
        data: { secretKekId: sealed.kekId, secretWrappedKey: sealed.wrappedKey, secretCiphertext: sealed.ciphertext },
      });
      if (!count) {
        // The secret was rotated meanwhile (sealed under the active key then).
        skip.add(row.id);
        changedMeanwhile += 1;
        continue;
      }
      rewrapped += 1;
      await db.auditLog.create({
        data: { companyId: row.companyId, action: AuditAction.SECRET_REWRAPPED, entityType: 'WebhookEndpoint', entityId: row.id, newValues: { name, fromKey: row.secretKekId, toKey: keyring.activeId }, reason: 'vault master key rotation' },
      });
    }
  }
  return { rewrapped, changedMeanwhile, failed };
}

/** How many secrets each master key holds (vault secrets, webhook signing secrets, bank and ID numbers of staff, keys of check-in photos, of registered pictures, of documents of staff and of payslips): an old key can be removed once it holds none. */
export async function secretsByKey(db: Pick<PrismaClient, 'tenantSecret'> & Partial<Pick<PrismaClient, 'webhookEndpoint' | 'employeeSecret' | 'hrBankAccount' | 'hrPayChange' | 'hrPunchPhoto' | 'hrFace' | 'hrDocumentFile' | 'payslipFile'>>): Promise<Record<string, number>> {
  const groups = await db.tenantSecret.groupBy({ by: ['kekId'], _count: { _all: true }, orderBy: { kekId: 'asc' } });
  const counts: Record<string, number> = Object.fromEntries(groups.map((g) => [g.kekId, g._count._all]));
  if (db.webhookEndpoint) {
    const webhooks = await db.webhookEndpoint.groupBy({ by: ['secretKekId'], _count: { _all: true }, orderBy: { secretKekId: 'asc' } });
    for (const g of webhooks) counts[g.secretKekId] = (counts[g.secretKekId] ?? 0) + g._count._all;
  }
  if (db.employeeSecret) {
    const staff = await db.employeeSecret.groupBy({ by: ['kekId'], _count: { _all: true }, orderBy: { kekId: 'asc' } });
    for (const g of staff) counts[g.kekId] = (counts[g.kekId] ?? 0) + g._count._all;
  }
  if (db.hrBankAccount) {
    const accounts = await db.hrBankAccount.groupBy({ by: ['kekId'], _count: { _all: true }, orderBy: { kekId: 'asc' } });
    // A line without a number has no key.
    for (const g of accounts) if (g.kekId) counts[g.kekId] = (counts[g.kekId] ?? 0) + g._count._all;
  }
  if (db.hrPayChange) {
    const changes = await db.hrPayChange.groupBy({ by: ['kekId'], _count: { _all: true }, orderBy: { kekId: 'asc' } });
    for (const g of changes) if (g.kekId) counts[g.kekId] = (counts[g.kekId] ?? 0) + g._count._all;
  }
  if (db.hrPunchPhoto) {
    const photos = await db.hrPunchPhoto.groupBy({ by: ['kekId'], _count: { _all: true }, orderBy: { kekId: 'asc' } });
    for (const g of photos) counts[g.kekId] = (counts[g.kekId] ?? 0) + g._count._all;
  }
  if (db.hrFace) {
    const faces = await db.hrFace.groupBy({ by: ['kekId'], _count: { _all: true }, orderBy: { kekId: 'asc' } });
    for (const g of faces) counts[g.kekId] = (counts[g.kekId] ?? 0) + g._count._all;
  }
  if (db.hrDocumentFile) {
    const documents = await db.hrDocumentFile.groupBy({ by: ['kekId'], _count: { _all: true }, orderBy: { kekId: 'asc' } });
    for (const g of documents) counts[g.kekId] = (counts[g.kekId] ?? 0) + g._count._all;
  }
  if (db.payslipFile) {
    const payslips = await db.payslipFile.groupBy({ by: ['kekId'], _count: { _all: true }, orderBy: { kekId: 'asc' } });
    for (const g of payslips) counts[g.kekId] = (counts[g.kekId] ?? 0) + g._count._all;
  }
  return counts;
}
