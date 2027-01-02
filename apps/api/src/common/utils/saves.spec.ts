import type { Prisma } from '@prisma/client';
import { KEYED_KINDS, holdSave, rememberSave, replayOr, savedKeys, saveSlot } from './saves';

const user = { id: 'u1', companyId: 'co-1', shopId: 's1' };

describe('keyed creates', () => {
  it('has a slot only for a key and a person in a company, and it is that person’s own', () => {
    expect(saveSlot('customer', user, undefined)).toBeUndefined();
    expect(saveSlot('customer', user, '   ')).toBeUndefined();
    expect(saveSlot('customer', { id: 'u1', companyId: null }, 'k')).toBeUndefined();
    expect(saveSlot('customer', user, ' k ')).toEqual({ key: 'k', scope: 'customer:create:company:co-1:user:u1', userId: 'u1' });
    expect(saveSlot('customer', { id: 'u2', companyId: 'co-1' }, 'k')?.scope).not.toBe(saveSlot('customer', user, 'k')?.scope);
  });

  it('does nothing in a transaction without a key', async () => {
    const tx = {} as Prisma.TransactionClient;
    await expect(holdSave(tx, undefined)).resolves.toBeNull();
    await expect(rememberSave(tx, undefined, 'id')).resolves.toBeUndefined();
  });

  it('stores every kind where the look-up of a save finds it', async () => {
    for (const kind of KEYED_KINDS) {
      const upsert = jest.fn();
      await rememberSave({ idempotencyKey: { upsert } } as unknown as Prisma.TransactionClient, saveSlot(kind, user, 'k1'), 'record-1');
      const stored = upsert.mock.calls[0][0].create.key as string;
      expect(savedKeys(user, 'k1').filter((entry) => entry.stored === stored)).toEqual([{ kind, field: 'id', stored }]);
    }
  });

  it('refuses a key that was sent with other contents, where the contents are kept with it', async () => {
    const slot = saveSlot('cash-expense', user, 'k1');
    const upsert = jest.fn();
    await rememberSave({ idempotencyKey: { upsert } } as unknown as Prisma.TransactionClient, slot, 'record-1', 'print-1');
    const row = { result: upsert.mock.calls[0][0].create.result, expiresAt: null };
    const tx = { $executeRaw: jest.fn(), idempotencyKey: { findUnique: jest.fn().mockResolvedValue(row) } } as unknown as Prisma.TransactionClient;
    await expect(holdSave(tx, slot, 'print-1')).resolves.toBe('record-1');
    await expect(holdSave(tx, slot, 'print-2')).rejects.toMatchObject({ status: 409 });
    // A create that does not compare them gets the record, as before.
    await expect(holdSave(tx, slot)).resolves.toBe('record-1');
  });

  it('looks only under keys of the person’s own company', () => {
    const stored = savedKeys(user, 'k1').map((entry) => entry.stored);
    expect(new Set(stored).size).toBe(stored.length);
    expect(stored.every((key) => key.endsWith(':k1') && key.includes('company:co-1'))).toBe(true);
    expect(stored).toEqual(expect.arrayContaining([
      'company:co-1:invoice:create:k1',
      'company:co-1:so:create:k1',
      'company:co-1:po:create:k1',
      'company:co-1:gr:create:k1',
      'company:co-1:st:create:k1',
      'company:co-1:pos:sale:k1',
      'company:co-1:goods-issue:create:k1',
      'payment:create:company:co-1:k1',
      'supplier-payment:create:company:co-1:k1',
      'credit-note:create:company:co-1:k1',
      'supplier-bill:from-gr:company:co-1:k1',
    ]));
  });

  describe('replayOr', () => {
    it('gives the record made before without creating, so no check can refuse it', async () => {
      const create = jest.fn();
      await expect(replayOr(async () => 'made', create)).resolves.toBe('made');
      expect(create).not.toHaveBeenCalled();
    });

    it('gives the twin’s record when two sends arrive at once and this one fails', async () => {
      const find = jest.fn().mockResolvedValueOnce(null).mockResolvedValueOnce('twin');
      await expect(replayOr(find, async () => { throw new Error('taken'); })).resolves.toBe('twin');
    });

    it('keeps the refusal of a create that made nothing', async () => {
      await expect(replayOr(async () => null, async () => { throw new Error('refused'); })).rejects.toThrow('refused');
    });
  });
});
