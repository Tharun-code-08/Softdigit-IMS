import { RoleName } from '@prisma/client';
import { TenantContext } from '../../common/tenant/tenant-context';
import type { RequestUser } from '../../common/types/request-user';
import { MeConfigController } from './me-config.controller';
import { MeConfigService } from './me-config.service';

const END = '2027-03-12T00:00:00.000Z';
const owner = { id: 'u1', role: RoleName.OWNER, permissions: ['billing:manage'], companyId: 'c1' } as unknown as RequestUser;
const clerk = { id: 'u2', role: RoleName.SALES, permissions: ['sales_order:read'], companyId: 'c1' } as unknown as RequestUser;

function setup(over: { plan?: string; status?: string; blocked?: string | null } = {}) {
  const subscriptions = {
    getSnapshotForUser: jest.fn().mockResolvedValue({
      plan: over.plan ?? 'PLUS',
      status: over.status ?? 'ACTIVE',
      trialEndsAt: END,
      subscriptionEndsAt: '2027-12-31T00:00:00.000Z',
      limits: { maxUsers: 6, maxWarehouses: 3, maxSkus: null, maxIntegrations: 2 },
    }),
    writeBlockReason: jest.fn().mockResolvedValue(over.blocked ?? null),
  };
  const quotes = {
    pricingContext: jest.fn().mockResolvedValue({ version: '2027', planName: 'Growth' }),
    usage: jest.fn().mockResolvedValue({ users: 4, warehouses: 2, skus: 120, integrations: 1 }),
  };
  const service = new MeConfigService({} as never, {} as never, {} as never, {} as never, {} as never, subscriptions as never, quotes as never);
  const summary = (user: RequestUser) => TenantContext.run({ companyId: 'c1', inRLSTx: false, systemAccess: false }, () => service.planSummary(user));
  return { summary, quotes };
}

describe('the plan block of /me/config', () => {
  it('names the plan, its state and its last day, with limits and use for who manages billing', async () => {
    const { summary } = setup();
    expect(await summary(owner)).toEqual({
      name: 'Growth',
      priceVersion: '2027',
      state: 'active',
      reason: null,
      validUntil: '2027-12-31T00:00:00.000Z',
      limits: { users: 6, branches: 3, products: null },
      usage: { users: 4, branches: 2, products: 120 },
    });
  });

  it('gives everybody else the facts without limits or use, and counts nothing', async () => {
    const { summary, quotes } = setup({ plan: 'TRIAL' });
    const plan = await summary(clerk);
    expect(plan).toEqual({ name: 'Growth', priceVersion: '2027', state: 'trial', reason: null, validUntil: END });
    expect(quotes.usage).not.toHaveBeenCalled();
  });

  it.each([
    ['TRIAL', 'ACTIVE', 'TRIAL_ENDED'],
    ['PRO', 'EXPIRED', 'PLAN_ENDED'],
    ['PRO', 'SUSPENDED', 'PLAN_SUSPENDED'],
  ])('says why a %s plan (%s) is read-only, with a code and no sentence', async (plan, status, reason) => {
    const { summary } = setup({ plan, status, blocked: 'Your data is read-only until you upgrade.' });
    const block = await summary(clerk);
    expect(block).toMatchObject({ state: 'read_only', reason });
    expect(JSON.stringify(block)).not.toMatch(/upgrade|renew/i);
  });

  it('does not call a workspace read-only when nothing is refused', async () => {
    process.env.SUBSCRIPTION_READ_ONLY_ENFORCED = 'false';
    try {
      expect(await setup({ plan: 'PRO', blocked: 'ended' }).summary(clerk)).toMatchObject({ state: 'active', reason: null });
    } finally {
      delete process.env.SUBSCRIPTION_READ_ONLY_ENFORCED;
    }
  });
});

describe('who gets the plan block', () => {
  async function ask(headers: Record<string, string>) {
    const meConfig = { build: jest.fn().mockResolvedValue({ body: {}, etag: '"x"' }), planSummary: jest.fn().mockResolvedValue({ name: 'Growth' }) };
    const releases = { phoneRules: jest.fn().mockResolvedValue({ switches: [] }) };
    const controller = new MeConfigController(meConfig as never, releases as never);
    await controller.config(owner, undefined, headers, { setHeader: jest.fn(), status: jest.fn() } as never);
    return meConfig;
  }

  const phone: Record<string, string> = { 'x-client': 'mobile-app', 'x-device-id': 'phone-12345678' };

  it('is a phone app build that names its version', async () => {
    const meConfig = await ask({ ...phone, 'x-app-version': '1.0.0' });
    expect(meConfig.build).toHaveBeenCalledWith(owner, [], { name: 'Growth' });
  });

  it('is not the website, the HR app or a build without a version', async () => {
    const others: Record<string, string>[] = [{}, phone, { ...phone, 'x-client': 'hr-app', 'x-app-version': '1.0.0' }, { ...phone, 'x-app-version': '1.0.0', origin: 'https://app.example.com' }];
    for (const headers of others) {
      const meConfig = await ask(headers);
      expect(meConfig.planSummary).not.toHaveBeenCalled();
      expect(meConfig.build).toHaveBeenCalledWith(owner);
    }
  });
});
