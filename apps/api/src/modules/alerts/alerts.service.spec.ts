import type { RequestUser } from '../../common/types/request-user';
import { AlertsService } from './alerts.service';

type Where = { OR: [{ shop: unknown; shopId?: string }, { shopId: null }] };

function setup() {
  const findMany = jest.fn(async (_query: { where: Where; take: number }) => []);
  return { service: new AlertsService({ alertEvent: { findMany } } as never, {} as never), findMany };
}

const person = (more: Partial<RequestUser>) => ({ id: 'u1', companyId: 'c1', shopId: 'main', tenantShopIds: ['main', 'town', 'far'], permissions: ['report:view'], ...more }) as RequestUser;
const owner = person({ role: 'OWNER' });
const clerk = person({ role: 'WAREHOUSE_STAFF', accessibleShopIds: ['main', 'town'] });

describe('the alerts of one shop', () => {
  it('are asked for by the shop, so that the newest hundred are all its own, and with them what is about the company', async () => {
    const { service, findMany } = setup();
    await service.list(owner, 'town');
    const { where, take } = findMany.mock.calls[0]![0];
    expect(where.OR).toEqual([{ shop: expect.anything(), shopId: 'town' }, { shopId: null }]);
    expect(take).toBe(100);
  });

  it('are those of every shop of the person when none is named, as before', async () => {
    const { service, findMany } = setup();
    await service.list(clerk);
    expect(findMany.mock.calls[0]![0].where.OR).toEqual([{ shop: { id: { in: ['main', 'town'] }, companyId: 'c1' } }, { shopId: null }]);
  });

  it('are refused for a shop that is not theirs, or where their role may not see them', async () => {
    const { service, findMany } = setup();
    await expect(service.list(clerk, 'far')).rejects.toThrow('Shop scope mismatch');
    await expect(service.list(owner, 'of-another-company')).rejects.toThrow('Shop scope mismatch');
    const smaller = person({ role: 'WAREHOUSE_STAFF', accessibleShopIds: ['main', 'town'], shopPermissions: { town: ['product:read'] }, routePermissions: { all: ['report:view'], any: [] } });
    await expect(service.list(smaller, 'town')).rejects.toThrow('Your role in this shop does not allow this');
    expect(findMany).not.toHaveBeenCalled();
  });
});
