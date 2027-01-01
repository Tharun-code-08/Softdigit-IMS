import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, Optional } from '@nestjs/common';
import { OpsSignalsService } from '../../../common/ops-signals/ops-signals.service';
import { ConfigService } from '@nestjs/config';
import { Job, Queue } from 'bullmq';
import { MOBILE_APP_CLIENT } from '../../../common/auth/app-session';
import { TenantContext } from '../../../common/tenant/tenant-context';
import { PrismaService } from '../../../prisma/prisma.service';
import { ExpoPushClient, isExpoPushToken, type ExpoMessage } from './expo-push.client';
import { pushAllowed, pushTextFor } from './push-text';

export const PUSH_QUEUE = 'push';
export type PushJob = { notificationIds: string[] };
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

type TokenStore = Pick<PrismaService, 'deviceRegistration' | 'session'>;

/**
 * Each person's Expo tokens on phones that still hold a live phone-app sign-in for them: not signed
 * out, not expired. A phone that signed out (or was signed out remotely) gets no more pushes.
 */
export async function liveTokens(prisma: TokenStore, userIds: string[], now = new Date()): Promise<Map<string, Set<string>>> {
  const [devices, sessions] = await Promise.all([
    prisma.deviceRegistration.findMany({
      where: { userId: { in: userIds }, isActive: true, pushToken: { not: null } },
      select: { userId: true, deviceId: true, pushToken: true },
    }),
    prisma.session.findMany({
      where: { userId: { in: userIds }, client: MOBILE_APP_CLIENT, revokedAt: null, deviceId: { not: null }, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
      select: { userId: true, deviceId: true },
    }),
  ]);
  const live = new Set(sessions.map((s) => `${s.userId}|${s.deviceId}`));
  const tokensOf = new Map<string, Set<string>>();
  for (const d of devices) {
    if (!live.has(`${d.userId}|${d.deviceId}`) || !isExpoPushToken(d.pushToken)) continue;
    const set = tokensOf.get(d.userId) ?? new Set<string>();
    set.add(d.pushToken.trim());
    tokensOf.set(d.userId, set);
  }
  return tokensOf;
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
      await this.queue.add(
        'send',
        { notificationIds } satisfies PushJob,
        { attempts: 4, backoff: { type: 'exponential', delay: 5_000 }, removeOnComplete: { age: 86_400 }, removeOnFail: { age: 7 * 86_400 } },
      );
    } catch (err) {
      this.logger.warn(`Could not queue a push: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}

/**
 * Sends each notification to its person's phones. A phone gets it only while it holds a live phone-app
 * sign-in for that person (signed out, expired or removed phones get nothing), and only when the
 * person's settings allow it. The lock screen shows a fixed phrase (push-text.ts), never the
 * notification's own words. Tokens Expo reports as gone are cleared.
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
  ) {
    super();
  }

  /** Background job with no request: explicit system access (#239). */
  process(job: Job<PushJob | ReceiptJob>): Promise<PushOutcome | ReceiptOutcome> {
    return TenantContext.runWithSystemAccess(async (): Promise<PushOutcome | ReceiptOutcome> => {
      if (job.name !== 'receipts') return this.send((job.data as PushJob).notificationIds, expoClientFrom(this.config));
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

  async send(notificationIds: string[], client: Pick<ExpoPushClient, 'send'>): Promise<PushOutcome> {
    const outcome: PushOutcome = { sent: 0, failed: 0, removed: 0, skipped: 0 };
    const notifications = await this.prisma.notification.findMany({
      where: { id: { in: notificationIds }, isRead: false },
      select: { id: true, userId: true, companyId: true, module: true, type: true, deepLink: true, referenceType: true, referenceId: true },
    });
    if (!notifications.length) return outcome;

    const userIds = [...new Set(notifications.map((n) => n.userId))];
    const [prefs, tokensOf] = await Promise.all([
      this.prisma.notificationPreference.findMany({ where: { userId: { in: userIds } } }),
      liveTokens(this.prisma, userIds),
    ]);
    const prefsOf = new Map(prefs.map((p) => [p.userId, p]));

    const messages: ExpoMessage[] = [];
    for (const n of notifications) {
      const tokens = tokensOf.get(n.userId);
      if (!tokens?.size || !pushAllowed(prefsOf.get(n.userId) ?? null, n)) {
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
      for (const to of tokens) messages.push({ to, title: text.title, body: text.body, data, sound: 'default', priority: 'high' });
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
