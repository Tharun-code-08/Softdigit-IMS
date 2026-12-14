import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { mailPolicy } from '../../common/mail/mail-policy';
import { TenantContext } from '../../common/tenant/tenant-context';
import type { RequestUser } from '../../common/types/request-user';
import { PrismaService } from '../../prisma/prisma.service';
import { PlatformAuditService } from '../platform/platform-audit.service';
import { decodeCursor, encodeCursor, listQuery, type NoReplyRow } from './no-reply-mail.query';
import { addressRef, maskAddress } from './platform-communications.service';
import { isExactAddress, PlatformNoReplyMailService } from './platform-no-reply-mail.service';

const PAGE = 50;

export const PEOPLE_FILTERS = ['all', 'accounts', 'news', 'contacts', 'bounced', 'complained', 'tips_off'] as const;
export type PeopleFilter = (typeof PEOPLE_FILTERS)[number];

export type PersonSource = 'account' | 'billing' | 'workspace_contact' | 'other';

type PersonRow = {
  key: string;
  email: string;
  name: string | null;
  source: PersonSource;
  companyIds: string[] | null;
  tips: boolean | null;
  news: boolean | null;
  blockedFor: string[] | null;
  lastMailAt: Date | null;
  recentCount: number;
};

/**
 * Everyone the platform address has to do with: accounts, billing contacts, addresses on a suppression list,
 * and whoever a log says it mailed. A workspace's customer or supplier is here only when such mail went to
 * them: their contact books are not listed. There is no table of people; this is read from what exists.
 */
function peopleQuery(where: Prisma.Sql[], take: number): Prisma.Sql {
  return Prisma.sql`
    WITH mail AS (
      SELECT lower(recipient) AS key, recipient AS shown, company_id, created_at, (kind = 'business') AS workspace_mail FROM system_email_messages
      UNION ALL
      SELECT lower(recipient), recipient, company_id, created_at, true FROM document_email_outbox WHERE sender_mode = 'relay'
    ),
    stats AS (
      SELECT key, min(shown) AS shown, max(created_at) AS last_at,
        count(*) FILTER (WHERE created_at >= now() - interval '30 days')::int AS recent,
        bool_or(NOT workspace_mail) AS got_platform,
        array_agg(DISTINCT company_id::text) FILTER (WHERE company_id IS NOT NULL AND workspace_mail) AS senders
      FROM mail GROUP BY key
    ),
    account AS (
      SELECT lower(u.email) AS key, u.email AS shown, u.name, u.product_tips_opt_in AS tips, u.marketing_opt_in AS news,
        array_agg(DISTINCT m.company_id::text) FILTER (WHERE m.company_id IS NOT NULL) AS companies
      FROM users u LEFT JOIN company_memberships m ON m.user_id = u.id AND m.removed_at IS NULL
      WHERE u.deleted_at IS NULL
      GROUP BY u.id
    ),
    billing AS (
      SELECT lower(billing_details ->> 'email') AS key, min(billing_details ->> 'email') AS shown, array_agg(id::text) AS companies
      FROM companies WHERE COALESCE(billing_details ->> 'email', '') <> '' GROUP BY 1
    ),
    blocked AS (
      SELECT key, array_agg(DISTINCT reason::text) AS reasons FROM (
        SELECT lower(email) AS key, reason::text AS reason FROM email_suppressions
        UNION ALL
        SELECT lower(email), reason::text FROM company_email_suppressions
      ) AS listed GROUP BY key
    ),
    everyone AS (
      SELECT key FROM stats UNION SELECT key FROM account UNION SELECT key FROM billing UNION SELECT key FROM blocked
    ),
    people AS (
      SELECT e.key, COALESCE(a.shown, b.shown, s.shown, e.key) AS email, a.name,
        CASE
          WHEN a.key IS NOT NULL THEN 'account'
          WHEN b.key IS NOT NULL THEN 'billing'
          WHEN s.senders IS NOT NULL AND NOT s.got_platform THEN 'workspace_contact'
          ELSE 'other'
        END AS source,
        COALESCE(a.companies, b.companies, s.senders) AS "companyIds",
        a.tips, a.news, bl.reasons AS "blockedFor", s.last_at AS "lastMailAt", COALESCE(s.recent, 0) AS "recentCount"
      FROM everyone e
      LEFT JOIN account a ON a.key = e.key
      LEFT JOIN billing b ON b.key = e.key
      LEFT JOIN stats s ON s.key = e.key
      LEFT JOIN blocked bl ON bl.key = e.key
    )
    SELECT * FROM people p
    ${where.length ? Prisma.sql`WHERE ${Prisma.join(where, ' AND ')}` : Prisma.empty}
    ORDER BY p.key
    LIMIT ${take}`;
}

const FILTER_SQL: Record<PeopleFilter, Prisma.Sql | null> = {
  all: null,
  accounts: Prisma.sql`p.source = 'account'`,
  contacts: Prisma.sql`p.source = 'workspace_contact'`,
  news: Prisma.sql`p.news IS TRUE`,
  bounced: Prisma.sql`'BOUNCE' = ANY(p."blockedFor")`,
  complained: Prisma.sql`'COMPLAINT' = ANY(p."blockedFor")`,
  tips_off: Prisma.sql`p.tips IS FALSE`,
};

const likePattern = (text: string) => `%${text.toLowerCase().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

@Injectable()
export class PlatformMailPeopleService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: PlatformAuditService,
    private readonly noReply: PlatformNoReplyMailService,
  ) {}

  private sys<T>(work: () => Promise<T>) {
    return TenantContext.runWithSystemAccess(work);
  }

  async list(admin: RequestUser, query: { q?: string; filter?: string; cursor?: string }) {
    const filter = (PEOPLE_FILTERS as readonly string[]).includes(query.filter ?? '') ? (query.filter as PeopleFilter) : 'all';
    const where: Prisma.Sql[] = [];
    const filtered = FILTER_SQL[filter];
    if (filtered) where.push(filtered);
    const search = query.q?.trim().slice(0, 100);
    if (search) {
      const pattern = likePattern(search);
      where.push(Prisma.sql`(p.key LIKE ${pattern} OR lower(COALESCE(p.name, '')) LIKE ${pattern})`);
    }
    const after = query.cursor ? Buffer.from(query.cursor, 'base64url').toString('utf8') : '';
    if (after) where.push(Prisma.sql`p.key > ${after}`);
    const rows = await this.sys(() => this.prisma.$queryRaw<PersonRow[]>(peopleQuery(where, PAGE + 1)));
    // A whole address typed in is a search for one person, and is recorded as such.
    if (search && !after && isExactAddress(search)) await this.noReply.auditAddressSearch(admin, search);
    const page = rows.slice(0, PAGE);
    const last = page[page.length - 1];
    return {
      items: await this.present(page),
      nextCursor: rows.length > PAGE && last ? Buffer.from(last.key).toString('base64url') : null,
    };
  }

  /** One person and the mail they were sent from the platform address. Opening the first page is audited. */
  async person(admin: RequestUser, email: string, cursorText?: string) {
    const key = email.trim().toLowerCase().slice(0, 320);
    const [row] = await this.sys(() => this.prisma.$queryRaw<PersonRow[]>(peopleQuery([Prisma.sql`p.key = ${key}`], 1)));
    if (!row) throw new NotFoundException('No mail or account is known for that address.');
    const cursor = decodeCursor(cursorText);
    const now = new Date();
    const history = await this.sys(() =>
      this.prisma.$queryRaw<NoReplyRow[]>(listQuery({ recipient: key, from: new Date(0), to: now }, cursor, PAGE + 1)),
    );
    if (!cursor) {
      await this.audit.logPlatformAction({
        userId: admin.id,
        adminEmail: admin.email,
        action: 'platform_mail_person_view',
        entityType: 'EmailAddress',
        entityId: addressRef(key),
        recordCode: maskAddress(key),
        tenantCopy: false,
      });
    }
    const page = history.slice(0, PAGE);
    const names = await this.noReply.companyNames(page.map((r) => r.companyId));
    const last = page[page.length - 1];
    const [person] = await this.present([row]);
    return {
      person,
      emails: page.map((r) => ({
        source: r.source,
        id: r.id,
        createdAt: r.createdAt,
        subject: r.subject,
        status: r.status,
        type: mailPolicy(r.template).type,
        companyName: r.companyId ? (names.get(r.companyId) ?? null) : null,
      })),
      nextCursor: history.length > PAGE && last ? encodeCursor({ at: last.cursorAt, source: last.source, id: last.id }) : null,
    };
  }

  private async present(rows: PersonRow[]) {
    const names = await this.noReply.companyNames(rows.flatMap((r) => r.companyIds ?? []));
    // A workspace contact has no account to name them: the workspace's own customer or supplier record does.
    const nameless = rows.filter((r) => !r.name && r.source === 'workspace_contact').map((r) => r.key);
    const contacts = new Map<string, string>();
    if (nameless.length) {
      const [customers, suppliers] = await this.sys(() =>
        Promise.all([
          this.prisma.customer.findMany({ where: { email: { in: nameless, mode: 'insensitive' } }, select: { email: true, customerName: true } }),
          this.prisma.supplier.findMany({ where: { email: { in: nameless, mode: 'insensitive' } }, select: { email: true, supplierName: true } }),
        ]),
      );
      for (const s of suppliers) if (s.email) contacts.set(s.email.toLowerCase(), s.supplierName);
      for (const c of customers) if (c.email) contacts.set(c.email.toLowerCase(), c.customerName);
    }
    return rows.map((r) => ({
      email: r.email,
      name: r.name ?? contacts.get(r.key) ?? null,
      source: r.source,
      workspaces: (r.companyIds ?? []).map((id) => ({ id, name: names.get(id) ?? null })),
      tips: r.tips,
      news: r.news,
      blockedFor: r.blockedFor ?? [],
      lastMailAt: r.lastMailAt,
      recentCount: r.recentCount,
    }));
  }
}
