import { ToolRegistry } from '../tool-registry';
import { CrmReadToolsService } from './crm-read-tools.service';

const user = { id: 'u1', companyId: 'c1', shopId: 's1', role: 'SALES', permissions: ['crm_lead:read'] } as never;

describe('the lead tools', () => {
  it('ask whether the CRM is on for the shop of the person, as their pages do', async () => {
    const registry = new ToolRegistry();
    const modules = { isEnabled: jest.fn().mockResolvedValue(false), assertEnabled: jest.fn().mockRejectedValue(new Error('not enabled')) };
    new CrmReadToolsService(registry, modules as never, {} as never, {} as never, {} as never, {} as never, {} as never).onModuleInit();
    expect(await registry.offeredTo(user, {})).toEqual([]);
    expect(modules.isEnabled).toHaveBeenCalledWith('c1', 's1', 'crm');
    await expect(registry.get('find_leads')!.handler({ user }, {})).rejects.toThrow('not enabled');
    expect(modules.assertEnabled).toHaveBeenCalledWith('c1', 's1', 'crm');
  });
});
