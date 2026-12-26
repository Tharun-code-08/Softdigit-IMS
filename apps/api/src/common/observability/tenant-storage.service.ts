import { BadRequestException, ConflictException, ForbiddenException, HttpException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction, Prisma } from '@prisma/client';
import { createHash, randomUUID } from 'node:crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { TenantUsageService } from './tenant-usage.service';
import { TenantContext } from '../tenant/tenant-context';
import { runSerializableTxWithRetry } from '../utils/serializable-tx';
import { AuditService } from '../../modules/audit/audit.service';
import { RequestContextStore } from '../context/request-context';
import { quotaDecision } from './usage-policy';
import { isAbsolute, resolve } from 'node:path';
import { memberOf } from '../../common/auth/company-members';

export type StorageKind = 'assets' | `assets_${string}` | 'uploads' | `uploads_${string}` | 'exports' | `exports_${string}` | 'backups' | `backups_${string}`;
const epoch = new Date(0);

/** Immutable-object byte accounting. Uncertain external writes keep capacity charged. */
@Injectable()
export class TenantStorageService {
  constructor(private readonly prisma: PrismaService, private readonly usage: TenantUsageService, private readonly audit: AuditService) {}
  static localKind(kind: 'uploads' | 'exports' | 'backups', root: string): StorageKind { return `${kind}_${createHash('sha256').update(resolve(root)).digest('hex')}`; }
  private scope(companyId: string, kind: StorageKind, key: string) {
    if (!companyId || (!['assets', 'uploads', 'exports', 'backups'].includes(kind) && !/^(assets|uploads|exports|backups)_[0-9a-f]{64}$/.test(kind)) || !key || key.length > 1000 || key.includes('\\') || isAbsolute(key) || /^[A-Za-z]:/.test(key) || key.split('/').some((part) => !part || part === '.' || part === '..') || Array.from(key).some((character) => character.charCodeAt(0) < 32)) throw new BadRequestException('Invalid tenant storage key');
    const context = TenantContext.get();
    if (context?.companyId && context.companyId !== companyId && !context.systemAccess) throw new ForbiddenException('Storage tenant does not match authenticated scope');
    return createHash('sha256').update(`${kind}:${key}`).digest('hex');
  }
  async store(companyId: string, kind: StorageKind, key: string, buffer: Buffer, write: () => Promise<unknown>, cleanupDefiniteFailure?: () => Promise<unknown>, afterPlanEnded = false) {
    const keyHash = this.scope(companyId, kind, key);
    const checksum = createHash('sha256').update(buffer).digest('hex');
    const operationId = randomUUID();
    const quantity = BigInt(buffer.length);
    return TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => {
      if (/^(assets|uploads|exports|backups)_[0-9a-f]{64}$/.test(kind)) await this.assertObjectOwnership(companyId, key, kind);
      let claimed: { id: string; alreadyStored: boolean };
      try {
        claimed = await runSerializableTxWithRetry(this.prisma, async (tx) => {
          const budget = await tx.tenantQuotaBudget.upsert({ where: { companyId_resource_periodStart: { companyId, resource: 'storage_bytes', periodStart: epoch } }, create: { companyId, resource: 'storage_bytes', periodStart: epoch }, update: {} });
          await tx.$queryRaw(Prisma.sql`SELECT id FROM tenant_quota_budgets WHERE id=${budget.id}::uuid AND company_id=${companyId}::uuid FOR UPDATE`);
          const old = await tx.tenantStorageObject.findUnique({ where: { companyId_keyHash: { companyId, keyHash } } });
          if (old) {
            if (old.status === 'ACTIVE' && old.checksum === checksum && old.expectedBytes === quantity) return { id: old.id, alreadyStored: true };
            throw new ConflictException('Object key is immutable or has an unfinished operation; use a new version key');
          }
          const { policies, active } = await this.usage.effectivePolicies(companyId, tx);
          const policy = policies.storage_bytes;
          if (policy && policy.period !== 'lifetime') throw new BadRequestException('Storage capacity requires a lifetime gauge policy');
          if (policy && !active && !afterPlanEnded) throw new ForbiddenException('Active subscription required for storage consumption');
          if (policy?.mode === 'hard' && policy.limit !== null) {
            const baseline = await tx.companySetting.findUnique({ where: { companyId_key: { companyId, key: 'storage-ledger-backfill-v1' } } });
            let initialized = false;
            try { initialized = JSON.parse(baseline?.value ?? 'null')?.state === 'COMPLETE'; } catch { /* Invalid state never grants capacity. */ }
            if (!initialized) throw new HttpException({ code: 'TENANT_STORAGE_RECONCILIATION_REQUIRED', message: 'Historical storage must be verified before applying this hard limit', details: { resource: 'storage_bytes', retryable: false, upgrade_required: false } }, 503);
          }
          const current = await tx.tenantQuotaBudget.findUniqueOrThrow({ where: { id: budget.id } });
          if (policy && quotaDecision(policy, current.committed + current.reserved, quantity).blocked) throw new HttpException({ code: 'TENANT_QUOTA_EXCEEDED', message: 'Storage quota exceeded', details: { resource: 'storage_bytes', used: String(current.committed + current.reserved), limit: policy.limit, remaining: quotaDecision(policy, current.committed + current.reserved, 0n).remaining, resetAt: null, retryable: false, upgrade_required: true } }, 429);
          await tx.tenantQuotaBudget.update({ where: { id: budget.id }, data: { committed: { increment: quantity } } });
          const row = await tx.tenantStorageObject.create({ data: { companyId, keyHash, storageKind: kind, objectKey: key, allocatedBytes: quantity, expectedBytes: quantity, checksum, operationId, correlationId: RequestContextStore.getRequestId(), status: 'WRITING' } });
          return { id: row.id, alreadyStored: false };
        });
      } catch (error) {
        if (error instanceof HttpException && error.getStatus() === 429) await this.audit.logRequired({ companyId, userId: RequestContextStore.get()?.userId, action: AuditAction.CREATE, entityType: 'TENANT_STORAGE_QUOTA_DENIED', newValues: { bytes: buffer.length } });
        throw error;
      }
      if (claimed.alreadyStored) return;
      try {
        await write();
        await this.confirmStored(companyId, claimed.id, operationId);
      } catch (error) {
        // Do not release on an ambiguous remote-write failure: an object may exist.
        await this.prisma.tenantStorageObject.updateMany({ where: { id: claimed.id, companyId, operationId }, data: { status: 'RECOVERY' } });
        if (cleanupDefiniteFailure) {
          try {
            await cleanupDefiniteFailure();
            await this.prisma.tenantStorageObject.updateMany({ where: { id: claimed.id, companyId, operationId, status: 'RECOVERY' }, data: { status: 'DELETING' } });
            await this.finishDeletion(companyId, claimed.id);
          } catch { /* Capacity remains charged until a later verified repair. */ }
        }
        throw error;
      }
    });
  }
  async confirmStored(companyId: string, id: string, operationId: string) {
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw(Prisma.sql`SELECT id FROM tenant_storage_objects WHERE id=${id}::uuid AND company_id=${companyId}::uuid FOR UPDATE`);
      const row = await tx.tenantStorageObject.findFirstOrThrow({ where: { id, companyId, operationId } });
      if (row.status === 'ACTIVE') return;
      if (!['WRITING', 'RECOVERY', 'ACTIVE'].includes(row.status)) throw new ConflictException('Storage operation is no longer writable');
      await tx.tenantStorageObject.updateMany({ where: { id, companyId, operationId }, data: { status: 'ACTIVE' } });
      await this.usage.record({ companyId, eventKey: `storage:${operationId}:stored`, category: 'storage', metric: 'bytes_stored', quantity: Number(row.expectedBytes), correlationId: row.correlationId, dimensions: { jobType: row.storageKind } }, tx);
    });
  }
  async remove(companyId: string, kind: StorageKind, key: string, remove: () => Promise<unknown>) {
    const keyHash = this.scope(companyId, kind, key);
    return TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => {
      const row = await this.prisma.tenantStorageObject.findUnique({ where: { companyId_keyHash: { companyId, keyHash } } });
      if (!row) { await this.assertObjectOwnership(companyId, key, kind); await remove(); return; }
      if (row.status === 'DELETED') return;
      if (!['ACTIVE', 'DELETING'].includes(row.status)) throw new ConflictException('Uncertain storage operation must be reconciled before deletion');
      await this.prisma.tenantStorageObject.updateMany({ where: { id: row.id, companyId, status: 'ACTIVE' }, data: { status: 'DELETING' } });
      await remove();
      await this.finishDeletion(companyId, row.id);
    });
  }
  async finishDeletion(companyId: string, id: string) {
    return runSerializableTxWithRetry(this.prisma, async (tx) => {
      const budget = await tx.tenantQuotaBudget.findUniqueOrThrow({ where: { companyId_resource_periodStart: { companyId, resource: 'storage_bytes', periodStart: epoch } } });
      await tx.$queryRaw(Prisma.sql`SELECT id FROM tenant_quota_budgets WHERE id=${budget.id}::uuid AND company_id=${companyId}::uuid FOR UPDATE`);
      const row = await tx.tenantStorageObject.findFirstOrThrow({ where: { id, companyId } });
      if (row.status === 'DELETED') return;
      if (row.status !== 'DELETING') throw new ConflictException('Object deletion was not confirmed');
      await tx.tenantQuotaBudget.update({ where: { id: budget.id }, data: { committed: { decrement: row.allocatedBytes } } });
      await tx.tenantStorageObject.update({ where: { id }, data: { allocatedBytes: 0, status: 'DELETED' } });
      await this.usage.record({ companyId, eventKey: `storage:${row.operationId}:deleted`, category: 'storage', metric: 'bytes_deleted', quantity: Number(row.allocatedBytes), dimensions: { jobType: row.storageKind } }, tx);
    });
  }
  async assertReadable(companyId: string, kind: StorageKind, key: string) {
    const keyHash = this.scope(companyId, kind, key);
    const row = await this.prisma.tenantStorageObject.findFirst({ where: { companyId, keyHash, status: 'ACTIVE' }, select: { id: true } });
    if (!row) throw new NotFoundException('Verified tenant artifact not found');
  }
  /** Adopt only physically inspected, server-owned historical content. Existing
   * bytes are accounted even when above a new quota; no upload is performed. */
  async adoptVerified(companyId: string, kind: StorageKind, key: string, actual: { bytes: number; checksum: string }) {
    const keyHash = this.scope(companyId, kind, key);
    if (!Number.isSafeInteger(actual.bytes) || actual.bytes < 0 || !/^[a-f0-9]{64}$/.test(actual.checksum)) throw new BadRequestException('Invalid inspected storage content');
    await this.assertObjectOwnership(companyId, key, kind);
    return runSerializableTxWithRetry(this.prisma, async (tx) => {
      const budget = await tx.tenantQuotaBudget.upsert({ where: { companyId_resource_periodStart: { companyId, resource: 'storage_bytes', periodStart: epoch } }, create: { companyId, resource: 'storage_bytes', periodStart: epoch }, update: {} });
      await tx.$queryRaw(Prisma.sql`SELECT id FROM tenant_quota_budgets WHERE id=${budget.id}::uuid AND company_id=${companyId}::uuid FOR UPDATE`);
      const existing = await tx.tenantStorageObject.findUnique({ where: { companyId_keyHash: { companyId, keyHash } } });
      if (existing) return existing.id;
      const operationId = randomUUID();
      const row = await tx.tenantStorageObject.create({ data: { companyId, keyHash, storageKind: kind, objectKey: key, expectedBytes: actual.bytes, allocatedBytes: actual.bytes, checksum: actual.checksum, operationId, status: 'ACTIVE' } });
      await tx.tenantQuotaBudget.update({ where: { id: budget.id }, data: { committed: { increment: actual.bytes } } });
      await this.usage.record({ companyId, eventKey: `storage:${operationId}:initialized`, category: 'storage', metric: 'bytes_initialized', quantity: actual.bytes, dimensions: { jobType: kind } }, tx);
      return row.id;
    });
  }
  /** Verify legacy/domain ownership from source records, not a frontend URL. */
  async assertObjectOwnership(companyId: string, key: string, storageKind?: StorageKind) {
    const [category, owner] = key.split('/');
    if (category === `tenant-${companyId}` || category === 'company-logo' && owner === companyId) return;
    if (storageKind?.startsWith('backups_') && !key.includes('/')) {
      const artifacts = await this.prisma.backupArtifact.findMany({ where: { fileName: key }, take: 2, select: { companyId: true, storagePath: true } });
      if (artifacts.length === 1 && artifacts[0].companyId === companyId && TenantStorageService.localKind('backups', resolve(artifacts[0].storagePath, '..')) === storageKind) return;
    }
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    let authorized = false;
    if (category === 'shop-logo' && uuid.test(owner ?? '')) authorized = !!await this.prisma.shop.findFirst({ where: { id: owner, companyId }, select: { id: true } });
    if (category === 'returns' && uuid.test(owner ?? '')) authorized = !!await this.prisma.supplierReturn.findFirst({ where: { id: owner, shop: { companyId } }, select: { id: true } });
    if (category === 'products' || category === 'avatars') {
      const id = owner?.slice(0, 36);
      if (uuid.test(id ?? '')) authorized = category === 'products'
        ? !!await this.prisma.product.findFirst({ where: { id, companyId }, select: { id: true } })
        : !!await this.prisma.user.findFirst({ where: { id, ...memberOf(companyId, { staff: 'include' }) }, select: { id: true } });
    }
    if (!authorized) throw new ForbiddenException('Storage object is outside the verified tenant namespace');
  }
}
