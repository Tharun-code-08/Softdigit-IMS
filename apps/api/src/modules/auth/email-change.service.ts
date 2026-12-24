import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuditAction, Prisma } from '@prisma/client';
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'crypto';
import type Redis from 'ioredis';
import { REDIS_CLIENT } from '../../common/cache/redis.provider';
import { renderNoticeEmail } from '../../common/mail/design/notice';
import { emailChangeCodeEmail, emailChangeLinkEmail } from '../../common/mail/email-change.template';
import { MailService } from '../../common/mail/mail.service';
import { resolvePublicWebOrigin } from '../../common/mail/portal-url';
import { TenantContext } from '../../common/tenant/tenant-context';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { isPlatformAdminEmail, parsePlatformAdminEmailsFromConfig } from '../platform/platform-admin.util';
import type { LoginContext } from './auth.service';
import { SecurityAlertsService } from './security-alerts.service';

export const EMAIL_CHANGE_CODE_MINUTES = 15;
export const EMAIL_CHANGE_LINK_MINUTES = 60;
export const EMAIL_CHANGE_MAX_ATTEMPTS = 5;
export const EMAIL_CHANGE_STARTS_PER_HOUR = 5;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type Pending = { userId: string; oldEmail: string; newEmail: string; codeHash: string; attempts: number };
type Confirming = { userId: string; oldEmail: string; newEmail: string; sentAt: number };

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

/** "priya@example.com" → "pr•••@example.com". */
export function maskAddress(email: string): string {
  const [local, domain] = email.split('@');
  if (!domain) return email;
  return `${local.slice(0, Math.min(2, local.length))}•••@${domain}`;
}

/**
 * Changing your own sign-in email (email plan slice 4b). Three steps, each proving something:
 * 1. start: a 6-digit code goes to the CURRENT address (the person still controls it);
 * 2. verifyCurrent: the code is right, so a one-use link goes to the NEW address;
 * 3. confirm: the link was opened (the person controls the new address too), so the change is made.
 * Pending steps live in Redis only (15 minutes for the code, an hour for the link). Both addresses
 * get the "sign-in email changed" security alert afterwards.
 */
@Injectable()
export class EmailChangeService {
  private readonly logger = new Logger(EmailChangeService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
    private readonly config: ConfigService,
    private readonly audit: AuditService,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    @Optional() private readonly securityAlerts?: SecurityAlertsService,
  ) {}

  async start(userId: string, rawEmail: string): Promise<{ ticket: string; codeSentTo: string; expiresAt: string }> {
    if (!this.mail.isConfigured()) throw new ServiceUnavailableException('Email is not set up on this server, so the address cannot be changed now.');
    const newEmail = String(rawEmail ?? '').trim().toLowerCase();
    if (!EMAIL_RE.test(newEmail) || newEmail.length > 254) throw new BadRequestException('Enter a valid email address.');
    const user = await this.system(() => this.prisma.user.findUnique({ where: { id: userId }, select: { id: true, email: true, name: true, isActive: true } }));
    if (!user || !user.isActive) throw new ForbiddenException('This account cannot change its email.');
    if (newEmail === user.email.toLowerCase()) throw new BadRequestException('That is already your sign-in email.');
    const admins = parsePlatformAdminEmailsFromConfig(this.config);
    if (isPlatformAdminEmail(user.email, admins) || isPlatformAdminEmail(newEmail, admins)) {
      throw new ForbiddenException('This address is reserved and cannot be used here.');
    }
    await this.assertFree(newEmail);
    await this.limitStarts(userId);

    const ticket = randomBytes(24).toString('base64url');
    const code = String(randomInt(100_000, 1_000_000));
    const pending: Pending = { userId, oldEmail: user.email, newEmail, codeHash: sha256(`${ticket}:${code}`), attempts: 0 };
    await this.redis.set(this.ticketKey(ticket), JSON.stringify(pending), 'EX', EMAIL_CHANGE_CODE_MINUTES * 60);
    await this.mail.sendPlatformMail({ template: 'email_change_code',
      to: user.email,
      sensitive: true,
      ...renderNoticeEmail(emailChangeCodeEmail({ name: user.name, code, newEmail, expiresMinutes: EMAIL_CHANGE_CODE_MINUTES })),
    });
    return { ticket, codeSentTo: maskAddress(user.email), expiresAt: new Date(Date.now() + EMAIL_CHANGE_CODE_MINUTES * 60_000).toISOString() };
  }

  async verifyCurrent(userId: string, ticket: string, rawCode: string): Promise<{ linkSentTo: string }> {
    const key = this.ticketKey(String(ticket ?? ''));
    const raw = await this.redis.get(key);
    const pending = raw ? (JSON.parse(raw) as Pending) : null;
    // One from a server that did not note the old address counts as expired.
    if (!pending?.oldEmail || pending.userId !== userId) throw new BadRequestException('This code has expired. Start again.');
    const code = String(rawCode ?? '').trim();
    const ok = /^\d{6}$/.test(code) && safeEqual(sha256(`${ticket}:${code}`), pending.codeHash);
    if (!ok) {
      const attempts = pending.attempts + 1;
      if (attempts >= EMAIL_CHANGE_MAX_ATTEMPTS) {
        await this.redis.del(key);
        throw new BadRequestException('Too many wrong codes. Start again.');
      }
      await this.redis.set(key, JSON.stringify({ ...pending, attempts }), 'KEEPTTL');
      throw new BadRequestException(`That code is not right. ${EMAIL_CHANGE_MAX_ATTEMPTS - attempts} ${EMAIL_CHANGE_MAX_ATTEMPTS - attempts === 1 ? 'try' : 'tries'} left.`);
    }
    // One use: a parallel request with the same code loses here.
    if ((await this.redis.del(key)) !== 1) throw new BadRequestException('This code has expired. Start again.');

    const user = await this.system(() => this.prisma.user.findUnique({ where: { id: userId }, select: { email: true, name: true, isActive: true } }));
    if (!user?.isActive) throw new ForbiddenException('This account cannot change its email.');
    // Only for the address the code went to.
    if (user.email !== pending.oldEmail) throw new BadRequestException('Your sign-in email was changed in the meantime. Start again.');
    await this.assertFree(pending.newEmail);

    const token = randomBytes(32).toString('base64url');
    const confirming: Confirming = { userId, oldEmail: user.email, newEmail: pending.newEmail, sentAt: Date.now() };
    await this.redis.set(this.linkKey(token), JSON.stringify(confirming), 'EX', EMAIL_CHANGE_LINK_MINUTES * 60);
    const url = `${resolvePublicWebOrigin(this.config)}/confirm-email-change?token=${encodeURIComponent(token)}`;
    await this.mail.sendPlatformMail({ template: 'email_change_link',
      to: pending.newEmail,
      sensitive: true,
      ...renderNoticeEmail(emailChangeLinkEmail({ name: user.name, url, oldEmail: user.email, expiresMinutes: EMAIL_CHANGE_LINK_MINUTES })),
    });
    return { linkSentTo: pending.newEmail };
  }

  /** Opened from the link in the new inbox; works without being signed in (another browser is fine). */
  async confirm(token: string, ctx: LoginContext = {}): Promise<{ email: string }> {
    const raw = typeof token === 'string' && token.length <= 200 ? await this.take(this.linkKey(token)) : null;
    const pending = raw ? (JSON.parse(raw) as Confirming) : null;
    if (!pending?.sentAt) throw new BadRequestException('This link has expired or was already used. Start again in Settings.');

    const changedAt = new Date();
    try {
      await this.system(() =>
        this.prisma.$transaction(async (tx) => {
          // Only if nothing changed since the code was checked (another change, a deactivated account).
          const moved = await tx.user.updateMany({
            // A new password ends a change that was under way.
            where: { id: pending.userId, email: pending.oldEmail, isActive: true, OR: [{ passwordChangedAt: null }, { passwordChangedAt: { lte: new Date(pending.sentAt) } }] },
            data: { email: pending.newEmail },
          });
          if (moved.count !== 1) throw new BadRequestException('This link no longer applies to your account. Start again in Settings.');
          // Pending password resets were sent to the old address: they stop working.
          await tx.passwordResetRequest.updateMany({ where: { userId: pending.userId, consumedAt: null }, data: { consumedAt: changedAt } });
        }),
      );
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('Another account now uses this address, so it cannot be moved here.');
      }
      throw error;
    }

    await this.audit
      .log({
        companyId: null,
        userId: pending.userId,
        action: AuditAction.UPDATE,
        entityType: 'USER',
        entityId: pending.userId,
        oldValues: { email: pending.oldEmail },
        newValues: { email: pending.newEmail, via: 'self_service_email_change' },
        ipAddress: ctx.ip ?? null,
        userAgent: ctx.userAgent ?? null,
        requestId: ctx.requestId,
      })
      .catch((e: Error) => this.logger.warn(`Email change audit failed: ${e.message}`));

    const extra = { oldEmail: pending.oldEmail, newEmail: pending.newEmail };
    const alertCtx = { ip: ctx.ip, userAgent: ctx.userAgent };
    void this.securityAlerts?.notify(pending.userId, 'email_changed', alertCtx, { ...extra, to: pending.oldEmail });
    void this.securityAlerts?.notify(pending.userId, 'email_changed', alertCtx, { ...extra, to: pending.newEmail });
    return { email: pending.newEmail };
  }

  private async assertFree(email: string) {
    const taken = await this.system(() => this.prisma.user.findUnique({ where: { email }, select: { id: true } }));
    if (taken) throw new ConflictException('Another account already uses this address.');
  }

  private async limitStarts(userId: string) {
    const key = `email-change:starts:${userId}`;
    const count = await this.redis.incr(key);
    if (count === 1) await this.redis.expire(key, 3600);
    if (count > EMAIL_CHANGE_STARTS_PER_HOUR) {
      throw new HttpException('Too many attempts. Try again in an hour.', HttpStatus.TOO_MANY_REQUESTS);
    }
  }

  /** Reads and deletes a key in one step, so a link works once even when opened twice at the same time. */
  private async take(key: string): Promise<string | null> {
    const results = await this.redis.multi().get(key).del(key).exec();
    const value = results?.[0]?.[1];
    return typeof value === 'string' ? value : null;
  }

  private ticketKey(ticket: string) {
    return `email-change:code:${sha256(ticket)}`;
  }

  private linkKey(token: string) {
    return `email-change:link:${sha256(token)}`;
  }

  private system<T>(fn: () => Promise<T>): Promise<T> {
    return TenantContext.runWithSystemAccess(fn);
  }
}

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
