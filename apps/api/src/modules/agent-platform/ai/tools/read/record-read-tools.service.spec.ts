import { ForbiddenException, NotFoundException } from '@nestjs/common';
import type { ResolvedConfig } from '@/common/config/config-resolver.service';
import { MODULE_KEYS, type ModuleKey } from '@/common/config/module-registry';
import { ModuleRegistryService } from '@/common/config/module-registry.service';
import type { RequestUser } from '@/common/types/request-user';
import { accessibleShopIds } from '@/common/utils/shop-scope';
import { RECORD_KINDS, RECORD_PAGES, type RecordKind } from '../../../assistant/page-context';
import { ToolRegistry } from '../tool-registry';
import { CANNOT_OPEN, RecordReadToolsService } from './record-read-tools.service';
import type { RecordReading } from './record-sources.service';

const ID = '0b6a2c1e-7d4f-4a2b-9c3d-1e2f3a4b5c6d';
const EVERY_RIGHT = [...new Set(RECORD_KINDS.flatMap((kind) => RECORD_PAGES[kind].rights))];
const person = (over: Partial<RequestUser> = {}) =>
  ({ id: 'u1', companyId: 'c1', role: 'OWNER', shopId: 'main', tenantShopIds: ['main', 'town'], accessibleShopIds: ['main', 'town'], permissions: EVERY_RIGHT, ...over }) as unknown as RequestUser;

const configWithout = (...off: ModuleKey[]) =>
  ({ modules: Object.fromEntries(MODULE_KEYS.map((key) => [key, { enabled: !off.includes(key), config: { mandatoryFields: [], hiddenFields: [] } }])), customFields: {} }) as unknown as ResolvedConfig;

function setup(over: { off?: ModuleKey[]; flags?: Record<string, boolean> } = {}) {
  const registry = new ToolRegistry();
  const sources = {
    open: jest.fn(async (_reader: RequestUser, kind: RecordKind, id: string, _reading: RecordReading) => ({ view: { kind, id, number: 'X-1', state: 'Paid' }, records: [{ kind, id, number: 'X-1' }] })),
  };
  const finder = { find: jest.fn(async (_reader: RequestUser, _kind: RecordKind, _said: string): Promise<unknown> => ({ id: ID })) };
  const settings = { forCompany: jest.fn().mockResolvedValue({ featureFlags: { stock: true, sales: true, purchase: true, ...over.flags } }) };
  const resolver = { resolve: jest.fn().mockResolvedValue(configWithout(...(over.off ?? []))) };
  const subscriptions = { assertFeature: jest.fn().mockResolvedValue(undefined) };
  new RecordReadToolsService(registry, sources as never, finder as never, settings as never, resolver as never, new ModuleRegistryService(), subscriptions as never).onModuleInit();
  const tool = registry.get('open_record')!;
  const open = (input: Record<string, unknown>, user = person()) => tool.handler({ user }, input);
  const readingOf = () => sources.open.mock.calls[0]![3];
  return { registry, tool, open, sources, finder, settings, resolver, subscriptions, readingOf };
}

describe('open_record: who may open what', () => {
  it('is offered to whoever may open at least one kind, and to nobody else', () => {
    const { registry } = setup();
    const offered = (permissions: string[]) => registry.listFor(person({ permissions }), {}).map((tool) => tool.name);
    expect(offered(['supplier:read'])).toEqual(['open_record']);
    expect(offered(['employee:read'])).toEqual([]);
  });

  it.each(RECORD_KINDS)('%s: needs the right of its page, before anything is looked up', async (kind) => {
    const { rights } = RECORD_PAGES[kind];
    const h = setup();
    const others = EVERY_RIGHT.filter((right) => !rights.includes(right));
    for (const input of [{ kind, id: ID }, { kind, number: '12' }]) expect(await h.open(input, person({ permissions: others }))).toEqual({ problem: expect.stringContaining('access') });
    expect(h.sources.open).not.toHaveBeenCalled();
    expect(h.finder.find).not.toHaveBeenCalled();
    for (const right of rights) expect(await h.open({ kind, id: ID }, person({ permissions: [right] }))).toMatchObject({ kind, state: 'Paid' });
  });

  it.each(RECORD_KINDS)('%s: is closed where its module or its area is switched off', async (kind) => {
    const { module, area } = RECORD_PAGES[kind];
    for (const over of [{ off: [module] }, { flags: { [area]: false } }]) {
      const h = setup(over);
      expect(await h.open({ kind, id: ID })).toEqual({ problem: expect.any(String) });
      expect(h.sources.open).not.toHaveBeenCalled();
    }
  });

  it('reads as the page does: a shop where the role is smaller than the page asks for is left out', async () => {
    const h = setup();
    const narrowed = person({ role: 'WAREHOUSE_STAFF', shopPermissions: { town: ['product:read'] } } as never);
    await h.open({ kind: 'purchase-order', id: ID }, narrowed);
    await h.open({ kind: 'product', id: ID }, narrowed);
    expect(h.sources.open.mock.calls.map(([reader]) => accessibleShopIds(reader))).toEqual([['main'], ['main', 'town']]);
  });

  it('lets linked figures be read only under the rules of where they come from', async () => {
    const h = setup({ off: ['supplier-bills'] });
    await h.open({ kind: 'supplier', id: ID }, person({ permissions: ['supplier:read'] }));
    const reading = h.readingOf();
    for (const kind of ['supplier-bill', 'purchase-order', 'invoice'] as const) expect([kind, reading.readerOf(kind)]).toEqual([kind, null]);
    expect(reading.readerOf('supplier')?.routePermissions).toEqual({ all: [], any: ['supplier:read'] });
    expect(reading.seesPayments).toBe(true);

    expect(reading.seesRequests).toBe(false);
    const books = setup();
    await books.open({ kind: 'invoice', id: ID }, person({ permissions: [...EVERY_RIGHT, 'accounting:read'] }));
    expect(books.readingOf().seesRequests).toBe(true);
    const noBooks = setup({ off: ['accounting'] });
    await noBooks.open({ kind: 'invoice', id: ID }, person({ permissions: [...EVERY_RIGHT, 'accounting:read'] }));
    expect(noBooks.readingOf().seesRequests).toBe(false);

    const owner = setup({ off: ['supplier-bills', 'payments'] });
    await owner.open({ kind: 'supplier', id: ID });
    expect(owner.readingOf().readerOf('supplier-bill')).toBeNull();
    expect(owner.readingOf().readerOf('purchase-order')).not.toBeNull();
    expect(owner.readingOf().seesPayments).toBe(false);
  });
});

describe('open_record: which record', () => {
  it('opens the id of the page without looking for a number', async () => {
    const h = setup();
    expect(await h.open({ kind: 'invoice', id: ID.toUpperCase() })).toMatchObject({ kind: 'invoice', id: ID });
    expect(h.finder.find).not.toHaveBeenCalled();
    expect(h.sources.open).toHaveBeenCalledWith(expect.objectContaining({ id: 'u1' }), 'invoice', ID, expect.anything());
  });

  it('takes a number also where the id belongs, and a kind in other spelling', async () => {
    const h = setup();
    await h.open({ kind: 'purchase_order', id: 'PO 12' });
    await h.open({ kind: 'Purchase Order', number: 12 });
    expect(h.finder.find.mock.calls.map(([, kind, said]) => [kind, said])).toEqual([['purchase-order', 'PO 12'], ['purchase-order', '12']]);
  });

  it('asks when it is not said which, and when several fit', async () => {
    const h = setup();
    expect(await h.open({ kind: 'purchase-order' })).toEqual({ clarify: 'Which purchase order?' });
    expect(await h.open({ kind: 'payslip', id: ID })).toEqual({ clarify: expect.any(String) });
    h.finder.find.mockResolvedValue({ clarify: 'INV-1 of Kumar or INV-1 of Devi?' });
    expect(await h.open({ kind: 'invoice', number: 'INV-1' })).toEqual({ clarify: 'INV-1 of Kumar or INV-1 of Devi?' });
    expect(h.sources.open).not.toHaveBeenCalled();
  });

  it('looks for a number in the named shop alone, and never in one that is not theirs', async () => {
    const h = setup();
    await h.open({ kind: 'invoice', number: 'INV-1', shop_id: 'town' });
    await h.open({ kind: 'invoice', number: 'INV-1', shop_id: 'somebody-elses' });
    expect(h.finder.find.mock.calls.map(([reader]) => accessibleShopIds(reader))).toEqual([['town'], []]);
  });

  it('gives its records beside the answer, and not in what the model reads', async () => {
    const h = setup();
    const value = await h.open({ kind: 'invoice', id: ID });
    expect(h.tool.records!(value)).toEqual([{ kind: 'invoice', id: ID, number: 'X-1' }]);
    expect(Object.keys(value as object)).not.toContain('records');
    expect(JSON.stringify(value)).toBe(JSON.stringify({ kind: 'invoice', id: ID, number: 'X-1', state: 'Paid' }));
    expect(h.tool.records!({ problem: CANNOT_OPEN })).toEqual([]);
  });
});

describe('open_record: what it does not tell', () => {
  it('says the same of a record that is not there and of one that is not for them', async () => {
    const answers: unknown[] = [];
    for (const error of [new NotFoundException('Purchase order not found'), new ForbiddenException('Shop scope mismatch'), new ForbiddenException('Plant is outside your organisation')]) {
      const h = setup();
      h.sources.open.mockRejectedValue(error);
      answers.push(await h.open({ kind: 'purchase-order', id: ID }));
    }
    const h = setup();
    h.finder.find.mockResolvedValue(null);
    answers.push(await h.open({ kind: 'purchase-order', number: 'PO-404' }));
    expect(answers).toEqual(Array(4).fill({ problem: CANNOT_OPEN }));
  });

  it('names the plan where the page does, whether the record is there or not', async () => {
    for (const error of [new NotFoundException('Invoice not found'), new ForbiddenException('This feature requires Starter.')]) {
      const h = setup();
      h.sources.open.mockRejectedValue(error);
      h.subscriptions.assertFeature.mockRejectedValue(new ForbiddenException('This feature requires Starter.'));
      expect(await h.open({ kind: 'invoice', id: ID })).toEqual({ problem: 'This feature requires Starter.' });
      // A purchase order is read on every plan, as its page is.
      expect(await h.open({ kind: 'purchase-order', id: ID })).toEqual({ problem: CANNOT_OPEN });
    }
  });

  it('does not take a fault for a closed record', async () => {
    const h = setup();
    h.sources.open.mockRejectedValue(new Error('connection lost'));
    await expect(h.open({ kind: 'invoice', id: ID })).rejects.toThrow('connection lost');
  });
});
