import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AlertType, type HrWaitingMessage, NotificationModule, NotificationPriority, type Prisma, RoleName, SubscriptionStatus } from '@prisma/client';
import { memberOf } from '../../common/auth/company-members';
import { HrRules } from '../../common/auth/hr-office.service';
import { hasRealEmail } from '../../common/auth/no-email';
import { renderNoticeEmail } from '../../common/mail/design/notice';
import { MailService } from '../../common/mail/mail.service';
import { resolvePublicWebOrigin } from '../../common/mail/portal-url';
import { TenantContext } from '../../common/tenant/tenant-context';
import { companyTimeZone } from '../../common/utils/tenant-today';
import { FeatureFlagsService } from '../../common/workflow-engine/ops/feature-flags.service';
import { PrismaService } from '../../prisma/prisma.service';
import { ApprovalsService } from '../attendance/approvals.service';
import { hrLogins } from '../hr-settings/hr-contact';
import { PushService } from '../notifications/push/push.service';
import { countKinds, waitingInApp, waitingMail } from './waiting-text';
import { isMailDue, isNightEnding, LOOK_EVERY, OPENED_KEPT } from './waiting-times';

type Line = Awaited<ReturnType<ApprovalsService['waitingIn']>>[number];
type Reader = { id: string; email: string; forOwner: boolean; lines: Line[] };

const SHOWN_IN_APP = 30 * 24 * 60 * 60_000;
/** Only the Owner can decide about it, or it waits for them. */
const isOwners = (line: Line) => line.forOwner || line.isOwners;
const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * Tells HR and the Owner what waits in Approvals: behind the bell and on the phone when something new waits, and by email
 * once a day. Each of them hears only of what they may decide. Every look starts from the list itself, so what was decided
 * meanwhile is not told; the push reads the notice again when it goes out.
 */
@Injectable()
export class HrWaitingService {
  private readonly logger = new Logger(HrWaitingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly flags: FeatureFlagsService,
    private readonly approvals: ApprovalsService,
    private readonly push: PushService,
    private readonly mailer: MailService,
    private readonly config: ConfigService,
  ) {}

  /** For every company with the switch on; called with system access, which finds them. */
  async run(now = new Date()): Promise<void> {
    await this.prisma.hrOpenedNotice.deleteMany({ where: { openedAt: { lt: new Date(now.getTime() - OPENED_KEPT) } } });
    // On an ended plan nobody can decide, so nobody is asked to.
    const companies = await this.prisma.company.findMany({
      where: { id: await this.flags.companyFilter('hr-messages'), isActive: true, subscriptionStatus: SubscriptionStatus.ACTIVE },
      orderBy: { id: 'asc' }, select: { id: true, companyName: true },
    });
    for (const { id: companyId, companyName } of companies) {
      try {
        await TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, () => this.look(companyId, companyName, now));
      } catch (error) {
        this.logger.error(`Company ${companyId} was not told what waits in HR. It is tried again: ${reasonOf(error)}`);
      }
    }
  }

  private async look(companyId: string, companyName: string, now: Date): Promise<void> {
    const before = await this.prisma.hrWaitingMessage.findMany({ where: { companyId } });
    if (!(await this.flags.isEnabled(companyId, 'hr-attendance'))) return this.takeAway(companyId, before);
    if (!(await this.isTimeToLook(companyId, before, now))) return;
    const [timeZone, found] = await Promise.all([companyTimeZone(this.prisma, companyId), this.readers(companyId)]);
    await this.takeAway(companyId, before.filter(({ userId }) => !found.some(({ id }) => id === userId)));
    const readers = await this.claim(companyId, found, before, now);
    if (!readers.length) return;

    const waiting = await this.approvals.waitingIn(companyId, { now, timeZone });
    const hasHr = found.some(({ rules }) => !rules.isOwner);
    for (const { id, email, rules, last } of readers) {
      const forOwner = rules.isOwner && hasHr;
      // What a manager has is for them alone, also when they are the Owner or work for HR.
      const isTheirs = (line: Line) => (line.manager ? rules.is(line.manager) : rules.isOwner ? !forOwner || isOwners(line) || line.isUnanswered : !line.leftToOwner(rules));
      const lines = waiting.filter(isTheirs);
      const reader: Reader = { id, email, forOwner: forOwner && lines.every((line) => line.forOwner), lines };
      const isNew = await this.tellInApp(companyId, reader, last?.toldUntil ?? null, now);
      // Leave and permission, and what the Owner is told of because nobody answers, stand only behind the bell.
      const mailed = lines.filter((line) => line.kind !== 'LEAVE' && line.kind !== 'PERMISSION' && (!forOwner || isOwners(line) || line.manager));
      // Somebody in HR asks about their own day: only the Owner can answer, and may seldom look here.
      const asksNow = forOwner && isNew.some((line) => line.kind === 'CORRECTION' && line.forOwner && (!last?.toldUntil || line.since > last.toldUntil));
      if (mailed.length && (asksNow || isMailDue(last?.mailedAt ?? null, now, timeZone))) await this.mail(companyId, companyName, { ...reader, forOwner: forOwner && mailed.every((line) => line.forOwner), lines: mailed }, asksNow, now);
    }
  }

  /** A request is told within a minute. What else comes up is found by the clock, and working out the days costs more. */
  private async isTimeToLook(companyId: string, before: HrWaitingMessage[], now: Date): Promise<boolean> {
    if (!before.length) return true;
    const last = new Date(Math.max(...before.map(({ lookedAt }) => lookedAt.getTime())));
    if (now.getTime() - last.getTime() >= LOOK_EVERY) return true;
    // So that the phones are not told in the morning of what was decided since the last look.
    if (before.some(({ toldUntil }) => toldUntil) && isNightEnding(now, await companyTimeZone(this.prisma, companyId))) return true;
    const since = { gt: last };
    const isNews = { OR: [{ receivedAt: since }, { remindedAt: since }, { ownerToldAt: since }, { steps: { some: { at: since, waitsAs: { not: null } } } }] } satisfies Prisma.HrRequestWhereInput;
    return (await this.prisma.hrRequest.count({ where: { companyId, status: 'WAITING', ...isNews } })) > 0;
  }

  private async readers(companyId: string): Promise<{ id: string; email: string; rules: HrRules }[]> {
    const [owners, hr] = await Promise.all([
      this.prisma.user.findMany({ where: { isActive: true, deletedAt: null, ...memberOf(companyId, { roles: [RoleName.OWNER] }) }, select: { id: true, email: true } }),
      hrLogins(this.prisma, companyId),
    ]);
    // Their own record can hang on another login, the one of the app.
    const ownRecords = await this.prisma.companyMembership.findMany({ where: { companyId, userId: { in: owners.map(({ id }) => id) } }, select: { userId: true, ownEmployeeId: true } });
    const ownOf = new Map(ownRecords.map(({ userId, ownEmployeeId }) => [userId, ownEmployeeId]));
    const emails = new Map((await this.prisma.user.findMany({ where: { id: { in: hr.map(({ id }) => id) }, deletedAt: null }, select: { id: true, email: true } })).map(({ id, email }) => [id, email]));
    return [
      ...owners.map(({ id, email }) => ({ id, email, rules: new HrRules({ id, companyId, role: RoleName.OWNER, ownEmployeeId: ownOf.get(id) ?? undefined }, true) })),
      ...hr.flatMap((login) => (emails.has(login.id) ? [{ id: login.id, email: emails.get(login.id)!, rules: new HrRules(login, true) }] : [])),
    ];
  }

  /** Whom this run tells. Another server that looks at the same moment finds the time of the last look changed, and leaves them out. */
  private async claim<T extends { id: string }>(companyId: string, readers: T[], before: HrWaitingMessage[], now: Date): Promise<(T & { last: HrWaitingMessage | null })[]> {
    const claimed: (T & { last: HrWaitingMessage | null })[] = [];
    for (const reader of readers) {
      const last = before.find(({ userId }) => userId === reader.id) ?? null;
      const { count } = last
        ? await this.prisma.hrWaitingMessage.updateMany({ where: { companyId, userId: reader.id, lookedAt: last.lookedAt }, data: { lookedAt: now } })
        : await this.prisma.hrWaitingMessage.createMany({ data: [{ companyId, userId: reader.id, lookedAt: now }], skipDuplicates: true });
      if (count) claimed.push({ ...reader, last });
    }
    return claimed;
  }

  /** Nothing waits for these people any more, for example without the HR role. If it does again later, they are told from the start. */
  private async takeAway(companyId: string, people: HrWaitingMessage[]): Promise<void> {
    const userId = { in: people.filter(({ toldUntil }) => toldUntil).map((person) => person.userId) };
    if (!userId.in.length) return;
    await this.prisma.$transaction([
      this.prisma.notification.deleteMany({ where: { companyId, userId, type: AlertType.HR_WAITING, isRead: false } }),
      this.prisma.hrWaitingMessage.updateMany({ where: { companyId, userId }, data: { toldUntil: null } }),
    ]);
  }

  /** One unread notice for each person, with everything that waits for them. Answers what is new since the last one. */
  private async tellInApp(companyId: string, { id: userId, forOwner, lines }: Reader, toldUntil: Date | null, now: Date): Promise<Line[]> {
    const isNew = lines.filter(({ news }) => !toldUntil || news > toldUntil);
    const unread = { companyId, userId, type: AlertType.HR_WAITING, isRead: false };
    if (!lines.length) {
      await this.prisma.notification.deleteMany({ where: unread });
      return [];
    }
    const { title, message, link } = waitingInApp(countKinds(lines), { forOwner });
    if (!isNew.length) {
      // Some of it was decided: the notice that is still unread says what is left.
      await this.prisma.notification.updateMany({ where: { ...unread, message: { not: message } }, data: { title, message, deepLink: link, actionUrl: link } });
      return [];
    }
    const newest = new Date(Math.max(...isNew.map(({ news }) => news.getTime())));
    const [, notice] = await this.prisma.$transaction([
      this.prisma.notification.deleteMany({ where: unread }),
      this.prisma.notification.create({
        select: { id: true },
        data: {
          userId, companyId, title, message, type: AlertType.HR_WAITING, priority: NotificationPriority.NORMAL, module: NotificationModule.SYSTEM,
          deepLink: link, actionUrl: link, expiresAt: new Date(now.getTime() + SHOWN_IN_APP),
        },
      }),
      this.prisma.hrWaitingMessage.updateMany({ where: { companyId, userId }, data: { toldUntil: newest } }),
    ]);
    // Only for something new: a notice that was merely rewritten above does not ring again.
    await this.push.queueFor([notice.id]);
    return isNew;
  }

  /** One that fails is tried again at the next look, until it is too late for today. */
  private async mail(companyId: string, companyName: string, { id: userId, email: to, forOwner, lines }: Reader, asksNow: boolean, now: Date): Promise<void> {
    if (!this.mailer.isConfigured() || !hasRealEmail(to)) return;
    const email = renderNoticeEmail(waitingMail(countKinds(lines), { companyName, origin: resolvePublicWebOrigin(this.config), forOwner, asksNow }));
    try {
      await this.mailer.sendPlatformMail({ template: 'hr_waiting', sensitive: true, to, ...email, companyId });
      await this.prisma.hrWaitingMessage.updateMany({ where: { companyId, userId }, data: { mailedAt: now } });
    } catch (error) {
      this.logger.warn(`An email about what waits in HR of company ${companyId} was not sent: ${reasonOf(error)}`);
    }
  }
}
