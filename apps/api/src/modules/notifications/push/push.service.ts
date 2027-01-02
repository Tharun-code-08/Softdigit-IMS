import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { OpsSignalsService } from '../../../common/ops-signals/ops-signals.service';
import { ConfigService } from '@nestjs/config';
import { NotificationStatus, type AlertType, type NotificationModule } from '@prisma/client';
import { Job, Queue, type JobsOptions } from 'bullmq';
import Redis from 'ioredis';
import { type ClientCapability, MOBILE_APP_CLIENT } from '../../../common/auth/app-session';
import { mayOpenHrAt } from '../../../common/auth/company-members';
import { crmOpeners } from '../../../common/auth/crm-openers';
import { REDIS_CLIENT } from '../../../common/cache/redis.provider';
import { ModuleAccessService } from '../../../common/config/module-access.service';
import { TenantContext } from '../../../common/tenant/tenant-context';
import { isNight, nextAt, NIGHT_ENDS } from '../../../common/utils/night';
import { companyTimeZone } from '../../../common/utils/tenant-today';
import { PrismaService } from '../../../prisma/prisma.service';
import { ExpoPushClient, isExpoPushToken, type ExpoMessage } from './expo-push.client';
import { asksAboutPay, isCrmNotice, isHrNotice, isLowStockNotice, pushAllowed, pushTextFor, waitsForMorning } from './push-text';

export const PUSH_QUEUE = 'push';
/** `waited`: kept back over the night, so it goes out now whatever the clock says. */
export type PushJob = { notificationIds: string[]; waited?: boolean };
export type PushOutcome = { sent: number; failed: number; removed: number; skipped: number };
/**
 * Messages Expo accepted, to ask later whether Firebase or Apple took them. The empty `notificationIds` is for a
 * worker of an earlier build, which reads every job on this queue as a send: after a rollback it then sends nothing.
 * Without the list, its query would have no id filter at all.
 */
export type ReceiptJob = { notificationIds: []; tickets: Array<{ id: string; token: string }> };
export type ReceiptOutcome = { delivered: number; failed: number; removed: number };
/** Expo advises asking for receipts after a quarter of an hour. */
export const RECEIPT_DELAY_MS = 15 * 60_000;

/** A busy day at the till takes many products to their minimum, and every push of it says the same: a phone rings for it once in this time. */
export const LOW_STOCK_PUSH_EVERY_S = 3600;

/** `PUSH_PROVIDER=expo` switches pushes on; unset (the default) keeps them off. */
export function pushEnabled(config: ConfigService): boolean {
  return String(config.get('PUSH_PROVIDER') ?? '').trim().toLowerCase() === 'expo';
}

export function expoClientFrom(config: ConfigService): ExpoPushClient {
  return new ExpoPushClient({
    url: config.get<string>('EXPO_PUSH_URL')?.trim() || undefined,
    accessToken: config.get<string>('EXPO_ACCESS_TOKEN')?.trim() || undefined,
  });
}

const SEND_OPTIONS: JobsOptions = { attempts: 4, backoff: { type: 'exponential', delay: 5_000 }, removeOnComplete: { age: 86_400 }, removeOnFail: { age: 7 * 86_400 } };

type TokenStore = Pick<PrismaService, 'deviceRegistration' | 'session'>;
/** `showsHr`, `showsCrm`: the app on it has those pages. Each phone says it for itself: one person can have an old build beside a new one. */
type Phone = { token: string; showsHr: boolean; showsCrm: boolean };
const HR: ClientCapability = 'hr';
const CRM: ClientCapability = 'crm';

/**
 * Each person's Expo tokens on phones that still hold a live phone-app sign-in for them: not signed
 * out, not expired. A phone that signed out (or was signed out remotely) gets no more pushes.
 */
export async function livePhones(prisma: TokenStore, userIds: string[], now = new Date()): Promise<Map<string, Phone[]>> {
  const [devices, sessions] = await Promise.all([
    prisma.deviceRegistration.findMany({
      where: { userId: { in: userIds }, isActive: true, pushToken: { not: null } },
      select: { userId: true, deviceId: true, pushToken: true, capabilities: true },
    }),
    prisma.session.findMany({
      where: { userId: { in: userIds }, client: MOBILE_APP_CLIENT, revokedAt: null, deviceId: { not: null }, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
      select: { userId: true, deviceId: true },
    }),
  ]);
  const live = new Set(sessions.map((s) => `${s.userId}|${s.deviceId}`));
  const phonesOf = new Map<string, Phone[]>();
  for (const d of devices) {
    if (!live.has(`${d.userId}|${d.deviceId}`) || !isExpoPushToken(d.pushToken)) continue;
    const phones = phonesOf.get(d.userId) ?? [];
    const token = d.pushToken.trim();
    const [showsHr, showsCrm] = [d.capabilities.includes(HR), d.capabilities.includes(CRM)];
    // One app that is registered twice rings once.
    const known = phones.find((phone) => phone.token === token);
    if (known) Object.assign(known, { showsHr: known.showsHr || showsHr, showsCrm: known.showsCrm || showsCrm });
    else phones.push({ token, showsHr, showsCrm });
    phonesOf.set(d.userId, phones);
  }
  return phonesOf;
}

/**
 * Hands saved notifications to the push queue (mobile roadmap A12). Never throws: a notification
 * is saved and shown in the app whether or not its push could be queued.
 */
@Injectable()
export class PushService {
  private readonly logger = new Logger(PushService.name);

  constructor(
    @InjectQueue(PUSH_QUEUE) private readonly queue: Queue,
    private readonly config: ConfigService,
  ) {}

  async queueFor(notificationIds: string[]): Promise<void> {
    if (!notificationIds.length || !pushEnabled(this.config)) return;
    try {
      await this.queue.add('send', { notificationIds } satisfies PushJob, SEND_OPTIONS);
    } catch (err) {
      this.logger.warn(`Could not queue a push: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}

/** What is asked of a notification before it goes out. */
type Told = { id: string; companyId: string; userId: string; module: NotificationModule; type: AlertType; createdAt: Date };

/**
 * Sends each notification to its person's phones. A phone gets it only while it holds a live phone-app
 * sign-in for that person (signed out, expired or removed phones get nothing), and only when the
 * person's settings allow it. The lock screen shows a fixed phrase (push-text.ts), never the
 * notification's own words. Tokens Expo reports as gone are cleared.
 *
 * Of HR it tells only who may open HR, on phones whose app has the HR pages, and at night only what is urgent. Of the CRM it
 * tells only who may open the CRM, on phones whose app has its pages, and nobody once it is switched off for the company.
 * Of low stock it tells each person once an hour for each company, and at night nothing. The app lists every notice.
 *
 * Expo accepting a message does not mean a phone got it, so a second job on the same queue reads the
 * receipts: a missing or wrong Google key shows only there.
 */
@Processor(PUSH_QUEUE)
export class PushProcessor extends WorkerHost {
  private readonly logger = new Logger(PushProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    @Optional() private readonly signals?: OpsSignalsService,
    /** Absent in hand-built unit tests: no receipts are asked for then. */
    @Optional() @InjectQueue(PUSH_QUEUE) private readonly queue?: Queue,
    /** Absent in hand-built unit tests: nothing of the CRM is pushed then. */
    @Optional() private readonly modules?: ModuleAccessService,
    /** Absent in hand-built unit tests: low stock rings every time then. */
    @Optional() @Inject(REDIS_CLIENT) private readonly redis?: Redis,
  ) {
    super();
  }

  /** Background job with no request: explicit system access (#239). */
  process(job: Job<PushJob | ReceiptJob>): Promise<PushOutcome | ReceiptOutcome> {
    return TenantContext.runWithSystemAccess(async (): Promise<PushOutcome | ReceiptOutcome> => {
      if (job.name !== 'receipts') {
        const { notificationIds, waited = false } = job.data as PushJob;
        // Switched off during the night.
        if (waited && !pushEnabled(this.config)) return { sent: 0, failed: 0, removed: 0, skipped: notificationIds.length };
        return this.send(notificationIds, expoClientFrom(this.config), { waited });
      }
      // Switched off since the send: Expo is not called any more.
      if (!pushEnabled(this.config)) return { delivered: 0, failed: 0, removed: 0 };
      return this.readReceipts((job.data as ReceiptJob).tickets, expoClientFrom(this.config));
    });
  }

  async readReceipts(tickets: ReceiptJob['tickets'], client: Pick<ExpoPushClient, 'getReceipts'>): Promise<ReceiptOutcome> {
    const outcome: ReceiptOutcome = { delivered: 0, failed: 0, removed: 0 };
    if (!tickets.length) return outcome;
    const tokenOf = new Map(tickets.map((t) => [t.id, t.token]));
    const receipts = await client.getReceipts(tickets.map((t) => t.id));
    const gone = new Set<string>();
    const errors = new Set<string>();
    let refused = 0;
    for (const receipt of receipts) {
      if (receipt.ok) {
        outcome.delivered += 1;
        continue;
      }
      outcome.failed += 1;
      const token = tokenOf.get(receipt.id);
      if (receipt.gone) {
        if (token) gone.add(token);
      } else {
        refused += 1;
        errors.add(receipt.error ?? 'Unknown error');
      }
    }
    // The same count as a refusal at sending, so the office's push check sees it.
    this.signals?.note('push_failed', refused);
    outcome.removed = await this.clearTokens(gone);
    if (refused) this.logger.warn(`Push receipts: ${refused} not delivered (${[...errors].join(', ').slice(0, 200)})`);
    return outcome;
  }

  private async clearTokens(gone: Set<string>): Promise<number> {
    if (!gone.size) return 0;
    const cleared = await this.prisma.deviceRegistration.updateMany({ where: { pushToken: { in: [...gone] } }, data: { pushToken: null } });
    return cleared.count;
  }

  /** Never throws: the send job would be run again, and every phone would get the message twice. */
  private async queueReceipts(tickets: ReceiptJob['tickets']): Promise<void> {
    if (!tickets.length || !this.queue) return;
    try {
      await this.queue.add(
        'receipts',
        { notificationIds: [], tickets } satisfies ReceiptJob,
        { delay: RECEIPT_DELAY_MS, attempts: 3, backoff: { type: 'exponential', delay: 60_000 }, removeOnComplete: { age: 86_400 }, removeOnFail: { age: 7 * 86_400 } },
      );
    } catch (err) {
      this.logger.warn(`Could not queue the push receipts: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /**
   * Keeps back until the morning what does not ring at night, and answers the rest. In the morning it is read again, so what
   * was read or deleted meanwhile is not told, nor what was decided (withoutDecided, and hr-waiting.service for Approvals).
   * This comes before anything is sent, and under one name for each notice: when sending fails and the job runs again,
   * nothing is kept twice.
   */
  private async keepForMorning<T extends Told>(notifications: T[], now: Date): Promise<T[]> {
    const calm = notifications.filter(({ type }) => waitsForMorning(type));
    if (!calm.length || !this.queue) return notifications;
    const kept = new Set<string>();
    for (const companyId of new Set(calm.map((n) => n.companyId))) {
      const timeZone = await companyTimeZone(this.prisma, companyId);
      if (!isNight(now, timeZone)) continue;
      const delay = nextAt(NIGHT_ENDS, now, timeZone).getTime() - now.getTime();
      for (const { id } of calm.filter((n) => n.companyId === companyId)) {
        await this.queue.add('send', { notificationIds: [id], waited: true } satisfies PushJob, { ...SEND_OPTIONS, jobId: `morning-${id}`, delay });
        kept.add(id);
      }
    }
    return notifications.filter(({ id }) => !kept.has(id));
  }

  /** In the morning: without the changes of pay that the Owner has decided since. One asked for later has a notice of its own. */
  private async withoutDecided<T extends Told>(notifications: T[]): Promise<T[]> {
    const asks = notifications.filter(asksAboutPay);
    if (!asks.length) return notifications;
    const waiting = await this.prisma.hrPayChange.findMany({
      where: { companyId: { in: [...new Set(asks.map((n) => n.companyId))] }, state: 'WAITING', kind: { in: ['PAY_SET', 'PAY_END'] } },
      select: { companyId: true, askedAt: true },
    });
    return notifications.filter((n) => !asksAboutPay(n) || waiting.some(({ companyId, askedAt }) => companyId === n.companyId && askedAt <= n.createdAt));
  }

  /** Whether the person of a notice may open HR in its company now. It can be hours since the notice was written. */
  private async whoOpensHr(notifications: Told[], now: Date): Promise<(notice: Told) => boolean> {
    const aboutHr = notifications.filter(({ type }) => isHrNotice(type));
    if (!aboutHr.length) return () => false;
    const places = await this.prisma.companyMembership.findMany({
      where: { ...mayOpenHrAt(now), companyId: { in: [...new Set(aboutHr.map((n) => n.companyId))] }, userId: { in: [...new Set(aboutHr.map((n) => n.userId))] } },
      select: { companyId: true, userId: true },
    });
    const open = new Set(places.map(({ companyId, userId }) => `${companyId} ${userId}`));
    return ({ companyId, userId }) => open.has(`${companyId} ${userId}`);
  }

  /** The same for the CRM, which the company may also have switched off since. */
  private async whoOpensCrm(notifications: Told[]): Promise<(notice: Told) => boolean> {
    const aboutCrm = notifications.filter(({ type }) => isCrmNotice(type));
    if (!aboutCrm.length || !this.modules) return () => false;
    const open = await crmOpeners(this.prisma, this.modules, aboutCrm);
    return ({ companyId, userId }) => open.has(`${companyId} ${userId}`);
  }

  /**
   * Asked last, when a push is really going out. The notice that rings is written down: when Expo does not answer, the job runs
   * again, and the same notice may ring then. Without an answer from Redis it rings.
   */
  private async mayRing({ id, companyId, userId, type }: Told): Promise<boolean> {
    if (!this.redis || !isLowStockNotice(type)) return true;
    const key = `push:low-stock:${companyId}:${userId}`;
    try {
      return (await this.redis.set(key, id, 'EX', LOW_STOCK_PUSH_EVERY_S, 'NX')) === 'OK' || (await this.redis.get(key)) === id;
    } catch {
      return true;
    }
  }

  async send(notificationIds: string[], client: Pick<ExpoPushClient, 'send'>, { waited = false, now = new Date() } = {}): Promise<PushOutcome> {
    const outcome: PushOutcome = { sent: 0, failed: 0, removed: 0, skipped: 0 };
    const unread = await this.prisma.notification.findMany({
      where: { id: { in: notificationIds }, isRead: false, status: { not: NotificationStatus.DELETED } },
      select: { id: true, userId: true, companyId: true, module: true, type: true, deepLink: true, referenceType: true, referenceId: true, createdAt: true },
    });
    const notifications = waited ? await this.withoutDecided(unread) : await this.keepForMorning(unread, now);
    if (!notifications.length) return outcome;

    const userIds = [...new Set(notifications.map((n) => n.userId))];
    const [prefs, phonesOf, opensHr, opensCrm] = await Promise.all([
      this.prisma.notificationPreference.findMany({ where: { userId: { in: userIds } } }),
      livePhones(this.prisma, userIds),
      this.whoOpensHr(notifications, now),
      this.whoOpensCrm(notifications),
    ]);
    const prefsOf = new Map(prefs.map((p) => [p.userId, p]));

    const messages: ExpoMessage[] = [];
    for (const n of notifications) {
      const [isHr, isCrm] = [isHrNotice(n.type), isCrmNotice(n.type)];
      const phones = (phonesOf.get(n.userId) ?? []).filter(({ showsHr, showsCrm }) => (showsHr || !isHr) && (showsCrm || !isCrm));
      if (!phones.length || (isHr && !opensHr(n)) || (isCrm && !opensCrm(n)) || !pushAllowed(prefsOf.get(n.userId) ?? null, n) || !(await this.mayRing(n))) {
        outcome.skipped += 1;
        continue;
      }
      const text = pushTextFor(n);
      const data: Record<string, string> = { notificationId: n.id, companyId: n.companyId };
      if (n.deepLink) data.deepLink = n.deepLink;
      // The record it is about, for the app to open when there is no link, or only a link to a list.
      if (n.referenceType && n.referenceId) {
        data.referenceType = n.referenceType;
        data.referenceId = n.referenceId;
      }
      for (const { token: to } of phones) messages.push({ to, title: text.title, body: text.body, data, sound: 'default', priority: 'high' });
    }
    if (!messages.length) return outcome;

    const results = await client.send(messages);
    const gone = new Set<string>();
    const tickets: ReceiptJob['tickets'] = [];
    for (const r of results) {
      if (r.ok) {
        outcome.sent += 1;
        if (r.id) tickets.push({ id: r.id, token: r.token });
      } else {
        outcome.failed += 1;
        if (r.gone) gone.add(r.token);
      }
    }
    // For the push check: refusals other than an uninstalled app (a dead token is normal churn).
    this.signals?.note('push_sent', outcome.sent);
    this.signals?.note('push_failed', outcome.failed - [...results].filter((r) => !r.ok && r.gone).length);
    await this.queueReceipts(tickets);
    outcome.removed = await this.clearTokens(gone);
    if (outcome.failed) this.logger.warn(`Push: ${outcome.sent} sent, ${outcome.failed} refused by Expo, ${outcome.removed} dead tokens cleared`);
    return outcome;
  }
}
