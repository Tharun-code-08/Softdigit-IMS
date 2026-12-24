import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { describeAccountEmail, type AccountEmail } from '../../common/mail/account-email.template';
import { renderNoticeEmail } from '../../common/mail/design/notice';
import { MailService } from '../../common/mail/mail.service';
import { resolvePublicWebOrigin } from '../../common/mail/portal-url';
import { TenantContext } from '../../common/tenant/tenant-context';
import { PrismaService } from '../../prisma/prisma.service';

export type MembershipChange =
  | { type: 'role'; oldRoleId: string | null; newRoleId: string }
  | { type: 'paused' }
  | { type: 'restored' }
  | { type: 'removed' };

/**
 * Account emails (welcome, joined a workspace, invitation accepted, role and access changes).
 * Sent after the change has committed; every method resolves and never rejects, so a failed
 * send is logged and never fails the request. Lookups run with system access: the people and
 * companies involved are not always the caller's tenant.
 */
@Injectable()
export class AccountEmailsService {
  private readonly logger = new Logger(AccountEmailsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
    private readonly config: ConfigService,
  ) {}

  /** Someone made their own account (Google on the website, or the phone app). */
  welcome(userId: string, method: 'google' | 'phone'): Promise<void> {
    return this.safely('welcome', async () => {
      const user = await this.user(userId);
      if (user) await this.send(user.email, { type: 'welcome', name: user.name, method });
    });
  }

  /**
   * An invitation was accepted: the member hears they joined, the person who invited them hears
   * it was accepted. `newAccount` when accepting created the account.
   */
  invitationAccepted(inviteId: string, memberId: string, newAccount: boolean): Promise<void> {
    return this.safely('invitation_accepted', async () => {
      const invite = await this.system(() =>
        this.prisma.userInvitation.findUnique({
          where: { id: inviteId },
          select: {
            isHr: true,
            role: { select: { name: true } },
            invitedBy: { select: { email: true, name: true } },
            shop: { select: { company: { select: { companyName: true } } } },
          },
        }),
      );
      const member = await this.user(memberId);
      const companyName = invite?.shop?.company?.companyName;
      if (!invite || !member || !companyName) return;
      const roleName = invite.isHr ? 'HR' : (invite.role?.name ?? null);
      await this.send(member.email, {
        type: 'joined_workspace',
        name: member.name,
        companyName,
        roleName,
        inviterName: invite.invitedBy?.name ?? null,
        newAccount,
      });
      const inviter = invite.invitedBy;
      if (inviter?.email && inviter.email.toLowerCase() !== member.email.toLowerCase()) {
        await this.send(inviter.email, {
          type: 'invitation_accepted',
          name: inviter.name,
          memberName: member.name || member.email,
          memberEmail: member.email,
          companyName,
          roleName,
        });
      }
    });
  }

  /** An administrator created the account (and set its password) in their company. */
  createdByAdmin(userId: string, adminId: string, companyId: string | null): Promise<void> {
    return this.safely('account_created_by_admin', async () => {
      const [user, admin, company] = await Promise.all([this.user(userId), this.user(adminId), this.company(companyId)]);
      if (!user || !company) return;
      const membership = await this.membershipRole(userId, company.id);
      await this.send(user.email, {
        type: 'account_created_by_admin',
        name: user.name,
        email: user.email,
        companyName: company.companyName,
        adminName: admin?.name || null,
        roleName: membership,
      });
    });
  }

  /** Tells the person about a change to their membership of a company. */
  membershipChanged(userId: string, companyId: string | null, actorId: string, change: MembershipChange): Promise<void> {
    return this.safely(`membership_${change.type}`, async () => {
      const [user, actor, company] = await Promise.all([this.user(userId), this.user(actorId), this.company(companyId)]);
      if (!user || !company || user.id === actor?.id) return;
      const base = { name: user.name, companyName: company.companyName, changedBy: actor?.name || null };
      if (change.type === 'role') {
        const roles = await this.system(() =>
          this.prisma.role.findMany({ where: { id: { in: [change.newRoleId, change.oldRoleId].filter((id): id is string => !!id) } }, select: { id: true, name: true } }),
        );
        const name = (id: string | null) => roles.find((r) => r.id === id)?.name ?? null;
        const newRole = name(change.newRoleId);
        if (!newRole) return;
        await this.send(user.email, { type: 'role_changed', ...base, oldRole: name(change.oldRoleId), newRole });
      } else if (change.type === 'paused') {
        await this.send(user.email, { type: 'access_paused', ...base });
      } else if (change.type === 'restored') {
        await this.send(user.email, { type: 'access_restored', ...base });
      } else {
        await this.send(user.email, { type: 'removed_from_workspace', ...base });
      }
    });
  }

  private async send(to: string, email: AccountEmail): Promise<void> {
    if (!this.mail.isConfigured()) return;
    await this.mail.sendPlatformMail({ template: 'account_notice', to, ...renderNoticeEmail(describeAccountEmail(email, resolvePublicWebOrigin(this.config))) });
  }

  private async safely(what: string, run: () => Promise<void>): Promise<void> {
    try {
      await run();
    } catch (error) {
      this.logger.warn(`Account email ${what} was not sent: ${(error as Error).message}`);
    }
  }

  private system<T>(fn: () => Promise<T>): Promise<T> {
    return TenantContext.runWithSystemAccess(fn);
  }

  private user(id: string) {
    return this.system(() => this.prisma.user.findUnique({ where: { id }, select: { id: true, email: true, name: true } }));
  }

  private async company(id: string | null) {
    if (!id) return null;
    return this.system(() => this.prisma.company.findUnique({ where: { id }, select: { id: true, companyName: true } }));
  }

  private async membershipRole(userId: string, companyId: string): Promise<string | null> {
    const m = await this.system(() =>
      this.prisma.companyMembership.findUnique({ where: { userId_companyId: { userId, companyId } }, select: { role: { select: { name: true } } } }),
    );
    return m?.role?.name ?? null;
  }
}
