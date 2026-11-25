import { createHmac } from 'crypto';
import { EgressBlockedError, assertAllowedUrl } from '../../../common/net/safe-egress';
import { WEBHOOK_EVENTS, WEBHOOK_EVENT_TYPES } from './webhook-events';
import { generateWebhookSecret, secretHint, signWebhook, tenantWebhookPolicy, webhookBody } from './webhook-signing';
import { WEBHOOK_MAX_ATTEMPTS, WebhooksService, retryDelayMs, timedResolver } from './webhooks.service';
import { lookupEvent } from '../../../common/event-platform/event-ownership';

describe('webhook signing', () => {
  it('signs timestamp.body with HMAC-SHA256 under the secret', () => {
    const secret = generateWebhookSecret();
    expect(secret).toMatch(/^whsec_[A-Za-z0-9_-]{43}$/);
    expect(secretHint(secret)).toBe(secret.slice(0, 12));
    const body = webhookBody({ id: 'e1', data: { a: 1 } });
    expect(signWebhook(secret, 1700000000, body)).toBe(`v1=${createHmac('sha256', secret).update(`1700000000.${body}`).digest('hex')}`);
    expect(signWebhook(secret, 1700000001, body)).not.toBe(signWebhook(secret, 1700000000, body));
    expect(generateWebhookSecret()).not.toBe(secret);
  });
});

describe('tenant webhook egress policy', () => {
  it('allows any public https host on 443, and nothing else', () => {
    const policy = tenantWebhookPolicy({});
    expect(assertAllowedUrl('https://erp.example.com/hooks', policy).hostname).toBe('erp.example.com');
    for (const url of ['http://erp.example.com/x', 'https://10.0.0.1/x', 'https://localhost/x', 'https://svc.internal/x', 'https://erp.example.com:8443/x', 'https://u:p@erp.example.com/x']) {
      expect(() => assertAllowedUrl(url, policy)).toThrow(EgressBlockedError);
    }
  });

  it('narrows to TENANT_WEBHOOK_ALLOWED_HOSTS when set', () => {
    const policy = tenantWebhookPolicy({ TENANT_WEBHOOK_ALLOWED_HOSTS: '*.partner.com, hooks.example.com' });
    expect(assertAllowedUrl('https://a.partner.com/x', policy)).toBeTruthy();
    expect(assertAllowedUrl('https://hooks.example.com/x', policy)).toBeTruthy();
    expect(() => assertAllowedUrl('https://evil.com/x', policy)).toThrow('not on the egress allowlist');
  });
});

describe('webhook catalogue and retries', () => {
  it('offers only registered business events, never sign-in codes', () => {
    for (const e of WEBHOOK_EVENTS) expect(lookupEvent(e.type, 1)?.consumers).toContain('tenant-webhooks');
    expect(WEBHOOK_EVENT_TYPES.has('auth.otp-requested')).toBe(false);
  });

  it('backs off from a minute to a day, over the attempts allowed', () => {
    expect(retryDelayMs(1)).toBe(60_000);
    expect(retryDelayMs(2)).toBe(5 * 60_000);
    expect(retryDelayMs(WEBHOOK_MAX_ATTEMPTS - 1)).toBe(24 * 3_600_000);
    expect(retryDelayMs(99)).toBe(24 * 3_600_000);
  });
});

describe('WebhooksService.enqueue', () => {
  const setup = (endpoints: { id: string }[], enabled = true) => {
    const prisma = { webhookEndpoint: { findMany: jest.fn().mockResolvedValue(endpoints) }, webhookDelivery: { createMany: jest.fn().mockResolvedValue({ count: endpoints.length }) } };
    const modules = { isEnabled: jest.fn().mockResolvedValue(enabled) };
    return { prisma, modules, service: new WebhooksService(prisma as never, {} as never, modules as never) };
  };
  const envelope = { eventId: 'e1', eventType: 'invoice.paid', eventVersion: 1, companyId: 'co', occurredAt: new Date('2026-11-25T10:00:00Z'), payload: { invoiceNumber: 'INV-1' } };

  it('records one delivery per subscribed endpoint, skipping duplicates', async () => {
    const { service, prisma } = setup([{ id: 'w1' }, { id: 'w2' }]);
    expect(await service.enqueue(envelope)).toBe(2);
    expect(prisma.webhookEndpoint.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { companyId: 'co', isActive: true, events: { has: 'invoice.paid' } } }));
    const arg = prisma.webhookDelivery.createMany.mock.calls[0][0];
    expect(arg.skipDuplicates).toBe(true);
    expect(arg.data[0]).toMatchObject({ companyId: 'co', endpointId: 'w1', eventId: 'e1', payload: { id: 'e1', type: 'invoice.paid', version: 1, occurredAt: '2026-11-25T10:00:00.000Z', companyId: 'co', data: { invoiceNumber: 'INV-1' } } });
  });

  it('sends nothing for events off the catalogue, without endpoints, or with API access off', async () => {
    const a = setup([{ id: 'w1' }]);
    expect(await a.service.enqueue({ ...envelope, eventType: 'auth.otp-requested' })).toBe(0);
    expect(a.prisma.webhookEndpoint.findMany).not.toHaveBeenCalled();
    const b = setup([]);
    expect(await b.service.enqueue(envelope)).toBe(0);
    expect(b.modules.isEnabled).not.toHaveBeenCalled();
    const c = setup([{ id: 'w1' }], false);
    expect(await c.service.enqueue(envelope)).toBe(0);
    expect(c.prisma.webhookDelivery.createMany).not.toHaveBeenCalled();
  });
});

describe('timedResolver', () => {
  it('gives up on a slow lookup', async () => {
    const dns = jest.requireActual<typeof import('dns')>('dns');
    const spy = jest.spyOn(dns.promises, 'lookup').mockImplementation((() => new Promise(() => undefined)) as never);
    await expect(timedResolver(30)('slow.example.com')).rejects.toThrow('did not resolve in time');
    spy.mockRestore();
  });
});
