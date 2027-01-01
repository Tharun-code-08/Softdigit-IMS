import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, Logger, NotFoundException, Optional, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuditAction, ChannelLinkStatus, ChatChannel, MembershipStatus, PlatformNotificationCategory, PlatformNotificationSeverity, Prisma, RoleName, type AccountDeletionRequest } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { createHash, randomBytes } from 'crypto';
import type Redis from 'ioredis';
import { ACCOUNT_DELETION_WAIT_DAYS, CLOSED_ON_REQUEST_REASON, isClosedOnRequest } from '../../common/auth/account-deletion';
import { memberOf } from '../../common/auth/company-members';
import { clearSuspensionCache } from '../../common/auth/company-suspension';
import { NO_HR_MARKS } from '../../common/auth/hr-marks';
import { hasRealEmail, noEmailAddress, realEmail } from '../../common/auth/no-email';
import { assertStepUp } from '../../common/auth/step-up';
import { REDIS_CLIENT } from '../../common/cache/redis.provider';
import { accountDeletionEmail, accountDeletionLinkEmail, type AccountDeletionStep } from '../../common/mail/account-deletion.template';
import { renderNoticeEmail } from '../../common/mail/design/notice';
import { MailService } from '../../common/mail/mail.service';
import { resolvePublicWebOrigin } from '../../common/mail/portal-url';
import { verifyTurnstile } from '../../common/security/turnstile';
import { TenantContext } from '../../common/tenant/tenant-context';
import type { RequestUser } from '../../common/types/request-user';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { SubscriptionService } from '../billing/subscription.service';
import { pickAgain } from '../hr-leave/request-moves';
import { isPlatformAdminEmail, parsePlatformAdminEmailsFromConfig } from '../platform/platform-admin.util';
import { PlatformNotificationService } from '../platform-notifications/platform-notification.service';
import { AuthService } from './auth.service';

/** The word a person types to ask for their account to be deleted. */
export const DELETE_WORD = 'DELETE';
export const DELETION_LINK_MINUTES = 60;
export const DELETION_LINKS_PER_HOUR = 3;
/** The same for every address, so the page never says which ones have an account. */
export const DELETION_LINK_ANSWER = 'If an account uses that address, we have emailed a link to it. Open the link to confirm.';
const NOT_HERE = 'This account cannot be deleted here. Write to SoftdigitIMS support.';

const linkKey = (token: string) => `account-deletion:link:${createHash('sha256').update(token).digest('hex')}`;

type Place = { companyId: string; name: string };
/** What deleting a person's account would do now. */
export type DeletionPlan = { scope: 'LOGIN' | 'WORKSPACE'; closes: Place[]; leaves: Place[]; refusal: string | null };
export type DeletionStatus = 'PENDING' | 'CANCELLED' | 'COMPLETED' | 'REJECTED';

const names = (places: Place[]) => places.map((p) => p.name).join(', ');

/** The facts shown before a person asks. */
export function explainDeletion(plan: DeletionPlan): { whatHappens: string[]; whatIsKept: string[] } {
  const whatHappens =
    plan.scope === 'WORKSPACE'
      ? [
          `${names(plan.closes)} closes as soon as you ask: nobody can sign in to it, and only SoftdigitIMS support can open it again.`,
          `Your sign-in, name, email address and mobile number are erased within ${ACCOUNT_DELETION_WAIT_DAYS} days, and so are the logins of people who work nowhere else.`,
        ]
      : [`Your sign-in, name, email address and mobile number are erased within ${ACCOUNT_DELETION_WAIT_DAYS} days.`, 'You can cancel while the request is open.'];
  if (plan.leaves.length) whatHappens.push(`You stop having access to ${names(plan.leaves)}.`);
  return {
    whatHappens,
    whatIsKept: [
      'Bills, stock, accounts and other business records stay with the business. Where they show who did something, it reads “Deleted user”.',
      'The activity log of a business is kept as it was written, and can still hold your name or email address.',
      'GST records are kept for 72 months and company books for 8 years, as the law requires.',
      'An employee record your employer holds (attendance, leave, pay) stays with your employer.',
      'If you used a free trial, the number or Google account it was given to is remembered, so it is not given twice.',
    ],
  };
}

/**
 * Deleting an account: what it would do, asking for it (in the app, or on the website after proving the mailbox),
 * cancelling, and the platform's side. A person who is the only owner of a workspace closes that workspace with their
 * request; business records stay. The personal data is erased when the platform completes the request.
 */
@Injectable()
export class AccountDeletionService {
  private readonly logger = new Logger(AccountDeletionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly auth: AuthService,
    private readonly subscriptions: SubscriptionService,
    private readonly mail: MailService,
    private readonly audit: AuditService,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    @Optional() private readonly notifications?: PlatformNotificationService,
  ) {}

  private system<T>(fn: () => Promise<T>): Promise<T> {
    return TenantContext.runWithSystemAccess(fn);
  }

  private isAdmin(email: string): boolean {
    return isPlatformAdminEmail(email, parsePlatformAdminEmailsFromConfig(this.config));
  }

  /** Which workspaces would close (no other active owner) and which the person would only leave. */
  plan(userId: string): Promise<DeletionPlan> {
    return this.system(async () => {
      const user = await this.prisma.user.findUniqueOrThrow({
        where: { id: userId },
        select: {
          email: true,
          memberships: {
            where: { status: { not: MembershipStatus.REMOVED }, company: { isActive: true } },
            select: { companyId: true, status: true, role: { select: { name: true } }, company: { select: { companyName: true } } },
          },
        },
      });
      const closes: Place[] = [];
      const leaves: Place[] = [];
      for (const membership of user.memberships) {
        const place = { companyId: membership.companyId, name: membership.company.companyName };
        const onlyOwner =
          membership.status === MembershipStatus.ACTIVE &&
          membership.role.name === RoleName.OWNER &&
          (await this.prisma.user.count({ where: { id: { not: userId }, isActive: true, deletedAt: null, ...memberOf(membership.companyId, { roles: [RoleName.OWNER] }) } })) === 0;
        (onlyOwner ? closes : leaves).push(place);
      }
      // The operator's own accounts, and workspaces they work in, are never closed from outside the Control Center.
      let refusal = this.isAdmin(user.email) ? NOT_HERE : null;
      if (!refusal && closes.length) {
        const members = await this.prisma.companyMembership.findMany({
          where: { companyId: { in: closes.map((c) => c.companyId) }, status: MembershipStatus.ACTIVE },
          select: { user: { select: { email: true } } },
        });
        if (members.some((m) => this.isAdmin(m.user.email))) refusal = NOT_HERE;
      }
      return { scope: closes.length ? 'WORKSPACE' : 'LOGIN', closes, leaves, refusal };
    });
  }

  private openRequest(userId: string) {
    return this.system(() => this.prisma.accountDeletionRequest.findFirst({ where: { userId, status: 'PENDING' } }));
  }

  private companies(ids: string[]) {
    return this.system(() =>
      this.prisma.company.findMany({ where: { id: { in: ids } }, select: { id: true, companyName: true, companyCode: true, suspendedAt: true, suspendedReason: true } }),
    );
  }

  /** A workspace of this request is closed because of it: cancelling cannot open it again. */
  private async hasClosed(request: Pick<AccountDeletionRequest, 'scope' | 'companyIds'>): Promise<boolean> {
    return request.scope === 'WORKSPACE' && (await this.companies(request.companyIds)).some(isClosedOnRequest);
  }

  /** Only the person, signed in as themselves. */
  private assertOwnSession(user: RequestUser) {
    if (user.supportSessionId || user.apiKeyId) throw new ForbiddenException('Only the person can ask for their own account to be deleted.');
  }

  /** What the person sees before and after asking. */
  async describe(user: RequestUser) {
    this.assertOwnSession(user);
    const [plan, open] = await Promise.all([this.plan(user.id), this.openRequest(user.id)]);
    return {
      request: open
        ? { scope: open.scope, source: open.source, status: open.status, requestedAt: open.requestedAt, dueAt: open.dueAt, cancellable: !(await this.hasClosed(open)) }
        : null,
      available: !plan.refusal,
      unavailableReason: plan.refusal,
      scope: plan.scope,
      closes: plan.closes.map((c) => c.name),
      leaves: plan.leaves.map((c) => c.name),
      stepUpRequired: plan.closes.length > 0,
      confirmWord: DELETE_WORD,
      waitDays: ACCOUNT_DELETION_WAIT_DAYS,
      ...explainDeletion(plan),
    };
  }

  /**
   * The person's own request from a signed-in session. Closing a workspace cannot be undone by them, so it needs the
   * phone app and its "confirm it's you". Asking again while a request is open changes nothing.
   */
  async request(user: RequestUser, headers: Record<string, unknown>) {
    this.assertOwnSession(user);
    const plan = await this.plan(user.id);
    if (plan.refusal) throw new ConflictException({ statusCode: 409, code: 'ACCOUNT_DELETION_NOT_HERE', message: plan.refusal });
    const open = await this.openRequest(user.id);
    const suspended = new Set((await this.companies(plan.closes.map((c) => c.companyId))).filter((c) => c.suspendedAt).map((c) => c.id));
    const toClose = plan.closes.filter((c) => !suspended.has(c.companyId));
    if (open && !toClose.length) return this.describe(user);

    if (plan.closes.length) {
      if (!user.appDeviceId) {
        throw new ForbiddenException({ statusCode: 403, code: 'ACCOUNT_DELETION_PHONE_ONLY', message: 'Closing a workspace is asked for in the SoftdigitIMS phone app, or on the delete-account page of our website.' });
      }
      assertStepUp(this.config, headers, user);
    }

    const companyIds = (plan.scope === 'WORKSPACE' ? plan.closes : plan.leaves).map((c) => c.companyId);
    const now = new Date();
    let saved: AccountDeletionRequest;
    try {
      // The closure and the request that explains it are written together.
      saved = await this.system(() =>
        this.prisma.$transaction(async (tx) => {
          const row = open
            ? await tx.accountDeletionRequest.update({ where: { id: open.id }, data: { scope: plan.scope, source: 'APP', companyIds } })
            : await tx.accountDeletionRequest.create({ data: { userId: user.id, scope: plan.scope, source: 'APP', companyIds, dueAt: dueFrom(now) } });
          if (toClose.length) await close(tx, toClose.map((c) => c.companyId), now);
          return row;
        }),
      );
    } catch (error) {
      // The same request at the same moment: the one that was written stands.
      if (isDuplicate(error)) return this.describe(user);
      throw error;
    }
    await this.afterClosing(toClose.map((c) => c.companyId));
    for (const place of toClose) {
      await this.audit.log({ userId: user.id, companyId: place.companyId, action: AuditAction.UPDATE, entityType: 'Company', entityId: place.companyId, newValues: { closedOnRequest: true } });
    }
    this.logger.log(JSON.stringify({ event: 'ACCOUNT_DELETION_REQUESTED', requestId: saved.id, scope: saved.scope, source: 'APP' }));
    await this.tell(user.id, 'requested', { closed: toClose.map((c) => c.name), dueAt: saved.dueAt });
    await this.tellOffice(saved);
    return this.describe(user);
  }

  /** Takes an open request back, unless it has already closed a workspace. */
  async cancel(user: RequestUser) {
    this.assertOwnSession(user);
    const open = await this.openRequest(user.id);
    if (open) {
      if (await this.hasClosed(open)) {
        throw new ConflictException({ statusCode: 409, code: 'ACCOUNT_DELETION_CLOSED', message: 'The workspace is closed already. Only SoftdigitIMS support can open it again.' });
      }
      const { count } = await this.system(() => this.prisma.accountDeletionRequest.updateMany({ where: { id: open.id, status: 'PENDING' }, data: { status: 'CANCELLED', handledAt: new Date() } }));
      if (count) await this.tell(user.id, 'cancelled');
    }
    return this.describe(user);
  }

  /** The website, step 1: a link to the mailbox. Says the same whether or not an account uses the address. */
  async emailLink(email: string, turnstileToken?: string) {
    await verifyTurnstile(this.config, turnstileToken);
    if (!this.mail.isConfigured()) throw new ServiceUnavailableException('We could not email a link right now. Write to SoftdigitIMS support instead.');
    const address = email.trim().toLowerCase();
    const user = hasRealEmail(address)
      ? await this.system(() => this.prisma.user.findFirst({ where: { email: address, deletedAt: null }, select: { id: true, name: true, email: true } }))
      : null;
    // Not awaited: how long the answer takes must not say whether there was somebody to write to.
    if (user) void this.sendLink(user).catch((error: unknown) => this.logger.warn(`A deletion link could not be sent: ${(error as Error).message}`));
    return { message: DELETION_LINK_ANSWER };
  }

  private async sendLink(user: { id: string; name: string; email: string }) {
    const counter = `account-deletion:sent:${user.id}`;
    const sent = await this.redis.incr(counter);
    if (sent === 1) await this.redis.expire(counter, 3600);
    if (sent > DELETION_LINKS_PER_HOUR) return;
    const token = randomBytes(32).toString('base64url');
    await this.redis.set(linkKey(token), user.id, 'EX', DELETION_LINK_MINUTES * 60);
    // The token is after "#", which a browser never sends to a server or its logs.
    const url = `${resolvePublicWebOrigin(this.config)}/delete-account#token=${token}`;
    await this.mail.sendPlatformMail({
      template: 'account_deletion_link',
      to: user.email,
      sensitive: true,
      ...renderNoticeEmail(accountDeletionLinkEmail({ name: user.name, url, expiresMinutes: DELETION_LINK_MINUTES })),
    });
  }

  /**
   * The website, step 2: the button behind the emailed link. The mailbox is proved, so the request is written. It only
   * queues: a workspace with no other owner closes when the platform handles it.
   */
  async confirmLink(token: string) {
    const taken = await this.redis.multi().get(linkKey(token)).del(linkKey(token)).exec();
    const userId = taken?.[0]?.[1];
    const expired = new BadRequestException({ statusCode: 400, code: 'ACCOUNT_DELETION_LINK', message: 'This link has expired or was used already. Ask for a new one.' });
    if (typeof userId !== 'string') throw expired;
    const user = await this.system(() => this.prisma.user.findUnique({ where: { id: userId }, select: { deletedAt: true } }));
    if (!user || user.deletedAt) throw expired;
    const plan = await this.plan(userId);
    if (plan.refusal) throw new ConflictException({ statusCode: 409, code: 'ACCOUNT_DELETION_NOT_HERE', message: plan.refusal });
    let open = await this.openRequest(userId);
    if (!open) {
      const companyIds = (plan.scope === 'WORKSPACE' ? plan.closes : plan.leaves).map((c) => c.companyId);
      try {
        open = await this.system(() => this.prisma.accountDeletionRequest.create({ data: { userId, scope: plan.scope, source: 'WEB', companyIds, dueAt: dueFrom(new Date()) } }));
        this.logger.log(JSON.stringify({ event: 'ACCOUNT_DELETION_REQUESTED', requestId: open.id, scope: open.scope, source: 'WEB' }));
        await this.tell(userId, 'requested', { dueAt: open.dueAt });
        await this.tellOffice(open);
      } catch (error) {
        if (!isDuplicate(error)) throw error;
        open = await this.openRequest(userId);
        if (!open) throw error;
      }
    }
    return { requested: true, scope: open.scope, dueAt: open.dueAt, closes: open.scope === 'WORKSPACE' ? plan.closes.map((c) => c.name) : [] };
  }

  /** The Control Center's list: waiting ones first, the nearest date at the top. */
  list(status?: DeletionStatus) {
    return this.system(async () => {
      const rows = await this.prisma.accountDeletionRequest.findMany({ where: status ? { status } : {}, orderBy: { requestedAt: 'desc' }, take: 200 });
      const [users, companies, pending] = await Promise.all([
        this.prisma.user.findMany({ where: { id: { in: rows.map((r) => r.userId) } }, select: { id: true, name: true, email: true, deletedAt: true } }),
        this.companies(rows.flatMap((r) => r.companyIds)),
        this.prisma.accountDeletionRequest.count({ where: { status: 'PENDING' } }),
      ]);
      const now = Date.now();
      const items = rows.map((row) => {
        const person = users.find((u) => u.id === row.userId);
        return {
          id: row.id,
          status: row.status as DeletionStatus,
          scope: row.scope,
          source: row.source,
          requestedAt: row.requestedAt,
          dueAt: row.dueAt,
          handledAt: row.handledAt,
          handledBy: row.handledBy,
          note: row.handledNote,
          overdue: row.status === 'PENDING' && row.dueAt.getTime() < now,
          person: person && !person.deletedAt ? { name: person.name, email: realEmail(person.email) } : null,
          workspaces: companies
            .filter((c) => row.companyIds.includes(c.id))
            .map((c) => ({ id: c.id, name: c.companyName, code: c.companyCode, closed: Boolean(c.suspendedAt) })),
        };
      });
      const waiting = items.filter((i) => i.status === 'PENDING').sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime());
      return { items: [...waiting, ...items.filter((i) => i.status !== 'PENDING')], pending };
    });
  }

  private async pendingRow(id: string) {
    const row = await this.system(() => this.prisma.accountDeletionRequest.findUnique({ where: { id } }));
    if (!row) throw new NotFoundException('Request not found.');
    if (row.status !== 'PENDING') throw new ConflictException('This request has already been handled.');
    return row;
  }

  /**
   * Erases what the request asks for. It is checked again first: owners may have changed since the person asked. It
   * cannot be undone. Running it again after a failure finishes what is left.
   */
  async complete(id: string, adminEmail: string, reason: string) {
    const row = await this.pendingRow(id);
    const person = await this.system(() => this.prisma.user.findUnique({ where: { id: row.userId }, select: { name: true, email: true, deletedAt: true } }));
    const people = new Set<string>();
    let closing: string[] = [];
    if (person) {
      const plan = await this.plan(row.userId);
      if (plan.refusal) throw new ConflictException(plan.refusal);
      const companies = row.scope === 'WORKSPACE' ? await this.companies(row.companyIds) : [];
      if (row.source === 'APP' && companies.some((c) => !c.suspendedAt)) {
        throw new ConflictException('A workspace of this request was opened again. Reject the request instead.');
      }
      const alone = new Set(plan.closes.map((c) => c.companyId));
      // Asked on the website and another owner has joined since: that workspace stays open.
      closing = companies.filter((c) => isClosedOnRequest(c) || alone.has(c.id)).map((c) => c.id);
      const unasked = plan.closes.filter((c) => !closing.includes(c.companyId));
      if (unasked.length) {
        throw new ConflictException(`${names(unasked)} has no other owner. The person has to hand it over, or ask again from the phone app, which closes it.`);
      }
      const stillOpen = companies.filter((c) => closing.includes(c.id) && !c.suspendedAt).map((c) => c.id);
      if (stillOpen.length) {
        await this.system(() => this.prisma.$transaction((tx) => close(tx, stillOpen, new Date())));
        await this.afterClosing(stillOpen);
      }
      for (const userId of await this.peopleOnlyIn(closing)) people.add(userId);
      // The person who asked goes last: a run again after a failure finds the others through their workspaces.
      people.delete(row.userId);
      people.add(row.userId);
      for (const userId of people) await this.erase(userId);
    }
    const { count } = await this.system(() =>
      this.prisma.accountDeletionRequest.updateMany({
        where: { id, status: 'PENDING' },
        data: { status: 'COMPLETED', handledAt: new Date(), handledBy: adminEmail.toLowerCase(), handledNote: reason },
      }),
    );
    // The address was read before it was erased. It is written to, and kept nowhere.
    if (count && person && !person.deletedAt) await this.mailTo(person, 'completed');
    return { id, status: 'COMPLETED' as const, userId: row.userId, companyIds: row.companyIds, loginsErased: people.size };
  }

  async reject(id: string, adminEmail: string, reason: string) {
    const row = await this.pendingRow(id);
    const { count } = await this.system(() =>
      this.prisma.accountDeletionRequest.updateMany({
        where: { id, status: 'PENDING' },
        data: { status: 'REJECTED', handledAt: new Date(), handledBy: adminEmail.toLowerCase(), handledNote: reason },
      }),
    );
    if (count) await this.tell(row.userId, 'rejected', { reason });
    return { id, status: 'REJECTED' as const, userId: row.userId, companyIds: row.companyIds };
  }

  /** The logins of a closed workspace's people who work nowhere else. */
  private async peopleOnlyIn(companyIds: string[]): Promise<string[]> {
    if (!companyIds.length) return [];
    return this.system(async () => {
      const members = await this.prisma.companyMembership.findMany({ where: { companyId: { in: companyIds }, status: { not: MembershipStatus.REMOVED } }, select: { userId: true } });
      const ids = [...new Set(members.map((m) => m.userId))];
      const elsewhere = await this.prisma.companyMembership.findMany({
        where: { userId: { in: ids }, status: { not: MembershipStatus.REMOVED }, companyId: { notIn: companyIds } },
        select: { userId: true },
      });
      const kept = new Set(elsewhere.map((m) => m.userId));
      return ids.filter((id) => !kept.has(id));
    });
  }

  private async afterClosing(companyIds: string[]) {
    for (const companyId of companyIds) {
      clearSuspensionCache(companyId);
      this.subscriptions.clearWriteBlockCache(companyId);
      await this.system(() => this.auth.revokeAllForCompany(companyId));
    }
  }

  /**
   * Ends every way into one login and removes what says who the person was. The account row stays under the same id,
   * so the records it made keep pointing at something, and shows as "Deleted user".
   */
  private async erase(userId: string) {
    const user = await this.system(() => this.prisma.user.findUnique({ where: { id: userId }, select: { email: true, deletedAt: true } }));
    if (!user || this.isAdmin(user.email)) return;
    await this.auth.endEverySession(userId);
    await this.forgetWhatsAppSignIn(userId);
    const passwordHash = await bcrypt.hash(randomBytes(32).toString('base64url'), 10);
    await this.system(() =>
      this.prisma.$transaction(async (tx) => {
        const own = { where: { userId } };
        const chats = { userChannelLink: { userId } };
        // Chats with the assistant: the words go; the rows that approved records point at stay.
        await tx.message.deleteMany({ where: { conversation: chats } });
        await tx.conversation.updateMany({ where: chats, data: { summary: null, summaryProvenance: Prisma.DbNull, title: null, deletedAt: new Date() } });
        for (const link of await tx.userChannelLink.findMany({ ...own, select: { id: true } })) {
          await tx.userChannelLink.update({ where: { id: link.id }, data: { status: ChannelLinkStatus.REVOKED, phoneNumber: `deleted-${link.id}`, metadata: {} } });
        }
        await tx.assistantFeedback.deleteMany(own);
        await tx.whatsAppLinkToken.deleteMany(own);
        await tx.whatsAppDevice.deleteMany(own);
        await tx.whatsAppVerification.deleteMany(own);
        await tx.whatsAppIntakeSender.deleteMany(own);
        // Sign-in: linked Google account, codes, reset links, two-step, phones and their keys.
        await tx.oAuthAccount.deleteMany(own);
        await tx.userBackupCode.deleteMany(own);
        await tx.passwordResetRequest.deleteMany(own);
        await tx.authChallenge.deleteMany(own);
        await tx.phoneVerification.deleteMany(own);
        await tx.phoneShareRequest.deleteMany(own);
        await tx.trustedMfaDevice.deleteMany(own);
        await tx.trustedAppDevice.deleteMany(own);
        await tx.stepUpDevice.deleteMany(own);
        await tx.session.deleteMany(own);
        await tx.userDevice.deleteMany(own);
        await tx.staffPhone.deleteMany(own);
        await tx.staffLogin.deleteMany(own);
        await tx.userShopAccess.deleteMany(own);
        await tx.userPreference.deleteMany(own);
        await tx.notificationPreference.deleteMany(own);
        await tx.notificationSubscription.deleteMany(own);
        // Sign-up: what was asked and typed. The free trial record stays.
        await tx.signupSurvey.deleteMany(own);
        // Addresses are stored in lower case. Never a case-insensitive match: it reads "_" and "%" as wildcards.
        const address = user.email.trim().toLowerCase();
        await tx.signupVerification.deleteMany({ where: { email: address } });
        await tx.userInvitation.deleteMany({ where: { email: address } });
        await tx.signupIntent.updateMany({ ...own, data: { profileName: null, profilePicture: null, verifiedEmail: null, googleSubject: null, attribution: Prisma.DbNull } });
        await tx.user.update({
          where: { id: userId },
          data: {
            name: 'Deleted user',
            email: noEmailAddress(),
            passwordHash,
            avatarUrl: null,
            phoneE164: null,
            phoneVerifiedAt: null,
            phoneShared: false,
            mfaEnabled: false,
            mfaMethod: null,
            mfaEnrolledAt: null,
            mfaOwnSince: null,
            mfaSecretEncrypted: null,
            loginProvenAt: null,
            loginProvenFor: null,
            productTipsOptIn: false,
            marketingOptIn: false,
            marketingOptInAt: null,
            marketingOptInSource: null,
            refreshTokenHash: null,
            isActive: false,
            deletedAt: user.deletedAt ?? new Date(),
          },
        });
      }),
    );
    // Last: a run again after a failure finds the people of a closed workspace by their memberships.
    await this.leaveWorkspaces(userId);
  }

  /** As a removal from the Users page does, in each workspace's own context. */
  private async leaveWorkspaces(userId: string) {
    const memberships = await this.system(() =>
      this.prisma.companyMembership.findMany({ where: { userId, status: { not: MembershipStatus.REMOVED } }, select: { companyId: true } }),
    );
    for (const { companyId } of memberships) {
      await TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () =>
        await this.prisma.$transaction(async (tx) => {
          await tx.companyMembership.update({ where: { userId_companyId: { userId, companyId } }, data: { status: MembershipStatus.REMOVED, removedAt: new Date(), ...NO_HR_MARKS } });
          // Requests waiting for this person as a manager go to somebody else.
          await pickAgain(tx, companyId, { approverId: userId });
        }),
      );
    }
  }

  private async forgetWhatsAppSignIn(userId: string) {
    const links = await this.system(() => this.prisma.userChannelLink.findMany({ where: { userId, channel: ChatChannel.WHATSAPP }, select: { phoneNumber: true } }));
    // Best effort: the cached answer lives five minutes at most.
    if (links.length) await this.redis.del(...links.map((l) => `wa:auth:${l.phoneNumber}`)).catch(() => undefined);
  }

  private async tell(userId: string, step: AccountDeletionStep, extra: { closed?: string[]; dueAt?: Date; reason?: string } = {}) {
    const user = await this.system(() => this.prisma.user.findUnique({ where: { id: userId }, select: { name: true, email: true } }));
    if (user) await this.mailTo(user, step, extra);
  }

  /** Best effort: a notice that could not be sent never undoes what was done. */
  private async mailTo(to: { name: string; email: string }, step: AccountDeletionStep, extra: { closed?: string[]; dueAt?: Date; reason?: string } = {}) {
    if (!this.mail.isConfigured() || !hasRealEmail(to.email)) return;
    await this.mail
      .sendPlatformMail({ template: 'account_deletion_notice', to: to.email, sensitive: true, ...renderNoticeEmail(accountDeletionEmail({ step, name: to.name, ...extra })) })
      .catch(() => this.logger.warn('An account deletion notice could not be sent.'));
  }

  /** Best effort: the request is saved and listed in the Control Center either way. */
  private async tellOffice(request: AccountDeletionRequest) {
    await this.notifications
      ?.dispatch({
        category: PlatformNotificationCategory.SUPPORT,
        severity: PlatformNotificationSeverity.INFO,
        notificationKey: 'account_deletion_request',
        title: 'An account deletion was asked for',
        message: `${request.scope === 'WORKSPACE' ? 'The only owner of a workspace' : 'A person'} asked to delete their account. Handle it under Account deletions.`,
        actionUrl: '/account-deletions',
        referenceType: 'ACCOUNT_DELETION',
        referenceId: request.id,
        dedupeHours: 24,
        emailImmediate: true,
        emailDedupe: { templateId: 'platform_account_deletion', entityType: 'account_deletion_request', entityId: request.id },
      })
      .catch(() => this.logger.warn('The admins could not be told about an account deletion request.'));
  }
}

const dueFrom = (now: Date) => new Date(now.getTime() + ACCOUNT_DELETION_WAIT_DAYS * 86_400_000);

const isDuplicate = (error: unknown) => error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';

/** Suspends the workspaces, leaving one that is suspended already as it is. */
async function close(tx: Prisma.TransactionClient, companyIds: string[], now: Date): Promise<void> {
  await tx.company.updateMany({ where: { id: { in: companyIds }, suspendedAt: null }, data: { suspendedAt: now, suspendedReason: CLOSED_ON_REQUEST_REASON, suspendedById: null } });
}
