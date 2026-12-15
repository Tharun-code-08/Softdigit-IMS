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
 */
@Processor(PUSH_QUEUE)
export class PushProcessor extends WorkerHost {
  private readonly logger = new Logger(PushProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    @Optional() private readonly signals?: OpsSignalsService,
  ) {
    super();
  }

  /** Background job with no request: explicit system access (#239). */
  process(job: Job<PushJob>): Promise<PushOutcome> {
    return TenantContext.runWithSystemAccess(() => this.send(job.data.notificationIds, expoClientFrom(this.config)));
  }

  async send(notificationIds: string[], client: Pick<ExpoPushClient, 'send'>): Promise<PushOutcome> {
    const outcome: PushOutcome = { sent: 0, failed: 0, removed: 0, skipped: 0 };
    const notifications = await this.prisma.notification.findMany({
      where: { id: { in: notificationIds }, isRead: false },
      select: { id: true, userId: true, companyId: true, module: true, type: true, deepLink: true },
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
      for (const to of tokens) messages.push({ to, title: text.title, body: text.body, data, sound: 'default', priority: 'high' });
    }
    if (!messages.length) return outcome;

    const results = await client.send(messages);
    const gone = new Set<string>();
    for (const r of results) {
      if (r.ok) outcome.sent += 1;
      else {
        outcome.failed += 1;
        if (r.gone) gone.add(r.token);
      }
    }
    // For the push check: refusals other than an uninstalled app (a dead token is normal churn).
    this.signals?.note('push_sent', outcome.sent);
    this.signals?.note('push_failed', outcome.failed - [...results].filter((r) => !r.ok && r.gone).length);
    if (gone.size) {
      const cleared = await this.prisma.deviceRegistration.updateMany({ where: { pushToken: { in: [...gone] } }, data: { pushToken: null } });
      outcome.removed = cleared.count;
    }
    if (outcome.failed) this.logger.warn(`Push: ${outcome.sent} sent, ${outcome.failed} refused by Expo, ${outcome.removed} dead tokens cleared`);
    return outcome;
  }
}
