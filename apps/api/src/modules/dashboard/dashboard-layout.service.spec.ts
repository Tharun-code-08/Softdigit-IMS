import { DashboardLayoutService } from './dashboard-layout.service';
import { DEFAULT_DASHBOARD_LAYOUT } from './dashboard-layout';
import type { RequestUser } from '../../common/types/request-user';

describe('DashboardLayoutService', () => {
  const owner = { id: 'u', companyId: 'c', role: 'OWNER', permissions: ['report:view', 'product:read', 'goods_receipt:read', 'settings:write'], shopId: null } as RequestUser;
  const setup = () => {
    const records = new Map<string, { value: string }>();
    const companySetting = {
      findUnique: jest.fn(async ({ where }: any) => records.get(JSON.stringify(where.companyId_key)) ?? null),
      upsert: jest.fn(async ({ where, create }: any) => { records.set(JSON.stringify(where.companyId_key), create); return create; }),
    };
    const userPreference = {
      findUnique: jest.fn().mockResolvedValue(null),
      upsert: jest.fn().mockResolvedValue({}),
    };
    const tx = { companySetting, userPreference, $executeRaw: jest.fn() };
    const prisma = { companySetting, userPreference, $transaction: async (fn: any) => fn(tx) };
    const config = { resolve: jest.fn().mockResolvedValue({ modules: { dashboard: { enabled: true }, products: { enabled: true }, 'goods-receipts': { enabled: true }, 'goods-issues': { enabled: false }, reports: { enabled: true } } }) };
    return { service: new DashboardLayoutService(prisma as never, config as never), companySetting, userPreference };
  };
  it('defaults to the current dashboard while filtering disabled modules', async () => {
    const { service } = setup();
    const result = await service.resolveForUser(owner);
    expect(result.tenantVersion).toBe(0);
    expect(result.layout.widgets.map((widget) => widget.id)).not.toContain('issues');
    expect(result.layout.widgets).toHaveLength(7);
  });
  it('requires tenant administrators for business configuration', async () => {
    const { service } = setup();
    await expect(service.saveDraft({ ...owner, role: 'EMPLOYEE', permissions: ['report:view'] }, DEFAULT_DASHBOARD_LAYOUT)).rejects.toThrow('settings:write');
  });
  it('publishes versioned config and rolls back', async () => {
    const { service } = setup();
    await service.saveDraft(owner, { widgets: [{ id: 'kpis', position: 0, pinned: true }] });
    const published = await service.publish(owner);
    expect(published.version).toBe(1);
    expect((await service.rollback(owner, 1)).published.widgets[0].id).toBe('kpis');
  });
  it('cannot let personal preferences introduce denied widgets', async () => {
    const { service, userPreference } = setup();
    const result = await service.savePreferences({ ...owner, permissions: ['report:view'] }, { widgets: [{ id: 'top-products', position: 0, pinned: true }, { id: 'kpis', position: 1, pinned: false }] });
    expect(userPreference.upsert).toHaveBeenCalledWith(expect.objectContaining({ create: expect.objectContaining({ prefs: { order: ['kpis'] } }) }));
    expect(result.layout.widgets.map((widget) => widget.id)).not.toContain('top-products');
  });
});
