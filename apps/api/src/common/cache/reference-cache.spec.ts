import { TenantContext } from '../tenant/tenant-context';
import { REFERENCE_TTL_MS, ReferenceCache, isWriteOperation, referenceWritten, trackReferenceWrites } from './reference-cache';

const as = <T>(companyId: string | null, fn: () => Promise<T>, over = {}) => TenantContext.run({ companyId, inRLSTx: false, systemAccess: false, ...over }, fn);

describe('reference cache', () => {
  afterEach(() => jest.useRealTimers());
  const setup = () => {
    const cache = new ReferenceCache();
    let loads = 0;
    const load = jest.fn(async () => ({ value: ++loads }));
    return { cache, load, read: () => cache.read(['CompanySetting'], 'k', load) };
  };

  it('answers repeated and simultaneous reads from one load, until the time limit', async () => {
    jest.useFakeTimers();
    const { load, read } = setup();
    await as('A', () => Promise.all([read(), read()]));
    await as('A', read);
    expect(load).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(REFERENCE_TTL_MS + 1);
    await as('A', read);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('never shares a value between tenants, or between system and tenant access', async () => {
    const { read } = setup();
    expect(await as('A', read)).toEqual({ value: 1 });
    expect(await as('B', read)).toEqual({ value: 2 });
    expect(await as('A', read, { systemAccess: true })).toEqual({ value: 3 });
    expect(await as('A', read)).toEqual({ value: 1 });
  });

  it('does not cache inside a transaction or without a tenant context', async () => {
    const { load, read } = setup();
    await as('A', read, { inRLSTx: true });
    await as('A', read, { inRLSTx: true });
    await TenantContext.exit(read);
    await TenantContext.exit(read);
    expect(load).toHaveBeenCalledTimes(4);
  });

  it('a write to the model drops it; a write to another model does not', async () => {
    const { load, read } = setup();
    await as('A', read);
    referenceWritten('Uom');
    referenceWritten('Product');
    await as('A', read);
    expect(load).toHaveBeenCalledTimes(1);
    referenceWritten('CompanySetting');
    await as('A', read);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('does not keep a value whose load began before a write', async () => {
    const cache = new ReferenceCache();
    let finish!: (v: string) => void;
    const slow = as('A', () => cache.read(['CompanySetting'], 'k', () => new Promise<string>((r) => { finish = r; })));
    referenceWritten('CompanySetting');
    finish('old');
    await slow;
    await expect(as('A', () => cache.read(['CompanySetting'], 'k', async () => 'new'))).resolves.toBe('new');
  });

  it('drops a read made between a transaction\'s write and its commit', async () => {
    const { load, read } = setup();
    await trackReferenceWrites(async () => {
      referenceWritten('CompanySetting');
      await as('A', read); // another request, still seeing the old row
    });
    await as('A', read);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('does not keep a failure', async () => {
    const cache = new ReferenceCache();
    await expect(as('A', () => cache.read(['Uom'], 'k', async () => { throw new Error('down'); }))).rejects.toThrow('down');
    await expect(as('A', () => cache.read(['Uom'], 'k', async () => 1))).resolves.toBe(1);
  });

  it('answers only plain findUnique lookups of settings-like models, and hands out copies', async () => {
    const cache = new ReferenceCache();
    const load = jest.fn(async () => ({ value: 'a' }));
    const look = (model: string, op: string, args: object) => as('A', () => cache.lookup(model, op, args, load));
    const first = await look('CompanySetting', 'findUnique', { where: { id: 1 }, select: { value: true } });
    first.value = 'changed';
    expect(await look('CompanySetting', 'findUnique', { where: { id: 1 }, select: { value: true } })).toEqual({ value: 'a' });
    expect(load).toHaveBeenCalledTimes(1);
    for (const [model, op, args] of [['StockSummary', 'findUnique', {}], ['CompanySetting', 'findMany', {}], ['CompanySetting', 'findUnique', { include: { company: true } }], ['CompanySetting', 'findUnique', { select: { company: { select: { id: true } } } }]] as const) {
      load.mockClear();
      await look(model, op, args);
      await look(model, op, args);
      expect(load).toHaveBeenCalledTimes(2);
    }
  });

  it('tells reads from writes', () => {
    expect(['findUnique', 'findMany', 'count', 'aggregate', 'groupBy'].some(isWriteOperation)).toBe(false);
    expect(['create', 'createMany', 'update', 'updateManyAndReturn', 'upsert', 'delete', 'deleteMany'].every(isWriteOperation)).toBe(true);
  });
});
