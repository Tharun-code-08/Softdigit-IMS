import type { RequestUser } from '@/common/types/request-user';
import { looksLikeShopId, shopIdFromName } from './shop-ref';
import { ToolRegistry, type AgentTool } from './tool-registry';

const ID = '123e4567-e89b-12d3-a456-426614174000';
const shops = [
  { id: 's-chn', shopName: 'Chennai Main' },
  { id: 's-pune', shopName: 'Pune' },
  { id: 's-pune2', shopName: 'Pune Outlet' },
  { id: 's-blr', shopName: 'Bengaluru' },
];

describe('shopIdFromName', () => {
  it('finds a store by its name, ignoring case and punctuation', () => {
    expect(shopIdFromName('pune', shops)).toBe('s-pune');
    expect(shopIdFromName('  CHENNAI-main ', shops)).toBe('s-chn');
  });

  it('takes the start of a name when only one store has it, and refuses when several do', () => {
    expect(shopIdFromName('chen', shops)).toBe('s-chn');
    expect(() => shopIdFromName('pune out', [{ id: 'a', shopName: 'Pune Outlet' }])).not.toThrow();
    expect(() => shopIdFromName('pu', shops)).toThrow(/more than one store \(Pune, Pune Outlet\)/);
  });

  it('exact name wins over a longer one that starts the same', () => {
    expect(shopIdFromName('Pune', shops)).toBe('s-pune');
  });

  it('says what the stores are when nothing matches', () => {
    expect(() => shopIdFromName('Delhi', shops)).toThrow(/No store is named "Delhi". The stores are: Chennai Main, Pune, Pune Outlet, Bengaluru/);
    expect(() => shopIdFromName('Delhi', [])).toThrow(/none/);
  });

  it('knows an id when it sees one', () => {
    expect(looksLikeShopId(ID)).toBe(true);
    expect(looksLikeShopId('pune')).toBe(false);
  });
});

describe('ToolRegistry.resolveShopRefs', () => {
  const user = { id: 'u', companyId: 'c', permissions: [] } as unknown as RequestUser;
  const withShop = { name: 'low_stock', inputSchema: { type: 'object', properties: { shop_id: { type: 'string' } } } } as unknown as AgentTool;
  const without = { name: 'top_selling', inputSchema: { type: 'object', properties: { days: { type: 'number' } } } } as unknown as AgentTool;
  const registry = () => {
    const r = new ToolRegistry();
    const resolver = jest.fn(async (_u: RequestUser, name: string) => shopIdFromName(name, shops));
    r.setShopResolver(resolver);
    return { r, resolver };
  };

  it('replaces a store name with its id, leaving the rest of the input alone', async () => {
    const { r } = registry();
    expect(await r.resolveShopRefs(withShop, user, { shop_id: 'Pune', category: 'pens' })).toEqual({ shop_id: 's-pune', category: 'pens' });
  });

  it('never touches an id, a missing shop_id, a non-string, or a tool without the argument', async () => {
    const { r, resolver } = registry();
    const input = { shop_id: ID };
    expect(await r.resolveShopRefs(withShop, user, input)).toBe(input);
    expect(await r.resolveShopRefs(withShop, user, {})).toEqual({});
    expect(await r.resolveShopRefs(withShop, user, { shop_id: 5 })).toEqual({ shop_id: 5 });
    expect(await r.resolveShopRefs(without, user, { shop_id: 'Pune' })).toEqual({ shop_id: 'Pune' });
    expect(resolver).not.toHaveBeenCalled();
  });

  it('lets the error out, for the model to read, when the name means no store', async () => {
    const { r } = registry();
    await expect(r.resolveShopRefs(withShop, user, { shop_id: 'Delhi' })).rejects.toThrow(/No store is named/);
  });

  it('does nothing when no resolver is set (tests, a module without shops)', async () => {
    const input = { shop_id: 'Pune' };
    expect(await new ToolRegistry().resolveShopRefs(withShop, user, input)).toBe(input);
  });
});
