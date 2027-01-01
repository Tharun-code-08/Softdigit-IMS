import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as QRCode from 'qrcode';
import {
  AgentTaskStatus,
  AlertType,
  AuditAction,
  ChannelLinkStatus,
  ChatChannel,
  ConversationStatus,
  LinkTokenStatus,
  NotificationModule,
  NotificationPriority,
  Prisma,
  WhatsAppDeviceStatus,
  type UserChannelLink,
  type WhatsAppDevice,
  RoleName,
} from '@prisma/client';
import { createHash, randomInt } from 'crypto';
import Redis from 'ioredis';
import { PrismaService } from '@/prisma/prisma.service';
import type { RequestUser } from '@/common/types/request-user';
import { REDIS_CLIENT } from '@/common/cache/redis.provider';
import { MailService } from '@/common/mail/mail.service';
import { AuditService } from '../../audit/audit.service';
import { resolveRequestUser } from '../../../common/auth/membership-resolver';
import { isCompanySuspended } from '../../../common/auth/company-suspension';
import { NotificationService } from '../../notifications/services/notification.service';
import { renderNoticeEmail } from '../../../common/mail/design/notice';
import { PlatformWhatsApp } from '../../../common/whatsapp/platform-whatsapp';

/** Unambiguous charset — no I/L/O/0/1 lookalikes; users type this by hand. */
const TOKEN_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const TOKEN_LENGTH = 8;
const TOKEN_VERSION = 'V1';
const TOKEN_TTL_MS = 10 * 60_000;
const MAX_TOKENS_PER_HOUR = 5;
const MAX_ACTIVE_DEVICES = 5;
const AUTH_CACHE_TTL_S = 300;
const LAST_SEEN_THROTTLE_MS = 5 * 60_000;
/** "LINK <code>" tries one phone may make per hour; the code space is big, this only closes the slow road. */
const MAX_REDEEM_TRIES_PER_HOUR = 10;

export const waAuthCacheKey = (phoneNumber: string) => `wa:auth:${phoneNumber}`;

export type RedeemResult = { device: WhatsAppDevice; link: UserChannelLink };

/** Where to send the link message: Softdigit's assistant number, a WhatsApp link with the message typed in, and its QR. */
export type LinkTarget = { platformNumber: string | null; waLink: string | null; qrCodeDataUrl: string | null };

@Injectable()
export class LinkService {
  private readonly logger = new Logger(LinkService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly mail: MailService,
    private readonly notifications: NotificationService,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    @Optional() config?: ConfigService,
  ) {
    this.platform = config ? new PlatformWhatsApp(config) : null;
  }

  private readonly platform: PlatformWhatsApp | null;

  /**
   * The assistant's number (read from Meta, never typed by anyone) and a wa.me link that opens a
   * chat with "LINK <code>" already typed, plus a QR of that link for linking from a computer.
   */
  private async linkTarget(rawToken: string): Promise<LinkTarget> {
    const platformNumber = (await this.platform?.displayNumber().catch(() => null)) ?? null;
    const digits = platformNumber?.replace(/\D/g, '') ?? '';
    if (digits.length < 8) return { platformNumber, waLink: null, qrCodeDataUrl: null };
    const waLink = `https://wa.me/${digits}?text=${encodeURIComponent(`LINK ${rawToken}`)}`;
    const qrCodeDataUrl = await QRCode.toDataURL(waLink, { width: 220, margin: 1 }).catch(() => null);
    return { platformNumber, waLink, qrCodeDataUrl };
  }

  /**
   * Issue a short-lived, single-use link token from an authenticated IMS
   * session. The raw token is returned once (UI displays it with a countdown);
   * only its SHA-256 hash is persisted. Any previously ACTIVE token for this
   * user is expired — exactly one token can be outstanding at a time.
   */
  async generateLinkToken(user: RequestUser, ip?: string | null, userAgent?: string | null) {
    if (!user.companyId) {
      throw new BadRequestException('Your account has no company context; linking is unavailable');
    }

    const recentCount = await this.prisma.whatsAppLinkToken.count({
      where: { userId: user.id, createdAt: { gte: new Date(Date.now() - 3_600_000) } },
    });
    if (recentCount >= MAX_TOKENS_PER_HOUR) {
      throw new HttpException(
        `Too many link codes requested. Maximum ${MAX_TOKENS_PER_HOUR} per hour — try again later.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const rawToken = this.generateToken();
    const tokenHash = this.hashToken(rawToken);
    const expiresAt = new Date(Date.now() + TOKEN_TTL_MS);

    await this.prisma.$transaction([
      this.prisma.whatsAppLinkToken.updateMany({
        where: { userId: user.id, status: LinkTokenStatus.ACTIVE },
        data: { status: LinkTokenStatus.EXPIRED },
      }),
      this.prisma.whatsAppLinkToken.create({
        data: {
          userId: user.id,
          companyId: user.companyId,
          tokenHash,
          tokenVersion: TOKEN_VERSION,
          expiresAt,
          generatedIp: ip ?? null,
          generatedUserAgent: userAgent ?? null,
        },
      }),
    ]);

    await this.audit.logTenant(user, {
      action: AuditAction.LINK_TOKEN_GENERATED,
      entityType: 'WhatsAppLinkToken',
      ipAddress: ip ?? null,
      userAgent: userAgent ?? null,
      metadata: { expiresAt: expiresAt.toISOString() },
    });

    const target = await this.linkTarget(rawToken);
    return {
      token: rawToken,
      expiresAt,
      ...target,
      instructions: target.platformNumber
        ? `Open WhatsApp and send "LINK ${rawToken}" to ${target.platformNumber} within 10 minutes.`
        : `Open WhatsApp and send "LINK ${rawToken}" to the Softdigit assistant number within 10 minutes.`,
    };
  }

  /**
   * Webhook path: an unlinked number sent "LINK <token>". Validates and
   * consumes the token, creating (or reactivating) the trusted device and the
   * channel link in one serializable transaction so two concurrent redemptions
   * of the same token cannot both succeed. Returns null on any failure — the
   * caller stays silent so unknown numbers learn nothing.
   */
  async redeemLinkToken(phoneNumber: string, rawToken: string): Promise<RedeemResult | null> {
    // Count the tries per phone before anything else: a flood of guesses is shut out early, and a
    // real user mistyping (well inside this cap) is untouched. Redis down: no throttle, as before.
    const triesKey = `wa-link-tries:${phoneNumber}`;
    try {
      const tries = await this.redis.incr(triesKey);
      if (tries === 1) await this.redis.expire(triesKey, 3_600);
      if (tries > MAX_REDEEM_TRIES_PER_HOUR) return null;
    } catch {
      // Nothing to fall back to in memory here; the token's own limits (entropy, 10 minutes,
      // one outstanding token) are what make guessing impractical anyway.
    }

    const tokenHash = this.hashToken(this.canonicalizeToken(rawToken));
    const now = new Date();

    try {
      const result = await this.prisma.$transaction(
        async (tx) => {
          const token = await tx.whatsAppLinkToken.findUnique({ where: { tokenHash } });
          if (!token) return { rejected: 'unknown_token' as const };

          // Meta redelivers webhooks: a token already redeemed by this same
          // phone is a duplicate delivery, not an attack — succeed quietly.
          if (token.status === LinkTokenStatus.USED && token.linkedPhone === phoneNumber) {
            const device = await tx.whatsAppDevice.findUnique({ where: { phoneNumber } });
            const link = await tx.userChannelLink.findUnique({
              where: { channel_phoneNumber: { channel: ChatChannel.WHATSAPP, phoneNumber } },
            });
            return device && link && device.status === WhatsAppDeviceStatus.ACTIVE
              ? { device, link, duplicate: true }
              : { rejected: 'used_token' as const };
          }

          if (token.status !== LinkTokenStatus.ACTIVE) return { rejected: 'inactive_token' as const };
          if (token.expiresAt < now) {
            await tx.whatsAppLinkToken.update({
              where: { id: token.id },
              data: { status: LinkTokenStatus.EXPIRED },
            });
            return { rejected: 'expired_token' as const };
          }

          // Phone ownership: a number ACTIVE under another user must be
          // unlinked by its owner first — never silently transferred.
          const existingDevice = await tx.whatsAppDevice.findUnique({ where: { phoneNumber } });
          if (
            existingDevice &&
            existingDevice.status === WhatsAppDeviceStatus.ACTIVE &&
            existingDevice.userId !== token.userId
          ) {
            return { rejected: 'phone_owned_by_other' as const };
          }

          const activeCount = await tx.whatsAppDevice.count({
            where: { userId: token.userId, status: WhatsAppDeviceStatus.ACTIVE },
          });
          const isNewDevice = !existingDevice || existingDevice.status !== WhatsAppDeviceStatus.ACTIVE;
          if (isNewDevice && activeCount >= MAX_ACTIVE_DEVICES) {
            return { rejected: 'max_devices' as const };
          }

          await tx.whatsAppLinkToken.update({
            where: { id: token.id },
            data: { status: LinkTokenStatus.USED, usedAt: now, linkedPhone: phoneNumber },
          });

          const device = existingDevice
            ? await tx.whatsAppDevice.update({
                where: { id: existingDevice.id },
                data: {
                  userId: token.userId,
                  companyId: token.companyId,
                  status: WhatsAppDeviceStatus.ACTIVE,
                  linkedAt: now,
                  lastSeenAt: now,
                  revokedAt: null,
                  revokedById: null,
                },
              })
            : await tx.whatsAppDevice.create({
                data: {
                  userId: token.userId,
                  companyId: token.companyId,
                  phoneNumber,
                  lastSeenAt: now,
                },
              });

          // A number moving to another user (or company) must not carry over the
          // previous owner's conversation history, summary or pending drafts.
          const previousLink = await tx.userChannelLink.findUnique({
            where: { channel_phoneNumber: { channel: ChatChannel.WHATSAPP, phoneNumber } },
          });
          if (
            previousLink &&
            (previousLink.userId !== token.userId || previousLink.companyId !== token.companyId)
          ) {
            const open = { userChannelLinkId: previousLink.id, status: { not: ConversationStatus.CLOSED } };
            await tx.agentTask.updateMany({
              where: {
                status: { in: [AgentTaskStatus.DRAFT, AgentTaskStatus.WAITING_APPROVAL] },
                conversation: open,
              },
              data: { status: AgentTaskStatus.CANCELLED },
            });
            await tx.conversation.updateMany({
              where: { userChannelLinkId: previousLink.id, deletedAt: null },
              data: {
                deletedAt: now,
                title: null,
                status: ConversationStatus.CLOSED,
                summary: null,
                summaryProvenance: Prisma.DbNull,
                summaryVersion: { increment: 1 },
              },
            });
          }

          const link = await tx.userChannelLink.upsert({
            where: { channel_phoneNumber: { channel: ChatChannel.WHATSAPP, phoneNumber } },
            create: {
              userId: token.userId,
              companyId: token.companyId,
              channel: ChatChannel.WHATSAPP,
              phoneNumber,
              status: ChannelLinkStatus.ACTIVE,
              verifiedAt: now,
              lastSeenAt: now,
            },
            update: {
              userId: token.userId,
              companyId: token.companyId,
              status: ChannelLinkStatus.ACTIVE,
              verifiedAt: now,
              lastSeenAt: now,
            },
          });

          return { device, link, token };
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      );

      if ('rejected' in result) {
        await this.audit.log({
          action: AuditAction.DEVICE_REJECTED,
          entityType: 'WhatsAppDevice',
          metadata: { reason: result.rejected, phoneLast4: phoneNumber.slice(-4) },
        });
        this.logger.debug(`Link redemption rejected (${result.rejected}) for number ending ${phoneNumber.slice(-4)}`);
        return null;
      }

      const { device, link } = result;
      await this.redis.del(waAuthCacheKey(phoneNumber)).catch(() => undefined);

      if (!('duplicate' in result)) {
        await this.audit.log({
          companyId: device.companyId,
          userId: device.userId,
          action: AuditAction.DEVICE_LINKED,
          entityType: 'WhatsAppDevice',
          entityId: device.id,
          metadata: { phoneLast4: phoneNumber.slice(-4) },
        });
        await this.audit.log({
          companyId: device.companyId,
          userId: device.userId,
          action: AuditAction.LINK_TOKEN_USED,
          entityType: 'WhatsAppLinkToken',
          entityId: 'token' in result ? result.token.id : undefined,
        });
        // Fire-and-forget: the admin must learn about every new trusted device,
        // but notification failures must never fail the linking itself.
        void this.notifyDeviceLinked(device).catch((err: Error) =>
          this.logger.warn(`Device-linked notification failed: ${err.message}`),
        );
      }

      this.logger.log(`WhatsApp device linked for user ${device.userId}`);
      return { device, link };
    } catch (err) {
      // Serialization conflicts mean a concurrent redemption won the race.
      this.logger.warn(`Link redemption failed for number ending ${phoneNumber.slice(-4)}: ${(err as Error).message}`);
      return null;
    }
  }

  async listDevices(user: RequestUser) {
    const devices = await this.prisma.whatsAppDevice.findMany({
      where: { userId: user.id, status: { not: WhatsAppDeviceStatus.ARCHIVED } },
      orderBy: { linkedAt: 'desc' },
    });
    return devices.map((d) => ({
      id: d.id,
      phoneNumber: d.phoneNumber,
      nickname: d.nickname,
      deviceType: d.deviceType,
      status: d.status,
      linkedAt: d.linkedAt,
      lastSeenAt: d.lastSeenAt,
    }));
  }

  async renameDevice(user: RequestUser, deviceId: string, nickname: string) {
    const device = await this.prisma.whatsAppDevice.findFirst({
      where: { id: deviceId, userId: user.id },
    });
    if (!device) throw new NotFoundException('Device not found');
    return this.prisma.whatsAppDevice.update({
      where: { id: device.id },
      data: { nickname: nickname.trim().slice(0, 50) || null },
    });
  }

  /**
   * Revoke a trusted device. Soft: the row stays for history; the channel link
   * is revoked and the auth cache dropped so the very next message from that
   * number is rejected.
   */
  async revokeDevice(user: RequestUser, deviceId: string) {
    const device = await this.prisma.whatsAppDevice.findFirst({
      where: { id: deviceId, userId: user.id, status: WhatsAppDeviceStatus.ACTIVE },
    });
    if (!device) throw new NotFoundException('Active device not found');

    const now = new Date();
    await this.prisma.$transaction([
      this.prisma.whatsAppDevice.update({
        where: { id: device.id },
        data: { status: WhatsAppDeviceStatus.REVOKED, revokedAt: now, revokedById: user.id },
      }),
      this.prisma.userChannelLink.updateMany({
        where: {
          channel: ChatChannel.WHATSAPP,
          phoneNumber: device.phoneNumber,
          status: ChannelLinkStatus.ACTIVE,
        },
        data: { status: ChannelLinkStatus.REVOKED },
      }),
    ]);
    await this.redis.del(waAuthCacheKey(device.phoneNumber)).catch(() => undefined);

    await this.audit.logTenant(user, {
      action: AuditAction.DEVICE_REVOKED,
      entityType: 'WhatsAppDevice',
      entityId: device.id,
      metadata: { phoneLast4: device.phoneNumber.slice(-4) },
    });
    return { revoked: true };
  }

  async getStatus(user: RequestUser) {
    const link = await this.prisma.userChannelLink.findFirst({
      where: { userId: user.id, channel: ChatChannel.WHATSAPP },
      orderBy: { updatedAt: 'desc' },
    });
    if (!link) return { linked: false as const };
    return {
      linked: link.status === ChannelLinkStatus.ACTIVE,
      status: link.status,
      phoneNumber: link.phoneNumber,
      verifiedAt: link.verifiedAt,
      lastSeenAt: link.lastSeenAt,
    };
  }

  async unlink(user: RequestUser) {
    const links = await this.prisma.userChannelLink.findMany({
      where: { userId: user.id, channel: ChatChannel.WHATSAPP, status: ChannelLinkStatus.ACTIVE },
      select: { phoneNumber: true },
    });
    const now = new Date();
    const [result] = await this.prisma.$transaction([
      this.prisma.userChannelLink.updateMany({
        where: { userId: user.id, channel: ChatChannel.WHATSAPP, status: ChannelLinkStatus.ACTIVE },
        data: { status: ChannelLinkStatus.REVOKED },
      }),
      this.prisma.whatsAppDevice.updateMany({
        where: { userId: user.id, status: WhatsAppDeviceStatus.ACTIVE },
        data: { status: WhatsAppDeviceStatus.REVOKED, revokedAt: now, revokedById: user.id },
      }),
    ]);
    for (const { phoneNumber } of links) {
      await this.redis.del(waAuthCacheKey(phoneNumber)).catch(() => undefined);
    }
    return { revoked: result.count > 0 };
  }

  /**
   * Throttled activity tracking: at most one write per 5 minutes per device,
   * so a chatty conversation doesn't turn every message into two DB writes.
   */
  async touchLastSeen(link: UserChannelLink): Promise<void> {
    const stale =
      !link.lastSeenAt || Date.now() - link.lastSeenAt.getTime() > LAST_SEEN_THROTTLE_MS;
    if (!stale) return;
    const now = new Date();
    await this.prisma.$transaction([
      this.prisma.userChannelLink.update({ where: { id: link.id }, data: { lastSeenAt: now } }),
      this.prisma.whatsAppDevice.updateMany({
        where: { phoneNumber: link.phoneNumber, status: WhatsAppDeviceStatus.ACTIVE },
        data: { lastSeenAt: now },
      }),
    ]);
  }

  /**
   * Rebuild the RequestUser context for a linked WhatsApp user — mirrors
   * JwtStrategy.validate (minus token/password checks, which don't apply to a
   * link proven by token possession). Cached in Redis for 5 minutes; the cache
   * is dropped on revoke and on role change (users module) so authorization
   * never lags a demotion by more than one lookup. Null when the account is
   * gone or deactivated, or the workspace is closed: the caller must stop serving that number.
   */
  async buildRequestUser(link: UserChannelLink): Promise<RequestUser | null> {
    // Before the cache: a workspace closed since it was filled must not be served from it.
    if (await isCompanySuspended(this.prisma, link.companyId)) return null;

    const cacheKey = waAuthCacheKey(link.phoneNumber);
    try {
      const cached = await this.redis.get(cacheKey);
      if (cached) return JSON.parse(cached) as RequestUser;
    } catch {
      // Redis down = fall through to the DB; auth must not depend on cache.
    }

    const user = await this.prisma.user.findUnique({
      where: { id: link.userId },
      include: { role: true },
    });
    if (!user || !user.isActive || user.deletedAt) return null;

    // Same resolution as a signed-in request, in the company this number is linked to. Never the person's last-used
    // company: a person in several workspaces would otherwise get tools (and approvals) in the wrong one.
    const requestUser = await resolveRequestUser(this.prisma, user, link.companyId);
    // The assistant is closed to staff logins (role STAFF), as StaffAccessGuard closes its routes.
    if (!requestUser || requestUser.role === RoleName.STAFF) return null;

    try {
      await this.redis.set(cacheKey, JSON.stringify(requestUser), 'EX', AUTH_CACHE_TTL_S);
    } catch {
      // Cache write failures are invisible to callers.
    }
    return requestUser;
  }

  /** Every 10 min (called by the cleanup scheduler): flip stale ACTIVE → EXPIRED. */
  async expireStaleTokens(): Promise<number> {
    const result = await this.prisma.whatsAppLinkToken.updateMany({
      where: { status: LinkTokenStatus.ACTIVE, expiresAt: { lt: new Date() } },
      data: { status: LinkTokenStatus.EXPIRED },
    });
    return result.count;
  }

  /** Daily: hard-delete consumed/expired tokens older than 30 days (audit rows remain). */
  async purgeOldTokens(): Promise<number> {
    const cutoff = new Date(Date.now() - 30 * 24 * 3_600_000);
    const result = await this.prisma.whatsAppLinkToken.deleteMany({
      where: { status: { not: LinkTokenStatus.ACTIVE }, createdAt: { lt: cutoff } },
    });
    return result.count;
  }

  private async notifyDeviceLinked(device: WhatsAppDevice): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { id: device.userId },
      select: { email: true, name: true },
    });
    if (!user) return;

    const masked = `+${device.phoneNumber.slice(0, -4).replace(/\d/g, 'X')}${device.phoneNumber.slice(-4)}`;
    const when = device.linkedAt.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' });

    await this.notifications.create(
      {
        userId: device.userId,
        title: 'New WhatsApp device linked',
        message: `WhatsApp number ${masked} is now linked to your account and can use the AI assistant.`,
        type: AlertType.NEW_DEVICE_LOGIN,
        priority: NotificationPriority.HIGH,
        module: NotificationModule.SECURITY,
        referenceType: 'WhatsAppDevice',
        referenceId: device.id,
      },
      null,
      device.companyId,
    );

    const email = renderNoticeEmail({
      kind: 'security',
      subject: 'A WhatsApp number was linked to your account – SoftdigitIMS',
      title: 'WhatsApp number linked',
      preheader: `WhatsApp number ${masked} can now use the AI assistant on your account.`,
      greetingName: user.name ?? null,
      salutation: 'Hi',
      paragraphs: ['A WhatsApp number was linked to your account and can now use the AI assistant.'],
      details: [
        ['Phone', masked],
        ['Time', when],
      ],
      callout: { text: "If this wasn't you, remove the number straight away in Settings › WhatsApp › Linked WhatsApp numbers and change your password.", tone: 'warning' },
    });
    await this.mail.sendPlatformMail({ template: 'whatsapp_link_notice', sensitive: true, to: user.email, ...email });
  }

  /** "V1-ABCD2345" — versioned so a future format change stays redeemable. */
  private generateToken(): string {
    let body = '';
    for (let i = 0; i < TOKEN_LENGTH; i += 1) {
      body += TOKEN_ALPHABET[randomInt(TOKEN_ALPHABET.length)];
    }
    return `${TOKEN_VERSION}-${body}`;
  }

  /** Accepts "V1-XXXXXXXX" or bare "XXXXXXXX" (users drop the prefix). */
  canonicalizeToken(raw: string): string {
    const upper = raw.trim().toUpperCase();
    return upper.startsWith(`${TOKEN_VERSION}-`) ? upper : `${TOKEN_VERSION}-${upper}`;
  }

  private hashToken(canonicalToken: string): string {
    return createHash('sha256').update(canonicalToken).digest('hex');
  }
}
