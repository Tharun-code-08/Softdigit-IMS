import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { mailPolicy, type MailPolicy, type MailType } from '../../common/mail/mail-policy';
import { resolvePublicWebOrigin } from '../../common/mail/portal-url';
import { TenantContext } from '../../common/tenant/tenant-context';
import type { RequestUser } from '../../common/types/request-user';
import { PrismaService } from '../../prisma/prisma.service';
import { PlatformAuditService } from '../platform/platform-audit.service';
import { viewableMail } from './mail-body';
import {
  countQuery,
  decodeCursor,
  encodeCursor,
  listQuery,
  parseStatus,
  parseType,
  type MailSource,
  type MailStatus,
  type NoReplyFilters,
  type NoReplyRow,
} from './no-reply-mail.query';
import { addressRef, maskAddress, safeProviderError } from './platform-communications.service';

const PAGE = 50;
const DEFAULT_DAYS = 7;
/** Nothing older is kept (the business log goes after 400 days unless configured longer). */
const MAX_DAYS = 3_650;

export type NoReplyQuery = {
  type?: string;
  status?: string;
  company?: string;
  q?: string;
  from?: string;
  to?: string;
  cursor?: string;
};

/** Why a mail has no text to show, when it has none. */
type NoBodyReason = 'never_stored' | 'private_link' | 'cleared';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function day(value: string | undefined): Date | undefined {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

/** An address typed in full, which is a search for one person (and is recorded as such). */
export const isExactAddress = (text: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text);

@Injectable()
export class PlatformNoReplyMailService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: PlatformAuditService,
    private readonly config: ConfigService,
  ) {}

  private sys<T>(work: () => Promise<T>) {
    return TenantContext.runWithSystemAccess(work);
  }

  private filters(query: NoReplyQuery): NoReplyFilters {
    const now = new Date();
    const to = day(query.to);
    const end = to ? new Date(to.getTime() + 86_400_000) : now;
    const from = day(query.from) ?? new Date(end.getTime() - DEFAULT_DAYS * 86_400_000);
    const floor = new Date(end.getTime() - MAX_DAYS * 86_400_000);
    const companyId = query.company?.trim();
    if (companyId && !UUID.test(companyId)) throw new BadRequestException('That workspace id is not valid.');
    return {
      type: parseType(query.type),
      status: parseStatus(query.status),
      companyId: companyId || undefined,
      from: from < floor ? floor : from,
      to: end,
      search: query.q?.trim().slice(0, 100) || undefined,
    };
  }

  async list(admin: RequestUser, query: NoReplyQuery) {
    const filters = this.filters(query);
    const cursor = decodeCursor(query.cursor);
    const [rows, counts] = await this.sys(() =>
      Promise.all([
        this.prisma.$queryRaw<NoReplyRow[]>(listQuery(filters, cursor, PAGE + 1)),
        this.prisma.$queryRaw<{ status: MailStatus; count: number }[]>(countQuery(filters)),
      ]),
    );
    if (filters.search && isExactAddress(filters.search) && !cursor) await this.auditAddressSearch(admin, filters.search);
    const page = rows.slice(0, PAGE);
    const names = await this.companyNames(page.map((r) => r.companyId));
    const last = page[page.length - 1];
    return {
      from: filters.from.toISOString(),
      to: filters.to.toISOString(),
      byStatus: Object.fromEntries(counts.map((c) => [c.status, c.count])),
      items: page.map((r) => ({
        source: r.source,
        id: r.id,
        createdAt: r.createdAt,
        recipient: r.recipient,
        subject: r.subject,
        status: r.status,
        type: mailPolicy(r.template).type,
        template: r.template,
        companyId: r.companyId,
        companyName: r.companyId ? (names.get(r.companyId) ?? null) : null,
        failureCode: r.failureCode,
        attempts: r.attempts,
      })),
      nextCursor: rows.length > PAGE && last ? encodeCursor({ at: last.cursorAt, source: last.source, id: last.id }) : null,
    };
  }

  async auditAddressSearch(admin: RequestUser, address: string): Promise<void> {
    await this.audit.logPlatformAction({
      userId: admin.id,
      adminEmail: admin.email,
      action: 'platform_mail_address_search',
      entityType: 'EmailAddress',
      entityId: addressRef(address),
      recordCode: maskAddress(address),
      tenantCopy: false,
    });
  }

  async companyNames(ids: (string | null)[]): Promise<Map<string, string>> {
    const wanted = [...new Set(ids.filter((id): id is string => !!id))];
    if (!wanted.length) return new Map();
    const companies = await this.sys(() => this.prisma.company.findMany({ where: { id: { in: wanted } }, select: { id: true, companyName: true } }));
    return new Map(companies.map((c) => [c.id, c.companyName]));
  }

  private body(policy: MailPolicy | null, stored: { html?: string | null; text?: string | null }): { html: string | null; noBody: NoBodyReason | null } {
    if (policy?.body === 'never') return { html: null, noBody: 'never_stored' };
    if (policy?.body === 'hidden') return { html: null, noBody: 'private_link' };
    const html = viewableMail(stored, resolvePublicWebOrigin(this.config));
    return { html, noBody: html ? null : 'cleared' };
  }

  /** One email: who it was from and to, what happened to it, and its text where that may be shown. Audited. */
  async detail(admin: RequestUser, source: string, id: string) {
    if ((source !== 'system' && source !== 'business') || !UUID.test(id)) throw new NotFoundException('No such email.');
    const mail = source === 'system' ? await this.systemDetail(id) : await this.businessDetail(id);
    await this.audit.logPlatformAction({
      userId: admin.id,
      adminEmail: admin.email,
      companyId: mail.companyId,
      action: 'platform_email_view',
      entityType: 'Email',
      entityId: `${source}:${id}`,
      recordCode: maskAddress(mail.recipient),
      tenantCopy: false,
    });
    const names = await this.companyNames([mail.companyId]);
    return { ...mail, source: source as MailSource, companyName: mail.companyId ? (names.get(mail.companyId) ?? null) : null };
  }

  private async systemDetail(id: string) {
    const row = await this.sys(() => this.prisma.systemEmailMessage.findUnique({ where: { id } }));
    if (!row) throw new NotFoundException('No such email.');
    // Rows written before templates were recorded say for themselves whether their text was kept.
    const policy = row.template ? mailPolicy(row.template) : null;
    const content = row.sensitive ? { html: null, noBody: 'never_stored' as const } : this.body(policy, { html: row.bodyHtml });
    return {
      id: row.id,
      companyId: row.companyId,
      recipient: row.recipient,
      cc: [] as string[],
      bcc: [] as string[],
      subject: row.subject as string | null,
      from: row.fromEmail,
      fromName: row.fromName,
      replyTo: row.replyTo,
      type: mailPolicy(row.template).type as MailType,
      template: row.template,
      status: row.status.toLowerCase(),
      attempts: row.attempts,
      failureCode: row.failureCode,
      error: safeProviderError(row.lastError),
      createdAt: row.createdAt,
      sentAt: row.sentAt,
      deliveredAt: row.deliveredAt,
      updatedAt: row.updatedAt,
      document: null as { type: string; number: string } | null,
      attachments: [] as string[],
      ...content,
    };
  }

  private async businessDetail(id: string) {
    const row = await this.sys(() => this.prisma.documentEmailOutbox.findFirst({ where: { id, senderMode: 'relay' } }));
    if (!row) throw new NotFoundException('No such email.');
    const payload = (row.payloadJson ?? {}) as { overrides?: { subject?: string; html?: string; text?: string } };
    const content = this.body(mailPolicy(row.templateId), {
      html: row.bodyHtml ?? payload.overrides?.html ?? null,
      text: row.bodyText ?? payload.overrides?.text ?? null,
    });
    const failed = row.status === 'FAILED' && row.failureCode === 'SUPPRESSED';
    return {
      id: row.id,
      companyId: row.companyId as string | null,
      recipient: row.recipient,
      cc: row.cc,
      bcc: row.bcc,
      subject: row.subject ?? payload.overrides?.subject ?? null,
      from: row.fromEmail,
      fromName: row.fromName,
      replyTo: row.replyTo,
      type: mailPolicy(row.templateId).type,
      template: row.templateId as string | null,
      status: row.status === 'PENDING_PDF' || row.status === 'PENDING_SEND' ? 'queued' : failed ? 'suppressed' : row.status.toLowerCase(),
      attempts: row.attempts,
      failureCode: row.failureCode,
      error: safeProviderError(row.lastError),
      createdAt: row.createdAt,
      sentAt: row.sentAt,
      deliveredAt: row.deliveredAt,
      updatedAt: row.updatedAt,
      document: { type: row.entityType, number: row.documentNumber },
      attachments: row.attachmentFilename ? [row.attachmentFilename] : [],
      ...content,
    };
  }
}
