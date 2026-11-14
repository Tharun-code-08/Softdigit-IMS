import { ConfigService } from '@nestjs/config';
import { TenantUsageGuard } from './tenant-usage.guard';
import { RequestContextStore } from '../context/request-context';
const actor = { id: '22222222-2222-4222-8222-222222222222', companyId: '11111111-1111-4111-8111-111111111111' };
function context(name = 'OrdersController') {
  return { getType: () => 'http', getClass: () => ({ name }), getHandler: () => ({ name: 'create' }), switchToHttp: () => ({ getRequest: () => ({ user: actor, method: 'POST' }), getResponse: () => ({ setHeader: jest.fn() }) }) } as never;
}
describe('tenant request accounting guard', () => {
  it('does not use a repeated client correlation ID as its charge deduplication key', async () => {
    const usage = { effectiveRate: jest.fn().mockResolvedValue(null), effectivePolicies: jest.fn().mockResolvedValue({ plan: 'PLUS' }), admitRequest: jest.fn().mockResolvedValue({ warning: false }) };
    const guard = new TenantUsageGuard(usage as never, new ConfigService(), {} as never);
    const requestId = '33333333-3333-4333-8333-333333333333';
    await RequestContextStore.run({ requestId }, async () => { await guard.canActivate(context()); await guard.canActivate(context()); });
    expect(usage.admitRequest.mock.calls[0][1]).not.toBe(usage.admitRequest.mock.calls[1][1]);
    expect(usage.admitRequest.mock.calls[0]).toEqual([actor, expect.any(String), 'OrdersController.create', 'POST', requestId]);
  });
  it('refuses execution if atomic durable admission fails', async () => {
    const usage = { effectiveRate: jest.fn().mockResolvedValue(null), effectivePolicies: jest.fn().mockResolvedValue({ plan: 'PLUS' }), admitRequest: jest.fn().mockRejectedValue(new Error('database unavailable')) };
    const guard = new TenantUsageGuard(usage as never, new ConfigService(), {} as never);
    await expect(guard.canActivate(context())).rejects.toMatchObject({ status: 503 });
    expect(usage.admitRequest).toHaveBeenCalledTimes(1);
  });
  it('keeps usage and upgrade controls reachable after quota exhaustion', async () => {
    const usage = { reserve: jest.fn().mockRejectedValue(new Error('quota exhausted')) };
    const guard = new TenantUsageGuard(usage as never, new ConfigService(), {} as never);
    expect(await guard.canActivate(context('TenantUsageController'))).toBe(true);
    expect(await guard.canActivate(context('BillingController'))).toBe(true);
    expect(usage.reserve).not.toHaveBeenCalled();
  });
});
