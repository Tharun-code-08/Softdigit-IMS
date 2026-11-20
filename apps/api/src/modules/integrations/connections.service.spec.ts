import { TenantContext } from '../../common/tenant/tenant-context';
import { connectionTestLimit, ConnectionsService, redact } from './connections.service';

describe('connection diagnostics', () => {
  it('redacts every secret value used and any query string, and caps the length', () => {
    expect(redact('token sk_live_123 rejected; retry with sk_live_123', ['sk_live_123'])).toBe('token [REDACTED] rejected; retry with [REDACTED]');
    expect(redact('GET https://erp.example.com/v2/ping?sig=abc&x=1 failed', [])).toBe('GET https://erp.example.com/v2/ping?[REDACTED] failed');
    expect(redact('x'.repeat(900), []).length).toBe(500);
    expect(redact('a b c', ['b'])).toBe('a b c'); // values this short are not secrets worth masking
  });

  it('reads the per-minute test limit', () => {
    expect(connectionTestLimit({})).toBe(5);
    expect(connectionTestLimit({ CONNECTION_TEST_LIMIT_PER_MINUTE: '2' })).toBe(2);
    expect(connectionTestLimit({ CONNECTION_TEST_LIMIT_PER_MINUTE: 'x' })).toBe(5);
  });
});

describe('changing what a connection reaches', () => {
  const COMPANY = '00000000-0000-4000-8000-000000000001';
  const stored = {
    id: '00000000-0000-4000-8000-0000000000aa',
    companyId: COMPANY,
    name: 'rzp',
    kind: 'RAZORPAY',
    baseUrl: 'https://api.razorpay.com',
    testPath: null,
    headers: {},
    auth: { type: 'razorpay_api_key', keyId: 'rzp_live_AbCdEf123456', keySecret: '{{secret:RZP_SECRET}}' },
  };
  const setup = () => {
    const prisma = {
      integrationConnection: { findUnique: jest.fn(async () => stored), update: jest.fn(async ({ data }: { data: object }) => ({ ...stored, ...data })) },
      integrationSync: { findMany: jest.fn(async () => [{ name: 'rzp-statement', entity: 'settlement' }]) },
    };
    const service = new ConnectionsService(prisma as never, { logTenant: jest.fn(async () => undefined) } as never, {} as never, {} as never, {} as never);
    const asTenant = <T>(fn: () => Promise<T>) => TenantContext.run({ companyId: COMPANY, inRLSTx: false, systemAccess: false }, fn);
    return { service, prisma, asTenant };
  };
  const user = (permissions: string[]) => ({ id: '00000000-0000-4000-8000-0000000000d1', companyId: COMPANY, permissions }) as never;
  const otherKey = { auth: { type: 'razorpay_api_key', keyId: 'rzp_test_ZzYyXx987654', keySecret: '{{secret:OTHER}}' } };

  it("needs the permissions of the books-writing syncs on it to point it at another account's key", async () => {
    const t = setup();
    await t.asTenant(async () => {
      await expect(t.service.update(user(['api:manage']), 'rzp', otherKey as never)).rejects.toMatchObject({ response: { code: 'SYNC_FORBIDDEN' } });
      expect(t.prisma.integrationConnection.update).not.toHaveBeenCalled();
      await expect(t.service.update(user(['api:manage', 'accounting:bank']), 'rzp', otherKey as never)).resolves.toMatchObject({ name: 'rzp' });
    });
  });
});
