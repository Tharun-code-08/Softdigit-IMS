import type { RequestUser } from '@/common/types/request-user';
import { ToolRegistry, type AgentTool } from './tool-registry';

const user = (permissions: string[]): RequestUser => ({
  id: 'u1',
  email: 'u@example.com',
  role: 'STAFF' as RequestUser['role'],
  shopId: 's1',
  companyId: 'c1',
  tenantShopIds: ['s1'],
  permissions,
});

const tool = (overrides: Partial<AgentTool>): AgentTool => ({
  name: 'demo',
  description: 'demo tool',
  inputSchema: { type: 'object', properties: {} },
  featureFlag: 'stock',
  handler: async () => 'ok',
  ...overrides,
});

describe('ToolRegistry', () => {
  it('rejects duplicate registrations', () => {
    const registry = new ToolRegistry();
    registry.register(tool({ name: 'a' }));
    expect(() => registry.register(tool({ name: 'a' }))).toThrow(/already registered/);
  });

  it('rejects duplicate canonical ids', () => {
    const registry = new ToolRegistry();
    registry.register(tool({ name: 'a', id: 'shared.action' }));
    expect(() => registry.register(tool({ name: 'b', id: 'shared.action' }))).toThrow(/already registered/);
  });

  it('rejects a wire name that collides with an existing canonical id', () => {
    const registry = new ToolRegistry();
    registry.register(tool({ name: 'a', id: 'shared.action' }));
    expect(() => registry.register(tool({ name: 'shared.action', id: 'other.action' }))).toThrow(/already registered/);
  });

  it('rejects a canonical id that collides with an existing wire name', () => {
    const registry = new ToolRegistry();
    registry.register(tool({ name: 'shared_action', id: 'a.action' }));
    expect(() => registry.register(tool({ name: 'b', id: 'shared_action' }))).toThrow(/already registered/);
  });

  it('retains the module metadata used by decision-time checks', () => {
    const registry = new ToolRegistry();
    registry.register(tool({ name: 'gated', requiredModule: 'products' }));

    expect(registry.get('gated')?.requiredModule).toBe('products');
  });

  it('honours the wildcard permission when listing and checking tools', () => {
    const registry = new ToolRegistry();
    registry.register(tool({ name: 'gated', requiredPermission: 'report:view' }));

    expect(registry.listFor(user(['*']), {}).map((t) => t.name)).toEqual(['gated']);
    expect(ToolRegistry.missingPermission(user(['*']), registry.get('gated'))).toBeNull();
  });

  it('allows any one of a tool’s required permissions', () => {
    const registry = new ToolRegistry();
    registry.register(tool({ name: 'gated', requiredPermission: ['report:view', 'accounting:read'] }));

    expect(registry.listFor(user(['accounting:read']), {}).map((t) => t.name)).toEqual(['gated']);
    expect(registry.listFor(user(['product:read']), {})).toEqual([]);
  });

  it('hides tools the user lacks permission for', () => {
    const registry = new ToolRegistry();
    registry.register(tool({ name: 'open' }));
    registry.register(tool({ name: 'gated', requiredPermission: 'report:view' }));

    const visible = registry.listFor(user(['product:read']), {});
    expect(visible.map((t) => t.name)).toEqual(['open']);

    const visibleWithPerm = registry.listFor(user(['report:view']), {});
    expect(visibleWithPerm.map((t) => t.name)).toEqual(['open', 'gated']);
  });

  it('hides tools whose feature flag is disabled for the tenant', () => {
    const registry = new ToolRegistry();
    registry.register(tool({ name: 'stock_tool', featureFlag: 'stock' }));
    registry.register(tool({ name: 'sales_tool', featureFlag: 'sales' }));

    const visible = registry.listFor(user([]), { sales: false });
    expect(visible.map((t) => t.name)).toEqual(['stock_tool']);
  });

  it('offers a tool of something that can be off only while it is on, and asks once for all its tools', async () => {
    const registry = new ToolRegistry();
    const [on, off, broken] = [jest.fn().mockResolvedValue(true), jest.fn().mockResolvedValue(false), jest.fn().mockRejectedValue(new Error('database'))];
    registry.register(tool({ name: 'always' }));
    registry.register(tool({ name: 'on_1', available: on }));
    registry.register(tool({ name: 'on_2', available: on }));
    registry.register(tool({ name: 'off', available: off }));
    registry.register(tool({ name: 'unknown', available: broken }));
    registry.register(tool({ name: 'not_allowed', available: on, requiredPermission: 'report:view' }));

    expect((await registry.offeredTo(user([]), {})).map((t) => t.name)).toEqual(['always', 'on_1', 'on_2']);
    expect(on).toHaveBeenCalledTimes(1);
  });

  it('maps tools to provider definitions without handlers', () => {
    const registry = new ToolRegistry();
    registry.register(tool({ name: 'a' }));
    const defs = registry.toDefs(registry.listFor(user([]), {}));
    expect(defs).toEqual([
      { name: 'a', description: 'demo tool', inputSchema: { type: 'object', properties: {} } },
    ]);
  });
});
