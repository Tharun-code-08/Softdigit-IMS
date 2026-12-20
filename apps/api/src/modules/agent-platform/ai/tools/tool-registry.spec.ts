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

  it('maps tools to provider definitions without handlers', () => {
    const registry = new ToolRegistry();
    registry.register(tool({ name: 'a' }));
    const defs = registry.toDefs(registry.listFor(user([]), {}));
    expect(defs).toEqual([
      { name: 'a', description: 'demo tool', inputSchema: { type: 'object', properties: {} } },
    ]);
  });

  describe('validateInput (#17)', () => {
    let registry: ToolRegistry;
    const validatedTool = tool({
      name: 'demo',
      inputSchema: {
        type: 'object',
        properties: {
          query: { type: 'string', maxLength: 10 },
          limit: { type: 'integer', minimum: 1, maximum: 20 },
          total: { type: 'number', minimum: 0 },
          urgent: { type: 'boolean' },
        },
        required: ['query'],
      },
    });

    beforeEach(() => {
      registry = new ToolRegistry();
      registry.register(validatedTool);
    });

    it('accepts valid arguments', () => {
      expect(registry.validateInput(validatedTool, { query: 'pen', limit: 5 })).toEqual([]);
    });

    it('flags missing required keys (#17)', () => {
      expect(registry.validateInput(validatedTool, { limit: 5 })).toEqual([
        'missing required "query"',
      ]);
    });

    it('flags wrong types so the model can repair its call (#17)', () => {
      const violations = registry.validateInput(validatedTool, {
        query: 123,
        limit: '5',
      });
      expect(violations).toEqual([
        '"query" must be a string',
        '"limit" must be a number',
      ]);
    });

    it('enforces declared bounds', () => {
      const violations = registry.validateInput(validatedTool, {
        query: 'an-extremely-long-product-name',
        limit: 21,
        total: -1,
      });
      expect(violations).toEqual([
        '"query" is longer than maxLength 10',
        '"limit" is above maximum 20',
        '"total" is below minimum 0',
      ]);
    });

    it('rejects non-object arguments outright', () => {
      expect(registry.validateInput(validatedTool, [1, 2] as never)).toEqual([
        'arguments must be a JSON object',
      ]);
    });

    it('leaves unknown keys and unknown schema keywords alone', () => {
      const custom = tool({
        name: 'k',
        inputSchema: { type: 'object', properties: { q: { format: 'uuid', type: 'string' } } },
      });
      expect(registry.validateInput(custom, { q: 'abc', extras: true })).toEqual([]);
    });

    it('validates array payloads element-by-element against the items schema (PR-8, P5)', () => {
      const poTool = tool({
        name: 'create_purchase_order',
        inputSchema: {
          type: 'object',
          properties: {
            supplier: { type: 'string' },
            items: {
              type: 'array',
              minItems: 1,
              items: {
                type: 'object',
                properties: {
                  product_query: { type: 'string' },
                  quantity: { type: 'number', exclusiveMinimum: 0 },
                },
                required: ['quantity'],
              },
            },
          },
          required: ['supplier', 'items'],
        },
      });

      // Negative quantity inside the line array: refused (was silently
      // passing before the validator knew about nested arrays).
      const violations = registry.validateInput(poTool, {
        supplier: 'Sunrise',
        items: [{ product_query: 'rice', quantity: -5 }],
      });
      expect(violations).toContain('"items"[0].quantity must be greater than 0');

      // Empty line array violates minItems.
      expect(registry.validateInput(poTool, { supplier: 'Sunrise', items: [] })).toContain(
        '"items" needs at least 1 item(s)',
      );

      // Nested required + nested string type inside array items.
      const nestedViolations = registry.validateInput(poTool, {
        supplier: 'Sunrise',
        items: [{ quantity: 'three' }, { product_query: 'rice' }],
      });
      expect(nestedViolations).toEqual([
        '"items"[0].quantity must be a number',
        '"items"[1] is missing required "quantity"',
      ]);

      // A complete, correct payload passes.
      expect(
        registry.validateInput(poTool, {
          supplier: 'Sunrise',
          items: [{ product_query: 'rice', quantity: 20 }],
        }),
      ).toEqual([]);
    });
  });
});
