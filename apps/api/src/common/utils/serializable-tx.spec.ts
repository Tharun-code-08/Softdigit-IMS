import { Prisma } from '@prisma/client';
import { isWriteConflict, runSerializableTxWithRetry } from './serializable-tx';

/** What @prisma/adapter-pg throws when Postgres reports 40001 or 40P01, e.g. at COMMIT. */
const adapterConflict = () => Object.assign(new Error('TransactionWriteConflict'), { name: 'DriverAdapterError', cause: { kind: 'TransactionWriteConflict' } });

/** A raw statement's error: Prisma wraps the one of the adapter. */
const rawError = (driverAdapterError: Error) => new Prisma.PrismaClientKnownRequestError('Raw query failed.', { code: 'P2010', clientVersion: 't', meta: { driverAdapterError } });

describe('serializable transactions', () => {
  it("recognises Prisma's P2034 and the driver adapter's write conflict, and nothing else", () => {
    expect(isWriteConflict(new Prisma.PrismaClientKnownRequestError('conflict', { code: 'P2034', clientVersion: 't' }))).toBe(true);
    expect(isWriteConflict(adapterConflict())).toBe(true);
    expect(isWriteConflict(rawError(adapterConflict()))).toBe(true);
    expect(isWriteConflict(rawError(Object.assign(new Error('x'), { name: 'DriverAdapterError', cause: { kind: 'postgres' } })))).toBe(false);
    expect(isWriteConflict(new Prisma.PrismaClientKnownRequestError('unique', { code: 'P2002', clientVersion: 't' }))).toBe(false);
    expect(isWriteConflict(Object.assign(new Error('x'), { name: 'DriverAdapterError', cause: { kind: 'UniqueConstraintViolation' } }))).toBe(false);
    expect(isWriteConflict(null)).toBe(false);
  });

  it('runs the work again after a conflict reported at commit, and gives up on other errors', async () => {
    let attempts = 0;
    const prisma = {
      $transaction: jest.fn(async (work: (tx: unknown) => Promise<string>) => {
        attempts++;
        const result = await work({});
        if (attempts < 3) throw adapterConflict();
        return result;
      }),
    };
    await expect(runSerializableTxWithRetry(prisma as never, async () => 'done')).resolves.toBe('done');
    expect(attempts).toBe(3);

    const failing = { $transaction: jest.fn(async () => Promise.reject(new Error('boom'))) };
    await expect(runSerializableTxWithRetry(failing as never, async () => 'never')).rejects.toThrow('boom');
    expect(failing.$transaction).toHaveBeenCalledTimes(1);
  });
});
