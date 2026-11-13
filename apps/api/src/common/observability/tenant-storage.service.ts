import { BadRequestException, ConflictException, ForbiddenException, HttpException, Injectable } from '@nestjs/common';
import { AuditAction, Prisma } from '@prisma/client';
import { createHash, randomUUID } from 'node:crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { TenantUsageService } from './tenant-usage.service';
import { TenantContext } from '../tenant/tenant-context';
import { runSerializableTxWithRetry } from '../utils/serializable-tx';
import { AuditService } from '../../modules/audit/audit.service';
import { RequestContextStore } from '../context/request-context';
import { quotaDecision } from './usage-policy';
import { resolve } from 'node:path';

export type StorageKind = 'assets' | `assets_${string}` | 'uploads' | `uploads_${string}` | 'exports' | `exports_${string}`;
const epoch = new Date(0);

/** Immutable-object byte accounting. Uncertain external writes keep capacity charged. */
@Injectable()
export class TenantStorageService {
  constructor(private readonly prisma: PrismaService, private readonly usage: TenantUsageService, private readonly audit: AuditService) {}
  static localKind(kind: 'uploads' | 'exports', root: string): StorageKind { return `${kind}_${createHash('sha256').update(resolve(root)).digest('hex')}`; }
  private scope(companyId: string, kind: StorageKind, key: string) {
    if (!companyId || (!['assets', 'uploads', 'exports'].includes(kind) && !/^(assets|uploads|exports)_[0-9a-f]{64}$/.test(kind)) || !key || key.length > 1000 || key.includes('\\') || key.startsWith('/') || key.split('/').some((part) => !part || part === '.' || part === '..') || /[\x00-\x1f]/.test(key)) throw new BadRequestException('Invalid tenant storage key');
    const context = TenantContext.get();
    if (context?.companyId && context.companyId !== companyId && !context.systemAccess) throw new ForbiddenException('Storage tenant does not match authenticated scope');
    return createHash('sha256').update(`${kind}:${key}`).digest('hex');
  }
  async store(companyId: string, kind: StorageKind, key: string, buffer: Buffer, write: () => Promise<unknown>, cleanupDefiniteFailure?: () => Promise<unknown>) {
    const keyHash = this.scope(companyId, kind, key);
    const checksum = createHash('sha256').update(buffer).digest('hex');
    const operationId = randomUUID();
    const quantity = BigInt(buffer.length);
    return TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => {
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
          if (policy && !active) throw new ForbiddenException('Active subscription required for storage consumption');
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
      if (!row) { await remove(); return; } // Legacy object, not previously charged.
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
}
