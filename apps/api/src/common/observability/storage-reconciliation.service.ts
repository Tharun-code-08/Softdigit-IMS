import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ModuleRef } from '@nestjs/core';
import { Prisma } from '@prisma/client';
import * as path from 'node:path';
import { PrismaService } from '../../prisma/prisma.service';
import { TenantStorageService } from './tenant-storage.service';
import { StorageProviderFactory } from '../storage/storage-provider.factory';
import { LocalStorageProvider } from '../storage/local-storage.provider';
import { AttachmentStorage } from '../storage/attachment-storage';
import type { StorageProvider } from '../storage/storage-provider';
import { TenantContext } from '../tenant/tenant-context';
import { OperationalAlertsService } from './operational-alerts.service';
import { runSerializableTxWithRetry } from '../utils/serializable-tx';

@Injectable()
export class StorageReconciliationService {
  private readonly logger = new Logger(StorageReconciliationService.name);
  constructor(private readonly prisma: PrismaService, private readonly storage: TenantStorageService, private readonly config: ConfigService, private readonly modules: ModuleRef, private readonly alerts: OperationalAlertsService) {}
  private provider(kind: string, key: string): Pick<StorageProvider, 'inspectObject' | 'deleteObject'> {
    if (key.includes('\\') || path.isAbsolute(key) || key.split('/').some((part) => !part || part === '.' || part === '..')) throw new Error('Invalid persisted storage key');
    if (kind.startsWith('assets_')) {
      const attachments = this.modules.get(AttachmentStorage, { strict: false });
      if (attachments.kind() === kind) return { inspectObject: (k: string) => attachments.inspect(k), deleteObject: (k: string) => attachments.remove(k) };
      const factory = this.modules.get(StorageProviderFactory, { strict: false });
      if (factory.accountingKind() !== kind) throw new Error('Storage backing configuration changed; old source must be restored for reconciliation');
      return factory.getProvider();
    }
    const category = kind.startsWith('uploads_') ? 'uploads' : kind.startsWith('exports_') ? 'exports' : kind.startsWith('backups_') ? 'backups' : null;
    if (!category) throw new Error('Storage source has no verifiable backing identity');
    const root = this.config.get<string>(category === 'uploads' ? 'UPLOAD_STORAGE_DIR' : category === 'backups' ? 'BACKUP_STORAGE_DIR' : 'EXPORT_STORAGE_DIR', category === 'uploads' ? './storage/uploads' : category === 'backups' ? './storage/backups' : './storage/exports');
    if (TenantStorageService.localKind(category, root) !== kind) throw new Error('Storage directory changed; accounting remains reserved until the old source is available');
    return new LocalStorageProvider(new ConfigService({ UPLOAD_STORAGE_DIR: root }));
  }
  async reconcileBatch() {
    const rows = await this.prisma.tenantStorageObject.findMany({ where: { status: { not: 'DELETED' }, updatedAt: { lt: new Date(Date.now() - 600000) } }, take: 10, orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }] });
    let recovered = 0; let blocked = 0;
    for (const row of rows) {
      try {
        await TenantContext.run({ companyId: row.companyId, inRLSTx: false, systemAccess: false }, async () => {
          const provider = this.provider(row.storageKind, row.objectKey);
          if (!provider.inspectObject) throw new Error('Storage provider cannot verify content integrity');
          const actual = await provider.inspectObject(row.objectKey);
          if (row.status === 'DELETING') {
            if (actual) await provider.deleteObject(row.objectKey);
            await this.storage.finishDeletion(row.companyId, row.id); recovered++; return;
          }
          if (actual && actual.checksum === row.checksum && BigInt(actual.bytes) === row.expectedBytes) {
            if (row.status !== 'ACTIVE') { await this.storage.confirmStored(row.companyId, row.id, row.operationId); recovered++; }
            return;
          }
          // A completed local write that subsequently failed can be definitively
          // absent. An unknown remote write or live WRITING lease is never freed.
          if (!actual && (row.status === 'ACTIVE' || row.status === 'RECOVERY' && provider instanceof LocalStorageProvider)) {
            const marked = await this.prisma.tenantStorageObject.updateMany({ where: { id: row.id, companyId: row.companyId, status: row.status, operationId: row.operationId }, data: { status: 'DELETING' } });
            if (marked.count) { await this.storage.finishDeletion(row.companyId, row.id); recovered++; }
            return;
          }
          if (actual && BigInt(actual.bytes) > row.allocatedBytes) await runSerializableTxWithRetry(this.prisma, async (tx) => {
            const budget = await tx.tenantQuotaBudget.findUniqueOrThrow({ where: { companyId_resource_periodStart: { companyId: row.companyId, resource: 'storage_bytes', periodStart: new Date(0) } } });
            await tx.$queryRaw(Prisma.sql`SELECT id FROM tenant_quota_budgets WHERE id=${budget.id}::uuid AND company_id=${row.companyId}::uuid FOR UPDATE`);
            const current = await tx.tenantStorageObject.findFirstOrThrow({ where: { id: row.id, companyId: row.companyId } });
            if (current.status !== 'DELETED' && BigInt(actual.bytes) > current.allocatedBytes) {
              await tx.tenantQuotaBudget.update({ where: { id: budget.id }, data: { committed: { increment: BigInt(actual.bytes) - current.allocatedBytes } } });
              await tx.tenantStorageObject.update({ where: { id: row.id }, data: { allocatedBytes: actual.bytes, status: 'RECOVERY' } });
            }
          });
          await this.alerts.persist({ companyId: row.companyId, fingerprint: `storage-integrity:${row.id}`, category: 'operational', metric: 'failed_integrity_checks', severity: 'CRITICAL', resource: 'storage_integrity', threshold: 1, observed: 1n, quotaLimit: 1n, periodStart: row.createdAt });
          blocked++;
        });
      } catch (err) {
        blocked++;
        // Which object and why: a changed storage directory, a provider that can't check content, a bad key, or the
        // provider's own error. The object key itself is left out (it can carry a tenant's file name).
        const reason = err instanceof Error ? err.message : String(err);
        this.logger.warn(`Storage verification unavailable for object ${row.id} (${row.storageKind}, company ${row.companyId}); allocated capacity was retained: ${reason}`);
      }
    }
    // Backoff avoids one uncertain object starving the rest of the bounded scan.
    if (rows.length) await this.prisma.tenantStorageObject.updateMany({ where: { id: { in: rows.map((row) => row.id) } }, data: { updatedAt: new Date() } });
    return { checked: rows.length, recovered, blocked };
  }
}
