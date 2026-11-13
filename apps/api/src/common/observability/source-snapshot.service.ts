import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { TenantContext } from '../tenant/tenant-context';
import type { RequestUser } from '../types/request-user';
import { TenantActivityService } from './tenant-activity.service';

@Injectable()
export class SourceSnapshotService {
  private readonly logger = new Logger(SourceSnapshotService.name);
  constructor(private readonly prisma: PrismaService) {}
  async refreshBatch() {
    // New tenants and pre-rollout tenants are discovered in a bounded batch.
    await this.prisma.$executeRaw(Prisma.sql`INSERT INTO tenant_usage_snapshots(company_id,updated_at)
      SELECT c.id,now() FROM companies c LEFT JOIN tenant_usage_snapshots s ON s.company_id=c.id WHERE s.company_id IS NULL ORDER BY c.id LIMIT 100 ON CONFLICT DO NOTHING`);
    const claimId = randomUUID();
    const claimed = await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<Array<{ company_id: string; generation: bigint }>>(Prisma.sql`SELECT company_id,generation FROM tenant_usage_snapshots
        WHERE (dirty=true OR scanned_at IS NULL OR scanned_at<now()-interval '1 day') AND (lease_expires_at IS NULL OR lease_expires_at<now())
        ORDER BY scanned_at ASC NULLS FIRST,company_id FOR UPDATE SKIP LOCKED LIMIT 10`);
      if (rows.length) await tx.tenantUsageSnapshot.updateMany({ where: { companyId: { in: rows.map((row) => row.company_id) } }, data: { claimId, leaseExpiresAt: new Date(Date.now() + 300000) } });
      return rows;
    });
    let refreshed = 0; let failed = 0;
    for (const row of claimed) {
      await TenantContext.run({ companyId: row.company_id, inRLSTx: false, systemAccess: false }, async () => {
        try {
          const source = await this.prisma.$transaction(async (tx) => {
            // A repeatable-read transaction provides one coherent source snapshot.
            const reader = new TenantActivityService(tx as unknown as PrismaService);
            return reader.collectSourceOverview({ companyId: row.company_id, role: 'ADMIN' } as RequestUser, 90);
          }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 30000 });
          const payload = JSON.parse(JSON.stringify(source)) as Prisma.InputJsonValue;
          const update = { payload, scannedAt: new Date(), claimId: null, leaseExpiresAt: null, failureCount: 0, lastErrorCode: null };
          const stable = await this.prisma.tenantUsageSnapshot.updateMany({ where: { companyId: row.company_id, claimId, generation: row.generation }, data: { ...update, dirty: false } });
          // An invalidation during collection must survive the refresh. The claim
          // token also fences a worker that returns after its lease was replaced.
          if (!stable.count) await this.prisma.tenantUsageSnapshot.updateMany({ where: { companyId: row.company_id, claimId }, data: { ...update, dirty: true } });
          refreshed++;
        } catch {
          failed++;
          await this.prisma.tenantUsageSnapshot.updateMany({ where: { companyId: row.company_id, claimId }, data: { dirty: true, claimId: null, leaseExpiresAt: new Date(Date.now() + 60000), failureCount: { increment: 1 }, lastErrorCode: 'SOURCE_REFRESH_FAILED' } });
          this.logger.warn('Tenant source snapshot refresh failed; previous data retained and marked stale');
        }
      });
    }
    return { claimed: claimed.length, refreshed, failed };
  }
}
