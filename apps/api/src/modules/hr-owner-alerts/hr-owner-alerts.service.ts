import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AlertType, HrOwnerAlertKind, NotificationModule, NotificationPriority, Prisma, RoleName } from '@prisma/client';
import { memberOf } from '../../common/auth/company-members';
import { HrOffice } from '../../common/auth/hr-office.service';
import { hasRealEmail } from '../../common/auth/no-email';
import { renderNoticeEmail } from '../../common/mail/design/notice';
import { MailService } from '../../common/mail/mail.service';
import { resolvePublicWebOrigin } from '../../common/mail/portal-url';
import { TenantContext } from '../../common/tenant/tenant-context';
import { companyTimeZone } from '../../common/utils/tenant-today';
import { PrismaService } from '../../prisma/prisma.service';
import { BANK_SAYS, ASKS_OWNER, GIVES_ADVANCE, PAYMENT_STEPS, staffSteps, TAX_LEFT, type HrChange } from '../employees/hr-history';
import { PushService } from '../notifications/push/push.service';
import { describeInApp, describeInMail, type OwnerAlert } from './owner-alert-text';
import { DAY, isDue, lastEvening, MINUTE } from './owner-alert-times';

type Db = Pick<Prisma.TransactionClient, 'hrOwnerAlert' | 'hrHistory' | 'employee' | 'user'>;
/** `knownTo`: who made the change, and the Owner who said yes to it. Nobody is told of their own. */
type Alert = OwnerAlert & { id: string; marked: boolean; mailTries: number; knownTo: string[] };

const ROWS_AT_ONCE = 5_000;
/** What is emailed at once is not emailed once for every person: what comes in these minutes goes out together. */
const BETWEEN_MAILS = 10 * MINUTE;
/** The next try comes after 10 minutes, then after twice as long each time: about a day in all. */
const MAIL_TRIES = 8;
const KEPT = 30 * DAY;
const SHOWN_IN_APP = 90 * DAY;
/** How long somebody counts as new, and their former names are shown. */
const LATELY = 30 * DAY;

const NOTIFICATION = {
  BANK: { type: AlertType.HR_BANK_CHANGED, priority: NotificationPriority.HIGH },
  PAY: { type: AlertType.HR_PAY_CHANGED, priority: NotificationPriority.NORMAL },
  STAFF: { type: AlertType.HR_STAFF_CHANGED, priority: NotificationPriority.NORMAL },
} satisfies Record<HrOwnerAlertKind, object>;

/**
 * What goes into one email, and whether at once or in the evening. A change of pay that waits for a yes goes apart from pay that
 * has changed: neither email holds up the other.
 */
const MAILS: { kind: HrOwnerAlertKind; atOnce: boolean; asks?: boolean }[] = [
  { kind: 'BANK', atOnce: true }, { kind: 'PAY', atOnce: true, asks: true }, { kind: 'PAY', atOnce: false, asks: false }, { kind: 'STAFF', atOnce: false },
];

const idsOf = (alerts: { id: string }[]) => ({ in: alerts.map(({ id }) => id) });
const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * Tells the Owner of every change to pay and bank details that somebody else made, and to who works here: in the app, and by email. What has to
 * be told is written with the change (hr-history.ts), so nothing is lost when this fails or the server stops: the next
 * run goes on. The notices do not depend on notification settings.
 */
@Injectable()
export class HrOwnerAlertsService {
  private readonly logger = new Logger(HrOwnerAlertsService.name);
  private isMailing = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly office: HrOffice,
    private readonly push: PushService,
    private readonly mailer: MailService,
    private readonly config: ConfigService,
  ) {}

  /**
   * For every company with something open; called with system access, which finds them. The app never waits for a mail
   * server: it comes first, and while an earlier run is still sending emails, this one only tells what is new in the app.
   */
  async run(now = new Date()): Promise<void> {
    await this.prisma.hrOwnerAlert.deleteMany({ where: { createdAt: { lt: new Date(now.getTime() - KEPT) } } });
    await this.forCompanies({ toldAt: null }, (companyId) => this.tell(companyId, now));
    if (this.isMailing || !this.mailer.isConfigured()) return;
    this.isMailing = true;
    try {
      const open = { toldAt: { not: null }, mailedAt: null, mailTries: { lt: MAIL_TRIES }, OR: [{ mailNextAt: null }, { mailNextAt: { lte: now } }] };
      await this.forCompanies(open, (companyId) => this.mail(companyId, now));
    } finally {
      this.isMailing = false;
    }
  }

  /**
   * As each company, so row security keeps it to that company. Not with runJobAsCompany: it counts the work as a job of the
   * company and refuses it when the plan has ended or a limit is used up, and the Owner has to be told then too.
   */
  private async forCompanies(where: Prisma.HrOwnerAlertWhereInput, work: (companyId: string) => Promise<void>): Promise<void> {
    const companies = await this.prisma.hrOwnerAlert.groupBy({ by: ['companyId'], where, orderBy: { companyId: 'asc' } });
    for (const { companyId } of companies) {
      try {
        await TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, () => work(companyId));
      } catch (error) {
        this.logger.error(`The Owner of company ${companyId} was not told of a change to staff, pay or bank details. It is tried again: ${reasonOf(error)}`);
      }
    }
  }

  /** Puts what is due into the app of every Owner but the one who made the change. */
  private async tell(companyId: string, now: Date): Promise<void> {
    const [isOn, tellsOfStaff, timeZone] = await Promise.all([this.office.isOnIn(companyId), this.office.has(companyId, 'hr-messages'), companyTimeZone(this.prisma, companyId)]);
    const evening = lastEvening(now, timeZone);
    const told = await this.prisma.$transaction(async (tx) => {
      // Rows that another server is telling at this moment are left to it.
      const waiting = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM hr_owner_alerts WHERE company_id = ${companyId}::uuid AND told_at IS NULL
        ORDER BY created_at LIMIT ${ROWS_AT_ONCE} FOR UPDATE SKIP LOCKED`;
      const [alerts, owners] = [await this.read(tx, companyId, waiting), await this.ownersOf(tx, companyId)];
      // Not without an HR role, and nobody is told of their own change. With no Owner who can sign in it waits for one.
      const counts = ({ kind, marked, knownTo }: Alert) => (isOn || marked) && (kind !== HrOwnerAlertKind.STAFF || tellsOfStaff) && (!owners.length || owners.some(({ id }) => !knownTo.includes(id)));
      await tx.hrOwnerAlert.deleteMany({ where: { id: idsOf(alerts.filter((alert) => !counts(alert))) } });
      if (!owners.length) return [];
      const due = byActorAndKind(alerts.filter(counts)).filter((group) => isDue(group, now, evening));
      if (!due.length) return [];
      await tx.hrOwnerAlert.updateMany({ where: { id: idsOf(due.flat()) }, data: { toldAt: now } });
      const notifications = due.flatMap((group) => {
        const { title, message, link } = describeInApp(group, timeZone);
        return owners
          .filter(({ id }) => !group[0].knownTo.includes(id))
          .map(({ id: userId }) => ({
            userId, companyId, title, message, ...NOTIFICATION[group[0].kind], module: group[0].asks ? NotificationModule.APPROVAL : NotificationModule.SYSTEM,
            deepLink: link, actionUrl: link, expiresAt: new Date(now.getTime() + SHOWN_IN_APP),
          }));
      });
      return tx.notification.createManyAndReturn({ select: { id: true }, data: notifications });
    });
    await this.push.queueFor(told.map(({ id }) => id));
  }

  /** Emails what was told in the app: bank details and what waits for a yes at once, and the rest once a day. */
  private async mail(companyId: string, now: Date): Promise<void> {
    const timeZone = await companyTimeZone(this.prisma, companyId);
    const evening = lastEvening(now, timeZone);
    for (const { kind, atOnce, asks } of MAILS) {
      const action = asks === undefined ? undefined : { [asks ? 'in' : 'notIn']: [...ASKS_OWNER] };
      const last = await this.prisma.hrOwnerAlert.aggregate({ where: { companyId, kind, history: { action } }, _max: { mailedAt: true } });
      const notSince = atOnce ? new Date(now.getTime() - BETWEEN_MAILS) : evening;
      const isTooSoon = !!last._max.mailedAt && last._max.mailedAt >= notSince;
      // What goes at once all waits for the next email. The rest is tried again tonight when it reached nobody.
      if (atOnce && isTooSoon) continue;
      // Counted as a try before it is sent: if the server stops in between, it is sent again later, and never lost.
      const claimed = await this.prisma.$queryRaw<{ id: string }[]>`
        UPDATE hr_owner_alerts SET mail_tries = mail_tries + 1, mail_next_at = ${now}::timestamptz + make_interval(mins => 10 * (2 ^ mail_tries)::int)
        WHERE id IN (
          SELECT id FROM hr_owner_alerts
          WHERE company_id = ${companyId}::uuid AND kind = ${kind}::"HrOwnerAlertKind" AND told_at IS NOT NULL AND mailed_at IS NULL
            AND mail_tries < ${MAIL_TRIES} AND (mail_next_at IS NULL OR mail_next_at <= ${now})
            ${asks === undefined ? Prisma.empty : Prisma.sql`AND ${asks} = EXISTS (SELECT 1 FROM hr_history h WHERE h.id = history_id AND h.action = ANY(${[...ASKS_OWNER]}))`}
            ${atOnce ? Prisma.empty : Prisma.sql`AND created_at < ${evening}`}
            ${isTooSoon ? Prisma.sql`AND mail_tries > 0` : Prisma.empty}
          ORDER BY created_at LIMIT ${ROWS_AT_ONCE} FOR UPDATE SKIP LOCKED
        )
        RETURNING id`;
      if (claimed.length) await this.send(companyId, claimed, timeZone, now);
    }
  }

  private async send(companyId: string, claimed: { id: string }[], timeZone: string, now: Date): Promise<void> {
    const [alerts, owners, { companyName }] = await Promise.all([
      this.read(this.prisma, companyId, claimed),
      this.ownersOf(this.prisma, companyId),
      this.prisma.company.findUniqueOrThrow({ where: { id: companyId }, select: { companyName: true } }),
    ]);
    const readers = owners.filter(({ email }) => hasRealEmail(email));
    const reached = new Set<string>();
    for (const { id: ownerId, email: to } of readers) {
      const theirs = alerts.filter(({ knownTo }) => !knownTo.includes(ownerId));
      if (!theirs.length) continue;
      const email = renderNoticeEmail(describeInMail(theirs, { companyName, timeZone, origin: resolvePublicWebOrigin(this.config) }));
      try {
        // Sensitive: no copy for anybody else, no text in the mail log, and also to an address that bounced before.
        await this.mailer.sendPlatformMail({ template: 'hr_owner_alert', sensitive: true, to, ...email, companyId });
        theirs.forEach(({ id }) => reached.add(id));
      } catch (error) {
        this.logger.warn(`An email to an Owner of company ${companyId} about staff, pay or bank details was not sent: ${reasonOf(error)}`);
      }
    }
    // Done when one Owner has it: another try would send it to them twice. Also when there is nobody to write to.
    const isDone = ({ id, knownTo }: Alert) => reached.has(id) || readers.every((owner) => knownTo.includes(owner.id));
    await this.prisma.hrOwnerAlert.updateMany({ where: { id: idsOf(alerts.filter(isDone)) }, data: { mailedAt: now } });
    const lost = alerts.filter((alert) => !isDone(alert) && alert.mailTries >= MAIL_TRIES).length;
    if (lost) this.logger.error(`No email reached an Owner of company ${companyId} about ${lost} change(s) to staff, pay or bank details, and it is not tried again. They are in the app.`);
  }

  private ownersOf(db: Db, companyId: string) {
    return db.user.findMany({ where: { isActive: true, deletedAt: null, ...memberOf(companyId, { roles: [RoleName.OWNER] }) }, select: { id: true, email: true } });
  }

  /** The rows with their names, oldest first. */
  private async read(db: Db, companyId: string, wanted: { id: string }[]): Promise<Alert[]> {
    const rows = await db.hrOwnerAlert.findMany({
      where: { companyId, id: idsOf(wanted) },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true, kind: true, marked: true, mailTries: true, createdAt: true, history: { select: { actorId: true, employeeId: true, action: true, changes: true } } },
    });
    if (!rows.length) return [];
    const ids = { in: [...new Set(rows.flatMap(({ history }) => history.employeeId ?? []))] };
    const actorIds = [...new Set(rows.map(({ history }) => history.actorId))];
    const [employees, renames, actors] = await Promise.all([
      db.employee.findMany({ where: { companyId, id: ids }, select: { id: true, name: true, employeeCode: true, createdAt: true } }),
      // Shown with the names and numbers they had in the last weeks, so the Owner recognises them.
      db.hrHistory.findMany({
        where: {
          companyId, employeeId: ids, action: 'EMPLOYEE_CHANGED', createdAt: { gte: new Date(rows[0].createdAt.getTime() - LATELY) },
          OR: ['name', 'employeeCode'].map((field) => ({ changes: { array_contains: [{ field }] } })),
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: { employeeId: true, changes: true },
      }),
      // Also somebody whose login here has ended since. The ids come from this company's own history.
      TenantContext.runWithSystemAccess(() => this.prisma.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, name: true, email: true } })),
    ]);
    const employeeOf = new Map(employees.map((employee) => [employee.id, employee]));
    const actorOf = new Map(actors.map((actor) => [actor.id, actor]));
    const nameOf = (employeeId: string, at: Date): OwnerAlert['employee'] => {
      const employee = employeeOf.get(employeeId);
      if (!employee) return { id: employeeId, name: 'A former employee', code: '', isNew: false, before: [] };
      const { name, employeeCode: code, createdAt } = employee;
      const changes = renames.filter((line) => line.employeeId === employeeId).flatMap((line) => line.changes as HrChange[]);
      const former = (field: string, now: string) => changes.flatMap((change) => (change.field === field && change.from && change.from !== now ? [change.from] : []));
      return { id: employeeId, name, code, isNew: at.getTime() - createdAt.getTime() < LATELY, before: [...new Set([...former('name', name), ...former('employeeCode', code)])] };
    };
    return rows.map(({ id, kind, marked, mailTries, createdAt: at, history: { actorId, employeeId, action, changes } }) => ({
      id, kind, marked, mailTries, at,
      actor: actorOf.get(actorId) ?? { id: actorId, name: 'A former user', email: '' },
      employee: employeeId ? nameOf(employeeId, at) : null,
      component: (changes as HrChange[]).find(({ field }) => field === 'component')?.to ?? null,
      knownTo: BANK_SAYS.has(action) ? [] : [actorId, ...(changes as HrChange[]).flatMap(({ field, to }) => (field === 'confirmedBy' && to ? [to] : []))],
      asks: (ASKS_OWNER as readonly string[]).includes(action), isAdvance: action === GIVES_ADVANCE, taxLeft: action === TAX_LEFT,
      payment: PAYMENT_STEPS.find((step) => step === action),
      steps: kind === HrOwnerAlertKind.STAFF ? staffSteps({ action, changes: changes as HrChange[] }) : [],
    }));
  }
}

function byActorAndKind(alerts: Alert[]): Alert[][] {
  const groups = new Map<string, Alert[]>();
  for (const alert of alerts) {
    // One notice for each person whose tax is left to the Owner, because it leads to their page.
    const key = `${alert.kind} ${alert.knownTo.join(' ')} ${alert.asks} ${alert.isAdvance} ${alert.payment ?? ''} ${alert.taxLeft ? alert.employee?.id : ''}`;
    groups.set(key, [...(groups.get(key) ?? []), alert]);
  }
  return [...groups.values()];
}
