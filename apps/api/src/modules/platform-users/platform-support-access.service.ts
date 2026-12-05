import { Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction, Prisma, SupportSessionStatus } from '@prisma/client';
import { TenantContext } from '@/common/tenant/tenant-context';
import type { RequestUser } from '@/common/types/request-user';
import { assertIdempotentPayload, getIdempotentResult, idempotencyFingerprint, lockIdempotencyKey, setIdempotentResult } from '@/common/utils/idempotency';
import { buildMeta, prismaCursorArgs } from '@/common/utils/pagination';
import { PrismaService } from '@/prisma/prisma.service';
import { PlatformAuditService } from '../platform/platform-audit.service';
import { SupportSessionService } from '../support-access/support-session.service';
import type { ListSupportSessionsQueryDto, RequestSupportSessionDto } from './platform-users.dto';

const SCOPE = 'platform-support-access';
/** The only scope support access offers today: read products, nothing else (SupportSessionGuard). */
export const SUPPORT_SCOPE = ['product:read'];
const OPEN: SupportSessionStatus[] = [SupportSessionStatus.APPROVED, SupportSessionStatus.ACTIVE];

const SESSION_SELECT = {
  id: true,
  companyId: true,
  status: true,
  purpose: true,
  justification: true,
  requestedPermissions: true,
  grantedPermissions: true,
  startsAt: true,
  expiresAt: true,
  createdAt: true,
  approvedAt: true,
  activatedAt: true,
  revokedAt: true,
  revocationReason: true,
  rejectedAt: true,
  rejectionReason: true,
  company: { select: { companyCode: true, companyName: true } },
  operator: { select: { id: true, name: true } },
  approvedBy: { select: { name: true } },
  revokedBy: { select: { name: true } },
  _count: { select: { actions: true } },
} satisfies Prisma.SupportSessionSelect;
type Row = Prisma.SupportSessionGetPayload<{ select: typeof SESSION_SELECT }>;

/** An open session whose window has passed is expired, even before anything marks the row. */
function effectiveStatus(row: { status: SupportSessionStatus; expiresAt: Date }, now: Date): SupportSessionStatus {
  return OPEN.includes(row.status) && row.expiresAt <= now ? SupportSessionStatus.EXPIRED : row.status;
}

/**
 * Support access in the Control Center, on top of the existing tenant-approved support sessions: every session across
 * tenants, its recorded reads, starting one with a short window and the fixed read-only scope, and ending any open one.
 * Operator emails are not returned: names are enough here.
 */
@Injectable()
export class PlatformSupportAccessService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SupportSessionService,
    private readonly audit: PlatformAuditService,
  ) {}

  private sys<T>(fn: () => Promise<T>): Promise<T> {
    return TenantContext.runWithSystemAccess(fn);
  }

  private shape(row: Row, now: Date, adminId: string) {
    const { _count, company, operator, approvedBy, revokedBy, ...rest } = row;
    return {
      ...rest,
      status: effectiveStatus(row, now),
      companyCode: company.companyCode,
      companyName: company.companyName,
      operatorName: operator.name,
      mine: operator.id === adminId,
      approvedByName: approvedBy?.name ?? null,
      revokedByName: revokedBy?.name ?? null,
      actionCount: _count.actions,
    };
  }

  list(admin: RequestUser, query: ListSupportSessionsQueryDto) {
    return this.sys(async () => {
      const now = new Date();
      const { take, skip, cursor } = prismaCursorArgs({ take: query.take ?? 25, cursor: query.cursor });
      const where: Prisma.SupportSessionWhereInput = {
        ...(query.companyId ? { companyId: query.companyId } : {}),
        ...(query.mine === 'true' ? { operatorId: admin.id } : {}),
        ...(query.status === 'active' ? { status: { in: OPEN }, expiresAt: { gt: now }, startsAt: { lte: now } } : {}),
        ...(query.status === 'pending' ? { status: SupportSessionStatus.PENDING_APPROVAL, expiresAt: { gt: now } } : {}),
      };
      const rows = await this.prisma.supportSession.findMany({ take, skip, cursor, where, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], select: SESSION_SELECT });
      const { items, meta } = buildMeta(rows, take - 1);
      return { items: items.map((r) => this.shape(r, now, admin.id)), meta };
    });
  }

  /** One session and every read recorded during it, newest first. */
  detail(admin: RequestUser, id: string) {
    return this.sys(async () => {
      const row = await this.prisma.supportSession.findUnique({ where: { id }, select: SESSION_SELECT });
      if (!row) throw new NotFoundException('Support session not found');
      const actions = await this.prisma.supportSessionAction.findMany({
        where: { supportSessionId: id },
        orderBy: { createdAt: 'desc' },
        take: 200,
        select: { id: true, createdAt: true, action: true, resourceType: true, resourceId: true, actor: { select: { name: true } } },
      });
      return {
        session: this.shape(row, new Date(), admin.id),
        actions: actions.map(({ actor, ...a }) => ({ ...a, actorName: actor?.name ?? null })),
      };
    });
  }

  /**
   * Asks the tenant for access through the existing flow (their administrator approves it in the web app), with the
   * fixed read-only scope and a window that starts now. One request per dialog: a repeat returns the first.
   */
  request(admin: RequestUser, dto: RequestSupportSessionDto) {
    const key = `${dto.companyId}:${dto.requestId}`;
    const fingerprint = idempotencyFingerprint({ ...dto });
    return this.sys(async () => {
      const outcome = await this.prisma.$transaction(
        async (tx) => {
          await lockIdempotencyKey(tx, key, SCOPE);
          const prior = await getIdempotentResult<{ fingerprint: string; result: { id: string } }>(tx, key, SCOPE);
          if (prior) {
            assertIdempotentPayload(prior, fingerprint);
            return { replayed: true, id: prior.result.id };
          }
          const startsAt = new Date();
          const created = await this.sessions.request(admin, {
            companyId: dto.companyId,
            purpose: dto.purpose,
            justification: dto.justification,
            requestedPermissions: SUPPORT_SCOPE,
            requestedResources: ['diagnostics'],
            startsAt: startsAt.toISOString(),
            expiresAt: new Date(startsAt.getTime() + dto.durationMinutes * 60_000).toISOString(),
          });
          await setIdempotentResult(tx, key, { fingerprint, result: { id: created.id } } as unknown as Prisma.InputJsonValue, admin.id, SCOPE);
          return { replayed: false, id: created.id };
        },
        { timeout: 20_000 },
      );
      if (!outcome.replayed) {
        await this.audit.logPlatformAction({
          userId: admin.id,
          adminEmail: admin.email,
          companyId: dto.companyId,
          action: 'platform_support_session_request',
          entityType: 'SupportSession',
          entityId: outcome.id,
          auditAction: AuditAction.CREATE,
          reason: dto.justification,
          extra: { purpose: dto.purpose, durationMinutes: dto.durationMinutes, scope: SUPPORT_SCOPE, requestId: dto.requestId },
          // The tenant already gets SUPPORT_SESSION_REQUESTED from the support-session service.
          tenantCopy: false,
        });
      }
      return { ...(await this.detail(admin, outcome.id)).session, replayed: outcome.replayed };
    });
  }

  async end(admin: RequestUser, id: string, reason: string) {
    const ended = await this.sessions.endByPlatform(admin, id, reason);
    await this.sys(() =>
      this.audit.logPlatformAction({
        userId: admin.id,
        adminEmail: admin.email,
        companyId: ended.companyId,
        action: 'platform_support_session_end',
        entityType: 'SupportSession',
        entityId: id,
        auditAction: AuditAction.UPDATE,
        reason,
        oldValues: { status: ended.previousStatus },
        extra: { status: ended.status },
        tenantCopy: false,
      }),
    );
    return { id, status: ended.status };
  }
}
