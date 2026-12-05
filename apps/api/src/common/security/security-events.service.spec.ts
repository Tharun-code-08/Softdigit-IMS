import { RequestContextStore } from '../context/request-context';
import { SECURITY_EVENT_CAP_PER_MINUTE, SECURITY_EVENT_RETENTION_DAYS, safePath, SecurityEventsService } from './security-events.service';

function service(create = jest.fn().mockResolvedValue({}), deleteMany = jest.fn().mockResolvedValue({ count: 3 })) {
  return { svc: new SecurityEventsService({ platformSecurityEvent: { create, deleteMany } } as any), create, deleteMany };
}

describe('SecurityEventsService', () => {
  it('drops the query string, which can carry tokens, and cuts long paths', () => {
    expect(safePath('/api/v1/platform/x?token=abc#frag')).toBe('/api/v1/platform/x');
    expect(safePath('/a'.repeat(300))!.length).toBe(200);
    expect(safePath(undefined)).toBeNull();
  });

  it('caps events per kind and address per minute, counts the dropped ones, and starts again next minute', () => {
    const { svc } = service();
    const t = 1_000_000;
    for (let i = 0; i < SECURITY_EVENT_CAP_PER_MINUTE; i++) expect(svc.admit('platform_admin_denied', '10.0.0.1', t)).toBe(true);
    expect(svc.admit('platform_admin_denied', '10.0.0.1', t + 1)).toBe(false);
    expect(svc.dropped()).toBe(1);
    expect(svc.admit('platform_admin_denied', '10.0.0.2', t + 1)).toBe(true);
    expect(svc.admit('account_locked', '10.0.0.1', t + 1)).toBe(true);
    expect(svc.admit('platform_admin_denied', '10.0.0.1', t + 60_000)).toBe(true);
  });

  it('stores the request id and address from the request context, never throws, and keeps no extra fields', async () => {
    const create = jest.fn().mockRejectedValue(new Error('db down'));
    const { svc } = service(create);
    await RequestContextStore.run({ requestId: 'req-12345678', ipAddress: '203.0.113.9', userAgent: 'x' } as any, async () => {
      await expect(svc.record({ kind: 'sign_in_unknown_account', path: '/api/v1/auth/login?x=1' })).resolves.toBeUndefined();
    });
    expect(create).toHaveBeenCalledWith({ data: { kind: 'sign_in_unknown_account', userId: null, companyId: null, ipAddress: '203.0.113.9', path: '/api/v1/auth/login', detail: null, requestId: 'req-12345678' } });
  });

  it(`prunes events older than ${SECURITY_EVENT_RETENTION_DAYS} days`, async () => {
    const { svc, deleteMany } = service();
    const now = new Date('2026-12-05T00:00:00.000Z');
    await expect(svc.prune(now)).resolves.toBe(3);
    expect(deleteMany.mock.calls[0][0].where.occurredAt.lt.toISOString()).toBe(new Date(now.getTime() - SECURITY_EVENT_RETENTION_DAYS * 86_400_000).toISOString());
  });
});
