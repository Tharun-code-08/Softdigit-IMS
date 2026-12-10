import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { DocumentEmailStatus, Prisma } from '@prisma/client';
import { describeMailFailure } from '../../common/mail/mail-failure';
import type { RequestUser } from '../../common/types/request-user';
import { PrismaService } from '../../prisma/prisma.service';
import { BusinessMailService } from '../business-mail/business-mail.service';
import { DocumentEmailService } from '../document-email/document-email.service';
import type { ActivityStatusFilter, EmailActivityQueryDto } from './email-activity.dto';

export const ACTIVITY_PAGE_SIZE = 50;

const QUEUED = [DocumentEmailStatus.PENDING_PDF, DocumentEmailStatus.PENDING_SEND];
const SENT = [DocumentEmailStatus.SENT, DocumentEmailStatus.DELIVERED];
const BOUNCED = [DocumentEmailStatus.BOUNCED, DocumentEmailStatus.COMPLAINED];

/** The rows a status filter means. A refused address is told apart from other failures, as the person acts differently. */
export function statusWhere(status: ActivityStatusFilter): Prisma.DocumentEmailOutboxWhereInput {
  switch (status) {
    case 'queued':
      return { status: { in: QUEUED } };
    case 'sent':
      return { status: { in: SENT } };
    case 'delivered':
      return { status: DocumentEmailStatus.DELIVERED };
    case 'bounced':
      return { status: { in: BOUNCED } };
    case 'suppressed':
      return { status: DocumentEmailStatus.FAILED, failureCode: 'SUPPRESSED' };
    case 'failed':
      return { status: DocumentEmailStatus.FAILED, OR: [{ failureCode: null }, { failureCode: { not: 'SUPPRESSED' } }] };
  }
}

/** A position in the list: where the last row of the page was. */
export function encodeCursor(row: { createdAt: Date; id: string }): string {
  return Buffer.from(`${row.createdAt.toISOString()}|${row.id}`).toString('base64url');
}

export function decodeCursor(cursor: string): { createdAt: Date; id: string } {
  const [at, id] = Buffer.from(cursor, 'base64url').toString().split('|');
  const createdAt = new Date(at ?? '');
  if (Number.isNaN(createdAt.getTime()) || !id) throw new BadRequestException('That page of the list is not valid. Start again from the top.');
  return { createdAt, id };
}

type StoredPayload = { kind?: string; transientAttachments?: boolean; overrides?: { subject?: string; text?: string; html?: string } };

/**
 * Email Activity: what the workspace's mail to its customers and suppliers did, with what was in it,
 * why it failed, and the two things a person can do about it: try again, and unblock an address.
 * Always filtered by company on top of row-level security.
 */
@Injectable()
export class EmailActivityService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly documentEmail: DocumentEmailService,
    private readonly businessMail: BusinessMailService,
  ) {}

  private companyId(user: RequestUser): string {
    if (!user.companyId) throw new BadRequestException('Company context is required');
    return user.companyId;
  }

  async list(user: RequestUser, query: EmailActivityQueryDto) {
    const companyId = this.companyId(user);
    const take = query.take ?? ACTIVITY_PAGE_SIZE;
    const term = query.q?.trim();
    const and: Prisma.DocumentEmailOutboxWhereInput[] = [];
    if (query.status) and.push(statusWhere(query.status));
    if (term) {
      and.push({
        OR: [
          { recipient: { contains: term, mode: 'insensitive' } },
          { documentNumber: { contains: term, mode: 'insensitive' } },
          { subject: { contains: term, mode: 'insensitive' } },
        ],
      });
    }
    if (query.cursor) {
      const at = decodeCursor(query.cursor);
      and.push({ OR: [{ createdAt: { lt: at.createdAt } }, { createdAt: at.createdAt, id: { lt: at.id } }] });
    }
    const where: Prisma.DocumentEmailOutboxWhereInput = {
      companyId,
      ...(query.type ? { entityType: query.type } : {}),
      ...(query.trigger ? { trigger: query.trigger } : {}),
      ...(query.from || query.to
        ? { createdAt: { ...(query.from ? { gte: new Date(`${query.from.slice(0, 10)}T00:00:00.000Z`) } : {}), ...(query.to ? { lte: new Date(`${query.to.slice(0, 10)}T23:59:59.999Z`) } : {}) } }
        : {}),
      ...(and.length ? { AND: and } : {}),
    };

    const [rows, failed, queued, blocked, types] = await Promise.all([
      this.prisma.documentEmailOutbox.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: take + 1,
        select: {
          id: true,
          entityType: true,
          entityId: true,
          documentNumber: true,
          templateId: true,
          recipient: true,
          cc: true,
          bcc: true,
          subject: true,
          status: true,
          failureCode: true,
          lastError: true,
          trigger: true,
          attempts: true,
          senderMode: true,
          attachmentFilename: true,
          nextRetryAt: true,
          sentAt: true,
          deliveredAt: true,
          createdAt: true,
        },
      }),
      this.prisma.documentEmailOutbox.count({ where: { companyId, ...statusWhere('failed') } }),
      this.prisma.documentEmailOutbox.count({ where: { companyId, ...statusWhere('queued') } }),
      this.prisma.companyEmailSuppression.count({ where: { companyId } }),
      this.prisma.documentEmailOutbox.groupBy({ by: ['entityType'], where: { companyId }, _count: { _all: true } }),
    ]);
    const page = rows.slice(0, take);
    return {
      items: page.map((r) => ({ ...r, cc: r.cc.length, bcc: r.bcc.length })),
      nextCursor: rows.length > take ? encodeCursor(page[page.length - 1]) : null,
      counts: { failed, queued, blocked },
      types: types.map((t) => t.entityType).sort(),
    };
  }

  /** One email with what was in it. Mail older than the retention period no longer has its text. */
  async detail(user: RequestUser, id: string) {
    const row = await this.owned(user, id);
    const payload = (row.payloadJson ?? {}) as StoredPayload;
    const html = row.bodyHtml ?? payload.overrides?.html ?? null;
    const text = row.bodyText ?? payload.overrides?.text ?? null;
    const { payloadJson: _payload, idempotencyKey: _key, processingAt: _claim, ...rest } = row;
    return {
      ...rest,
      subject: row.subject ?? payload.overrides?.subject ?? null,
      html,
      text,
      /** True when the text of the email has been cleared by retention. */
      contentCleared: html === null && text === null,
      /** A failed email can be tried again when what it needs is still kept. */
      canRetry: row.status === DocumentEmailStatus.FAILED && !payload.transientAttachments && (payload.kind === 'prepared' || (payload.kind !== undefined && payload.overrides !== undefined)),
    };
  }

  /**
   * Tries a failed email again with what was stored. A refusal that still holds (a blocked address, a sender
   * that is not set up) is told to the person; a failure that can pass is left for the background retries.
   */
  async retry(user: RequestUser, id: string) {
    const row = await this.owned(user, id);
    if (row.status !== DocumentEmailStatus.FAILED) throw new BadRequestException('Only an email that failed can be tried again.');
    const payload = (row.payloadJson ?? {}) as StoredPayload;
    if (payload.transientAttachments) {
      throw new BadRequestException('This email carried a file that is not kept. Send it again from the document it came from.');
    }
    if (!payload.kind) throw new BadRequestException('The content of this email is no longer kept. Send it again from the document it came from.');
    const reopened = await this.prisma.documentEmailOutbox.updateMany({
      where: { id: row.id, companyId: row.companyId, status: DocumentEmailStatus.FAILED },
      data: {
        status: payload.kind === 'prepared' ? DocumentEmailStatus.PENDING_SEND : DocumentEmailStatus.PENDING_PDF,
        lastError: null,
        failureCode: null,
        nextRetryAt: null,
        processingAt: null,
      },
    });
    if (reopened.count !== 1) throw new BadRequestException('This email changed while you were looking at it. Refresh and try again.');
    try {
      const result = await this.documentEmail.processOutbox(row.id, user.id);
      return { ok: result.sent, status: result.emailStatus, message: result.sent ? 'Sent.' : (result.message ?? 'Queued to send.') };
    } catch (err) {
      const failure = describeMailFailure(err);
      const after = await this.prisma.documentEmailOutbox.findUnique({ where: { id: row.id }, select: { status: true } });
      if (after && after.status !== DocumentEmailStatus.FAILED) await this.businessMail.scheduleRetry(row.id, failure.message);
      throw new BadRequestException(failure.message);
    }
  }

  /** The addresses this workspace's mail no longer goes to, because an earlier email bounced or was reported. */
  async blocked(user: RequestUser) {
    return this.prisma.companyEmailSuppression.findMany({
      where: { companyId: this.companyId(user) },
      orderBy: { createdAt: 'desc' },
      take: 200,
      select: { id: true, email: true, reason: true, detail: true, createdAt: true },
    });
  }

  /** Lets mail go to an address again. An address the mail provider itself blocks stays blocked until the platform team clears it. */
  async unblock(user: RequestUser, id: string) {
    const removed = await this.prisma.companyEmailSuppression.deleteMany({ where: { id, companyId: this.companyId(user) } });
    if (!removed.count) throw new NotFoundException('That address is not on the blocked list.');
    return { ok: true };
  }

  private async owned(user: RequestUser, id: string) {
    const row = await this.prisma.documentEmailOutbox.findFirst({ where: { id, companyId: this.companyId(user) } });
    if (!row) throw new NotFoundException('Email not found');
    return row;
  }
}
