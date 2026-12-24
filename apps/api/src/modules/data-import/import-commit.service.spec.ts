import { Prisma } from '@prisma/client';
import { isTransient } from './import-commit.service';

const known = (code: string, meta?: Record<string, unknown>) => new Prisma.PrismaClientKnownRequestError(code, { code, clientVersion: 't', meta });
const fromAdapter = (kind: string) => Object.assign(new Error(kind), { name: 'DriverAdapterError', cause: { kind } });

describe('a failed import is tried again', () => {
  it('after a write conflict, wherever it was found', () => {
    expect(isTransient(known('P2034'))).toBe(true);
    expect(isTransient(fromAdapter('TransactionWriteConflict'))).toBe(true);
    expect(isTransient(known('P2010', { driverAdapterError: fromAdapter('TransactionWriteConflict') }))).toBe(true);
  });

  it('while the database is out of reach or busy, but not after an error in the data', () => {
    expect(isTransient(known('P1001'))).toBe(true);
    expect(isTransient(known('P2024'))).toBe(true);
    expect(isTransient(known('P2002'))).toBe(false);
    expect(isTransient(known('P2010', { driverAdapterError: fromAdapter('postgres') }))).toBe(false);
  });
});
