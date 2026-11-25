import { randomUUID } from 'crypto';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { AuditAction, Prisma, WebhookDeliveryStatus } from '@prisma/client';
import { ModuleAccessService } from '../../../common/config/module-access.service';
import { promises as dns } from 'dns';
import { EgressBlockedError, assertAllowedUrl, resolvePublic, safeRequest, type Resolver, type SafePostDeps } from '../../../common/net/safe-egress';
import { TenantContext } from '../../../common/tenant/tenant-context';
import type { RequestUser } from '../../../common/types/request-user';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { VaultUnavailableError, keyringFromEnv, openSecret, sealSecret } from '../../secret-vault/vault-crypto';
import { WEBHOOK_EVENTS, WEBHOOK_EVENT_TYPES, WEBHOOK_PING } from './webhook-events';
import { generateWebhookSecret, secretHint, signWebhook, tenantWebhookPolicy, webhookBody } from './webhook-signing';

/** Most endpoints a company may have. */
export const WEBHOOK_ENDPOINT_LIMIT = 10;
/** Attempts before a delivery is DEAD, and the wait before each retry. */
export const WEBHOOK_MAX_ATTEMPTS = 8;
const RETRY_DELAYS_MS = [60_000, 5 * 60_000, 30 * 60_000, 2 * 3_600_000, 6 * 3_600_000, 12 * 3_600_000, 24 * 3_600_000];
/** Deliveries in a row that end DEAD before an endpoint is switched off. */
export const WEBHOOK_DISABLE_AFTER = 20;
/** How long a claimed delivery is held by one worker before another may take it. */
const CLAIM_LEASE_MS = 5 * 60_000;
/** Deliveries sent at once by a tick, and the most one endpoint may have in one claim (so a slow one cannot hold up the rest). */
const SEND_CONCURRENCY = 8;
const PER_ENDPOINT_PER_TICK = 2;
/** Longest a DNS lookup of an endpoint may take (getaddrinfo has no timeout of its own). */
const DNS_TIMEOUT_MS = 3_000;
/** Kept for the log: successes for 30 days, failures for 90. */
const KEEP_SUCCEEDED_MS = 30 * 86_400_000;
const KEEP_FAILED_MS = 90 * 86_400_000;

export type WebhookEndpointView = {
  id: string;
  url: string;
  description: string | null;
  events: string[];
  isActive: boolean;
  disabledReason: string | null;
  secretHint: string;
  consecutiveFailures: number;
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
  createdAt: string;
  createdBy: { id: string; name: string };
};

export type WebhookDeliveryView = {
  id: string;
  endpointId: string;
  eventId: string;
  eventType: string;
  status: WebhookDeliveryStatus;
  attempts: number;
  nextAttemptAt: string | null;
  lastStatusCode: number | null;
  lastError: string | null;
  durationMs: number | null;
  deliveredAt: string | null;
  createdAt: string;
};

const ENDPOINT_SELECT = {
  id: true,
  url: true,
  description: true,
  events: true,
  isActive: true,
  disabledReason: true,
  secretHint: true,
  consecutiveFailures: true,
  lastSuccessAt: true,
  lastFailureAt: true,
  createdAt: true,
  createdBy: { select: { id: true, name: true } },
} as const;

type EndpointRow = Prisma.WebhookEndpointGetPayload<{ select: typeof ENDPOINT_SELECT }>;
type DeliveryRow = Prisma.WebhookDeliveryGetPayload<object>;

function endpointView(r: EndpointRow): WebhookEndpointView {
  return {
    id: r.id,
    url: r.url,
    description: r.description,
    events: r.events,
    isActive: r.isActive,
    disabledReason: r.disabledReason,
    secretHint: r.secretHint,
    consecutiveFailures: r.consecutiveFailures,
    lastSuccessAt: r.lastSuccessAt?.toISOString() ?? null,
    lastFailureAt: r.lastFailureAt?.toISOString() ?? null,
    createdAt: r.createdAt.toISOString(),
    createdBy: r.createdBy,
  };
}

export function deliveryView(r: DeliveryRow): WebhookDeliveryView {
  return {
    id: r.id,
    endpointId: r.endpointId,
    eventId: r.eventId,
    eventType: r.eventType,
    status: r.status,
    attempts: r.attempts,
    nextAttemptAt: r.status === 'PENDING' || r.status === 'FAILED' ? r.nextAttemptAt.toISOString() : null,
    lastStatusCode: r.lastStatusCode,
    lastError: r.lastError,
    durationMs: r.durationMs,
    deliveredAt: r.deliveredAt?.toISOString() ?? null,
    createdAt: r.createdAt.toISOString(),
  };
}

/** The vault name a secret is sealed under (binds the ciphertext to its endpoint). */
const secretName = (endpointId: string) => `webhook:${endpointId}`;

/** A DNS lookup that gives up after `ms` (an endpoint's slow name server must not hold a worker). */
export function timedResolver(ms = DNS_TIMEOUT_MS): Resolver {
  return (hostname) => {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new EgressBlockedError(`The webhook host ${hostname} did not resolve in time`)), ms);
    });
    return Promise.race([dns.lookup(hostname, { all: true, verbatim: true }), timeout]).finally(() => clearTimeout(timer));
  };
}

/** The wait before the next try after `attempts` failed ones. */
export function retryDelayMs(attempts: number): number {
  return RETRY_DELAYS_MS[Math.min(Math.max(attempts, 1), RETRY_DELAYS_MS.length) - 1];
}

/**
 * B6.2b: outbound webhooks. A company's endpoints are sent the events they subscribe to, signed with each endpoint's
 * secret, with retries and a delivery log. Deliveries are created from the event platform (TenantWebhookConsumer) and
 * sent by the delivery job; a test send goes at once.
 */
@Injectable()
export class WebhooksService {
  private readonly logger = new Logger(WebhooksService.name);
  /** The egress client's resolver (bounded) and fetch; a test seam. */
  egressDeps: SafePostDeps = { resolve: timedResolver() };

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly modules: ModuleAccessService,
  ) {}

  async list(actor: RequestUser) {
    const companyId = requireCompanyId(actor);
    const rows = await this.prisma.webhookEndpoint.findMany({ where: { companyId }, select: ENDPOINT_SELECT, orderBy: { createdAt: 'asc' } });
    return { endpoints: rows.map(endpointView), events: WEBHOOK_EVENTS, limit: WEBHOOK_ENDPOINT_LIMIT };
  }

  /** Adds an endpoint; returns it with its signing secret, shown this once. */
  async create(actor: RequestUser, input: { url: string; events: string[]; description?: string | null }): Promise<WebhookEndpointView & { secret: string }> {
    const companyId = requireCompanyId(actor);
    this.refuseKeys(actor);
    const url = await this.checkUrl(input.url);
    const events = this.checkEvents(input.events);
    const count = await this.prisma.webhookEndpoint.count({ where: { companyId } });
    if (count >= WEBHOOK_ENDPOINT_LIMIT) throw new BadRequestException(`A company can have at most ${WEBHOOK_ENDPOINT_LIMIT} webhook endpoints`);
    const id = randomUUID();
    const secret = generateWebhookSecret();
    const sealed = this.seal(companyId, id, secret);
    const row = await this.prisma.webhookEndpoint.create({
      data: { id, companyId, url, events, description: input.description?.trim() || null, secretKekId: sealed.kekId, secretWrappedKey: sealed.wrappedKey, secretCiphertext: sealed.ciphertext, secretHint: secretHint(secret), createdById: actor.id },
      select: ENDPOINT_SELECT,
    });
    await this.audit.logRequired({ companyId, userId: actor.id, action: AuditAction.WEBHOOK_CREATED, entityType: 'WebhookEndpoint', entityId: id, newValues: { url, events } });
    return { ...endpointView(row), secret };
  }

  /** Changes an endpoint's address, events, description, or switches it on or off (on again clears the failure run). */
  async update(actor: RequestUser, id: string, input: { url?: string; events?: string[]; description?: string | null; isActive?: boolean }): Promise<WebhookEndpointView> {
    const companyId = requireCompanyId(actor);
    this.refuseKeys(actor);
    const existing = await this.endpoint(companyId, id);
    const data: Prisma.WebhookEndpointUpdateInput = {};
    if (input.url !== undefined) data.url = await this.checkUrl(input.url);
    if (input.events !== undefined) data.events = this.checkEvents(input.events);
    if (input.description !== undefined) data.description = input.description?.trim() || null;
    if (input.isActive !== undefined) {
      data.isActive = input.isActive;
      if (input.isActive) Object.assign(data, { disabledReason: null, consecutiveFailures: 0 });
    }
    const row = await this.prisma.webhookEndpoint.update({ where: { id: existing.id }, data, select: ENDPOINT_SELECT });
    await this.audit.logRequired({ companyId, userId: actor.id, action: AuditAction.WEBHOOK_UPDATED, entityType: 'WebhookEndpoint', entityId: id, oldValues: { url: existing.url, events: existing.events, isActive: existing.isActive }, newValues: { url: row.url, events: row.events, isActive: row.isActive } });
    return endpointView(row);
  }

  /** A new signing secret, shown this once; the old one stops signing at once. */
  async rotateSecret(actor: RequestUser, id: string): Promise<WebhookEndpointView & { secret: string }> {
    const companyId = requireCompanyId(actor);
    this.refuseKeys(actor);
    await this.endpoint(companyId, id);
    const secret = generateWebhookSecret();
    const sealed = this.seal(companyId, id, secret);
    const row = await this.prisma.webhookEndpoint.update({ where: { id }, data: { secretKekId: sealed.kekId, secretWrappedKey: sealed.wrappedKey, secretCiphertext: sealed.ciphertext, secretHint: secretHint(secret) }, select: ENDPOINT_SELECT });
    await this.audit.logRequired({ companyId, userId: actor.id, action: AuditAction.WEBHOOK_SECRET_ROTATED, entityType: 'WebhookEndpoint', entityId: id });
    return { ...endpointView(row), secret };
  }

  /** Removes an endpoint and its delivery log. */
  async remove(actor: RequestUser, id: string): Promise<{ id: string }> {
    const companyId = requireCompanyId(actor);
    this.refuseKeys(actor);
    const existing = await this.endpoint(companyId, id);
    await this.prisma.webhookEndpoint.delete({ where: { id: existing.id } });
    await this.audit.logRequired({ companyId, userId: actor.id, action: AuditAction.WEBHOOK_DELETED, entityType: 'WebhookEndpoint', entityId: id, oldValues: { url: existing.url, events: existing.events } });
    return { id };
  }

  /** Sends a test event to the endpoint now, and returns what happened. */
  async test(actor: RequestUser, id: string): Promise<WebhookDeliveryView> {
    const companyId = requireCompanyId(actor);
    this.refuseKeys(actor);
    const endpoint = await this.endpoint(companyId, id);
    const eventId = `ping-${randomUUID()}`;
    const delivery = await this.prisma.webhookDelivery.create({
      data: { companyId, endpointId: endpoint.id, eventId, eventType: WEBHOOK_PING, payload: { id: eventId, type: WEBHOOK_PING, version: 1, occurredAt: new Date().toISOString(), companyId, data: { endpointId: endpoint.id, message: 'A test event from your webhook settings' } }, nextAttemptAt: new Date(Date.now() + CLAIM_LEASE_MS) },
    });
    return deliveryView(await TenantContext.runWithSystemAccess(() => this.send(delivery.id, { test: true })));
  }

  async deliveries(actor: RequestUser, endpointId: string, status?: WebhookDeliveryStatus): Promise<WebhookDeliveryView[]> {
    const companyId = requireCompanyId(actor);
    await this.endpoint(companyId, endpointId);
    const rows = await this.prisma.webhookDelivery.findMany({ where: { companyId, endpointId, ...(status ? { status } : {}) }, orderBy: { createdAt: 'desc' }, take: 50 });
    return rows.map(deliveryView);
  }

  /** Sends a failed or dead delivery again soon, with its attempts counted afresh. */
  async retry(actor: RequestUser, deliveryId: string): Promise<WebhookDeliveryView> {
    const companyId = requireCompanyId(actor);
    this.refuseKeys(actor);
    const updated = await this.prisma.webhookDelivery.updateMany({
      where: { id: deliveryId, companyId, status: { in: [WebhookDeliveryStatus.FAILED, WebhookDeliveryStatus.DEAD] } },
      data: { status: WebhookDeliveryStatus.PENDING, attempts: 0, nextAttemptAt: new Date(), lastError: null },
    });
    const row = await this.prisma.webhookDelivery.findFirst({ where: { id: deliveryId, companyId } });
    if (!row) throw new NotFoundException('Delivery not found');
    if (!updated.count) throw new ConflictException('Only a failed or dead delivery can be sent again');
    return deliveryView(row);
  }

  /**
   * From the event platform: one delivery per active endpoint of the company subscribed to the event (once per event,
   * whatever the outbox redelivers). Nothing when the company has API access off. Runs with system access (the relay).
   */
  async enqueue(envelope: { eventId: string; eventType: string; eventVersion: number; companyId: string; occurredAt: Date; payload: Record<string, unknown> }): Promise<number> {
    if (!WEBHOOK_EVENT_TYPES.has(envelope.eventType)) return 0;
    const endpoints = await this.prisma.webhookEndpoint.findMany({ where: { companyId: envelope.companyId, isActive: true, events: { has: envelope.eventType } }, select: { id: true } });
    if (!endpoints.length) return 0;
    if (!(await this.modules.isEnabled(envelope.companyId, null, 'api-access'))) return 0;
    const payload = { id: envelope.eventId, type: envelope.eventType, version: envelope.eventVersion, occurredAt: new Date(envelope.occurredAt).toISOString(), companyId: envelope.companyId, data: envelope.payload };
    const created = await this.prisma.webhookDelivery.createMany({
      data: endpoints.map((e) => ({ companyId: envelope.companyId, endpointId: e.id, eventId: envelope.eventId, eventType: envelope.eventType, payload: payload as Prisma.InputJsonValue })),
      skipDuplicates: true,
    });
    return created.count;
  }

  /**
   * The delivery job (system access): claims up to `limit` deliveries due, at most a couple per endpoint (so one slow
   * endpoint cannot crowd out the rest), holding each for a lease (a crashed worker's claim comes back). Sends them
   * several at a time, one endpoint's in order, each bounded by the DNS and request timeouts, then trims the old log.
   */
  async deliverDue(limit = 50): Promise<{ claimed: number; succeeded: number; failed: number }> {
    const claimed = await this.prisma.$queryRaw<{ id: string; endpoint_id: string }[]>(Prisma.sql`
      UPDATE webhook_deliveries SET next_attempt_at = now() + make_interval(secs => ${CLAIM_LEASE_MS / 1000})
      WHERE id IN (
        SELECT id FROM webhook_deliveries
        WHERE id IN (
          SELECT id FROM (
            SELECT id, next_attempt_at, row_number() OVER (PARTITION BY endpoint_id ORDER BY next_attempt_at) AS n
            FROM webhook_deliveries
            WHERE status IN ('PENDING', 'FAILED') AND next_attempt_at <= now()
          ) due
          WHERE n <= ${PER_ENDPOINT_PER_TICK}
          ORDER BY next_attempt_at
          LIMIT ${limit}
        )
        FOR UPDATE SKIP LOCKED
      )
      RETURNING id, endpoint_id`);
    const result = { claimed: claimed.length, succeeded: 0, failed: 0 };
    const byEndpoint = new Map<string, string[]>();
    for (const row of claimed) byEndpoint.set(row.endpoint_id, [...(byEndpoint.get(row.endpoint_id) ?? []), row.id]);
    const queues = [...byEndpoint.values()];
    const worker = async () => {
      for (let queue = queues.shift(); queue; queue = queues.shift()) {
        for (const id of queue) {
          try {
            const sent = await this.send(id);
            if (sent.status === WebhookDeliveryStatus.SUCCEEDED) result.succeeded += 1;
            else result.failed += 1;
          } catch (err) {
            result.failed += 1;
            this.logger.error(`Webhook delivery ${id} could not be processed: ${err instanceof Error ? err.message : String(err)}`);
          }
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(SEND_CONCURRENCY, queues.length) }, worker));
    await this.trim();
    return result;
  }

  /** One attempt at a delivery (system access): sign, send, record the outcome. */
  private async send(id: string, opts: { test?: boolean } = {}): Promise<DeliveryRow> {
    const delivery = await this.prisma.webhookDelivery.findUniqueOrThrow({ where: { id }, include: { endpoint: true } });
    const { endpoint } = delivery;
    if (delivery.status === WebhookDeliveryStatus.SUCCEEDED || delivery.status === WebhookDeliveryStatus.DEAD) return delivery;
    if (!opts.test && !endpoint.isActive) return this.finish(delivery, { dead: true, error: 'The endpoint is switched off' });
    if (!(await this.modules.isEnabled(delivery.companyId, null, 'api-access'))) return this.finish(delivery, { dead: true, error: 'API access is switched off for the company' });

    let secret: string;
    try {
      secret = openSecret(keyringFromEnv(), delivery.companyId, secretName(endpoint.id), { kekId: endpoint.secretKekId, wrappedKey: endpoint.secretWrappedKey, ciphertext: endpoint.secretCiphertext });
    } catch (err) {
      // Our side (the vault), not the endpoint's: retried, but never counted against the endpoint.
      return this.finish(delivery, { ours: true, error: `The signing secret could not be opened (${err instanceof Error ? err.message : String(err)})` });
    }
    const timestamp = Math.floor(Date.now() / 1000);
    const body = webhookBody(delivery.payload);
    const headers = {
      'user-agent': 'Softdigit-Webhooks/1',
      'x-webhook-id': delivery.id,
      'x-webhook-event': delivery.eventType,
      'x-webhook-timestamp': String(timestamp),
      'x-webhook-signature': signWebhook(secret, timestamp, body),
    };
    const started = Date.now();
    try {
      const res = await safeRequest('POST', endpoint.url, delivery.payload, headers, tenantWebhookPolicy(), this.egressDeps);
      const durationMs = Date.now() - started;
      if (res.status >= 200 && res.status < 300) return this.finish(delivery, { ok: true, statusCode: res.status, durationMs });
      return this.finish(delivery, { statusCode: res.status, durationMs, error: `The endpoint answered HTTP ${res.status}` });
    } catch (err) {
      const message = err instanceof EgressBlockedError ? err.message : err instanceof Error ? (err.name === 'TimeoutError' || err.name === 'AbortError' ? 'The endpoint did not answer in time' : `The endpoint could not be reached (${err.message})`) : String(err);
      return this.finish(delivery, { durationMs: Date.now() - started, error: message.slice(0, 500) });
    }
  }

  /** Records an attempt's outcome on the delivery and its endpoint. A test send never retries or counts against the endpoint. */
  private async finish(delivery: DeliveryRow, outcome: { ok?: boolean; dead?: boolean; ours?: boolean; statusCode?: number; durationMs?: number; error?: string }): Promise<DeliveryRow> {
    const now = new Date();
    const attempts = delivery.attempts + 1;
    const test = delivery.eventType === WEBHOOK_PING;
    if (outcome.ok) {
      const row = await this.prisma.webhookDelivery.update({ where: { id: delivery.id }, data: { status: WebhookDeliveryStatus.SUCCEEDED, attempts, lastStatusCode: outcome.statusCode ?? null, lastError: null, durationMs: outcome.durationMs ?? null, deliveredAt: now } });
      if (!test) await this.prisma.webhookEndpoint.update({ where: { id: delivery.endpointId }, data: { lastSuccessAt: now, consecutiveFailures: 0 } });
      return row;
    }
    const dead = outcome.dead || test || attempts >= WEBHOOK_MAX_ATTEMPTS;
    const row = await this.prisma.webhookDelivery.update({
      where: { id: delivery.id },
      data: {
        status: dead ? WebhookDeliveryStatus.DEAD : WebhookDeliveryStatus.FAILED,
        attempts,
        lastStatusCode: outcome.statusCode ?? null,
        lastError: outcome.error ?? null,
        durationMs: outcome.durationMs ?? null,
        nextAttemptAt: dead ? now : new Date(now.getTime() + retryDelayMs(attempts)),
      },
    });
    if (!test && !outcome.dead && !outcome.ours) {
      const endpoint = await this.prisma.webhookEndpoint.update({ where: { id: delivery.endpointId }, data: { lastFailureAt: now, ...(dead ? { consecutiveFailures: { increment: 1 } } : {}) }, select: { consecutiveFailures: true, isActive: true } });
      if (dead && endpoint.isActive && endpoint.consecutiveFailures >= WEBHOOK_DISABLE_AFTER) {
        await this.prisma.webhookEndpoint.update({ where: { id: delivery.endpointId }, data: { isActive: false, disabledReason: `Switched off after ${WEBHOOK_DISABLE_AFTER} deliveries in a row failed every attempt` } });
        this.logger.warn(`Webhook endpoint ${delivery.endpointId} switched off after ${WEBHOOK_DISABLE_AFTER} dead deliveries in a row`);
      }
    }
    return row;
  }

  private async trim() {
    const now = Date.now();
    await this.prisma.webhookDelivery.deleteMany({
      where: {
        OR: [
          { status: WebhookDeliveryStatus.SUCCEEDED, createdAt: { lt: new Date(now - KEEP_SUCCEEDED_MS) } },
          { status: WebhookDeliveryStatus.DEAD, createdAt: { lt: new Date(now - KEEP_FAILED_MS) } },
        ],
      },
    });
  }

  private async endpoint(companyId: string, id: string) {
    const row = await this.prisma.webhookEndpoint.findFirst({ where: { id, companyId }, select: { id: true, url: true, events: true, isActive: true } });
    if (!row) throw new NotFoundException('Webhook endpoint not found');
    return row;
  }

  /** A public HTTPS address (checked against DNS now; every send checks it again). */
  private async checkUrl(raw: string): Promise<string> {
    const policy = tenantWebhookPolicy();
    try {
      const url = assertAllowedUrl(raw.trim(), policy);
      await resolvePublic(url.hostname, this.egressDeps.resolve);
      return url.toString();
    } catch (err) {
      if (err instanceof EgressBlockedError) throw new BadRequestException(err.message);
      throw new BadRequestException('The webhook address could not be checked');
    }
  }

  private checkEvents(raw: string[]): string[] {
    const events = [...new Set(raw.map((e) => e.trim()).filter(Boolean))].sort();
    if (!events.length) throw new BadRequestException('Choose at least one event');
    const unknown = events.filter((e) => !WEBHOOK_EVENT_TYPES.has(e));
    if (unknown.length) throw new BadRequestException(`Unknown events: ${unknown.join(', ')}`);
    return events;
  }

  private seal(companyId: string, endpointId: string, secret: string) {
    try {
      return sealSecret(keyringFromEnv(), companyId, secretName(endpointId), secret);
    } catch (err) {
      if (err instanceof VaultUnavailableError) throw new ServiceUnavailableException('Webhooks need the secret vault, which is not configured');
      throw err;
    }
  }

  private refuseKeys(actor: RequestUser) {
    if (actor.apiKeyId) throw new ForbiddenException('An API key cannot manage webhooks');
  }
}
