import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuditAction, PlatformNotificationCategory, PlatformNotificationSeverity, Prisma, type PlatformIncident } from '@prisma/client';
import { TenantContext } from '../../common/tenant/tenant-context';
import type { RequestUser } from '../../common/types/request-user';
import { PrismaService } from '../../prisma/prisma.service';
import { PlatformNotificationService } from '../platform-notifications/platform-notification.service';
import { parsePlatformAdminEmailsFromConfig } from '../platform/platform-admin.util';
import { PlatformAuditService, type PlatformAuditAction } from '../platform/platform-audit.service';
import { runOnce } from '../platform/platform-once';
import type {
  AssignIncidentDto,
  CreateIncidentDto,
  EditIncidentDto,
  IncidentActionDto,
  IncidentLinksDto,
  IncidentReviewDto,
  IncidentStatus,
  IncidentStatusDto,
  PublishUpdateDto,
  ScheduleMaintenanceDto,
} from './platform-incidents.dto';

const SCOPE = 'platform-incidents';
const PAGE = 30;
/** Resolved incidents stay on the customer banner this long, so people see that it is over. */
export const RESOLVED_NOTICE_HOURS = 24;
/** Maintenance is announced this far ahead. */
export const MAINTENANCE_NOTICE_DAYS = 7;
const MAX_MAINTENANCE_HOURS = 7 * 24;
const MAX_MAINTENANCE_LEAD_DAYS = 90;

/**
 * Status changes an incident may make. Any active status may move to any other; a resolved incident can only be
 * reopened (to investigating). Pure, so the rules are easy to test.
 */
export function canMove(from: string, to: IncidentStatus): boolean {
  if (from === to) return false;
  if (from === 'RESOLVED') return to === 'INVESTIGATING';
  return true;
}

const union = (a: string[], b: string[] | undefined) => [...new Set([...a, ...(b ?? [])])];

/**
 * Incident management and maintenance (blueprint J, Control Center release 8).
 *
 * Internal notes are kept in platform_incident_events and customer updates in platform_incident_updates. The
 * customer notice read (`notices`) selects only from the update and maintenance tables, so no code path can return a
 * note to a customer. Customer updates are published only through `publish`, which requires the admin to confirm
 * that the text is written for customers.
 */
@Injectable()
export class PlatformIncidentsService {
  private readonly logger = new Logger(PlatformIncidentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly audit: PlatformAuditService,
    private readonly notifications: PlatformNotificationService,
  ) {}

  private sys<T>(work: () => Promise<T>) {
    return TenantContext.runWithSystemAccess(work);
  }

  private log(admin: RequestUser, action: PlatformAuditAction, incidentId: string, extra: Record<string, unknown>, reason?: string | null, oldValues?: Record<string, unknown>) {
    return this.audit.logPlatformAction({ userId: admin.id, adminEmail: admin.email, action, entityType: 'PlatformIncident', entityId: incidentId, extra, reason: reason ?? null, oldValues, auditAction: AuditAction.UPDATE, tenantCopy: false });
  }

  // People

  /** The platform admins (id and name only): the only people an incident or action can be given to. */
  async people() {
    const emails = [...parsePlatformAdminEmailsFromConfig(this.config)];
    if (!emails.length) return [];
    const users = await this.sys(() =>
      this.prisma.user.findMany({ where: { email: { in: emails, mode: 'insensitive' }, isActive: true, deletedAt: null }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
    );
    return users.map((u) => ({ id: u.id, name: u.name || 'Platform admin' }));
  }

  private async assertAdmins(ids: string[]) {
    if (!ids.length) return;
    const allowed = new Set((await this.people()).map((p) => p.id));
    const bad = ids.filter((id) => !allowed.has(id));
    if (bad.length) throw new BadRequestException({ code: 'NOT_PLATFORM_ADMIN', message: 'Incidents and actions can only be given to platform admins.' });
  }

  private async assertCompanies(tx: Prisma.TransactionClient, scope: string, companyIds: string[] | undefined) {
    if (scope === 'ALL') return [];
    const ids = [...new Set(companyIds ?? [])];
    if (!ids.length) throw new BadRequestException({ code: 'SCOPE_EMPTY', message: 'Choose the affected workspaces, or set the scope to all workspaces.' });
    const found = await tx.company.count({ where: { id: { in: ids } } });
    if (found !== ids.length) throw new BadRequestException({ code: 'UNKNOWN_COMPANY', message: 'One of the workspaces does not exist.' });
    return ids;
  }

  private async lock(tx: Prisma.TransactionClient, id: string): Promise<PlatformIncident> {
    const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM platform_incidents WHERE id = ${id}::uuid FOR UPDATE`;
    if (!rows.length) throw new NotFoundException('Incident not found');
    return tx.platformIncident.findUniqueOrThrow({ where: { id } });
  }

  private assertVersion(incident: PlatformIncident, expected: number) {
    if (incident.version !== expected) {
      throw new ConflictException({ code: 'INCIDENT_CHANGED', message: 'Someone changed this incident meanwhile. Reload and try again.', version: incident.version });
    }
  }

  // Reads

  async list(status: 'active' | 'resolved' | 'all' = 'active', cursor?: string) {
    const where: Prisma.PlatformIncidentWhereInput = status === 'active' ? { status: { not: 'RESOLVED' } } : status === 'resolved' ? { status: 'RESOLVED' } : {};
    const [rows, openActions] = await this.sys(() =>
      Promise.all([
        this.prisma.platformIncident.findMany({
          where,
          orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
          take: PAGE + 1,
          ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
          include: { _count: { select: { updates: true, actions: { where: { status: 'OPEN' } } } }, review: { select: { id: true } } },
        }),
        this.prisma.platformIncidentAction.findMany({ where: { status: 'OPEN' }, orderBy: { dueOn: 'asc' }, take: 50, include: { incident: { select: { id: true, number: true, title: true } } } }),
      ]),
    );
    const page = rows.slice(0, PAGE);
    const names = await this.names([...page.map((r) => r.ownerId), ...openActions.map((a) => a.ownerId)]);
    const today = new Date().toISOString().slice(0, 10);
    return {
      items: page.map((r) => ({
        id: r.id,
        number: r.number,
        title: r.title,
        severity: r.severity,
        status: r.status,
        services: r.services,
        scope: r.scope,
        affectedCount: r.scope === 'ALL' ? null : r.companyIds.length,
        owner: r.ownerId ? { id: r.ownerId, name: names.get(r.ownerId) ?? 'Platform admin' } : null,
        startedAt: r.startedAt,
        acknowledgedAt: r.acknowledgedAt,
        resolvedAt: r.resolvedAt,
        publishedUpdates: r._count.updates,
        openActions: r._count.actions,
        hasReview: !!r.review,
      })),
      nextCursor: rows.length > PAGE ? page[page.length - 1].id : null,
      openActions: openActions.map((a) => ({
        id: a.id,
        title: a.title,
        dueOn: a.dueOn.toISOString().slice(0, 10),
        overdue: a.dueOn.toISOString().slice(0, 10) < today,
        owner: { id: a.ownerId, name: names.get(a.ownerId) ?? 'Platform admin' },
        incident: a.incident,
      })),
    };
  }

  private async names(ids: (string | null)[]) {
    const unique = [...new Set(ids.filter((x): x is string => !!x))];
    if (!unique.length) return new Map<string, string>();
    const users = await this.sys(() => this.prisma.user.findMany({ where: { id: { in: unique } }, select: { id: true, name: true } }));
    return new Map(users.map((u) => [u.id, u.name || 'Platform admin']));
  }

  async get(id: string) {
    const incident = await this.sys(() =>
      this.prisma.platformIncident.findUnique({
        where: { id },
        include: { events: { orderBy: { createdAt: 'asc' } }, updates: { orderBy: { publishedAt: 'asc' } }, review: true, actions: { orderBy: [{ status: 'asc' }, { dueOn: 'asc' }] } },
      }),
    );
    if (!incident) throw new NotFoundException('Incident not found');
    const [alerts, conversations, companies] = await this.sys(() =>
      Promise.all([
        incident.alertIds.length ? this.prisma.platformOpsAlert.findMany({ where: { id: { in: incident.alertIds } }, select: { id: true, title: true, status: true, severity: true, firstSeenAt: true, actionUrl: true } }) : Promise.resolve([]),
        incident.conversationIds.length
          ? this.prisma.supportConversation.findMany({ where: { id: { in: incident.conversationIds } }, select: { id: true, status: true, createdAt: true, company: { select: { companyName: true } } } })
          : Promise.resolve([]),
        incident.companyIds.length ? this.prisma.company.findMany({ where: { id: { in: incident.companyIds } }, select: { id: true, companyName: true } }) : Promise.resolve([]),
      ]),
    );
    const names = await this.names([
      incident.ownerId,
      incident.createdById,
      ...incident.responderIds,
      ...incident.events.map((e) => e.authorId),
      ...incident.updates.map((u) => u.publishedById),
      ...incident.actions.flatMap((a) => [a.ownerId, a.doneById]),
      incident.review?.updatedById ?? null,
    ]);
    const who = (uid: string | null) => (uid ? { id: uid, name: names.get(uid) ?? 'Platform admin' } : null);
    return {
      id: incident.id,
      number: incident.number,
      title: incident.title,
      severity: incident.severity,
      status: incident.status,
      services: incident.services,
      scope: incident.scope,
      companies: companies.map((c) => ({ id: c.id, name: c.companyName })),
      owner: who(incident.ownerId),
      responders: incident.responderIds.map((r) => who(r)!),
      createdBy: who(incident.createdById),
      impactSummary: incident.impactSummary,
      startedAt: incident.startedAt,
      detectedAt: incident.detectedAt,
      acknowledgedAt: incident.acknowledgedAt,
      resolvedAt: incident.resolvedAt,
      version: incident.version,
      diagnosticIds: incident.diagnosticIds,
      alerts,
      conversations: conversations.map((c) => ({ id: c.id, status: c.status, createdAt: c.createdAt, companyName: c.company?.companyName ?? null })),
      timeline: incident.events.map((e) => ({ id: e.id, kind: e.kind, at: e.createdAt, author: who(e.authorId), body: e.body, data: e.data })),
      updates: incident.updates.map((u) => ({ id: u.id, status: u.status, body: u.body, publishedAt: u.publishedAt, publishedBy: who(u.publishedById) })),
      review: incident.review
        ? { summary: incident.review.summary, rootCause: incident.review.rootCause, contributingFactors: incident.review.contributingFactors, version: incident.review.version, updatedAt: incident.review.updatedAt, updatedBy: who(incident.review.updatedById) }
        : null,
      actions: incident.actions.map((a) => ({ id: a.id, title: a.title, owner: who(a.ownerId), dueOn: a.dueOn.toISOString().slice(0, 10), status: a.status, doneAt: a.doneAt, doneBy: who(a.doneById) })),
    };
  }

  // Changes

  async create(admin: RequestUser, dto: CreateIncidentDto) {
    const ownerId = dto.ownerId ?? admin.id;
    await this.assertAdmins([ownerId]);
    const now = new Date();
    const outcome = await runOnce(this.prisma, { scope: SCOPE, requestId: dto.requestId, payload: { op: 'create', ...dto }, adminId: admin.id }, async (tx) => {
      const companyIds = await this.assertCompanies(tx, dto.scope, dto.companyIds);
      let startedAt = dto.startedAt ? new Date(dto.startedAt) : now;
      let detectedAt = now;
      if (startedAt.getTime() > now.getTime() + 60_000) throw new BadRequestException({ code: 'START_IN_FUTURE', message: 'An incident cannot start in the future.' });
      const alertIds: string[] = [];
      if (dto.alertId) {
        const alert = await tx.platformOpsAlert.findUnique({ where: { id: dto.alertId }, select: { id: true, firstSeenAt: true } });
        if (!alert) throw new NotFoundException('Alert not found');
        alertIds.push(alert.id);
        detectedAt = alert.firstSeenAt;
        if (!dto.startedAt) startedAt = alert.firstSeenAt;
      }
      if (startedAt > detectedAt) detectedAt = startedAt;
      const incident = await tx.platformIncident.create({
        data: {
          title: dto.title.trim(),
          severity: dto.severity,
          services: [...new Set(dto.services)],
          scope: dto.scope,
          companyIds,
          ownerId,
          impactSummary: dto.impactSummary?.trim() || null,
          alertIds,
          startedAt,
          detectedAt,
          createdById: admin.id,
        },
      });
      await tx.platformIncidentEvent.create({ data: { incidentId: incident.id, kind: 'created', authorId: admin.id, data: { severity: dto.severity, fromAlert: dto.alertId ?? null, ownerId } } });
      return { id: incident.id, number: incident.number, severity: incident.severity, title: incident.title };
    });
    if (!outcome.replayed) {
      await this.log(admin, 'platform_incident_create', outcome.value.id, { number: outcome.value.number, severity: dto.severity, scope: dto.scope, services: dto.services, fromAlert: dto.alertId ?? null });
      await this.notify(outcome.value);
    }
    return { ...outcome.value, replayed: outcome.replayed };
  }

  /** In-app notice to the platform admins; SEV1 is also emailed. A failed notice never fails the incident. */
  private async notify(incident: { id: string; number: number; severity: string; title: string }) {
    try {
      await this.notifications.dispatch({
        category: PlatformNotificationCategory.SYSTEM,
        severity: incident.severity === 'SEV1' ? PlatformNotificationSeverity.CRITICAL : incident.severity === 'SEV2' ? PlatformNotificationSeverity.HIGH : PlatformNotificationSeverity.WARNING,
        notificationKey: `incident:${incident.id}`,
        title: `Incident ${incident.number} opened (${incident.severity})`,
        message: incident.title,
        actionUrl: `/incidents/${incident.id}`,
        dedupeHours: 24,
        emailImmediate: incident.severity === 'SEV1',
        emailDedupe: { templateId: 'platform_incident_open', entityType: 'incident', entityId: incident.id },
      });
    } catch (error) {
      this.logger.warn(`Could not notify about incident ${incident.number}: ${(error as Error).message}`);
    }
  }

  async edit(admin: RequestUser, id: string, dto: EditIncidentDto) {
    const outcome = await runOnce(this.prisma, { scope: SCOPE, requestId: dto.requestId, payload: { op: 'edit', id, ...dto }, adminId: admin.id }, async (tx) => {
      const incident = await this.lock(tx, id);
      this.assertVersion(incident, dto.expectedVersion);
      const companyIds = await this.assertCompanies(tx, dto.scope, dto.companyIds);
      const before = { title: incident.title, severity: incident.severity, services: incident.services, scope: incident.scope, companies: incident.companyIds.length, impactSummary: incident.impactSummary };
      const next = await tx.platformIncident.update({
        where: { id },
        data: { title: dto.title.trim(), severity: dto.severity, services: [...new Set(dto.services)], scope: dto.scope, companyIds, impactSummary: dto.impactSummary?.trim() || null, version: { increment: 1 } },
      });
      const after = { title: next.title, severity: next.severity, services: next.services, scope: next.scope, companies: next.companyIds.length, impactSummary: next.impactSummary };
      await tx.platformIncidentEvent.create({ data: { incidentId: id, kind: 'edited', authorId: admin.id, data: { before, after } as Prisma.InputJsonValue } });
      return { version: next.version, before, after };
    });
    if (!outcome.replayed) await this.log(admin, 'platform_incident_edit', id, outcome.value.after, null, outcome.value.before);
    return { version: outcome.value.version, replayed: outcome.replayed };
  }

  async acknowledge(admin: RequestUser, id: string, requestId: string) {
    const outcome = await runOnce(this.prisma, { scope: SCOPE, requestId, payload: { op: 'ack', id }, adminId: admin.id }, async (tx) => {
      const incident = await this.lock(tx, id);
      if (incident.acknowledgedAt) throw new ConflictException({ code: 'INCIDENT_ACKNOWLEDGED', message: 'This incident is already acknowledged.' });
      const next = await tx.platformIncident.update({ where: { id }, data: { acknowledgedAt: new Date(), ownerId: incident.ownerId ?? admin.id, version: { increment: 1 } } });
      await tx.platformIncidentEvent.create({ data: { incidentId: id, kind: 'acknowledged', authorId: admin.id } });
      return { version: next.version, ownerId: next.ownerId };
    });
    if (!outcome.replayed) await this.log(admin, 'platform_incident_acknowledge', id, { ownerId: outcome.value.ownerId });
    return { ...outcome.value, replayed: outcome.replayed };
  }

  async assign(admin: RequestUser, id: string, dto: AssignIncidentDto) {
    const responders = [...new Set(dto.responderIds ?? [])].filter((r) => r !== dto.ownerId);
    await this.assertAdmins([dto.ownerId, ...responders]);
    const outcome = await runOnce(this.prisma, { scope: SCOPE, requestId: dto.requestId, payload: { op: 'assign', id, ...dto }, adminId: admin.id }, async (tx) => {
      const incident = await this.lock(tx, id);
      this.assertVersion(incident, dto.expectedVersion);
      const next = await tx.platformIncident.update({ where: { id }, data: { ownerId: dto.ownerId, responderIds: responders, version: { increment: 1 } } });
      await tx.platformIncidentEvent.create({ data: { incidentId: id, kind: 'assigned', authorId: admin.id, data: { from: incident.ownerId, to: dto.ownerId, responders } } });
      return { version: next.version, before: { ownerId: incident.ownerId, responderIds: incident.responderIds } };
    });
    if (!outcome.replayed) await this.log(admin, 'platform_incident_assign', id, { ownerId: dto.ownerId, responderIds: responders }, null, outcome.value.before);
    return { version: outcome.value.version, replayed: outcome.replayed };
  }

  async setStatus(admin: RequestUser, id: string, dto: IncidentStatusDto) {
    const outcome = await runOnce(this.prisma, { scope: SCOPE, requestId: dto.requestId, payload: { op: 'status', id, ...dto }, adminId: admin.id }, async (tx) => {
      const incident = await this.lock(tx, id);
      this.assertVersion(incident, dto.expectedVersion);
      if (!canMove(incident.status, dto.status)) {
        throw new ConflictException({ code: 'INCIDENT_BAD_TRANSITION', message: incident.status === 'RESOLVED' ? 'A resolved incident can only be reopened as investigating.' : `The incident is already ${incident.status.toLowerCase()}.` });
      }
      if (dto.status === 'RESOLVED' && !incident.ownerId) throw new ConflictException({ code: 'INCIDENT_NO_OWNER', message: 'Give the incident an owner before resolving it.' });
      const now = new Date();
      const next = await tx.platformIncident.update({
        where: { id },
        data: {
          status: dto.status,
          resolvedAt: dto.status === 'RESOLVED' ? now : null,
          acknowledgedAt: incident.acknowledgedAt ?? now,
          version: { increment: 1 },
        },
      });
      await tx.platformIncidentEvent.create({ data: { incidentId: id, kind: 'status', authorId: admin.id, body: dto.note?.trim() || null, data: { from: incident.status, to: dto.status } } });
      return { version: next.version, from: incident.status };
    });
    if (!outcome.replayed) await this.log(admin, 'platform_incident_status', id, { status: dto.status, withNote: !!dto.note }, null, { status: outcome.value.from });
    return { version: outcome.value.version, status: dto.status, replayed: outcome.replayed };
  }

  /** An internal timeline note. Its text is kept only on the timeline: not on the audit trail, never to customers. */
  async note(admin: RequestUser, id: string, body: string, requestId: string) {
    const outcome = await runOnce(this.prisma, { scope: SCOPE, requestId, payload: { op: 'note', id, body }, adminId: admin.id }, async (tx) => {
      await this.lock(tx, id);
      const event = await tx.platformIncidentEvent.create({ data: { incidentId: id, kind: 'note', authorId: admin.id, body: body.trim() } });
      return { id: event.id };
    });
    if (!outcome.replayed) await this.log(admin, 'platform_incident_note', id, { eventId: outcome.value.id, length: body.trim().length });
    return { ...outcome.value, replayed: outcome.replayed };
  }

  async link(admin: RequestUser, id: string, dto: IncidentLinksDto) {
    const outcome = await runOnce(this.prisma, { scope: SCOPE, requestId: dto.requestId, payload: { op: 'link', id, ...dto }, adminId: admin.id }, async (tx) => {
      const incident = await this.lock(tx, id);
      if (dto.alertIds?.length && (await tx.platformOpsAlert.count({ where: { id: { in: dto.alertIds } } })) !== new Set(dto.alertIds).size) throw new NotFoundException('One of the alerts does not exist.');
      if (dto.conversationIds?.length && (await tx.supportConversation.count({ where: { id: { in: dto.conversationIds } } })) !== new Set(dto.conversationIds).size) {
        throw new NotFoundException('One of the support conversations does not exist.');
      }
      const alertIds = union(incident.alertIds, dto.alertIds);
      const conversationIds = union(incident.conversationIds, dto.conversationIds);
      const diagnosticIds = union(incident.diagnosticIds, dto.diagnosticIds);
      if (alertIds.length > 50 || conversationIds.length > 50 || diagnosticIds.length > 50) throw new BadRequestException('An incident links at most 50 of each.');
      await tx.platformIncident.update({ where: { id }, data: { alertIds, conversationIds, diagnosticIds } });
      const added = { alerts: alertIds.length - incident.alertIds.length, conversations: conversationIds.length - incident.conversationIds.length, diagnostics: diagnosticIds.length - incident.diagnosticIds.length };
      await tx.platformIncidentEvent.create({ data: { incidentId: id, kind: 'linked', authorId: admin.id, data: added } });
      return added;
    });
    if (!outcome.replayed) await this.log(admin, 'platform_incident_link', id, outcome.value);
    return { ...outcome.value, replayed: outcome.replayed };
  }

  /**
   * The only path to customers: the admin writes the text for customers and confirms it. The update carries the
   * incident's current status. Internal notes are never copied here.
   */
  async publish(admin: RequestUser, id: string, dto: PublishUpdateDto) {
    if (dto.customerVisible !== true) throw new BadRequestException({ code: 'CONFIRM_CUSTOMER_VISIBLE', message: 'Confirm that this text is written for customers.' });
    const body = dto.body.trim();
    const outcome = await runOnce(this.prisma, { scope: SCOPE, requestId: dto.requestId, payload: { op: 'publish', id, body }, adminId: admin.id }, async (tx) => {
      const incident = await this.lock(tx, id);
      const update = await tx.platformIncidentUpdate.create({ data: { incidentId: id, status: incident.status, body, publishedById: admin.id } });
      await tx.platformIncidentEvent.create({ data: { incidentId: id, kind: 'published', authorId: admin.id, data: { updateId: update.id, status: incident.status } } });
      return { id: update.id, status: incident.status, scope: incident.scope, affected: incident.scope === 'ALL' ? null : incident.companyIds.length };
    });
    if (!outcome.replayed) await this.log(admin, 'platform_incident_publish', id, { updateId: outcome.value.id, status: outcome.value.status, scope: outcome.value.scope, affected: outcome.value.affected, length: body.length });
    return { ...outcome.value, replayed: outcome.replayed };
  }

  async review(admin: RequestUser, id: string, dto: IncidentReviewDto) {
    const outcome = await runOnce(this.prisma, { scope: SCOPE, requestId: dto.requestId, payload: { op: 'review', id, ...dto }, adminId: admin.id }, async (tx) => {
      const incident = await this.lock(tx, id);
      if (incident.status !== 'RESOLVED') throw new ConflictException({ code: 'INCIDENT_NOT_RESOLVED', message: 'Write the review once the incident is resolved.' });
      const current = await tx.platformIncidentReview.findUnique({ where: { incidentId: id } });
      if ((current?.version ?? 0) !== dto.expectedVersion) throw new ConflictException({ code: 'REVIEW_CHANGED', message: 'Someone changed the review meanwhile. Reload and try again.' });
      const fields = { summary: dto.summary.trim(), rootCause: dto.rootCause.trim(), contributingFactors: dto.contributingFactors.trim(), updatedById: admin.id };
      const saved = current
        ? await tx.platformIncidentReview.update({ where: { incidentId: id }, data: { ...fields, version: { increment: 1 } } })
        : await tx.platformIncidentReview.create({ data: { incidentId: id, createdById: admin.id, ...fields } });
      await tx.platformIncidentEvent.create({ data: { incidentId: id, kind: 'review', authorId: admin.id, data: { version: saved.version } } });
      return { version: saved.version };
    });
    if (!outcome.replayed) await this.log(admin, 'platform_incident_review', id, { version: outcome.value.version });
    return { ...outcome.value, replayed: outcome.replayed };
  }

  async addAction(admin: RequestUser, id: string, dto: IncidentActionDto) {
    await this.assertAdmins([dto.ownerId]);
    const due = new Date(`${dto.dueOn}T00:00:00.000Z`);
    if (Number.isNaN(due.getTime())) throw new BadRequestException('dueOn is not a date.');
    const outcome = await runOnce(this.prisma, { scope: SCOPE, requestId: dto.requestId, payload: { op: 'action', id, ...dto }, adminId: admin.id }, async (tx) => {
      await this.lock(tx, id);
      const action = await tx.platformIncidentAction.create({ data: { incidentId: id, title: dto.title.trim(), ownerId: dto.ownerId, dueOn: due, createdById: admin.id } });
      await tx.platformIncidentEvent.create({ data: { incidentId: id, kind: 'action_added', authorId: admin.id, data: { actionId: action.id, ownerId: dto.ownerId, dueOn: dto.dueOn } } });
      return { id: action.id };
    });
    if (!outcome.replayed) await this.log(admin, 'platform_incident_action', id, { actionId: outcome.value.id, op: 'add', ownerId: dto.ownerId, dueOn: dto.dueOn });
    return { ...outcome.value, replayed: outcome.replayed };
  }

  async setActionDone(admin: RequestUser, id: string, actionId: string, done: boolean, requestId: string) {
    const outcome = await runOnce(this.prisma, { scope: SCOPE, requestId, payload: { op: 'action-state', id, actionId, done }, adminId: admin.id }, async (tx) => {
      await this.lock(tx, id);
      const action = await tx.platformIncidentAction.findFirst({ where: { id: actionId, incidentId: id } });
      if (!action) throw new NotFoundException('Action not found');
      if ((action.status === 'DONE') === done) throw new ConflictException({ code: 'ACTION_UNCHANGED', message: done ? 'This action is already done.' : 'This action is already open.' });
      await tx.platformIncidentAction.update({ where: { id: actionId }, data: done ? { status: 'DONE', doneAt: new Date(), doneById: admin.id } : { status: 'OPEN', doneAt: null, doneById: null } });
      await tx.platformIncidentEvent.create({ data: { incidentId: id, kind: done ? 'action_done' : 'action_reopened', authorId: admin.id, data: { actionId } } });
      return { status: done ? 'DONE' : 'OPEN' };
    });
    if (!outcome.replayed) await this.log(admin, 'platform_incident_action', id, { actionId, op: done ? 'done' : 'reopen' });
    return { ...outcome.value, replayed: outcome.replayed };
  }

  // Maintenance

  async maintenance(when: 'upcoming' | 'past' | 'all' = 'upcoming') {
    const now = new Date();
    const where: Prisma.PlatformMaintenanceWindowWhereInput = when === 'upcoming' ? { endsAt: { gt: now }, cancelledAt: null } : when === 'past' ? { OR: [{ endsAt: { lte: now } }, { cancelledAt: { not: null } }] } : {};
    const rows = await this.sys(() => this.prisma.platformMaintenanceWindow.findMany({ where, orderBy: { startsAt: when === 'past' ? 'desc' : 'asc' }, take: 100 }));
    const companyIds = [...new Set(rows.flatMap((r) => r.companyIds))];
    const companies = companyIds.length ? await this.sys(() => this.prisma.company.findMany({ where: { id: { in: companyIds } }, select: { id: true, companyName: true } })) : [];
    const companyName = new Map(companies.map((c) => [c.id, c.companyName]));
    const names = await this.names(rows.flatMap((r) => [r.createdById, r.cancelledById]));
    return rows.map((r) => ({
      id: r.id,
      title: r.title,
      message: r.message,
      services: r.services,
      scope: r.scope,
      companies: r.companyIds.map((id) => ({ id, name: companyName.get(id) ?? 'Removed workspace' })),
      startsAt: r.startsAt,
      endsAt: r.endsAt,
      state: r.cancelledAt ? 'cancelled' : r.endsAt <= now ? 'finished' : r.startsAt <= now ? 'in_progress' : 'scheduled',
      cancelledAt: r.cancelledAt,
      cancelReason: r.cancelReason,
      createdBy: names.get(r.createdById) ?? 'Platform admin',
      cancelledBy: r.cancelledById ? names.get(r.cancelledById) ?? 'Platform admin' : null,
    }));
  }

  async schedule(admin: RequestUser, dto: ScheduleMaintenanceDto) {
    const startsAt = new Date(dto.startsAt);
    const endsAt = new Date(dto.endsAt);
    const now = Date.now();
    if (endsAt <= startsAt) throw new BadRequestException({ code: 'MAINTENANCE_RANGE', message: 'The window must end after it starts.' });
    if (endsAt.getTime() <= now) throw new BadRequestException({ code: 'MAINTENANCE_PAST', message: 'The window has already ended.' });
    if (endsAt.getTime() - startsAt.getTime() > MAX_MAINTENANCE_HOURS * 3_600_000) throw new BadRequestException({ code: 'MAINTENANCE_TOO_LONG', message: 'A window lasts at most 7 days.' });
    if (startsAt.getTime() - now > MAX_MAINTENANCE_LEAD_DAYS * 86_400_000) throw new BadRequestException({ code: 'MAINTENANCE_TOO_FAR', message: 'Schedule a window at most 90 days ahead.' });
    const outcome = await runOnce(this.prisma, { scope: SCOPE, requestId: dto.requestId, payload: { op: 'maintenance', ...dto }, adminId: admin.id }, async (tx) => {
      const companyIds = await this.assertCompanies(tx, dto.scope, dto.companyIds);
      const row = await tx.platformMaintenanceWindow.create({
        data: { title: dto.title.trim(), message: dto.message.trim(), services: [...new Set(dto.services)], scope: dto.scope, companyIds, startsAt, endsAt, createdById: admin.id },
      });
      return { id: row.id, affected: dto.scope === 'ALL' ? null : companyIds.length };
    });
    if (!outcome.replayed) {
      await this.audit.logPlatformAction({
        userId: admin.id,
        adminEmail: admin.email,
        action: 'platform_maintenance_schedule',
        entityType: 'PlatformMaintenanceWindow',
        entityId: outcome.value.id,
        reason: dto.reason,
        extra: { startsAt: dto.startsAt, endsAt: dto.endsAt, scope: dto.scope, affected: outcome.value.affected, services: dto.services },
        auditAction: AuditAction.CREATE,
        tenantCopy: false,
      });
    }
    return { ...outcome.value, replayed: outcome.replayed };
  }

  async cancelMaintenance(admin: RequestUser, id: string, reason: string, requestId: string) {
    const outcome = await runOnce(this.prisma, { scope: SCOPE, requestId, payload: { op: 'maintenance-cancel', id, reason }, adminId: admin.id }, async (tx) => {
      const row = await tx.platformMaintenanceWindow.findUnique({ where: { id } });
      if (!row) throw new NotFoundException('Maintenance window not found');
      if (row.cancelledAt) throw new ConflictException({ code: 'MAINTENANCE_CANCELLED', message: 'This window is already cancelled.' });
      if (row.endsAt <= new Date()) throw new ConflictException({ code: 'MAINTENANCE_FINISHED', message: 'This window has already finished.' });
      await tx.platformMaintenanceWindow.update({ where: { id }, data: { cancelledAt: new Date(), cancelledById: admin.id, cancelReason: reason } });
      return { startsAt: row.startsAt.toISOString(), endsAt: row.endsAt.toISOString() };
    });
    if (!outcome.replayed) {
      await this.audit.logPlatformAction({ userId: admin.id, adminEmail: admin.email, action: 'platform_maintenance_cancel', entityType: 'PlatformMaintenanceWindow', entityId: id, reason, oldValues: outcome.value, auditAction: AuditAction.UPDATE, tenantCopy: false });
    }
    return { cancelled: true, replayed: outcome.replayed };
  }

  // Customers

  /**
   * What a workspace's people see: the latest published update of each incident affecting them (open, or resolved
   * within the last day), and maintenance affecting them that is under way or starts within a week. Selects only
   * published update text and maintenance messages: never an incident's title, notes, review or other workspaces.
   */
  async notices(companyId: string, now = new Date()) {
    const affects = (r: { scope: string; companyIds: string[] }) => r.scope === 'ALL' || r.companyIds.includes(companyId);
    const [incidents, windows] = await this.sys(() =>
      Promise.all([
        this.prisma.platformIncident.findMany({
          where: {
            OR: [{ status: { not: 'RESOLVED' } }, { resolvedAt: { gte: new Date(now.getTime() - RESOLVED_NOTICE_HOURS * 3_600_000) } }],
            AND: [{ OR: [{ scope: 'ALL' }, { companyIds: { has: companyId } }] }],
            updates: { some: {} },
          },
          select: { id: true, scope: true, companyIds: true, services: true, updates: { orderBy: { publishedAt: 'desc' }, take: 1, select: { status: true, body: true, publishedAt: true } } },
          orderBy: { startedAt: 'desc' },
          take: 5,
        }),
        this.prisma.platformMaintenanceWindow.findMany({
          where: { cancelledAt: null, endsAt: { gt: now }, startsAt: { lte: new Date(now.getTime() + MAINTENANCE_NOTICE_DAYS * 86_400_000) }, OR: [{ scope: 'ALL' }, { companyIds: { has: companyId } }] },
          select: { id: true, title: true, message: true, services: true, scope: true, companyIds: true, startsAt: true, endsAt: true },
          orderBy: { startsAt: 'asc' },
          take: 5,
        }),
      ]),
    );
    return {
      incidents: incidents
        .filter(affects)
        .filter((i) => i.updates.length)
        .map((i) => ({ id: i.id, services: i.services, status: i.updates[0].status, message: i.updates[0].body, updatedAt: i.updates[0].publishedAt })),
      maintenance: windows.filter(affects).map((w) => ({ id: w.id, title: w.title, message: w.message, services: w.services, startsAt: w.startsAt, endsAt: w.endsAt, inProgress: w.startsAt <= now })),
    };
  }
}
