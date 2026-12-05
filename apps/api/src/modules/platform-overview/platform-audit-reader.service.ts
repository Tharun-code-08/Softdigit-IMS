import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { TenantContext } from '@/common/tenant/tenant-context';
import { PrismaService } from '@/prisma/prisma.service';
import type { PlatformAuditQueryDto } from './platform-overview.dto';

/** Most rows one export holds; the admin narrows the filters for more. */
export const AUDIT_EXPORT_LIMIT = 10_000;
/** The migration that made platform_audit_log the canonical trail (release 0). */
const TRAIL_MIGRATION = '20270223000000_platform_audit_trail';

const SELECT = {
  id: true,
  createdAt: true,
  userId: true,
  adminEmail: true,
  platformAction: true,
  action: true,
  companyId: true,
  entityType: true,
  entityId: true,
  recordCode: true,
  reason: true,
  outcome: true,
  oldValues: true,
  newValues: true,
  requestId: true,
  ipAddress: true,
  user: { select: { name: true } },
} satisfies Prisma.PlatformAuditLogSelect;

/** Bare dates: `to` covers the whole day. */
const endOf = (to: string) => (/^\d{4}-\d{2}-\d{2}$/.test(to) ? new Date(new Date(`${to}T00:00:00.000Z`).getTime() + 86_400_000 - 1) : new Date(to));

/**
 * Reads the platform audit trail. Read-only by design: there is no update or delete here or anywhere, and the table's
 * forced row-level security has no UPDATE or DELETE policy, so the application cannot change a record.
 */
@Injectable()
export class PlatformAuditReaderService {
  constructor(private readonly prisma: PrismaService) {}

  private where(q: PlatformAuditQueryDto): Prisma.PlatformAuditLogWhereInput {
    return {
      ...(q.platformAction ? { platformAction: q.platformAction } : {}),
      ...(q.adminId ? { userId: q.adminId } : {}),
      ...(q.companyId ? { companyId: q.companyId } : {}),
      ...(q.outcome ? { outcome: q.outcome } : {}),
      ...(q.from || q.to ? { createdAt: { ...(q.from ? { gte: new Date(q.from) } : {}), ...(q.to ? { lte: endOf(q.to) } : {}) } } : {}),
    };
  }

  private async withCompanies<T extends { companyId: string | null }>(rows: T[]) {
    const ids = [...new Set(rows.map((r) => r.companyId).filter((id): id is string => Boolean(id)))];
    const companies = ids.length ? await this.prisma.company.findMany({ where: { id: { in: ids } }, select: { id: true, companyName: true, companyCode: true } }) : [];
    const byId = new Map(companies.map((c) => [c.id, c]));
    return rows.map((r) => ({ ...r, company: r.companyId ? (byId.get(r.companyId) ?? null) : null }));
  }

  list(q: PlatformAuditQueryDto) {
    return TenantContext.runWithSystemAccess(async () => {
      const take = q.take ?? 50;
      const rows = await this.prisma.platformAuditLog.findMany({
        where: this.where(q),
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: take + 1,
        ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
        select: SELECT,
      });
      const page = rows.slice(0, take);
      return { items: await this.withCompanies(page), nextCursor: rows.length > take ? page[page.length - 1].id : null };
    });
  }

  /** The filter choices and how far back the trail reaches. */
  meta() {
    return TenantContext.runWithSystemAccess(async () => {
      const [first, actions, admins, migrated] = await Promise.all([
        this.prisma.platformAuditLog.findFirst({ orderBy: { createdAt: 'asc' }, select: { createdAt: true } }),
        this.prisma.platformAuditLog.groupBy({ by: ['platformAction'], _count: { _all: true }, orderBy: { platformAction: 'asc' } }),
        this.prisma.platformAuditLog.groupBy({ by: ['userId'], _count: { _all: true } }),
        // The migration date marks when every platform action started to be written here with its reason and outcome.
        this.prisma.$queryRaw<Array<{ finished_at: Date | null }>>`SELECT finished_at FROM _prisma_migrations WHERE migration_name = ${TRAIL_MIGRATION} LIMIT 1`.catch(() => []),
      ]);
      const names = await this.prisma.user.findMany({ where: { id: { in: admins.map((a) => a.userId) } }, select: { id: true, name: true } });
      return {
        earliestAt: first?.createdAt ?? null,
        completeFrom: migrated[0]?.finished_at ?? null,
        actions: actions.map((a) => ({ platformAction: a.platformAction, count: a._count._all })),
        admins: names.map((n) => ({ id: n.id, name: n.name })),
      };
    });
  }

  /** CSV of the filtered rows, newest first, up to AUDIT_EXPORT_LIMIT. Cells are escaped against spreadsheet formulas. */
  exportCsv(q: PlatformAuditQueryDto) {
    return TenantContext.runWithSystemAccess(async () => {
      const rows = await this.prisma.platformAuditLog.findMany({
        where: this.where(q),
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: AUDIT_EXPORT_LIMIT + 1,
        select: SELECT,
      });
      const truncated = rows.length > AUDIT_EXPORT_LIMIT;
      const items = await this.withCompanies(rows.slice(0, AUDIT_EXPORT_LIMIT));
      const header = ['Time (UTC)', 'Admin', 'Admin email', 'Platform action', 'Outcome', 'Company', 'Company code', 'Entity type', 'Entity id', 'Reason', 'Before', 'After', 'Request id', 'IP address', 'Record id'];
      const lines = items.map((r) => [
        r.createdAt.toISOString(),
        r.user?.name ?? '',
        r.adminEmail,
        r.platformAction,
        r.outcome,
        r.company?.companyName ?? r.companyId ?? '',
        r.company?.companyCode ?? '',
        r.entityType,
        r.entityId ?? '',
        r.reason ?? '',
        r.oldValues == null ? '' : JSON.stringify(r.oldValues),
        r.newValues == null ? '' : JSON.stringify(r.newValues),
        r.requestId ?? '',
        r.ipAddress ?? '',
        r.id,
      ]);
      return { csv: [header, ...lines].map((line) => line.map(csvCell).join(',')).join('\n'), rows: items.length, truncated };
    });
  }
}

export function csvCell(value: string): string {
  // Stop spreadsheets from running stored text as a formula.
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}
