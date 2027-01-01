import { createHmac, randomBytes, randomUUID } from 'crypto';
import { getQueueToken } from '@nestjs/bullmq';
import type { INestApplication } from '@nestjs/common';
import type { Queue } from 'bullmq';
import type { Response } from 'supertest';
import { ConfigDraftService } from '../src/common/config/config-draft.service';
import { ConfigPublishService } from '../src/common/config/config-publish.service';
import { EventRelayService } from '../src/common/event-platform/event-relay.service';
import { OutboxService } from '../src/common/event-platform/outbox.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { WEBHOOK_DELIVERY_QUEUE } from '../src/modules/api-access/webhooks/webhook-delivery.jobs';
import { WebhooksService } from '../src/modules/api-access/webhooks/webhooks.service';
import { keyringFromEnv } from '../src/modules/secret-vault/vault-crypto';
import { rewrapStaleSecrets, secretsByKey } from '../src/modules/secret-vault/vault-rotation';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

type Endpoint = { id: string; url: string; events: string[]; isActive: boolean; secretHint: string; consecutiveFailures: number; disabledReason: string | null };
type WithSecret = Endpoint & { secret: string };
type Delivery = { id: string; eventType: string; status: string; attempts: number; lastStatusCode: number | null; lastError: string | null };
type Sent = { url: string; headers: Record<string, string>; body: string };

/**
 * B6.2b: webhooks. A platform event becomes one delivery per subscribed endpoint, sent as a signed HTTPS POST (the
 * network is stubbed: a public DNS answer and a fake receiver), retried on failure, logged, and never sent to a
 * private address, to another company's endpoint, or with API access off.
 */
describe('Webhooks (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  jest.setTimeout(300_000);
  const saved = { keys: process.env.SECRET_VAULT_KEYS, active: process.env.SECRET_VAULT_ACTIVE_KEY };
  const sent: Sent[] = [];
  let answer = 200;

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.SECRET_VAULT_KEYS = `e2e1:${randomBytes(32).toString('base64')}`;
    process.env.SECRET_VAULT_ACTIVE_KEY = 'e2e1';
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    // The server's own round would send a delivery at the moment this counts what was sent and how often it was tried.
    await app.get<Queue>(getQueueToken(WEBHOOK_DELIVERY_QUEUE), { strict: false }).pause();
    // The network: every host resolves to a public address except private.example.test; the receiver records requests.
    app.get(WebhooksService).egressDeps = {
      resolve: async (host: string) => [{ address: host.startsWith('private.') ? '10.0.0.5' : '93.184.216.34', family: 4 }],
      fetch: (async (url: URL, init: { headers: Record<string, string>; body: string }) => {
        sent.push({ url: String(url), headers: init.headers, body: init.body });
        return { status: answer, headers: new Headers(), body: null };
      }) as never,
    };
  });

  afterAll(async () => {
    if (app) {
      await app.get<Queue>(getQueueToken(WEBHOOK_DELIVERY_QUEUE), { strict: false }).resume();
      await app.close();
    }
    process.env.SECRET_VAULT_KEYS = saved.keys;
    process.env.SECRET_VAULT_ACTIVE_KEY = saved.active;
  });

  const ok = <T>(res: Response): T => {
    if (res.status >= 300) throw new Error(`${res.request.method} ${res.request.url} → ${res.status}: ${JSON.stringify(res.body)}`);
    return unwrap<T>(res.body);
  };
  const asSystem = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);
  const versions = new Map<string, number>();
  async function setModule(ctx: WorkflowContext, enabled: boolean) {
    const drafts = app.get(ConfigDraftService);
    const existing = await asSystem(() => prisma.tenantModuleConfig.findFirst({ where: { companyId: ctx.companyId, moduleKey: 'api-access', shopId: null } }));
    if (existing) await drafts.update({ companyId: ctx.companyId, id: existing.id, expectedRevision: existing.revision, enabled, actorId: ctx.user.id });
    else await drafts.create({ companyId: ctx.companyId, moduleKey: 'api-access', enabled, actorId: ctx.user.id });
    const published = await app.get(ConfigPublishService).publish({ companyId: ctx.companyId, expectedBaseVersion: versions.get(ctx.companyId) ?? 0, actorId: ctx.user.id });
    versions.set(ctx.companyId, published.version.version);
  }
  /**
   * Runs the relay until `done` is true. One tick claims the oldest 50 pending events of every company (not only this
   * test's) and skips rows another relay is publishing, so after a busy test run a fixed handful of ticks is not enough.
   */
  async function relayUntil(done: () => Promise<boolean>) {
    for (let i = 0; i < 200; i += 1) {
      await asSystem(() => app.get(EventRelayService).tick());
      if (await done()) return;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
  /** A stock alert for the company through the outbox and the relay, as a goods issue would emit it. */
  async function emitStockAlert(ctx: WorkflowContext, eventId = randomUUID()) {
    await asSystem(() =>
      prisma.$transaction((tx) =>
        app.get(OutboxService).emit(tx, { eventId, eventType: 'stock.fell-below-minimum', eventVersion: 1, aggregateType: 'Product', aggregateId: ctx.productId, companyId: ctx.companyId, payload: { productId: ctx.productId, productName: 'Webhook widget', shopId: ctx.shopId, critical: true, currentStock: 1 } }),
      ),
    );
    await relayUntil(async () => (await asSystem(() => prisma.outboxEvent.findFirst({ where: { eventId }, select: { status: true } })))?.status === 'ACKNOWLEDGED');
    return eventId;
  }
  const deliver = () => asSystem(() => app.get(WebhooksService).deliverDue());
  /**
   * Relays and sends until the receiver has a request for this address. The server's own jobs do both beside the test, so
   * it does not matter who sent it. Without one it says what became of the deliveries.
   */
  async function sentTo(url: string): Promise<Sent> {
    for (let i = 0; i < 200; i += 1) {
      await asSystem(() => app.get(EventRelayService).tick());
      await deliver();
      const found = sent.find((s) => s.url === url);
      if (found) return found;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const left = await asSystem(() => prisma.webhookDelivery.findMany({ where: { endpoint: { url } }, select: { status: true, attempts: true, lastError: true, nextAttemptAt: true } }));
    throw new Error(`Nothing was sent to ${url}. Its deliveries: ${JSON.stringify(left)}`);
  }
  const deliveries = (ctx: WorkflowContext, endpointId: string) => asSystem(() => prisma.webhookDelivery.findMany({ where: { companyId: ctx.companyId, endpointId }, orderBy: { createdAt: 'asc' } }));

  it('sends subscribed events signed, retries failures, and refuses unsafe or foreign endpoints', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    expect((await api.get('/api/v1/api-access/webhooks')).status).toBe(403);
    await setModule(ctx, true);

    const list = ok<{ endpoints: Endpoint[]; events: { type: string }[] }>(await api.get('/api/v1/api-access/webhooks'));
    expect(list.events.map((e) => e.type)).toEqual(expect.arrayContaining(['stock.fell-below-minimum', 'invoice.paid']));
    expect(list.events.map((e) => e.type)).not.toContain('auth.otp-requested');

    // Unsafe addresses and unknown events are refused.
    for (const url of ['http://hooks.example.test/x', 'https://10.0.0.1/x', 'https://localhost/x', 'https://hooks.example.test:8443/x', 'https://user:pw@hooks.example.test/x', 'https://private.example.test/x']) {
      expect((await api.post('/api/v1/api-access/webhooks').send({ url, events: ['invoice.paid'] })).status).toBe(400);
    }
    expect((await api.post('/api/v1/api-access/webhooks').send({ url: 'https://hooks.example.test/x', events: ['auth.otp-requested'] })).status).toBe(400);

    const created = ok<WithSecret>(await api.post('/api/v1/api-access/webhooks').send({ url: 'https://hooks.example.test/stock', events: ['stock.fell-below-minimum'], description: 'ERP' }));
    expect(created.secret).toMatch(/^whsec_/);
    expect(created.secret.startsWith(created.secretHint)).toBe(true);
    const stored = await asSystem(() => prisma.webhookEndpoint.findUniqueOrThrow({ where: { id: created.id } }));
    expect(JSON.stringify(stored)).not.toContain(created.secret);
    expect(JSON.stringify(ok<{ endpoints: Endpoint[] }>(await api.get('/api/v1/api-access/webhooks')))).not.toContain(created.secret);
    const other = ok<WithSecret>(await api.post('/api/v1/api-access/webhooks').send({ url: 'https://hooks.example.test/paid', events: ['invoice.paid'] }));

    // An event becomes one delivery for the subscribed endpoint only, once however often the outbox redelivers it.
    const eventId = await emitStockAlert(ctx);
    await asSystem(() => app.get(WebhooksService).enqueue({ eventId, eventType: 'stock.fell-below-minimum', eventVersion: 1, companyId: ctx.companyId, occurredAt: new Date(), payload: {} }));
    expect(await deliveries(ctx, created.id)).toHaveLength(1);
    expect(await deliveries(ctx, other.id)).toHaveLength(0);

    // Sent signed: HMAC-SHA256 of "timestamp.body" with the endpoint's secret.
    sent.length = 0;
    answer = 200;
    expect(await deliver()).toMatchObject({ succeeded: 1 });
    expect(sent).toHaveLength(1);
    const req = sent[0];
    expect(req.url).toBe('https://hooks.example.test/stock');
    const expected = `v1=${createHmac('sha256', created.secret).update(`${req.headers['x-webhook-timestamp']}.${req.body}`).digest('hex')}`;
    expect(req.headers['x-webhook-signature']).toBe(expected);
    expect(req.headers['x-webhook-event']).toBe('stock.fell-below-minimum');
    expect(JSON.parse(req.body)).toMatchObject({ id: eventId, type: 'stock.fell-below-minimum', companyId: ctx.companyId, data: { productName: 'Webhook widget', critical: true } });
    const [done] = await deliveries(ctx, created.id);
    expect(done).toMatchObject({ status: 'SUCCEEDED', attempts: 1, lastStatusCode: 200 });
    expect(await deliver()).toMatchObject({ claimed: 0 });

    // A failure is retried later, with the attempts counted, and shows in the log.
    answer = 500;
    const failing = await emitStockAlert(ctx);
    expect(await deliver()).toMatchObject({ failed: 1 });
    const log = ok<Delivery[]>(await api.get(`/api/v1/api-access/webhooks/${created.id}/deliveries`));
    const retrying = log.find((d) => d.status === 'FAILED')!;
    expect(retrying).toMatchObject({ attempts: 1, lastStatusCode: 500, lastError: 'The endpoint answered HTTP 500' });
    expect(await deliver()).toMatchObject({ claimed: 0 });
    // Due again (as if the wait passed): it fails until the last attempt, then is DEAD.
    for (let i = 0; i < 7; i += 1) {
      await asSystem(() => prisma.webhookDelivery.updateMany({ where: { id: retrying.id }, data: { nextAttemptAt: new Date(Date.now() - 1000) } }));
      await deliver();
    }
    const dead = await asSystem(() => prisma.webhookDelivery.findUniqueOrThrow({ where: { id: retrying.id } }));
    expect(dead).toMatchObject({ status: 'DEAD', attempts: 8, eventId: failing });
    expect((await asSystem(() => prisma.webhookEndpoint.findUniqueOrThrow({ where: { id: created.id } }))).consecutiveFailures).toBe(1);
    // Sent again by hand: it goes through.
    answer = 204;
    expect(ok<Delivery>(await api.post(`/api/v1/api-access/webhooks/deliveries/${retrying.id}/retry`).send({}))).toMatchObject({ status: 'PENDING', attempts: 0 });
    expect(await deliver()).toMatchObject({ succeeded: 1 });
    expect((await api.post(`/api/v1/api-access/webhooks/deliveries/${retrying.id}/retry`).send({})).status).toBe(409);

    // Test send: delivered at once, signed with a rotated secret; the old one no longer signs.
    const rotated = ok<WithSecret>(await api.post(`/api/v1/api-access/webhooks/${created.id}/rotate-secret`).send({}));
    expect(rotated.secret).not.toBe(created.secret);
    sent.length = 0;
    answer = 200;
    expect(ok<Delivery>(await api.post(`/api/v1/api-access/webhooks/${created.id}/test`).send({}))).toMatchObject({ eventType: 'webhook.ping', status: 'SUCCEEDED' });
    const ping = sent[0];
    expect(ping.headers['x-webhook-signature']).toBe(`v1=${createHmac('sha256', rotated.secret).update(`${ping.headers['x-webhook-timestamp']}.${ping.body}`).digest('hex')}`);

    // Vault master key rotation re-wraps webhook secrets too: after the old key is removed, sends still sign with the same secret.
    const oldKeys = process.env.SECRET_VAULT_KEYS!;
    process.env.SECRET_VAULT_KEYS = `${oldKeys},e2e2:${randomBytes(32).toString('base64')}`;
    process.env.SECRET_VAULT_ACTIVE_KEY = 'e2e2';
    expect((await asSystem(() => secretsByKey(prisma)))['e2e1']).toBeGreaterThan(0);
    const rewrap = await asSystem(() => rewrapStaleSecrets(prisma, keyringFromEnv(), ctx.companyId));
    expect(rewrap.failed).toEqual([]);
    expect(rewrap.rewrapped).toBeGreaterThanOrEqual(1);
    expect((await asSystem(() => prisma.webhookEndpoint.findUniqueOrThrow({ where: { id: created.id } }))).secretKekId).toBe('e2e2');
    process.env.SECRET_VAULT_KEYS = process.env.SECRET_VAULT_KEYS.split(',').filter((k) => k.startsWith('e2e2:')).join(',');
    sent.length = 0;
    expect(ok<Delivery>(await api.post(`/api/v1/api-access/webhooks/${created.id}/test`).send({}))).toMatchObject({ status: 'SUCCEEDED' });
    expect(sent[0].headers['x-webhook-signature']).toBe(`v1=${createHmac('sha256', rotated.secret).update(`${sent[0].headers['x-webhook-timestamp']}.${sent[0].body}`).digest('hex')}`);

    // Switched off: no deliveries; module off: none either.
    ok(await api.patch(`/api/v1/api-access/webhooks/${created.id}`).send({ isActive: false }));
    await emitStockAlert(ctx);
    expect((await deliveries(ctx, created.id)).filter((d) => d.status === 'PENDING')).toHaveLength(0);
    ok(await api.patch(`/api/v1/api-access/webhooks/${created.id}`).send({ isActive: true }));
    await setModule(ctx, false);
    await emitStockAlert(ctx);
    expect((await deliveries(ctx, created.id)).filter((d) => d.status === 'PENDING')).toHaveLength(0);
    await setModule(ctx, true);

    // Another company sees and changes none of it.
    const rival = await seedWorkflowMasterData(app);
    await setModule(rival, true);
    const rivalApi = authed(app, rival.token);
    expect(ok<{ endpoints: Endpoint[] }>(await rivalApi.get('/api/v1/api-access/webhooks')).endpoints).toEqual([]);
    expect((await rivalApi.patch(`/api/v1/api-access/webhooks/${created.id}`).send({ isActive: false })).status).toBe(404);
    expect((await rivalApi.get(`/api/v1/api-access/webhooks/${created.id}/deliveries`)).status).toBe(404);
    expect((await rivalApi.post(`/api/v1/api-access/webhooks/deliveries/${retrying.id}/retry`).send({})).status).toBe(404);
    await emitStockAlert(rival);
    expect(await asSystem(() => prisma.webhookDelivery.count({ where: { companyId: rival.companyId } }))).toBe(0);

    // An issued invoice reaches an endpoint subscribed to invoice.created, with its number and total.
    ok(await api.post('/api/v1/api-access/webhooks').send({ url: 'https://hooks.example.test/invoices', events: ['invoice.created'] }));
    sent.length = 0;
    answer = 200;
    const issued = ok<{ id: string; invoiceNumber: string }>(
      await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, items: [{ description: 'Webhook widget', quantity: 2, unitPrice: 50, gstRate: 0 }] }),
    );
    const invoiceSend = await sentTo('https://hooks.example.test/invoices');
    expect(JSON.parse(invoiceSend.body)).toMatchObject({ type: 'invoice.created', data: { invoiceId: issued.id, invoiceNumber: issued.invoiceNumber, kind: 'INVOICE', source: 'INVOICE', customerId: ctx.customerId, totalValue: 100 } });

    // Removed: gone with its log; audited throughout.
    ok(await api.delete(`/api/v1/api-access/webhooks/${other.id}`));
    expect(await asSystem(() => prisma.webhookEndpoint.count({ where: { id: other.id } }))).toBe(0);
    const actions = (await asSystem(() => prisma.auditLog.findMany({ where: { companyId: ctx.companyId, entityType: 'WebhookEndpoint' }, select: { action: true } }))).map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(['WEBHOOK_CREATED', 'WEBHOOK_UPDATED', 'WEBHOOK_SECRET_ROTATED', 'WEBHOOK_DELETED']));
  });
});
