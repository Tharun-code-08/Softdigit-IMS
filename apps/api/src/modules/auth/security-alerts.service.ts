import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type Redis from 'ioredis';
import { REDIS_CLIENT } from '../../common/cache/redis.provider';
import { renderNoticeEmail, type NoticeEmail } from '../../common/mail/design/notice';
import { MailService } from '../../common/mail/mail.service';
import { resolvePublicWebOrigin } from '../../common/mail/portal-url';
import {
  describeSecurityAlert,
  type SecurityAlertContext,
  type SecurityAlertExtra,
  type SecurityAlertKind,
} from '../../common/mail/security-alert.template';
import { TenantContext } from '../../common/tenant/tenant-context';
import { PrismaService } from '../../prisma/prisma.service';

export { describeDevice, describeSecurityAlert } from '../../common/mail/security-alert.template';
export type { SecurityAlertContext, SecurityAlertExtra, SecurityAlertKind } from '../../common/mail/security-alert.template';

/** How long the same alert is not repeated for the same person (and device). */
const REPEAT_WINDOW_SECONDS: Record<SecurityAlertKind, number> = {
  password_changed: 60,
  password_reset: 60,
  new_sign_in: 24 * 3600,
  account_locked: 3600,
  sessions_revoked: 60,
  token_reuse: 3600,
  mfa_enabled: 60,
  mfa_disabled: 60,
  mfa_method_changed: 60,
  backup_codes_regenerated: 60,
  backup_code_used: 60,
  google_linked: 60,
  api_key_created: 10,
  email_changed: 60,
  account_unlocked: 60,
  mfa_reset: 60,
  signed_out_by_support: 60,
};

/**
 * Security emails: sent after a change to how someone signs in, so they hear about it if it
 * was not them. Always sent (people cannot turn these off), never copied to the platform BCC,
 * never block the action: a failed send is logged and dropped. The same alert is not repeated
 * for the same person (and device) within its window.
 */
@Injectable()
export class SecurityAlertsService {
  private readonly logger = new Logger(SecurityAlertsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
    private readonly config: ConfigService,
    @Optional() @Inject(REDIS_CLIENT) private readonly redis?: Redis,
  ) {}

  /** Fire and forget: resolves when done, never rejects. */
  async notify(userId: string, kind: SecurityAlertKind, ctx: SecurityAlertContext = {}, extra: SecurityAlertExtra = {}): Promise<void> {
    try {
      if (!this.mail.isConfigured()) return;
      const user = await TenantContext.runWithSystemAccess(() =>
        this.prisma.user.findUnique({ where: { id: userId }, select: { id: true, email: true, name: true, isActive: true } }),
      );
      const to = (extra.to ?? user?.email)?.trim();
      if (!user || !to) return;
      if (!(await this.firstInWindow(kind, userId, ctx.deviceKey ?? extra.to ?? null))) return;
      const email = renderNoticeEmail(this.describe(kind, user.name, ctx, extra));
      await this.mail.sendPlatformMail({ template: 'security_alert', to, sensitive: true, ...email });
    } catch (error) {
      this.logger.warn(`Security alert ${kind} for user ${userId} was not sent: ${(error as Error).message}`);
    }
  }

  /** Records the alert; false when the same one went out within its window. Without Redis, always true. */
  private async firstInWindow(kind: SecurityAlertKind, userId: string, key: string | null): Promise<boolean> {
    if (!this.redis) return true;
    try {
      const set = await this.redis.set(`security-alert:${kind}:${userId}:${key ?? '-'}`, '1', 'EX', REPEAT_WINDOW_SECONDS[kind], 'NX');
      return set === 'OK';
    } catch {
      return true;
    }
  }

  private origin() {
    return resolvePublicWebOrigin(this.config);
  }

  /** The words of each alert (common/mail/security-alert.template.ts). */
  describe(kind: SecurityAlertKind, name: string | null, ctx: SecurityAlertContext, extra: SecurityAlertExtra): NoticeEmail {
    return describeSecurityAlert(kind, name, ctx, extra, this.origin());
  }
}
