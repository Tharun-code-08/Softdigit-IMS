import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { emailLogoUrl } from '../../common/mail/design/brand';
import { mailBodyPolicy } from '../../common/mail/mail-body-policy';
import { normaliseAddress } from '../../common/mail/email-suppression';
import { resolvePublicWebOrigin } from '../../common/mail/portal-url';
import { retentionConfig } from '../../common/retention/data-retention';
import { TenantContext } from '../../common/tenant/tenant-context';
import type { RequestUser } from '../../common/types/request-user';
import { PrismaService } from '../../prisma/prisma.service';
import { PlatformAuditService } from '../platform/platform-audit.service';
import { sanitizeMailForOperators } from './no-reply-mail-body';
import { addressRef, maskAddress, safeProviderError } from './platform-communications.service';

/** Where a row lives: system_email_messages ("system") or document_email_outbox sent as "<Shop> via SoftdigitIMS" ("business"). */
export const NO_REPLY_SOURCES = ['system', 'business'] as const;
export type NoReplySource = (typeof NO_REPLY_SOURCES)[number];

/**
 * What kind of mail it is. security: codes, sign-in and reset links, security alerts, backups (logged without text).
 * account: the platform's mail to a person. notice: to a workspace's people about their workspace. internal: to the
 * operators. business: a workspace's own mail sent from the platform address (documents, reminders, invitations, dunning).
 */
export const NO_REPLY_TYPES = ['security', 'account', 'notice', 'internal', 'business'] as const;
export type NoReplyType = (typeof NO_REPLY_TYPES)[number];

/** One status for both tables: a waiting outbox row is QUEUED, a send refused for a blocked address is SUPPRESSED. */
export const NO_REPLY_STATUSES = ['QUEUED', 'SENT', 'DELIVERED', 'FAILED', 'SUPPRESSED', 'BOUNCED', 'COMPLAINED'] as const;
export type NoReplyStatus = (typeof NO_REPLY_STATUSES)[number];

export const PERSON_SOURCES = ['user', 'billing', 'customer', 'supplier', 'suppressed', 'recipient'] as const;
export type PersonSource = (typeof PERSON_SOURCES)[number];

/** Why the text of an email is or is not shown. */
export type BodyNote = 'shown' | 'security' | 'not-stored' | 'sign-in-link' | 'cleared';

const DEFAULT_PAGE = 50;
const MAX_PAGE = 100;
const DEFAULT_DAYS = 30;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ADDRESS = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]{2,}$/;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,6})?)?(?:Z|[+-]\d{2}:\d{2})$/;
const CURSOR_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}$/;
const DAY_MS = 86_400_000;

/** Order of the two sources among rows with the same time: system first, as in ORDER BY (source = 'system') DESC. */
const SOURCE_RANK: Record<NoReplySource, number> = { system: 1, business: 0 };

export type NoReplyMailQuery = {
  type?: string;
  status?: string;
  companyId?: string;
  from?: string;
  to?: string;
  q?: string;
  template?: string;
  cursor?: string;
  limit?: string | number;
};

export type NoReplyMailItem = {
  source: NoReplySource;
  id: string;
  createdAt: Date;
  type: NoReplyType;
  template: string | null;
  recipient: string;
  subject: string | null;
  companyId: string | null;
  companyName: string | null;
  status: NoReplyStatus;
  failureCode: string | null;
  sentAt: Date | null;
  deliveredAt: Date | null;
  documentNumber: string | null;
  entityType: string | null;
};

type ListRow = {
  source: NoReplySource;
  id: string;
  created_at: Date;
  created_key: string;
  mail_type: NoReplyType;
  template: string | null;
  recipient: string;
  subject: string | null;
  company_id: string | null;
  status: NoReplyStatus;
  failure_code: string | null;
  sent_at: Date | null;
  delivered_at: Date | null;
  document_number: string | null;
  entity_type: string | null;
};

type Cursor = { t: string; s: NoReplySource; i: string };

/** The filters as the queries use them, checked. */
type Filters = {
  type?: NoReplyType;
  status?: NoReplyStatus;
  companyId?: string;
  since: Date;
  until: Date;
  /** A whole address: matched exactly (and audited). */
  exact?: string;
  /** Part of an address or subject, as a LIKE pattern. */
  like?: string;
  template?: string;
};

type StoredPayload = { overrides?: { subject?: string; html?: string } };

type PersonEntry = { key: string; email: string; name: string | null; source: PersonSource; company_id: string | null };

type PersonFacts = {
  users: Map<string, { tips: boolean; news: boolean; active: boolean }>;
  global: Map<string, string>;
  workspaces: Map<string, number>;
  stats: Map<string, { lastAt: Date; last30: number }>;
};

/** The mail of an email's type: a kind of system mail, or every row of the business outbox sent through the relay. */
const SYSTEM_TYPE = Prisma.sql`CASE WHEN s.sensitive THEN 'security' WHEN s.kind = 'business' THEN 'business' WHEN s.kind = 'internal' THEN 'internal' WHEN s.kind = 'notice' THEN 'notice' ELSE 'account' END`;
const SYSTEM_STATUS = Prisma.sql`CASE WHEN s.status::text = 'FAILED' AND s.failure_code = 'SUPPRESSED' THEN 'SUPPRESSED' ELSE s.status::text END`;
const OUTBOX_STATUS = Prisma.sql`CASE WHEN o.status::text IN ('PENDING_PDF', 'PENDING_SEND') THEN 'QUEUED' WHEN o.status::text = 'FAILED' AND o.failure_code = 'SUPPRESSED' THEN 'SUPPRESSED' ELSE o.status::text END`;
const OUTBOX_SUBJECT = Prisma.sql`COALESCE(o.subject, o.payload_json #>> '{overrides,subject}')`;

/** What a query string gives a route: Express turns a repeated parameter (?type=a&type=b) into an array. */
export type RawQuery<K extends string> = Partial<Record<K, unknown>>;

/**
 * Each query parameter as one string. A repeated or nested one is refused, never coerced: `["a","b"]` would pass a
 * `.includes` check as "a,b" or reach `.trim()` and fail as a 500. A number (an in-process caller's limit) is
 * written out.
 */
export function singleValues<K extends string>(raw: RawQuery<K>): Partial<Record<K, string>> {
  const out: Partial<Record<K, string>> = {};
  for (const key of Object.keys(raw) as K[]) {
    const value = raw[key];
    if (value === undefined) continue;
    if (typeof value === 'number' && Number.isFinite(value)) {
      out[key] = String(value);
    } else if (typeof value === 'string') {
      out[key] = value;
    } else {
      throw new BadRequestException(`Give "${key}" once, as text.`);
    }
  }
  return out;
}

function pick<T extends string>(value: unknown, allowed: readonly T[], what: string): T | undefined {
  if (value === undefined || value === '') return undefined;
  if (typeof value !== 'string') throw new BadRequestException(`Give "${what}" once, as text.`);
  if (!(allowed as readonly string[]).includes(value)) throw new BadRequestException(`Unknown ${what} "${value.slice(0, 40)}".`);
  return value as T;
}

/** A time as a query parameter: an ISO string cast to timestamptz, so the session's time zone cannot shift it. */
function at(date: Date): Prisma.Sql {
  return Prisma.sql`${date.toISOString()}::timestamptz`;
}

function likePattern(text: string): string {
  return `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

function parseDate(value: string | undefined, end: boolean): Date | undefined {
  if (!value) return undefined;
  if (DATE_ONLY.test(value)) {
    const day = new Date(`${value}T00:00:00.000Z`);
    if (Number.isNaN(day.getTime())) throw new BadRequestException('That date is not valid.');
    // A date given as the end of a range includes the whole day.
    return end ? new Date(day.getTime() + DAY_MS) : day;
  }
  if (!DATE_TIME.test(value)) throw new BadRequestException('Give dates as YYYY-MM-DD or a full ISO time.');
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) throw new BadRequestException('That date is not valid.');
  return at;
}

export function encodeNoReplyCursor(row: { created_key: string; source: NoReplySource; id: string }): string {
  return Buffer.from(JSON.stringify({ t: row.created_key, s: row.source, i: row.id })).toString('base64url');
}

export function decodeNoReplyCursor(cursor: string): Cursor {
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
  } catch {
    parsed = null;
  }
  const c = parsed as Partial<Cursor> | null;
  if (!c || typeof c.t !== 'string' || !CURSOR_TIME.test(c.t) || (c.s !== 'system' && c.s !== 'business') || typeof c.i !== 'string' || !UUID.test(c.i)) {
    throw new BadRequestException('That page of the list is not valid. Start again from the top.');
  }
  return { t: c.t, s: c.s, i: c.i };
}

/** The rows of one source that come after the cursor in (created_at DESC, source DESC, id DESC) order. */
function afterCursor(alias: 's' | 'o', source: NoReplySource, cursor: Cursor): Prisma.Sql {
  const col = Prisma.raw(`${alias}.created_at`);
  const id = Prisma.raw(`${alias}.id`);
  const at = Prisma.sql`(${cursor.t}::timestamp AT TIME ZONE 'UTC')`;
  if (SOURCE_RANK[source] < SOURCE_RANK[cursor.s]) return Prisma.sql`${col} <= ${at}`;
  if (SOURCE_RANK[source] > SOURCE_RANK[cursor.s]) return Prisma.sql`${col} < ${at}`;
  return Prisma.sql`(${col} < ${at} OR (${col} = ${at} AND ${id} < ${cursor.i}::uuid))`;
}

/** Why the text is or is not shown, in words for the page. */
function bodyNoteText(note: BodyNote, bodyDays: number): string {
  switch (note) {
    case 'shown':
      return 'Shown as it was sent, with links and outside images removed.';
    case 'security':
      return 'Codes, sign-in and reset links, security alerts and backups are never stored.';
    case 'not-stored':
      return 'The text of this kind of email is not stored (team invitations, and mail sent before the text was recorded).';
    case 'sign-in-link':
      return 'This email carries a link that signs the recipient in (an RFQ invitation, supplier portal link or quotation), so its text is not shown here.';
    case 'cleared':
      return `The text is no longer kept: it is cleared ${bodyDays} days after sending.`;
  }
}

/**
 * Communications, No-reply mail and People: every email sent from the platform address (no-reply@), the platform's own
 * and the workspaces' mail sent as "<Shop> via SoftdigitIMS", with full addresses, and the people that mail reaches.
 * Opening an email, opening a person, and searching for one exact address are audited (platform trail only).
 */
@Injectable()
export class PlatformNoReplyMailService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly audit: PlatformAuditService,
  ) {}

  private sys<T>(work: () => Promise<T>) {
    return TenantContext.runWithSystemAccess(work);
  }

  /**
   * How long rows and text are kept. `days` is the longest either log keeps a row: a range starting earlier finds
   * nothing more. `logDays` tells the two apart: document emails (the outbox) are kept longer than the rest (the
   * system email log, which also holds workspace mail with no outbox row: invitations, payment reminders).
   */
  private retention() {
    const cfg = retentionConfig(this.config);
    return {
      days: Math.max(cfg.systemEmailDays, cfg.emailLogDays),
      bodyDays: cfg.emailBodyDays,
      logDays: { documents: cfg.emailLogDays, other: cfg.systemEmailDays },
    };
  }

  private filters(params: NoReplyMailQuery, now = new Date()): { filters: Filters; retentionDays: number } {
    const { days } = this.retention();
    const oldest = new Date(now.getTime() - days * DAY_MS);
    const until = parseDate(params.to, true) ?? now;
    const requested = parseDate(params.from, false) ?? new Date(until.getTime() - DEFAULT_DAYS * DAY_MS);
    const since = requested < oldest ? oldest : requested;
    if (since >= until) throw new BadRequestException('The start of the range must be before its end.');
    const companyId = params.companyId?.trim() || undefined;
    if (companyId && !UUID.test(companyId)) throw new BadRequestException('That workspace id is not valid.');
    const template = params.template?.trim() || undefined;
    if (template && !/^[a-z0-9_]{1,80}$/.test(template)) throw new BadRequestException('That template id is not valid.');
    const q = typeof params.q === 'string' ? params.q.trim().slice(0, 200) : '';
    const exact = q && ADDRESS.test(q) ? normaliseAddress(q) : undefined;
    return {
      retentionDays: days,
      filters: {
        type: pick(params.type, NO_REPLY_TYPES, 'type'),
        status: pick(params.status, NO_REPLY_STATUSES, 'status'),
        companyId,
        since,
        until,
        exact,
        like: q && !exact ? likePattern(q.toLowerCase()) : undefined,
        template,
      },
    };
  }

  private systemWhere(f: Filters, withStatus: boolean, cursor?: Cursor): Prisma.Sql {
    const parts: Prisma.Sql[] = [Prisma.sql`s.created_at >= ${at(f.since)}`, Prisma.sql`s.created_at < ${at(f.until)}`];
    if (f.companyId) parts.push(Prisma.sql`s.company_id = ${f.companyId}::uuid`);
    if (f.exact) parts.push(Prisma.sql`lower(s.recipient) = ${f.exact}`);
    if (f.like) parts.push(Prisma.sql`(lower(s.recipient) LIKE ${f.like} OR lower(s.subject) LIKE ${f.like})`);
    if (f.template) parts.push(Prisma.sql`s.template = ${f.template}`);
    if (f.type) parts.push(Prisma.sql`(${SYSTEM_TYPE}) = ${f.type}`);
    if (withStatus && f.status) parts.push(Prisma.sql`(${SYSTEM_STATUS}) = ${f.status}`);
    if (cursor) parts.push(afterCursor('s', 'system', cursor));
    return Prisma.join(parts, ' AND ');
  }

  /** Null when the filters leave the outbox out (a type other than business). */
  private outboxWhere(f: Filters, withStatus: boolean, cursor?: Cursor): Prisma.Sql | null {
    if (f.type && f.type !== 'business') return null;
    const parts: Prisma.Sql[] = [Prisma.sql`o.sender_mode = 'relay'`, Prisma.sql`o.created_at >= ${at(f.since)}`, Prisma.sql`o.created_at < ${at(f.until)}`];
    if (f.companyId) parts.push(Prisma.sql`o.company_id = ${f.companyId}::uuid`);
    if (f.exact) parts.push(Prisma.sql`lower(o.recipient) = ${f.exact}`);
    if (f.like) parts.push(Prisma.sql`(lower(o.recipient) LIKE ${f.like} OR lower(COALESCE(${OUTBOX_SUBJECT}, '')) LIKE ${f.like})`);
    if (f.template) parts.push(Prisma.sql`o.template_id = ${f.template}`);
    if (withStatus && f.status) parts.push(Prisma.sql`(${OUTBOX_STATUS}) = ${f.status}`);
    if (cursor) parts.push(afterCursor('o', 'business', cursor));
    return Prisma.join(parts, ' AND ');
  }

  /**
   * One page of both logs, newest first. Each source is ordered and limited on its own (on its created_at index) before
   * the two are merged, so a page reads at most twice its size whatever the logs hold.
   */
  private async rows(f: Filters, take: number, cursor?: Cursor): Promise<ListRow[]> {
    const system = Prisma.sql`(
      SELECT 'system'::text AS source, s.id, s.created_at,
             to_char(s.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US') AS created_key,
             ${SYSTEM_TYPE} AS mail_type, s.template, s.recipient, s.subject, s.company_id, ${SYSTEM_STATUS} AS status,
             s.failure_code, s.sent_at, s.delivered_at, NULL::text AS document_number, NULL::text AS entity_type
        FROM system_email_messages s
       WHERE ${this.systemWhere(f, true, cursor)}
       ORDER BY s.created_at DESC, s.id DESC
       LIMIT ${take})`;
    const outboxWhere = this.outboxWhere(f, true, cursor);
    const outbox = outboxWhere
      ? Prisma.sql`(
      SELECT 'business'::text AS source, o.id, o.created_at,
             to_char(o.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US') AS created_key,
             'business'::text AS mail_type, o.template_id AS template, o.recipient, ${OUTBOX_SUBJECT} AS subject, o.company_id,
             ${OUTBOX_STATUS} AS status, o.failure_code, o.sent_at, o.delivered_at, o.document_number, o.entity_type
        FROM document_email_outbox o
       WHERE ${outboxWhere}
       ORDER BY o.created_at DESC, o.id DESC
       LIMIT ${take})`
      : null;
    const union = outbox ? Prisma.sql`${system} UNION ALL ${outbox}` : system;
    return this.sys(() =>
      this.prisma.$queryRaw<ListRow[]>(Prisma.sql`
        SELECT * FROM (${union}) x
         ORDER BY x.created_at DESC, (x.source = 'system') DESC, x.id DESC
         LIMIT ${take}`),
    );
  }

  /** Counts by status for the same filters (the status filter aside), for the tiles. */
  private async byStatus(f: Filters): Promise<Record<NoReplyStatus, number>> {
    const outboxWhere = this.outboxWhere(f, false);
    const system = Prisma.sql`SELECT ${SYSTEM_STATUS} AS status FROM system_email_messages s WHERE ${this.systemWhere(f, false)}`;
    const union = outboxWhere ? Prisma.sql`${system} UNION ALL SELECT ${OUTBOX_STATUS} AS status FROM document_email_outbox o WHERE ${outboxWhere}` : system;
    const counted = await this.sys(() =>
      this.prisma.$queryRaw<Array<{ status: NoReplyStatus; n: number }>>(Prisma.sql`SELECT x.status, count(*)::int AS n FROM (${union}) x GROUP BY x.status`),
    );
    const out = Object.fromEntries(NO_REPLY_STATUSES.map((s) => [s, 0])) as Record<NoReplyStatus, number>;
    for (const row of counted) if ((NO_REPLY_STATUSES as readonly string[]).includes(row.status)) out[row.status] = Number(row.n);
    return out;
  }

  private async companyNames(ids: Array<string | null>): Promise<Map<string, string>> {
    const unique = [...new Set(ids.filter((id): id is string => !!id))];
    if (!unique.length) return new Map();
    const companies = await this.sys(() => this.prisma.company.findMany({ where: { id: { in: unique } }, select: { id: true, companyName: true } }));
    return new Map(companies.map((c) => [c.id, c.companyName]));
  }

  private async page(f: Filters, params: { cursor?: string; limit?: string | number }) {
    const limit = Math.min(Math.max(Math.trunc(Number(params.limit)) || DEFAULT_PAGE, 1), MAX_PAGE);
    const cursor = params.cursor ? decodeNoReplyCursor(params.cursor) : undefined;
    const [rows, byStatus] = await Promise.all([this.rows(f, limit + 1, cursor), this.byStatus(f)]);
    const page = rows.slice(0, limit);
    const names = await this.companyNames(page.map((r) => r.company_id));
    const items: NoReplyMailItem[] = page.map((r) => ({
      source: r.source,
      id: r.id,
      createdAt: r.created_at,
      type: r.mail_type,
      template: r.template,
      recipient: r.recipient,
      subject: r.subject,
      companyId: r.company_id,
      companyName: r.company_id ? (names.get(r.company_id) ?? null) : null,
      status: r.status,
      failureCode: r.failure_code,
      sentAt: r.sent_at,
      deliveredAt: r.delivered_at,
      documentNumber: r.document_number || null,
      entityType: r.entity_type,
    }));
    return { byStatus, items, nextCursor: rows.length > limit ? encodeNoReplyCursor(page[page.length - 1]) : null };
  }

  /** GET /platform/no-reply-mail: both logs, newest first, filtered; full addresses. */
  async list(admin: RequestUser, raw: RawQuery<keyof NoReplyMailQuery>) {
    const params: NoReplyMailQuery = singleValues(raw);
    const { filters, retentionDays } = this.filters(params);
    const result = await this.page(filters, params);
    // Looking one person up by address is recorded once per search, not per page.
    if (filters.exact && !params.cursor) {
      await this.audit.logPlatformAction({
        userId: admin.id,
        adminEmail: admin.email,
        companyId: filters.companyId ?? null,
        action: 'platform_no_reply_mail_search',
        entityType: 'MailPerson',
        entityId: addressRef(filters.exact),
        recordCode: maskAddress(filters.exact),
        extra: { results: result.items.length },
        tenantCopy: false,
      });
    }
    const { bodyDays, logDays } = this.retention();
    return { from: filters.since.toISOString(), to: filters.until.toISOString(), retentionDays, bodyDays, logDays, ...result };
  }

  /** The text to show, or why none is shown. Unknown templates and missing templates show nothing. */
  private body(template: string | null, sensitive: boolean, html: string | null | undefined): { html: string | null; note: BodyNote } {
    if (sensitive) return { html: null, note: 'security' };
    const policy = mailBodyPolicy(template);
    if (policy === 'workspace-only') return { html: null, note: 'sign-in-link' };
    if (policy !== 'store') return { html: null, note: 'not-stored' };
    if (!html) return { html: null, note: 'cleared' };
    return { html: sanitizeMailForOperators(html, { imageOrigins: this.imageOrigins() }), note: 'shown' };
  }

  /** Where images in a shown email may come from: the web app, where the email logo is served. */
  private imageOrigins(): string[] {
    const origins = [emailLogoUrl(), resolvePublicWebOrigin(this.config)].map((url) => {
      try {
        const parsed = new URL(url);
        return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.origin : null;
      } catch {
        return null;
      }
    });
    return [...new Set(origins.filter((o): o is string => !!o))];
  }

  /** GET /platform/no-reply-mail/:source/:id: one email with what it held, as far as it may be shown. Audited. */
  async detail(admin: RequestUser, source: string, id: string) {
    const which = pick(source, NO_REPLY_SOURCES, 'source');
    if (!which || !UUID.test(id)) throw new NotFoundException('That email is not in the log.');
    const mail = which === 'system' ? await this.systemDetail(id) : await this.outboxDetail(id);
    if (!mail) throw new NotFoundException('That email is not in the log.');
    const names = await this.companyNames([mail.companyId]);
    const { bodyDays } = this.retention();
    await this.audit.logPlatformAction({
      userId: admin.id,
      adminEmail: admin.email,
      companyId: mail.companyId,
      action: 'platform_no_reply_mail_view',
      entityType: which === 'system' ? 'SystemEmailMessage' : 'DocumentEmailOutbox',
      entityId: id,
      recordCode: maskAddress(mail.to),
      extra: { source: which, template: mail.template, bodyShown: mail.body.note === 'shown' },
      tenantCopy: false,
    });
    const { body, ...rest } = mail;
    return {
      ...rest,
      companyName: mail.companyId ? (names.get(mail.companyId) ?? null) : null,
      // The page shows the text in a sandboxed frame whose content policy allows images from these origins only.
      body: body.html ? { html: body.html, imageOrigins: this.imageOrigins() } : null,
      bodyNote: { code: body.note, text: bodyNoteText(body.note, bodyDays) },
    };
  }

  private timeline(row: { createdAt: Date; sentAt: Date | null; deliveredAt: Date | null; updatedAt: Date; status: NoReplyStatus }) {
    const events: Array<{ at: Date; event: string; label: string }> = [{ at: row.createdAt, event: 'created', label: row.status === 'QUEUED' ? 'Queued' : 'Logged' }];
    if (row.sentAt) events.push({ at: row.sentAt, event: 'sent', label: 'Accepted by the mail provider' });
    if (row.deliveredAt) events.push({ at: row.deliveredAt, event: 'delivered', label: 'Delivered to the recipient’s mail server' });
    const ended: Partial<Record<NoReplyStatus, string>> = {
      FAILED: 'Failed',
      SUPPRESSED: 'Not sent: the address is blocked',
      BOUNCED: 'Bounced',
      COMPLAINED: 'Reported as spam by the recipient',
    };
    const last = ended[row.status];
    if (last) events.push({ at: row.updatedAt, event: row.status.toLowerCase(), label: last });
    else if (!row.deliveredAt && row.updatedAt.getTime() - (row.sentAt ?? row.createdAt).getTime() > 1000) events.push({ at: row.updatedAt, event: 'updated', label: 'Last update' });
    return events.sort((a, b) => a.at.getTime() - b.at.getTime());
  }

  private async systemDetail(id: string) {
    const row = await this.sys(() => this.prisma.systemEmailMessage.findUnique({ where: { id } }));
    if (!row) return null;
    const status: NoReplyStatus = row.status === 'FAILED' && row.failureCode === 'SUPPRESSED' ? 'SUPPRESSED' : row.status;
    const type: NoReplyType = row.sensitive ? 'security' : row.kind === 'business' ? 'business' : row.kind === 'internal' ? 'internal' : row.kind === 'notice' ? 'notice' : 'account';
    return {
      source: 'system' as const,
      id: row.id,
      type,
      template: row.template,
      status,
      failureCode: row.failureCode,
      failureReason: safeProviderError(row.lastError),
      attempts: row.attempts,
      createdAt: row.createdAt,
      sentAt: row.sentAt,
      deliveredAt: row.deliveredAt,
      updatedAt: row.updatedAt,
      from: row.fromEmail ? { email: row.fromEmail, name: row.fromName } : null,
      replyTo: row.replyTo,
      to: row.recipient,
      cc: [] as string[],
      bcc: [] as string[],
      subject: row.subject,
      companyId: row.companyId,
      document: null,
      attachments: [] as string[],
      timeline: this.timeline({ ...row, status }),
      body: this.body(row.template, row.sensitive, row.bodyHtml),
    };
  }

  /** Only rows sent through the platform address: a workspace's own SMTP or address is not no-reply mail. */
  private async outboxDetail(id: string) {
    const row = await this.sys(() => this.prisma.documentEmailOutbox.findFirst({ where: { id, senderMode: 'relay' } }));
    if (!row) return null;
    const status: NoReplyStatus =
      row.status === 'PENDING_PDF' || row.status === 'PENDING_SEND' ? 'QUEUED' : row.status === 'FAILED' && row.failureCode === 'SUPPRESSED' ? 'SUPPRESSED' : row.status;
    const payload = (row.payloadJson ?? {}) as StoredPayload;
    return {
      source: 'business' as const,
      id: row.id,
      type: 'business' as const,
      template: row.templateId,
      status,
      failureCode: row.failureCode,
      failureReason: safeProviderError(row.lastError),
      attempts: row.attempts,
      createdAt: row.createdAt,
      sentAt: row.sentAt,
      deliveredAt: row.deliveredAt,
      updatedAt: row.updatedAt,
      from: row.fromEmail ? { email: row.fromEmail, name: row.fromName } : null,
      replyTo: row.replyTo,
      to: row.recipient,
      cc: row.cc,
      bcc: row.bcc,
      subject: row.subject ?? payload.overrides?.subject ?? null,
      companyId: row.companyId,
      document: row.documentNumber || row.entityId ? { type: row.entityType, id: row.entityId, number: row.documentNumber || null } : null,
      attachments: row.attachmentFilename ? [row.attachmentFilename] : [],
      timeline: this.timeline({ ...row, status }),
      // Document mail keeps its text in the payload until it is sent and cleared with it (email-activity does the same).
      body: this.body(row.templateId, false, row.bodyHtml ?? payload.overrides?.html),
    };
  }

  /**
   * Everyone the platform address writes to or knows of, one row per address (matched in lower case, shown as written):
   * user accounts, billing contacts, blocked addresses (platform-wide and per workspace), a workspace's customers and
   * suppliers only once they have received mail from the platform address, and anyone else who has received no-reply
   * mail. Workspace contacts are listed here only; marketing audiences are built from user accounts alone.
   */
  private entriesSql(): Prisma.Sql {
    return Prisma.sql`
      recipients AS (
        SELECT lower(s.recipient) AS key, max(s.recipient) AS email, s.company_id, bool_or(s.kind = 'business') AS business
          FROM system_email_messages s GROUP BY lower(s.recipient), s.company_id
        UNION ALL
        SELECT lower(o.recipient), max(o.recipient), o.company_id, true
          FROM document_email_outbox o WHERE o.sender_mode = 'relay' GROUP BY lower(o.recipient), o.company_id
      ),
      entries AS (
        SELECT lower(u.email) AS key, u.email, u.name, 'user'::text AS source, m.company_id, 1 AS rank
          FROM users u LEFT JOIN company_memberships m ON m.user_id = u.id AND m.status::text <> 'REMOVED'
         WHERE u.deleted_at IS NULL
        UNION ALL
        SELECT lower(btrim(c.billing_details->>'email')), btrim(c.billing_details->>'email'), NULL, 'billing', c.id, 2
          FROM companies c
         WHERE jsonb_typeof(c.billing_details->'email') = 'string' AND position('@' IN c.billing_details->>'email') > 1
        UNION ALL
        SELECT lower(cu.email), cu.email, cu.customer_name, 'customer', sh.company_id, 3
          FROM customers cu JOIN shops sh ON sh.id = cu.shop_id
         WHERE cu.email IS NOT NULL
           AND EXISTS (SELECT 1 FROM recipients r WHERE r.business AND r.key = lower(cu.email) AND r.company_id = sh.company_id)
        UNION ALL
        SELECT lower(su.email), su.email, su.supplier_name, 'supplier', su.company_id, 4
          FROM suppliers su
         WHERE su.email IS NOT NULL AND su.deleted_at IS NULL
           AND EXISTS (SELECT 1 FROM recipients r WHERE r.business AND r.key = lower(su.email) AND r.company_id = su.company_id)
        UNION ALL
        SELECT lower(g.email), g.email, NULL, 'suppressed', NULL::uuid, 5 FROM email_suppressions g
        UNION ALL
        SELECT lower(w.email), w.email, NULL, 'suppressed', w.company_id, 5 FROM company_email_suppressions w
        UNION ALL
        SELECT r.key, r.email, NULL, 'recipient', r.company_id, 6 FROM recipients r
      )`;
  }

  /** Per address: tips and news choices of a user account, blocks, and the no-reply mail it received. */
  private async personFacts(keys: string[]): Promise<PersonFacts> {
    if (!keys.length) return { users: new Map(), global: new Map(), workspaces: new Map(), stats: new Map() };
    const list = Prisma.join(keys);
    const since30 = new Date(Date.now() - 30 * DAY_MS);
    const [users, global, workspaces, stats] = await this.sys(() =>
      Promise.all([
        this.prisma.$queryRaw<Array<{ key: string; tips: boolean; news: boolean; active: boolean }>>(Prisma.sql`
          SELECT lower(u.email) AS key,
                 COALESCE(u.product_tips_opt_in, (SELECT c.marketing_opt_in FROM user_consents c WHERE c.user_id = u.id ORDER BY c.accepted_at DESC LIMIT 1), false) AS tips,
                 u.marketing_opt_in AS news, u.is_active AS active
            FROM users u WHERE u.deleted_at IS NULL AND lower(u.email) IN (${list})`),
        this.prisma.$queryRaw<Array<{ key: string; reason: string }>>(Prisma.sql`SELECT lower(email) AS key, reason::text AS reason FROM email_suppressions WHERE lower(email) IN (${list})`),
        this.prisma.$queryRaw<Array<{ key: string; n: number }>>(Prisma.sql`SELECT lower(email) AS key, count(*)::int AS n FROM company_email_suppressions WHERE lower(email) IN (${list}) GROUP BY lower(email)`),
        this.prisma.$queryRaw<Array<{ key: string; last_at: Date; last30: number }>>(Prisma.sql`
          SELECT x.key, max(x.created_at) AS last_at, (count(*) FILTER (WHERE x.created_at >= ${at(since30)}))::int AS last30 FROM (
            SELECT lower(recipient) AS key, created_at FROM system_email_messages WHERE lower(recipient) IN (${list})
            UNION ALL
            SELECT lower(recipient), created_at FROM document_email_outbox WHERE sender_mode = 'relay' AND lower(recipient) IN (${list})
          ) x GROUP BY x.key`),
      ]),
    );
    return {
      users: new Map(users.map((u) => [u.key, u])),
      global: new Map(global.map((g) => [g.key, g.reason])),
      workspaces: new Map(workspaces.map((w) => [w.key, Number(w.n)])),
      stats: new Map(stats.map((s) => [s.key, { lastAt: s.last_at, last30: Number(s.last30) }])),
    };
  }

  /** "Other recipient" only when the address is nothing else. */
  private static shownSources(sources: PersonSource[]): PersonSource[] {
    const known: PersonSource[] = sources.filter((s) => s !== 'recipient');
    return known.length ? PERSON_SOURCES.filter((s) => known.includes(s)) : ['recipient'];
  }

  /** GET /platform/mail-people: one row per address, in address order. */
  async people(raw: RawQuery<'q' | 'source' | 'companyId' | 'cursor' | 'limit'>) {
    const params = singleValues(raw);
    const limit = Math.min(Math.max(Math.trunc(Number(params.limit)) || DEFAULT_PAGE, 1), MAX_PAGE);
    const source = pick(params.source, PERSON_SOURCES, 'source');
    const companyId = params.companyId?.trim() || undefined;
    if (companyId && !UUID.test(companyId)) throw new BadRequestException('That workspace id is not valid.');
    const q = typeof params.q === 'string' ? params.q.trim().toLowerCase().slice(0, 200) : '';
    let after = '';
    if (params.cursor) {
      try {
        after = Buffer.from(params.cursor, 'base64url').toString('utf8');
      } catch {
        after = '';
      }
      if (!after || after.length > 320) throw new BadRequestException('That page of the list is not valid. Start again from the top.');
    }
    const having: Prisma.Sql[] = [Prisma.sql`true`];
    if (source === 'recipient') having.push(Prisma.sql`bool_and(e.source = 'recipient')`);
    else if (source) having.push(Prisma.sql`bool_or(e.source = ${source})`);
    if (companyId) having.push(Prisma.sql`bool_or(e.company_id = ${companyId}::uuid)`);
    if (q) having.push(Prisma.sql`bool_or(e.key LIKE ${likePattern(q)} OR lower(COALESCE(e.name, '')) LIKE ${likePattern(q)})`);
    const rows = await this.sys(() =>
      this.prisma.$queryRaw<Array<{ key: string; email: string; name: string | null; sources: PersonSource[]; company_ids: string[] }>>(Prisma.sql`
        WITH ${this.entriesSql()},
        page AS (
          SELECT e.key FROM entries e
           WHERE e.key > ${after} AND e.key <> ''
           GROUP BY e.key
          HAVING ${Prisma.join(having, ' AND ')}
           ORDER BY e.key
           LIMIT ${limit + 1}
        )
        SELECT e.key,
               (array_agg(e.email ORDER BY e.rank))[1] AS email,
               (array_agg(e.name ORDER BY e.rank) FILTER (WHERE e.name IS NOT NULL))[1] AS name,
               array_agg(DISTINCT e.source) AS sources,
               array_remove(array_agg(DISTINCT e.company_id::text), NULL) AS company_ids
          FROM entries e JOIN page p ON p.key = e.key
         GROUP BY e.key
         ORDER BY e.key`),
    );
    const page = rows.slice(0, limit);
    const keys = page.map((r) => r.key);
    const [facts, names] = await Promise.all([this.personFacts(keys), this.companyNames(page.flatMap((r) => r.company_ids))]);
    return {
      items: page.map((r) => {
        const user = facts.users.get(r.key);
        const stats = facts.stats.get(r.key);
        return {
          email: r.email,
          name: r.name,
          sources: PlatformNoReplyMailService.shownSources(r.sources),
          workspaces: r.company_ids.slice(0, 3).map((id) => ({ id, name: names.get(id) ?? null })),
          workspaceCount: r.company_ids.length,
          // Tips and news are choices of a user account; a customer or supplier has none.
          tips: user ? user.tips : null,
          news: user ? user.news : null,
          suppressed: { global: facts.global.get(r.key) ?? null, workspaces: facts.workspaces.get(r.key) ?? 0 },
          lastEmailAt: stats?.lastAt ?? null,
          last30Days: stats?.last30 ?? 0,
        };
      }),
      nextCursor: rows.length > limit ? Buffer.from(page[page.length - 1].key, 'utf8').toString('base64url') : null,
    };
  }

  /** GET /platform/mail-people/:email: who the address is, what blocks it, and the no-reply mail it received. Audited. */
  async person(admin: RequestUser, email: string, raw: RawQuery<'cursor' | 'limit'> = {}) {
    const params = singleValues(raw);
    if (typeof email !== 'string') throw new BadRequestException('That is not an email address.');
    const key = normaliseAddress(email ?? '');
    if (!ADDRESS.test(key) || key.length > 320) throw new BadRequestException('That is not an email address.');
    const entries = await this.sys(() =>
      this.prisma.$queryRaw<PersonEntry[]>(Prisma.sql`WITH ${this.entriesSql()} SELECT e.key, e.email, e.name, e.source, e.company_id::text AS company_id FROM entries e WHERE e.key = ${key} ORDER BY e.rank`),
    );
    const { days, logDays } = this.retention();
    const now = new Date();
    const history = await this.page({ since: new Date(now.getTime() - days * DAY_MS), until: now, exact: key }, params);
    if (!entries.length && !history.items.length) throw new NotFoundException('No one with that address is known, and no no-reply mail went to it.');

    const [user, globalBlock, workspaceBlocks] = await this.sys(() =>
      Promise.all([
        this.prisma.user.findFirst({
          where: { email: { equals: key, mode: 'insensitive' }, deletedAt: null },
          select: {
            id: true,
            name: true,
            email: true,
            isActive: true,
            productTipsOptIn: true,
            marketingOptIn: true,
            consents: { orderBy: { acceptedAt: 'desc' }, take: 1, select: { marketingOptIn: true } },
            memberships: { where: { status: { not: 'REMOVED' } }, select: { companyId: true, status: true } },
          },
        }),
        this.prisma.emailSuppression.findFirst({ where: { email: { equals: key, mode: 'insensitive' } } }),
        this.prisma.companyEmailSuppression.findMany({ where: { email: { equals: key, mode: 'insensitive' } }, orderBy: { createdAt: 'desc' } }),
      ]),
    );
    const names = await this.companyNames([...entries.map((e) => e.company_id), ...workspaceBlocks.map((b) => b.companyId), ...(user?.memberships.map((m) => m.companyId) ?? [])]);
    const named = (id: string | null) => (id ? { id, name: names.get(id) ?? null } : null);
    const of = (source: PersonSource) => [...new Set(entries.filter((e) => e.source === source && e.company_id).map((e) => e.company_id as string))].map((id) => named(id));

    if (!params.cursor) {
      await this.audit.logPlatformAction({
        userId: admin.id,
        adminEmail: admin.email,
        action: 'platform_mail_person_view',
        entityType: 'MailPerson',
        entityId: addressRef(key),
        recordCode: maskAddress(key),
        extra: { sources: PlatformNoReplyMailService.shownSources(entries.map((e) => e.source)), emails: history.items.length },
        tenantCopy: false,
      });
    }

    return {
      email: entries[0]?.email ?? user?.email ?? key,
      name: user?.name ?? entries.find((e) => e.name)?.name ?? null,
      sources: PlatformNoReplyMailService.shownSources(entries.length ? entries.map((e) => e.source) : ['recipient']),
      user: user
        ? {
            id: user.id,
            name: user.name,
            active: user.isActive,
            tips: user.productTipsOptIn ?? user.consents[0]?.marketingOptIn ?? false,
            news: user.marketingOptIn,
            workspaces: user.memberships.map((m) => ({ id: m.companyId, name: names.get(m.companyId) ?? null, status: m.status })),
          }
        : null,
      billingContactFor: of('billing'),
      customerOf: of('customer'),
      supplierOf: of('supplier'),
      suppression: {
        global: globalBlock ? { reason: globalBlock.reason, detail: globalBlock.detail, since: globalBlock.createdAt } : null,
        workspaces: workspaceBlocks.map((b) => ({ companyId: b.companyId, companyName: names.get(b.companyId) ?? null, reason: b.reason, detail: b.detail, since: b.createdAt })),
      },
      history: { retentionDays: days, logDays, ...history },
    };
  }
}
