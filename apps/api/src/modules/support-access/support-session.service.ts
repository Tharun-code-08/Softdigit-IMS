import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { AuditAction, SupportSessionStatus } from '@prisma/client';
import { ConfigService } from '@nestjs/config';
import type { RequestUser } from '../../common/types/request-user';
import { TenantContext } from '../../common/tenant/tenant-context';
import { auditRequestMetadata } from '../../common/utils/audit-context';
import { assertValidPermissions } from '../../common/auth/role-permissions';
import { AuditService } from '../audit/audit.service';
import { WorkspaceNoticesService, formatNoticeTime } from '../email-senders/workspace-notices.service';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateSupportSessionDto } from './dto/support-session.dto';

/**
 * Support access begins with non-PII inventory diagnostics only. Broader
 * capability must be explicitly configured by the platform and then approved
 * by the affected tenant for a specific, time-limited session.
 */
const DEFAULT_DIAGNOSTIC_PERMISSIONS = ['product:read'];
const SAFE_DIAGNOSTIC_PERMISSION = /^product:read$/;

@Injectable()
export class SupportSessionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly config: ConfigService,
    @Optional() @Inject(WorkspaceNoticesService) private readonly notices: WorkspaceNoticesService | null = null,
  ) {}

  /** Email plan slice 6: owners and admins hear when support asks for, gets or loses access. Never fails the action. */
  private tell(
    companyId: string,
    build: (names: Record<string, string>) => Parameters<WorkspaceNoticesService['notify']>[1],
    people: Record<string, string | null | undefined>,
  ): void {
    const notices = this.notices;
    if (!notices) return;
    void (async () => {
      const ids = [...new Set(Object.values(people).filter((id): id is string => !!id))];
      const rows = await TenantContext.runWithSystemAccess(() =>
        this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, email: true } }),
      );
      const names: Record<string, string> = {};
      for (const [key, id] of Object.entries(people)) {
        const row = rows.find((r) => r.id === id);
        names[key] = row?.name?.trim() || row?.email || 'Someone';
      }
      await notices.notify(companyId, build(names));
    })().catch(() => undefined);
  }

  private allowedPermissions() {
    const configured = this.config.get<string>('SUPPORT_SESSION_ALLOWED_PERMISSIONS');
    return new Set((configured ? configured.split(',') : DEFAULT_DIAGNOSTIC_PERMISSIONS)
      .map((v) => v.trim()).filter((v) => SAFE_DIAGNOSTIC_PERMISSION.test(v)));
  }

  async request(operator: RequestUser, dto: CreateSupportSessionDto) {
    assertValidPermissions(dto.requestedPermissions);
    const now = new Date(); const startsAt = new Date(dto.startsAt); const expiresAt = new Date(dto.expiresAt);
    if (Number.isNaN(startsAt.valueOf()) || Number.isNaN(expiresAt.valueOf()) || startsAt >= expiresAt) throw new BadRequestException('A valid support access window is required');
    if (expiresAt.getTime() - startsAt.getTime() > 8 * 60 * 60 * 1000) throw new BadRequestException('Support sessions may not exceed eight hours');
    if (expiresAt <= now) throw new BadRequestException('The support session must end in the future');
    const allowed = this.allowedPermissions();
    const denied = dto.requestedPermissions.filter((permission) => !allowed.has(permission));
    if (denied.length) throw new ForbiddenException(`Requested permissions are not available to the support role: ${denied.join(', ')}`);

    const company = await TenantContext.runWithSystemAccess(() => this.prisma.company.findUnique({ where: { id: dto.companyId }, select: { id: true } }));
    if (!company) throw new NotFoundException('Tenant not found');
    const session = await TenantContext.runWithSystemAccess(() => this.prisma.supportSession.create({ data: {
      companyId: dto.companyId, operatorId: operator.id, justification: dto.justification.trim(), purpose: dto.purpose.trim(),
      requestedPermissions: dto.requestedPermissions, requestedResources: dto.requestedResources,
      startsAt, expiresAt, status: SupportSessionStatus.PENDING_APPROVAL,
    } }));
    // The operator's request is scoped to their own company: the tenant's row needs system access (RLS).
    await TenantContext.runWithSystemAccess(() => this.audit.logRequired({ companyId: dto.companyId, userId: operator.id, action: AuditAction.SUPPORT_SESSION_REQUESTED, entityType: 'SupportSession', entityId: session.id, reason: dto.justification.trim(), metadata: { purpose: dto.purpose.trim(), requestedPermissions: dto.requestedPermissions, requestedResources: dto.requestedResources, window: { startsAt, expiresAt }, ...auditRequestMetadata() } }));
    this.tell(dto.companyId, (n) => ({
      type: 'support_requested',
      operatorName: n.operator,
      purpose: dto.purpose.trim(),
      justification: dto.justification.trim(),
      startsAt: formatNoticeTime(startsAt),
      expiresAt: formatNoticeTime(expiresAt),
    }), { operator: operator.id });
    return session;
  }

  async listForTenant(user: RequestUser, page = 1, limit = 25) {
    if (!user.companyId) throw new ForbiddenException('Tenant scope is required');
    const safePage = Math.max(1, page); const safeLimit = Math.min(100, Math.max(1, limit));
    const where = { companyId: user.companyId };
    const [data, total] = await Promise.all([
      this.prisma.supportSession.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (safePage - 1) * safeLimit, take: safeLimit, include: { operator: { select: { id: true, name: true, email: true } }, approvedBy: { select: { id: true, name: true, email: true } } } }),
      this.prisma.supportSession.count({ where }),
    ]);
    return { data, pagination: { page: safePage, limit: safeLimit, total } };
  }

  async listForOperator(operator: RequestUser, page = 1, limit = 25) {
    const safePage = Math.max(1, page); const safeLimit = Math.min(100, Math.max(1, limit));
    const where = { operatorId: operator.id };
    const [rows, total] = await TenantContext.runWithSystemAccess(() => Promise.all([
      this.prisma.supportSession.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (safePage - 1) * safeLimit, take: safeLimit, include: { company: { select: { id: true, companyName: true } }, approvedBy: { select: { id: true, name: true, email: true } } } }),
      this.prisma.supportSession.count({ where }),
    ]));
    // The web app shows the tenant as `company.name`; the column is company_name.
    const data = rows.map(({ company, ...row }) => ({ ...row, company: company ? { id: company.id, name: company.companyName } : null }));
    return { data, pagination: { page: safePage, limit: safeLimit, total } };
  }

  async approve(tenantAdmin: RequestUser, id: string) {
    if (!tenantAdmin.companyId) throw new ForbiddenException('Tenant scope is required');
    const session = await this.prisma.supportSession.findFirst({ where: { id, companyId: tenantAdmin.companyId } });
    if (!session) throw new NotFoundException('Support session not found');
    if (session.operatorId === tenantAdmin.id) throw new ForbiddenException('An operator cannot approve their own support request');
    if (session.status !== SupportSessionStatus.PENDING_APPROVAL) throw new BadRequestException('This support session is not awaiting approval');
    const grantedPermissions = (session.requestedPermissions as string[]).filter((permission) => this.allowedPermissions().has(permission));
    const updated = await this.prisma.supportSession.update({ where: { id }, data: { status: SupportSessionStatus.APPROVED, approvedAt: new Date(), approvedById: tenantAdmin.id, grantedPermissions } });
    await this.audit.logRequired({ companyId: tenantAdmin.companyId, userId: tenantAdmin.id, action: AuditAction.SUPPORT_SESSION_APPROVED, entityType: 'SupportSession', entityId: id, metadata: { operatorId: session.operatorId, grantedPermissions, ...auditRequestMetadata() } });
    this.tell(tenantAdmin.companyId, (n) => ({
      type: 'support_approved',
      operatorName: n.operator,
      approvedBy: n.approver,
      startsAt: formatNoticeTime(session.startsAt),
      expiresAt: formatNoticeTime(session.expiresAt),
    }), { operator: session.operatorId, approver: tenantAdmin.id });
    return updated;
  }

  async reject(tenantAdmin: RequestUser, id: string, reason?: string) {
    if (!tenantAdmin.companyId) throw new ForbiddenException('Tenant scope is required');
    const session = await this.prisma.supportSession.findFirst({ where: { id, companyId: tenantAdmin.companyId } });
    if (!session) throw new NotFoundException('Support session not found');
    if (session.status !== SupportSessionStatus.PENDING_APPROVAL) throw new BadRequestException('This support session is not awaiting approval');
    const updated = await this.prisma.supportSession.update({ where: { id }, data: { status: SupportSessionStatus.REJECTED, rejectedAt: new Date(), rejectionReason: reason?.trim() ?? null } });
    await this.audit.logRequired({ companyId: tenantAdmin.companyId, userId: tenantAdmin.id, action: AuditAction.SUPPORT_SESSION_REJECTED, entityType: 'SupportSession', entityId: id, reason, metadata: { operatorId: session.operatorId, ...auditRequestMetadata() } });
    return updated;
  }

  async revoke(tenantAdmin: RequestUser, id: string, reason?: string) {
    if (!tenantAdmin.companyId) throw new ForbiddenException('Tenant scope is required');
    const session = await this.prisma.supportSession.findFirst({ where: { id, companyId: tenantAdmin.companyId } });
    if (!session) throw new NotFoundException('Support session not found');
    if (!([SupportSessionStatus.APPROVED, SupportSessionStatus.ACTIVE] as SupportSessionStatus[]).includes(session.status)) throw new BadRequestException('Only approved or active sessions can be revoked');
    const updated = await this.prisma.supportSession.update({ where: { id }, data: { status: SupportSessionStatus.REVOKED, revokedAt: new Date(), revokedById: tenantAdmin.id, revocationReason: reason?.trim() ?? null } });
    await this.audit.logRequired({ companyId: tenantAdmin.companyId, userId: tenantAdmin.id, action: AuditAction.SUPPORT_SESSION_REVOKED, entityType: 'SupportSession', entityId: id, reason, metadata: { operatorId: session.operatorId, ...auditRequestMetadata() } });
    this.tell(tenantAdmin.companyId, (n) => ({
      type: 'support_ended',
      operatorName: n.operator,
      endedBy: n.revoker,
      byWorkspace: true,
    }), { operator: session.operatorId, revoker: tenantAdmin.id });
    return updated;
  }

  async activate(operator: RequestUser, id: string) {
    const grant = await this.resolveActive(operator.id, id);
    return { id, status: SupportSessionStatus.ACTIVE, ...grant };
  }

  async end(operator: RequestUser, id: string) {
    const session = await TenantContext.runWithSystemAccess(() => this.prisma.supportSession.findFirst({ where: { id, operatorId: operator.id }, select: { companyId: true } }));
    if (!session) throw new ForbiddenException('Support session cannot be ended');
    const result = await TenantContext.runWithSystemAccess(() => this.prisma.supportSession.updateMany({
      where: { id, operatorId: operator.id, status: { in: [SupportSessionStatus.APPROVED, SupportSessionStatus.ACTIVE] } },
      data: { status: SupportSessionStatus.REVOKED, revokedAt: new Date(), revokedById: operator.id, revocationReason: 'Ended by support operator' },
    }));
    if (result.count !== 1) throw new ForbiddenException('Support session cannot be ended');
    // The operator's request is scoped to their own company: the tenant's row needs system access (RLS).
    await TenantContext.runWithSystemAccess(() => this.audit.logRequired({ companyId: session.companyId, userId: operator.id, action: AuditAction.SUPPORT_SESSION_REVOKED, entityType: 'SupportSession', entityId: id, reason: 'Ended by support operator', metadata: auditRequestMetadata() }));
    this.tell(session.companyId, (n) => ({
      type: 'support_ended',
      operatorName: n.operator,
      endedBy: n.operator,
      byWorkspace: false,
    }), { operator: operator.id });
    return { id, status: SupportSessionStatus.REVOKED };
  }

  /**
   * Control Center: any platform admin may end any support session that is still open (pending, approved or active),
   * not only their own, with a reason. The tenant is told, as when the operator ends it.
   */
  async endByPlatform(admin: RequestUser, id: string, reason: string) {
    const open = [SupportSessionStatus.PENDING_APPROVAL, SupportSessionStatus.APPROVED, SupportSessionStatus.ACTIVE];
    const session = await TenantContext.runWithSystemAccess(() => this.prisma.supportSession.findUnique({ where: { id }, select: { companyId: true, operatorId: true, status: true } }));
    if (!session) throw new NotFoundException('Support session not found');
    const result = await TenantContext.runWithSystemAccess(() => this.prisma.supportSession.updateMany({
      where: { id, status: { in: open } },
      data: { status: SupportSessionStatus.REVOKED, revokedAt: new Date(), revokedById: admin.id, revocationReason: reason.trim() },
    }));
    if (result.count !== 1) throw new ConflictException({ code: 'SUPPORT_SESSION_CLOSED', message: 'This support session has already ended.' });
    await TenantContext.runWithSystemAccess(() => this.audit.logRequired({ companyId: session.companyId, userId: admin.id, action: AuditAction.SUPPORT_SESSION_REVOKED, entityType: 'SupportSession', entityId: id, reason: reason.trim(), metadata: { previousStatus: session.status, ...auditRequestMetadata() } }));
    this.tell(session.companyId, (n) => ({
      type: 'support_ended',
      operatorName: n.operator,
      endedBy: n.admin,
      byWorkspace: false,
    }), { operator: session.operatorId, admin: admin.id });
    return { id, status: SupportSessionStatus.REVOKED, previousStatus: session.status, companyId: session.companyId };
  }

  async auditHistory(tenantAdmin: RequestUser, page = 1, limit = 25) {
    if (!tenantAdmin.companyId) throw new ForbiddenException('Tenant scope is required');
    const safePage = Math.max(1, page); const safeLimit = Math.min(100, Math.max(1, limit));
    const where = { companyId: tenantAdmin.companyId };
    const [data, total] = await Promise.all([
      this.prisma.supportSessionAction.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (safePage - 1) * safeLimit, take: safeLimit, include: { actor: { select: { id: true, name: true, email: true } }, session: { select: { purpose: true, justification: true, startsAt: true, expiresAt: true } } } }),
      this.prisma.supportSessionAction.count({ where }),
    ]);
    return { data, pagination: { page: safePage, limit: safeLimit, total } };
  }

  async resolveActive(operatorId: string, id: string) {
    const now = new Date();
    const session = await TenantContext.runWithSystemAccess(() => this.prisma.supportSession.findFirst({ where: { id, operatorId }, select: { id: true, companyId: true, status: true, startsAt: true, expiresAt: true, grantedPermissions: true } }));
    if (!session) throw new ForbiddenException('Support session is not available to this operator');
    if (session.expiresAt <= now) {
      if (([SupportSessionStatus.APPROVED, SupportSessionStatus.ACTIVE] as SupportSessionStatus[]).includes(session.status)) {
        const expired = await TenantContext.runWithSystemAccess(() => this.prisma.supportSession.updateMany({ where: { id, status: { in: [SupportSessionStatus.APPROVED, SupportSessionStatus.ACTIVE] } }, data: { status: SupportSessionStatus.EXPIRED } }));
        if (expired.count > 0) {
          // The operator's request is scoped to their own company: the tenant's row needs system access (RLS).
          await TenantContext.runWithSystemAccess(() => this.audit.logRequired({ companyId: session.companyId, userId: operatorId, action: AuditAction.SUPPORT_SESSION_EXPIRED, entityType: 'SupportSession', entityId: id, metadata: { window: { startsAt: session.startsAt, expiresAt: session.expiresAt }, ...auditRequestMetadata() } }));
        }
      }
      throw new ForbiddenException('Support session has expired');
    }
    if (session.startsAt > now || !([SupportSessionStatus.APPROVED, SupportSessionStatus.ACTIVE] as SupportSessionStatus[]).includes(session.status)) throw new ForbiddenException('Support session is not active');
    if (session.status === SupportSessionStatus.APPROVED) {
      await TenantContext.runWithSystemAccess(() => this.prisma.supportSession.updateMany({ where: { id, status: SupportSessionStatus.APPROVED }, data: { status: SupportSessionStatus.ACTIVE, activatedAt: now } }));
      // The operator's request is scoped to their own company: the tenant's row needs system access (RLS).
      await TenantContext.runWithSystemAccess(() => this.audit.logRequired({ companyId: session.companyId, userId: operatorId, action: AuditAction.SUPPORT_SESSION_ACTIVATED, entityType: 'SupportSession', entityId: id, metadata: auditRequestMetadata() }));
    }
    const shops = await TenantContext.runWithSystemAccess(() => this.prisma.shop.findMany({ where: { companyId: session.companyId }, select: { id: true } }));
    const granted = Array.isArray(session.grantedPermissions) ? session.grantedPermissions.filter((value): value is string => typeof value === 'string' && this.allowedPermissions().has(value)) : [];
    return { companyId: session.companyId, permissions: granted, shopIds: shops.map((shop) => shop.id) };
  }

  async recordAction(input: { sessionId: string; companyId: string; actorId: string; action: string; resourceType?: string; resourceId?: string }) {
    const ctx = auditRequestMetadata();
    const session = await this.prisma.supportSession.findFirst({
      where: { id: input.sessionId, companyId: input.companyId },
      select: { justification: true, purpose: true, startsAt: true, expiresAt: true },
    });
    if (!session) throw new ForbiddenException('Support session audit context is no longer available');
    const evidence = {
      supportSessionId: input.sessionId,
      justification: session.justification,
      purpose: session.purpose,
      window: { startsAt: session.startsAt, expiresAt: session.expiresAt },
      affectedData: { resourceType: input.resourceType, resourceId: input.resourceId },
      requestId: ctx.requestId,
      userAgent: ctx.userAgent,
    };
    await this.prisma.supportSessionAction.create({ data: { supportSessionId: input.sessionId, companyId: input.companyId, actorId: input.actorId, action: input.action, resourceType: input.resourceType, resourceId: input.resourceId, sourceIp: ctx.ipAddress, metadata: evidence } });
    await this.audit.logRequired({ companyId: input.companyId, userId: input.actorId, action: AuditAction.SUPPORT_ACTION, entityType: input.resourceType ?? 'SupportAccess', entityId: input.resourceId, reason: session.justification, metadata: { action: input.action, ...evidence, ipAddress: ctx.ipAddress } });
  }
}
