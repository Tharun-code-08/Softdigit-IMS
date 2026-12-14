import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { MAIL_TEMPLATES, MAIL_TYPES, templatesOfType, type MailType } from '../../common/mail/mail-policy';

/**
 * The one list of mail sent from the platform address, read from both logs: the system email log, and the
 * outbox rows that went out "via SoftdigitIMS" (sender_mode = 'relay').
 */
export const MAIL_STATUSES = ['queued', 'sent', 'delivered', 'failed', 'bounced', 'complained', 'suppressed'] as const;
export type MailStatus = (typeof MAIL_STATUSES)[number];
export type MailSource = 'system' | 'business';

export type NoReplyFilters = {
  type?: MailType;
  status?: MailStatus;
  companyId?: string;
  from: Date;
  to: Date;
  search?: string;
  /** Exactly this address, whatever its letter case (a person's history). */
  recipient?: string;
};

export type NoReplyRow = {
  source: MailSource;
  id: string;
  cursorAt: string;
  createdAt: Date;
  recipient: string;
  subject: string | null;
  status: MailStatus;
  template: string | null;
  companyId: string | null;
  failureCode: string | null;
  attempts: number;
};

export type Cursor = { at: string; source: MailSource; id: string };

export function encodeCursor(cursor: Cursor): string {
  return Buffer.from(JSON.stringify([cursor.at, cursor.source, cursor.id])).toString('base64url');
}

export function decodeCursor(value: string | undefined): Cursor | undefined {
  if (!value) return undefined;
  try {
    const [at, source, id] = JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as unknown[];
    if (typeof at === 'string' && !Number.isNaN(Date.parse(at)) && (source === 'system' || source === 'business') && typeof id === 'string' && /^[0-9a-f-]{36}$/i.test(id)) {
      return { at, source, id };
    }
  } catch {
    // Falls through to the refusal below.
  }
  throw new BadRequestException('That page link is not valid.');
}

const SYSTEM_STATUS = Prisma.sql`lower(m.status::text)`;
const BUSINESS_STATUS = Prisma.sql`CASE
  WHEN m.status::text IN ('PENDING_PDF', 'PENDING_SEND') THEN 'queued'
  WHEN m.status::text = 'FAILED' AND m.failure_code = 'SUPPRESSED' THEN 'suppressed'
  ELSE lower(m.status::text) END`;
const BUSINESS_SUBJECT = Prisma.sql`COALESCE(m.subject, m.payload_json #>> '{overrides,subject}', NULLIF(m.document_number, ''))`;

/** `%` and `_` in what was typed are ordinary characters. */
const likePattern = (text: string) => `%${text.toLowerCase().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

function typeCondition(column: Prisma.Sql, type: MailType): Prisma.Sql {
  if (type === 'other') {
    const known = Object.keys(MAIL_TEMPLATES).filter((id) => MAIL_TEMPLATES[id as keyof typeof MAIL_TEMPLATES].type !== 'other');
    return Prisma.sql`(${column} IS NULL OR (${column} NOT IN (${Prisma.join(known)}) AND ${column} NOT LIKE 'internal\\_alert\\_%'))`;
  }
  const ids = templatesOfType(type);
  const listed = ids.length ? Prisma.sql`${column} IN (${Prisma.join(ids)})` : Prisma.sql`false`;
  return type === 'alert' ? Prisma.sql`(${listed} OR ${column} LIKE 'internal\\_alert\\_%')` : listed;
}

function conditions(source: MailSource, f: NoReplyFilters, withStatus: boolean): Prisma.Sql[] {
  const system = source === 'system';
  const subject = system ? Prisma.sql`m.subject` : BUSINESS_SUBJECT;
  const status = system ? SYSTEM_STATUS : BUSINESS_STATUS;
  const template = system ? Prisma.sql`m.template` : Prisma.sql`m.template_id`;
  const where = [Prisma.sql`m.created_at >= ${f.from}`, Prisma.sql`m.created_at < ${f.to}`];
  if (!system) where.push(Prisma.sql`m.sender_mode = 'relay'`);
  if (withStatus && f.status) where.push(Prisma.sql`(${status}) = ${f.status}`);
  if (f.type) where.push(typeCondition(template, f.type));
  if (f.companyId) where.push(Prisma.sql`m.company_id = ${f.companyId}::uuid`);
  if (f.recipient) where.push(Prisma.sql`lower(m.recipient) = ${f.recipient.toLowerCase()}`);
  if (f.search) {
    const pattern = likePattern(f.search);
    where.push(Prisma.sql`(lower(m.recipient) LIKE ${pattern} OR lower(COALESCE(${subject}, '')) LIKE ${pattern})`);
  }
  return where;
}

function branch(source: MailSource, f: NoReplyFilters, cursor: Cursor | undefined, take: number): Prisma.Sql {
  const system = source === 'system';
  const where = conditions(source, f, true);
  const label = system ? Prisma.sql`'system'::text` : Prisma.sql`'business'::text`;
  if (cursor) where.push(Prisma.sql`(m.created_at, ${label}, m.id) < (${cursor.at}::timestamptz, ${cursor.source}::text, ${cursor.id}::uuid)`);
  const table = system ? Prisma.sql`system_email_messages` : Prisma.sql`document_email_outbox`;
  return Prisma.sql`(SELECT ${label} AS source, m.id, m.created_at::text AS "cursorAt", m.created_at AS "createdAt", m.recipient,
      ${system ? Prisma.sql`m.subject` : BUSINESS_SUBJECT} AS subject,
      ${system ? SYSTEM_STATUS : BUSINESS_STATUS} AS status,
      ${system ? Prisma.sql`m.template` : Prisma.sql`m.template_id`} AS template,
      m.company_id AS "companyId", m.failure_code AS "failureCode", m.attempts
    FROM ${table} m
    WHERE ${Prisma.join(where, ' AND ')}
    ORDER BY m.created_at DESC, m.id DESC
    LIMIT ${take})`;
}

/** One page, newest first. The order (created_at, source, id) is total, so no row is repeated or skipped. */
export function listQuery(f: NoReplyFilters, cursor: Cursor | undefined, take: number): Prisma.Sql {
  return Prisma.sql`SELECT * FROM (${branch('system', f, cursor, take)} UNION ALL ${branch('business', f, cursor, take)}) AS mail
    ORDER BY "createdAt" DESC, source DESC, id DESC
    LIMIT ${take}`;
}

/** How many of each status match, whatever status is selected (the tiles above the list). */
export function countQuery(f: NoReplyFilters): Prisma.Sql {
  const part = (source: MailSource) => {
    const table = source === 'system' ? Prisma.sql`system_email_messages` : Prisma.sql`document_email_outbox`;
    const status = source === 'system' ? SYSTEM_STATUS : BUSINESS_STATUS;
    return Prisma.sql`SELECT ${status} AS status, count(*) AS count FROM ${table} m WHERE ${Prisma.join(conditions(source, f, false), ' AND ')} GROUP BY 1`;
  };
  return Prisma.sql`SELECT status, sum(count)::int AS count FROM (${part('system')} UNION ALL ${part('business')}) AS counted GROUP BY status`;
}

export function parseType(value: string | undefined): MailType | undefined {
  return value && (MAIL_TYPES as string[]).includes(value) ? (value as MailType) : undefined;
}

export function parseStatus(value: string | undefined): MailStatus | undefined {
  return value && (MAIL_STATUSES as readonly string[]).includes(value) ? (value as MailStatus) : undefined;
}
