import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction, DocumentEmailStatus, Prisma, SystemEmailStatus } from '@prisma/client';
import { createHash } from 'node:crypto';
import { normaliseAddress } from '../../common/mail/email-suppression';
import { TenantContext } from '../../common/tenant/tenant-context';
import type { RequestUser } from '../../common/types/request-user';
import { PrismaService } from '../../prisma/prisma.service';
import { PlatformAuditService } from '../platform/platform-audit.service';
import { runOnce } from '../platform/platform-once';
import { WorkspaceMailService } from './workspace-mail.service';

const SCOPE = 'platform-communications';
const PAGE = 50;

/** "ravi@example.com" -> "r***@example.com": enough to recognise, not to copy. */
export function maskAddress(email: string): string {
  const [local, domain] = email.split('@');
  if (!domain) return '***';
  return `${local.slice(0, 1)}***@${domain}`;
}

/** A stable, non-reversible reference to an address for the audit trail. */
export function addressRef(email: string): string {
  return `email:${createHash('sha256').update(normaliseAddress(email)).digest('hex').slice(0, 16)}`;
}

/** Why an address is on the list decides whether it may come off it (blueprint H). */
export function removalRule(reason: string): { removable: boolean; why: string } {
  if (reason === 'COMPLAINT') {
    return { removable: false, why: 'The recipient reported our mail as spam. Sending again risks the sending reputation of every workspace; they must contact support from that address.' };
  }
  if (reason === 'BOUNCE') return { removable: true, why: 'The mailbox bounced. Remove it once the person confirms the address works again.' };
  return { removable: false, why: 'Unknown reason: not removed from here.' };
}

/** Text an admin may read from a provider error: credentials and addresses removed. */
export function safeProviderError(message: string | null): string | null {
  if (!message) return null;
  return message
    .replace(/\b(bearer|basic)\s+\S+/gi, '$1 [REDACTED]')
    .replace(/(https?:\/\/)[^\s/@:]+:[^\s/@]+@/gi, '$1[REDACTED]@')
    .replace(/([A-Za-z0-9._%+-])[A-Za-z0-9._%+-]*@([A-Za-z0-9.-]+\.[A-Za-z]{2,})/g, '$1***@$2')
    .slice(0, 300);
}

/**
 * Communications (Control Center release 7): suppressions, workspace mail pause and resume, and
 * the delivery log. Every change takes a reason and a request id, runs once and is audited.
 */
@Injectable()
export class PlatformCommunicationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workspaceMail: WorkspaceMailService,
    private readonly audit: PlatformAuditService,
  ) {}

  private sys<T>(work: () => Promise<T>) {
    return TenantContext.runWithSystemAccess(work);
  }

  async suppressions(q?: string) {
    const search = typeof q === 'string' ? q.trim().toLowerCase().slice(0, 100) : '';
    const [rows, counts] = await this.sys(() =>
      Promise.all([
        this.prisma.emailSuppression.findMany({ where: search ? { email: { contains: search } } : undefined, orderBy: { updatedAt: 'desc' }, take: 200 }),
        this.prisma.emailSuppression.groupBy({ by: ['reason'], _count: { _all: true } }),
      ]),
    );
    return {
      counts: Object.fromEntries(counts.map((c) => [c.reason, c._count._all])),
      items: rows.map((r) => ({
        email: r.email,
        reason: r.reason,
        detail: r.detail,
        // Every row comes from a provider event today (SES bounce or complaint notifications).
        source: 'Amazon SES event',
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
        ...removalRule(r.reason),
      })),
    };
  }

  async removeSuppression(admin: RequestUser, email: string, reason: string, requestId: string) {
    const address = normaliseAddress(email);
    const outcome = await runOnce(this.prisma, { scope: SCOPE, requestId, payload: { op: 'unsuppress', address, reason }, adminId: admin.id }, async (tx) => {
      const row = await tx.emailSuppression.findUnique({ where: { email: address } });
      if (!row) throw new NotFoundException('That address is not on the list.');
      const rule = removalRule(row.reason);
      if (!rule.removable) throw new ConflictException({ code: 'SUPPRESSION_NOT_REMOVABLE', message: rule.why });
      await tx.emailSuppression.delete({ where: { email: address } });
      return { suppressedFor: row.reason, since: row.createdAt.toISOString() };
    });
    if (!outcome.replayed) {
      await this.audit.logPlatformAction({
        userId: admin.id,
        adminEmail: admin.email,
        action: 'platform_email_suppression_remove',
        entityType: 'EmailSuppression',
        entityId: addressRef(address),
        recordCode: maskAddress(address),
        reason,
        oldValues: { reason: outcome.value.suppressedFor, since: outcome.value.since },
        auditAction: AuditAction.DELETE,
      });
    }
    return { removed: true, replayed: outcome.replayed };
  }

  /**
   * The owner sees the reason, so it carries no admin identity: who paused it is on the platform
   * trail. (Before release 7 the admin's email was appended to the reason the owner saw.)
   */
  async setWorkspaceMail(admin: RequestUser, companyId: string, paused: boolean, reason: string, requestId: string) {
    const outcome = await runOnce(this.prisma, { scope: SCOPE, requestId, payload: { op: paused ? 'pause' : 'resume', companyId, reason }, adminId: admin.id }, async () => {
      // A pause covers both ways of sending from the platform's domain: the workspace's address and
      // the platform address its documents use when it has none ("<Shop> via SoftdigitIMS").
      let changed: boolean;
      if (paused) {
        const note = `Paused by SoftDigit: ${reason}`;
        const addressPaused = await this.workspaceMail.suspend(companyId, note);
        const relayPaused = await this.workspaceMail.suspendRelay(companyId, note, !addressPaused);
        changed = addressPaused || relayPaused;
      } else {
        changed = await this.workspaceMail.resume(companyId);
      }
      if (!changed) throw new NotFoundException(paused ? "This workspace's mail from the platform's domain is already paused." : 'This workspace has no paused address or platform-address sending.');
      return { companyId, status: paused ? 'SUSPENDED' : 'ACTIVE' };
    });
    if (!outcome.replayed) {
      // The tenant copy goes into the paused workspace, not the admin's own: system access, as the other platform writers.
      await this.sys(() => this.audit.logPlatformAction({
        userId: admin.id,
        adminEmail: admin.email,
        companyId,
        action: paused ? 'platform_workspace_mail_pause' : 'platform_workspace_mail_resume',
        entityType: 'WorkspaceMailAddress',
        entityId: companyId,
        reason,
        oldValues: { status: paused ? 'ACTIVE' : 'SUSPENDED' },
        extra: { status: outcome.value.status },
        auditAction: AuditAction.UPDATE,
      }));
    }
    return { ok: true, ...outcome.value, replayed: outcome.replayed };
  }

  /**
   * Document emails with every outcome the provider reports (queued, sent, delivered, bounced,
   * complained, failed), and a count of platform mail by template, which records sending only.
   * Recipients are masked unless searched for; no message body is stored or shown.
   */
  async deliveries(params: { scope?: string; status?: string; days?: number; q?: string; cursor?: string }) {
    if (params.scope === 'system') return this.systemDeliveries(params);
    const days = Math.min(Math.max(Number(params.days) || 7, 1), 90);
    const since = new Date(Date.now() - days * 86_400_000);
    const status = params.status && (Object.values(DocumentEmailStatus) as string[]).includes(params.status) ? (params.status as DocumentEmailStatus) : undefined;
    const search = typeof params.q === 'string' ? normaliseAddress(params.q).slice(0, 200) : '';
    const where: Prisma.DocumentEmailOutboxWhereInput = { createdAt: { gte: since }, ...(status ? { status } : {}), ...(search ? { recipient: search } : {}) };
    const cursor = params.cursor && /^[0-9a-f-]{36}$/i.test(params.cursor) ? params.cursor : undefined;
    const [rows, byStatus] = await this.sys(() =>
      Promise.all([
        this.prisma.documentEmailOutbox.findMany({
          where,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: PAGE + 1,
          ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
          select: { id: true, createdAt: true, updatedAt: true, status: true, trigger: true, templateId: true, entityType: true, documentNumber: true, companyId: true, recipient: true, attempts: true, lastError: true, failureCode: true, senderMode: true, sentAt: true, deliveredAt: true },
        }),
        this.prisma.documentEmailOutbox.groupBy({ by: ['status'], where: { createdAt: { gte: since } }, _count: { _all: true } }),
      ]),
    );
    const page = rows.slice(0, PAGE);
    const companyIds = [...new Set(page.map((r) => r.companyId))];
    const companies = companyIds.length ? await this.sys(() => this.prisma.company.findMany({ where: { id: { in: companyIds } }, select: { id: true, companyName: true } })) : [];
    const companyName = new Map(companies.map((c) => [c.id, c.companyName]));
    return {
      scope: 'business' as const,
      days,
      since: since.toISOString(),
      byStatus: Object.fromEntries(byStatus.map((s) => [s.status, s._count._all])),
      items: page.map((r) => ({
        id: r.id,
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
        status: r.status,
        trigger: r.trigger,
        templateId: r.templateId,
        entityType: r.entityType,
        documentNumber: r.documentNumber,
        companyId: r.companyId,
        companyName: companyName.get(r.companyId) ?? null,
        recipient: search ? r.recipient : maskAddress(r.recipient),
        attempts: r.attempts,
        lastError: safeProviderError(r.lastError),
        failureCode: r.failureCode,
        sentVia: r.senderMode,
        sentAt: r.sentAt,
        deliveredAt: r.deliveredAt,
      })),
      nextCursor: rows.length > PAGE ? page[page.length - 1].id : null,
    };
  }

  /**
   * The platform's own mail (codes, notices, receipts, alerts): who it went to (masked unless searched
   * exactly), what kind, how it ended. A code or link is logged without its text and with the digits of
   * its subject hidden, so nothing secret can be read here.
   */
  private async systemDeliveries(params: { status?: string; days?: number; q?: string; cursor?: string }) {
    const days = Math.min(Math.max(Number(params.days) || 7, 1), 90);
    const since = new Date(Date.now() - days * 86_400_000);
    const status = params.status && (Object.values(SystemEmailStatus) as string[]).includes(params.status) ? (params.status as SystemEmailStatus) : undefined;
    const search = typeof params.q === 'string' ? normaliseAddress(params.q).slice(0, 200) : '';
    const where: Prisma.SystemEmailMessageWhereInput = { createdAt: { gte: since }, ...(status ? { status } : {}), ...(search ? { recipient: search } : {}) };
    const cursor = params.cursor && /^[0-9a-f-]{36}$/i.test(params.cursor) ? params.cursor : undefined;
    const [rows, byStatus] = await this.sys(() =>
      Promise.all([
        this.prisma.systemEmailMessage.findMany({
          where,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: PAGE + 1,
          ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
          select: { id: true, createdAt: true, kind: true, subject: true, sensitive: true, recipient: true, companyId: true, status: true, attempts: true, lastError: true, failureCode: true, sentAt: true, deliveredAt: true },
        }),
        this.prisma.systemEmailMessage.groupBy({ by: ['status'], where: { createdAt: { gte: since } }, _count: { _all: true } }),
      ]),
    );
    const page = rows.slice(0, PAGE);
    const companyIds = [...new Set(page.map((r) => r.companyId).filter((id): id is string => !!id))];
    const companies = companyIds.length ? await this.sys(() => this.prisma.company.findMany({ where: { id: { in: companyIds } }, select: { id: true, companyName: true } })) : [];
    const companyName = new Map(companies.map((c) => [c.id, c.companyName]));
    return {
      scope: 'system' as const,
      days,
      since: since.toISOString(),
      byStatus: Object.fromEntries(byStatus.map((s) => [s.status, s._count._all])),
      items: page.map((r) => ({
        id: r.id,
        createdAt: r.createdAt,
        kind: r.kind,
        subject: r.subject,
        sensitive: r.sensitive,
        companyId: r.companyId,
        companyName: r.companyId ? (companyName.get(r.companyId) ?? null) : null,
        recipient: search ? r.recipient : maskAddress(r.recipient),
        status: r.status,
        attempts: r.attempts,
        lastError: safeProviderError(r.lastError),
        failureCode: r.failureCode,
        sentAt: r.sentAt,
        deliveredAt: r.deliveredAt,
      })),
      nextCursor: rows.length > PAGE ? page[page.length - 1].id : null,
    };
  }

  async previewSent(admin: RequestUser, ids: string[], sent: number, failed: string[]) {
    await this.audit.logPlatformAction({
      userId: admin.id,
      adminEmail: admin.email,
      action: 'platform_email_preview_send',
      entityType: 'EmailPreview',
      entityId: ids.length === 1 ? ids[0] : 'all',
      extra: { ids: ids.slice(0, 100), sent, failed },
      auditAction: AuditAction.CREATE,
    });
  }
}
