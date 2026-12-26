import { ConfigService } from '@nestjs/config';
import { TenantUsageGuard } from './tenant-usage.guard';
import { RequestContextStore } from '../context/request-context';
import { ONE_NAME_IN_USAGE_KEY, oneNameInUsage } from '../decorators/one-name-in-usage.decorator';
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
  it('keeps neither the step nor the method of a controller that has one name', async () => {
    const usage = { effectiveRate: jest.fn().mockResolvedValue(null), effectivePolicies: jest.fn().mockResolvedValue({ plan: 'PLUS' }), admitRequest: jest.fn().mockResolvedValue({ warning: false }) };
    const request = { user: actor, method: 'POST' };
    const controller = { name: 'PeopleController' };
    Reflect.defineMetadata(ONE_NAME_IN_USAGE_KEY, true, controller);
    const asked = { getType: () => 'http', getClass: () => controller, getHandler: () => ({ name: 'setFacts' }), switchToHttp: () => ({ getRequest: () => request, getResponse: () => ({ setHeader: jest.fn() }) }) };
    await new TenantUsageGuard(usage as never, new ConfigService(), {} as never).canActivate(asked as never);
    expect(usage.admitRequest).toHaveBeenCalledWith(actor, expect.any(String), 'PeopleController', undefined, undefined);
    // What the answer is recorded with.
    expect(request).toMatchObject({ tenantUsageEndpoint: 'PeopleController', tenantUsageMethod: undefined });
  });
  it('counts a controller under the name of another one when it says so', () => {
    const named = (name?: string | true) => {
      const controller = { name: 'CheckController' };
      if (name) Reflect.defineMetadata(ONE_NAME_IN_USAGE_KEY, name, controller);
      return oneNameInUsage(controller);
    };
    expect([named(), named(true), named('RunsController')]).toEqual([null, 'CheckController', 'RunsController']);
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
