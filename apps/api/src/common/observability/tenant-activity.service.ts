import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { PrismaService } from '../../prisma/prisma.service';
import type { RequestUser } from '../types/request-user';
import { requireCompanyId } from '../utils/shop-scope';
import { usageFromDays } from './usage-policy';
import { memberOf } from '../../common/auth/company-members';

const operationQuery = z.strictObject({
  days: z.coerce.number().int().min(1).max(90).default(7), limit: z.coerce.number().int().min(1).max(100).default(50),
  category: z.enum(['job', 'workflow', 'integration']).optional(),
  status: z.enum(['QUEUED', 'RUNNING', 'COMPLETED', 'RETRYING', 'FAILED', 'CANCELLED', 'STALE']).optional(),
  correlationId: z.uuid().optional(), after: z.uuid().optional(),
});

@Injectable()
export class TenantActivityService {
  constructor(private readonly prisma: PrismaService) {}
  private scope(user: RequestUser, days: number) {
    if (!['OWNER', 'ADMIN'].includes(user.role) || user.supportSessionId) throw new ForbiddenException('Organisation administrator required');
    if (!Number.isInteger(days) || days < 1 || days > 90) throw new BadRequestException('days must be 1-90');
    const from = usageFromDays(days);
    return { companyId: requireCompanyId(user), from };
  }
  async collectStorage(user: RequestUser, days = 7) {
    const { companyId, from } = this.scope(user, days);
    const [categories, largest, growth, registry, coverage] = await Promise.all([
      this.prisma.tenantStorageObject.groupBy({ by: ['storageKind', 'status'], where: { companyId, status: { not: 'DELETED' } }, _sum: { allocatedBytes: true }, _count: { _all: true } }),
      this.prisma.tenantStorageObject.findMany({ where: { companyId, status: { not: 'DELETED' } }, orderBy: [{ allocatedBytes: 'desc' }, { id: 'asc' }], take: 10, select: { id: true, storageKind: true, status: true, allocatedBytes: true, createdAt: true } }),
      this.prisma.tenantUsageAggregate.groupBy({ by: ['bucket', 'metric'], where: { companyId, category: 'storage', metric: { in: ['bytes_stored', 'bytes_deleted'] }, bucket: { gte: from } }, _sum: { quantity: true }, orderBy: { bucket: 'asc' }, take: 5000 }),
      this.prisma.documentRegistry.aggregate({ where: { tenantId: companyId, status: 'COMPLETED' }, _sum: { fileSizeBytes: true } }),
      this.prisma.companySetting.findUnique({ where: { companyId_key: { companyId, key: 'storage-ledger-backfill-v1' } }, select: { value: true } }),
    ]);
    let initialized = false;
    try { initialized = JSON.parse(coverage?.value ?? 'null')?.state === 'COMPLETE'; } catch { /* Report unknown coverage, never fabricate completeness. */ }
    return {
      allocatedBytes: String(categories.reduce((sum, row) => sum + (row._sum.allocatedBytes ?? 0n), 0n)),
      verifiedActiveBytes: String(categories.filter((row) => row.status === 'ACTIVE').reduce((sum, row) => sum + (row._sum.allocatedBytes ?? 0n), 0n)),
      pendingObjects: categories.filter((row) => row.status !== 'ACTIVE').reduce((sum, row) => sum + row._count._all, 0),
      coverage: initialized ? 'initialized' : 'historical-initialization-required',
      registryRecordedDocumentBytes: String(registry._sum.fileSizeBytes ?? 0),
      categories: categories.map((row) => ({ category: row.storageKind.split('_')[0], status: row.status, objects: row._count._all, allocatedBytes: String(row._sum.allocatedBytes ?? 0n) })),
      largest: largest.map((row) => ({ id: row.id, category: row.storageKind.split('_')[0], status: row.status, allocatedBytes: String(row.allocatedBytes), createdAt: row.createdAt })),
      growth: growth.map((row) => ({ bucket: row.bucket, metric: row.metric, bytes: String(row._sum.quantity ?? 0n) })),
    };
  }
  /** Background-only source reconciliation; public reads use the persisted snapshot. */
  async collectSourceOverview(user: RequestUser, days = 90) {
    const { companyId, from } = this.scope(user, days);
    const documents = [
      ['invoices', 'invoice_header'], ['sales_orders', 'sales_order_header'], ['purchase_orders', 'purchase_order_header'],
      ['goods_receipts', 'goods_receipt_header'], ['goods_issues', 'goods_issue_header'], ['supplier_returns', 'supplier_returns'], ['credit_notes', 'credit_notes'],
    ] as const;
    const queries = documents.map(([kind, table]) => Prisma.sql`SELECT ${kind}::text AS kind,date_trunc('day',h.created_at,'UTC') AS day,COUNT(*)::bigint AS quantity,MAX(h.created_at) AS last_created FROM ${Prisma.raw(table)} h JOIN shops s ON s.id=h.shop_id WHERE s.company_id=${companyId}::uuid AND h.created_at>=${from.toISOString()}::timestamptz GROUP BY day`);
    const [storage, users, recentUsers, latestLogin, states, executions, integrations, connections, dailyDocuments, latestUsage, userLoginDays] = await Promise.all([
      this.collectStorage(user, days),
      this.prisma.user.groupBy({ by: ['isActive'], where: { ...memberOf(companyId), deletedAt: null }, _count: { _all: true } }),
      this.prisma.user.count({ where: { ...memberOf(companyId), deletedAt: null, isActive: true, lastLoginAt: { gte: from } } }),
      this.prisma.user.aggregate({ where: { ...memberOf(companyId), deletedAt: null }, _max: { lastLoginAt: true } }),
      this.prisma.tenantOperation.groupBy({ by: ['category', 'status'], where: { companyId }, _count: { _all: true } }),
      this.prisma.tenantUsageAggregate.groupBy({ by: ['category', 'metric'], where: { companyId, category: { in: ['job', 'workflow', 'integration'] }, bucket: { gte: from } }, _sum: { quantity: true, durationMs: true } }),
      this.prisma.$queryRaw<Array<{ day: Date; status: string; count: bigint; attempts: bigint; last_updated_at: Date }>>(Prisma.sql`SELECT date_trunc('day',created_at,'UTC') AS day,status,COUNT(*)::bigint AS count,SUM(attempts)::bigint AS attempts,MAX(updated_at) AS last_updated_at FROM connector_executions WHERE company_id=${companyId}::uuid AND created_at>=${from.toISOString()}::timestamptz GROUP BY day,status`),
      this.prisma.integrationConnection.findMany({ where: { companyId }, orderBy: { id: 'asc' }, take: 51, select: { id: true, kind: true, lastTestOk: true, lastTestedAt: true } }),
      this.prisma.$queryRaw<Array<{ kind: string; day: Date; quantity: bigint; last_created: Date }>>(Prisma.join(queries, ' UNION ALL ')),
      this.prisma.tenantUsageEvent.findFirst({ where: { companyId }, orderBy: { occurredAt: 'desc' }, select: { occurredAt: true } }),
      this.prisma.$queryRaw<Array<{ day: Date; count: bigint }>>(Prisma.sql`SELECT date_trunc('day',u.last_login_at,'UTC') AS day,COUNT(*)::bigint AS count FROM users u JOIN company_memberships m ON m.user_id=u.id AND m.company_id=${companyId}::uuid AND m.status='ACTIVE' JOIN roles r ON r.id=m.role_id AND r.name<>'STAFF' WHERE u.deleted_at IS NULL AND u.is_active=true AND u.last_login_at>=${from.toISOString()}::timestamptz GROUP BY day`),
    ]);
    const activities = [latestLogin._max.lastLoginAt, latestUsage?.occurredAt, ...dailyDocuments.map((row) => row.last_created)].filter((value): value is Date => value instanceof Date);
    return { from, storage,
      users: { total: users.reduce((sum, row) => sum + row._count._all, 0), enabled: users.find((row) => row.isActive)?._count._all ?? 0, disabled: users.find((row) => !row.isActive)?._count._all ?? 0, recentActive: recentUsers },
      lastActivityAt: activities.length ? new Date(Math.max(...activities.map((value) => value.getTime()))) : null,
      operationStates: states.map((row) => ({ category: row.category, status: row.status, count: row._count._all })),
      executions: executions.map((row) => ({ category: row.category, metric: row.metric, quantity: String(row._sum.quantity ?? 0n), durationMs: String(row._sum.durationMs ?? 0n) })),
      integrationDaily: integrations.map((row) => ({ day: row.day, status: row.status, count: String(row.count), attempts: String(row.attempts), lastUpdatedAt: row.last_updated_at })),
      userLoginDays: userLoginDays.map((row) => ({ day: row.day, count: String(row.count) })),
      connections: connections.slice(0, 50), connectionsTruncated: connections.length > 50,
      documentActivity: { definition: 'Created headers, including drafts and cancelled documents; not sales or financial totals.', total: String(dailyDocuments.reduce((sum, row) => sum + row.quantity, 0n)), daily: dailyDocuments.map((row) => ({ kind: row.kind, day: row.day, count: String(row.quantity) })) },
    };
  }

  async storage(user: RequestUser, days = 7) {
    const { companyId, from } = this.scope(user, days);
    const [snapshot, budget] = await Promise.all([
      this.prisma.tenantUsageSnapshot.findUnique({ where: { companyId } }),
      this.prisma.tenantQuotaBudget.findUnique({ where: { companyId_resource_periodStart: { companyId, resource: 'storage_bytes', periodStart: new Date(0) } } }),
    ]);
    const payload = snapshot?.payload as unknown as Awaited<ReturnType<TenantActivityService['collectSourceOverview']>> | null;
    return { ...(payload?.storage ?? { verifiedActiveBytes: null, pendingObjects: null, coverage: 'historical-initialization-required', registryRecordedDocumentBytes: null, categories: [], largest: [], growth: [] }),
      allocatedBytes: String(budget?.committed ?? 0n),
      growth: payload?.storage.growth.filter((row) => Date.parse(String(row.bucket)) >= from.getTime()) ?? [],
      snapshot: { ready: !!payload, scannedAt: snapshot?.scannedAt ?? null, dirty: snapshot?.dirty ?? true, error: snapshot?.lastErrorCode ?? null },
    };
  }

  async overview(user: RequestUser, days = 7) {
    const { companyId, from } = this.scope(user, days);
    const [snapshot, storage, executions] = await Promise.all([
      this.prisma.tenantUsageSnapshot.findUnique({ where: { companyId } }), this.storage(user, days),
      this.prisma.tenantUsageAggregate.groupBy({ by: ['category', 'metric'], where: { companyId, category: { in: ['job', 'workflow', 'integration'] }, bucket: { gte: from } }, _sum: { quantity: true, durationMs: true } }),
    ]);
    const payload = snapshot?.payload as unknown as Awaited<ReturnType<TenantActivityService['collectSourceOverview']>> | null;
    const daily = payload?.documentActivity.daily.filter((row) => Date.parse(String(row.day)) >= from.getTime()) ?? [];
    const integrations = new Map<string, { status: string; count: string; attempts: string; lastUpdatedAt: Date }>();
    for (const row of payload?.integrationDaily ?? []) if (Date.parse(String(row.day)) >= from.getTime()) {
      const previous = integrations.get(row.status);
      integrations.set(row.status, { status: row.status, count: String(BigInt(previous?.count ?? 0) + BigInt(row.count)), attempts: String(BigInt(previous?.attempts ?? 0) + BigInt(row.attempts)), lastUpdatedAt: !previous || Date.parse(String(row.lastUpdatedAt)) > Date.parse(String(previous.lastUpdatedAt)) ? row.lastUpdatedAt : previous.lastUpdatedAt });
    }
    return { from, snapshot: { ready: !!payload, scannedAt: snapshot?.scannedAt ?? null, dirty: snapshot?.dirty ?? true, error: snapshot?.lastErrorCode ?? null }, storage,
      users: payload ? { ...payload.users, recentActive: (payload.userLoginDays ?? []).filter((row) => Date.parse(String(row.day)) >= from.getTime()).reduce((total, row) => total + Number(row.count), 0) } : null,
      lastActivityAt: payload?.lastActivityAt ?? null, operationStates: payload?.operationStates ?? [],
      executions: executions.map((row) => ({ category: row.category, metric: row.metric, quantity: String(row._sum.quantity ?? 0n), durationMs: String(row._sum.durationMs ?? 0n) })),
      integrations: [...integrations.values()], connections: payload?.connections ?? [], connectionsTruncated: payload?.connectionsTruncated ?? false,
      documentActivity: { definition: payload?.documentActivity.definition ?? 'Current recorded document headers by creation date.', total: payload ? String(daily.reduce((total, row) => total + BigInt(row.count), 0n)) : null, daily },
    };
  }
  async operations(user: RequestUser, query: unknown) {
    const parsed = operationQuery.safeParse(query);
    if (!parsed.success) throw new BadRequestException('Invalid operation filters or pagination');
    const { days, limit, category, status, correlationId, after } = parsed.data;
    const { companyId, from } = this.scope(user, days);
    const cursor = after ? await this.prisma.tenantOperation.findFirst({ where: { id: after, companyId }, select: { id: true, queuedAt: true } }) : null;
    if (after && !cursor) throw new ForbiddenException('Operation cursor is outside your organisation');
    const rows = await this.prisma.tenantOperation.findMany({ where: { companyId, category, status, correlationId, queuedAt: { gte: from }, ...(cursor ? { OR: [{ queuedAt: { lt: cursor.queuedAt } }, { queuedAt: cursor.queuedAt, id: { lt: cursor.id } }] } : {}) }, orderBy: [{ queuedAt: 'desc' }, { id: 'desc' }], take: limit + 1,
      select: { id: true, operationKey: true, category: true, jobType: true, status: true, attempts: true, correlationId: true, queuedAt: true, startedAt: true, finishedAt: true, heartbeatAt: true, durationMs: true },
    });
    return { items: rows.slice(0, limit), nextCursor: rows.length > limit ? rows[limit - 1].id : null };
  }
}
