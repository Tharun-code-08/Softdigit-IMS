import { Inject, Injectable, Logger, forwardRef } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { RoleName } from '@prisma/client';
import { memberOf } from '../../common/auth/company-members';
import { renderNoticeEmail } from '../../common/mail/design/notice';
import { MailService } from '../../common/mail/mail.service';
import { resolvePublicWebOrigin } from '../../common/mail/portal-url';
import { describeWorkspaceNotice, type WorkspaceNotice } from '../../common/mail/workspace-notice.template';
import { TenantContext } from '../../common/tenant/tenant-context';
import { PrismaService } from '../../prisma/prisma.service';

type NoticeWithoutCompany = WorkspaceNotice extends infer N ? (N extends WorkspaceNotice ? Omit<N, 'companyName'> : never) : never;

/** "4 Dec 2026, 3:30 pm IST". */
export function formatNoticeTime(date: Date): string {
  return `${date.toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    timeZone: 'Asia/Kolkata',
  })} IST`;
}

/**
 * Workspace notices (email plan slice 6) to a workspace's owners and administrators: its sending
 * address paused or resumed, support access requested, approved or ended, a sender's mail server
 * changed. Sent after the change has committed; `notify` resolves and never rejects, so a failed
 * send is logged and never fails the action. Lookups run with system access: the caller may be a
 * platform operator or an SES webhook with no tenant.
 */
@Injectable()
export class WorkspaceNoticesService {
  private readonly logger = new Logger(WorkspaceNoticesService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(forwardRef(() => MailService)) private readonly mail: MailService,
    private readonly config: ConfigService,
  ) {}

  async notify(companyId: string, notice: NoticeWithoutCompany): Promise<void> {
    try {
      if (!this.mail.isConfigured()) return;
      const { company, recipients } = await TenantContext.runWithSystemAccess(async () => ({
        company: await this.prisma.company.findUnique({ where: { id: companyId }, select: { companyName: true } }),
        recipients: await this.prisma.user.findMany({
          where: { ...memberOf(companyId, { roles: [RoleName.OWNER, RoleName.ADMIN] }), isActive: true, deletedAt: null },
          select: { email: true },
          take: 20,
        }),
      }));
      if (!company) return;
      const rendered = renderNoticeEmail(
        describeWorkspaceNotice({ ...notice, companyName: company.companyName } as WorkspaceNotice, resolvePublicWebOrigin(this.config)),
      );
      const addresses = [...new Set(recipients.map((r) => r.email?.trim().toLowerCase()).filter((e): e is string => !!e))];
      for (const to of addresses) {
        try {
          // Queued: a provider outage delays a notice instead of losing it.
          await this.mail.sendPlatformMailLater({ to, ...rendered, companyId });
        } catch (error) {
          this.logger.warn(`Workspace notice ${notice.type} to one recipient was not sent: ${(error as Error).message}`);
        }
      }
    } catch (error) {
      this.logger.warn(`Workspace notice ${notice.type} for company ${companyId} was not sent: ${(error as Error).message}`);
    }
  }
}
