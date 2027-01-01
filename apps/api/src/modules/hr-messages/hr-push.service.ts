import { Injectable, Logger } from '@nestjs/common';
import { MembershipStatus, type Prisma, StaffPhoneState } from '@prisma/client';
import { HR_APP_CLIENT } from '../../common/auth/app-session';
import { NOT_STAFF } from '../../common/auth/company-members';
import { TenantContext } from '../../common/tenant/tenant-context';
import { isNight, NIGHT_ENDS, nextAt } from '../../common/utils/night';
import { companyTimeZone } from '../../common/utils/tenant-today';
import { PrismaService } from '../../prisma/prisma.service';
import { FirebaseAway } from './firebase-push.client';
import { HrPushSwitch } from './hr-push-switch.service';
import { MORNING, type NoticeKind } from './my-notices';
import { MyNoticesService } from './my-notices.service';
import { isHeard } from './notification-topics';
import { pushesFor } from './push-choice';
import { newsSince } from './push-news';
import { LATE_LINES, TRY_AGAIN_AFTER } from './push-times';

const PHONE = {
  sessionId: true, employeeId: true, token: true, registeredAt: true, lookedAt: true, lookAgainAt: true, told: true,
  session: { select: { userId: true, deviceId: true } }, employee: { select: { userId: true } },
} satisfies Prisma.HrPushPhoneSelect;
type Phone = Prisma.HrPushPhoneGetPayload<{ select: typeof PHONE }>;

/** The list has at most 100 notices, and none of two days ago is told. */
const TOLD_KEPT = 200;
const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error));
const later = (time: Date, milliseconds: number) => new Date(time.getTime() + milliseconds);

/**
 * Tells phones with the HR app of new notices. Nothing is queued: every look starts from the list the app shows itself, so a
 * push never says something else, and what is not true any more by the morning is not told.
 *
 * Working out the list of a person costs a lot. It is done after something happened to them, and once in the morning for
 * what only the clock brings.
 */
@Injectable()
export class HrPushService {
  private readonly logger = new Logger(HrPushService.name);
  /** Firebase had a problem: nothing is worked out until then. */
  private pausedUntil: Date | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly pushSwitch: HrPushSwitch,
    private readonly notices: MyNoticesService,
  ) {}

  /** For every company with a phone that waits for pushes; called with system access, which finds them. */
  async run(now = new Date()): Promise<void> {
    if (!this.pushSwitch.firebase || (this.pausedUntil && now < this.pausedUntil)) return;
    // Signed out, on the phone or by somebody else: the address is not kept.
    await this.prisma.hrPushPhone.deleteMany({ where: { session: { OR: [{ revokedAt: { not: null } }, { expiresAt: { lte: now } }] } } });
    const companies = await this.prisma.hrPushPhone.findMany({ distinct: ['companyId'], orderBy: { companyId: 'asc' }, select: { companyId: true } });
    for (const { companyId } of companies) {
      try {
        await TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, () => this.look(companyId, now));
      } catch (error) {
        if (error instanceof FirebaseAway) {
          this.pausedUntil = later(now, TRY_AGAIN_AFTER);
          this.logger.warn(`Pushes to the HR app wait for ${TRY_AGAIN_AFTER / 60_000} minutes: ${error.message}`);
          return;
        }
        this.logger.error(`The phones of company ${companyId} were not told of new notices. It is tried again: ${reasonOf(error)}`);
      }
    }
  }

  private async look(companyId: string, now: Date): Promise<void> {
    if (!(await this.pushSwitch.isOnIn(companyId))) return;
    const phones = await this.prisma.hrPushPhone.findMany({
      // A sign-in that works in another company at the moment gets nothing of this one.
      where: { companyId, session: { client: HR_APP_CLIENT, revokedAt: null, expiresAt: { gt: now }, activeCompanyId: companyId } },
      orderBy: { lookedAt: 'asc' }, select: PHONE,
    });
    const due = await this.whichAreDue(companyId, phones, now);
    if (!due.length) return;
    const [timeZone, isOpen] = [await companyTimeZone(this.prisma, companyId), await this.openLogins(companyId, due, now)];
    const open = due.filter(isOpen);
    for (const employeeId of new Set(open.map((phone) => phone.employeeId))) {
      const theirs = open.filter((phone) => phone.employeeId === employeeId);
      try {
        await this.tell({ companyId, employeeId, userId: theirs[0].session.userId, timeZone }, theirs, now);
      } catch (error) {
        await this.lookAgain(theirs, later(now, TRY_AGAIN_AFTER));
        if (error instanceof FirebaseAway) throw error;
        this.logger.error(`A phone of employee ${employeeId} was not told of new notices. It is tried again: ${reasonOf(error)}`);
      }
    }
  }

  private async whichAreDue(companyId: string, phones: Phone[], now: Date): Promise<Phone[]> {
    if (!phones.length) return [];
    // The first in the list was looked at the longest ago.
    const lastNews = await newsSince(this.prisma, companyId, phones.map(({ employeeId, session }) => ({ employeeId, userId: session.userId })), later(phones[0].lookedAt, -LATE_LINES));
    return phones.filter(({ employeeId, session, lookedAt, lookAgainAt }) => {
      const news = lastNews({ employeeId, userId: session.userId });
      return lookAgainAt <= now || (news !== null && news > later(lookedAt, -LATE_LINES));
    });
  }

  /** As an address under /hr/me would refuse them: the login is blocked or not theirs any more, their work has ended, or the phone was signed out. */
  private async openLogins(companyId: string, phones: Phone[], now: Date): Promise<(phone: Phone) => boolean> {
    const [memberships, removed] = await Promise.all([
      this.prisma.companyMembership.findMany({
        where: {
          companyId, userId: { in: phones.map(({ session }) => session.userId) }, status: MembershipStatus.ACTIVE, user: { isActive: true, deletedAt: null },
          // Only a staff login ends with the work.
          OR: [{ role: NOT_STAFF }, { workEndedAt: null }, { workEndedAt: { gt: now } }],
        },
        select: { userId: true },
      }),
      this.prisma.staffPhone.findMany({ where: { companyId, employeeId: { in: phones.map(({ employeeId }) => employeeId) }, state: StaffPhoneState.REMOVED }, select: { employeeId: true, deviceId: true } }),
    ]);
    const works = new Set(memberships.map(({ userId }) => userId));
    const isRemoved = new Set(removed.map(({ employeeId, deviceId }) => `${employeeId} ${deviceId}`));
    return ({ employeeId, employee, session }) => employee.userId === session.userId && works.has(session.userId) && !isRemoved.has(`${employeeId} ${session.deviceId}`);
  }

  private async tell(person: { companyId: string; employeeId: string; userId: string; timeZone: string }, phones: Phone[], now: Date): Promise<void> {
    const claimed = await this.claim(phones, now, nextAt(MORNING, now, person.timeZone));
    if (!claimed.length) return;
    const [notices, isHeard, night] = [await this.notices.of(person, now), await this.heardBy(person.employeeId), isNight(now, person.timeZone)];
    for (const phone of claimed) {
      const { pushes, silent, isHeldBack } = pushesFor(notices, phone, { now, isNight: night, isHeard });
      if (isHeldBack) await this.lookAgain([phone], nextAt(NIGHT_ENDS, now, person.timeZone));
      await this.send(phone, pushes, silent, now);
    }
  }

  /** What the person has switched off in the app does not make the phone ring. */
  private async heardBy(employeeId: string): Promise<(kind: NoticeKind) => boolean> {
    const off = await this.prisma.hrSilentTopic.findMany({ where: { employeeId }, select: { topic: true } });
    const silent = new Set(off.map(({ topic }) => topic));
    return (kind) => isHeard(kind, silent);
  }

  /** The phones this run looks at. Another server that looks at the same moment finds the time of the last look changed, and leaves them out. */
  private async claim(phones: Phone[], now: Date, lookAgainAt: Date): Promise<Phone[]> {
    const claimed: Phone[] = [];
    for (const phone of phones) {
      const { count } = await this.prisma.hrPushPhone.updateMany({ where: { sessionId: phone.sessionId, lookedAt: phone.lookedAt }, data: { lookedAt: now, lookAgainAt } });
      if (count) claimed.push(phone);
    }
    return claimed;
  }

  private async lookAgain(phones: Phone[], lookAgainAt: Date): Promise<void> {
    await this.prisma.hrPushPhone.updateMany({ where: { sessionId: { in: phones.map(({ sessionId }) => sessionId) } }, data: { lookAgainAt } });
  }

  /**
   * It is written down before it is sent, so a server that stops in between has told it at most once. What Firebase did not
   * take is given back, and tried again.
   */
  private async send({ sessionId, token, told }: Phone, pushes: ReturnType<typeof pushesFor>['pushes'], silent: string[], now: Date): Promise<void> {
    const ids = [...silent, ...pushes.flatMap(({ of }) => of)];
    if (!ids.length) return;
    const noted = [...told, ...ids].slice(-TOLD_KEPT);
    const { count } = await this.prisma.hrPushPhone.updateMany({ where: { sessionId, token, told: { equals: told } }, data: { told: noted } });
    // Another server told it something meanwhile, or the phone has a new address.
    if (!count) {
      await this.prisma.hrPushPhone.updateMany({ where: { sessionId }, data: { lookAgainAt: now } });
      return;
    }
    const done = [...silent];
    try {
      for (const { title, data, of } of pushes) {
        const { gone, error } = await this.pushSwitch.firebase!.send({ token, title, data, tag: of.length > 1 ? data.type : of[0] });
        if (gone) {
          await this.prisma.hrPushPhone.deleteMany({ where: { sessionId, token } });
          return;
        }
        if (error) this.logger.warn(`Firebase refused a push to the HR app: ${error}`);
        done.push(...of);
      }
    } catch (error) {
      await this.prisma.hrPushPhone.updateMany({ where: { sessionId, told: { equals: noted } }, data: { told: [...told, ...done].slice(-TOLD_KEPT) } });
      throw error;
    }
  }
}
