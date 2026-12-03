import { envValidationSchema } from '../config/env.validation';
import { DEFAULT_POOL_MAX, poolMax, serializeTransactionQueries } from './pg-adapter';

type Query = { sql: string; args: unknown[]; argTypes: unknown[] };
const q = (sql: string): Query => ({ sql, args: [], argTypes: [] });

/** A stand-in for Prisma's pg transaction that records how many queries run at once. */
function fakeTransaction(fail: string[] = []) {
  const log: string[] = [];
  let running = 0;
  let mostAtOnce = 0;
  const run = async (query: Query) => {
    running += 1;
    mostAtOnce = Math.max(mostAtOnce, running);
    log.push(`start ${query.sql}`);
    await new Promise((r) => setTimeout(r, 5));
    log.push(`end ${query.sql}`);
    running -= 1;
    if (fail.includes(query.sql)) throw new Error(`failed ${query.sql}`);
  };
  const tx = {
    async queryRaw(query: Query) {
      await run(query);
      return { columnNames: [], columnTypes: [], rows: [[query.sql]] };
    },
    async executeRaw(query: Query) {
      await run(query);
      return 1;
    },
    // Savepoints call executeRaw on the transaction itself, as Prisma's do.
    async createSavepoint(this: { executeRaw(query: Query): Promise<number> }, name: string) {
      await this.executeRaw(q(`SAVEPOINT ${name}`));
    },
  };
  return { tx, log, mostAtOnce: () => mostAtOnce };
}

describe('serializeTransactionQueries', () => {
  it('runs queries sent together one at a time, in the order they were sent', async () => {
    const fake = fakeTransaction();
    const tx = serializeTransactionQueries(fake.tx as never) as unknown as typeof fake.tx;

    const results = await Promise.all([tx.queryRaw(q('A')), tx.executeRaw(q('B')), tx.queryRaw(q('C')), tx.createSavepoint('s1')]);

    expect(fake.mostAtOnce()).toBe(1);
    expect(fake.log).toEqual(['start A', 'end A', 'start B', 'end B', 'start C', 'end C', 'start SAVEPOINT s1', 'end SAVEPOINT s1']);
    expect(results[0]).toEqual({ columnNames: [], columnTypes: [], rows: [['A']] });
    expect(results[1]).toBe(1);
  });

  it('passes a failure to its caller and still runs the queries after it', async () => {
    const fake = fakeTransaction(['B']);
    const tx = serializeTransactionQueries(fake.tx as never) as unknown as typeof fake.tx;

    const [a, b, c] = await Promise.allSettled([tx.queryRaw(q('A')), tx.queryRaw(q('B')), tx.queryRaw(q('C'))]);

    expect(a.status).toBe('fulfilled');
    expect(b).toMatchObject({ status: 'rejected', reason: new Error('failed B') });
    expect(c.status).toBe('fulfilled');
    expect(fake.mostAtOnce()).toBe(1);
  });
});

describe('poolMax', () => {
  it("keeps pg's default of 10 unless DATABASE_POOL_MAX is set", () => {
    expect(poolMax(undefined)).toBe(DEFAULT_POOL_MAX);
    expect(poolMax('')).toBe(10);
    expect(poolMax('25')).toBe(25);
  });

  it('refuses a value that is not a whole number from 1 to 200', () => {
    for (const bad of ['0', '-3', '2.5', 'ten', '201']) expect(() => poolMax(bad)).toThrow(/DATABASE_POOL_MAX/);
  });
});

describe('DATABASE_POOL_MAX in the API config', () => {
  const base = { NODE_ENV: 'test', DATABASE_URL: 'postgresql://app@db/x', JWT_SECRET: 'j'.repeat(8) + '-Qx7vR2mL9pT4wZ8kN3bF6hJ1cY5dS0aE', REFRESH_SECRET: 'r'.repeat(8) + '-Qx7vR2mL9pT4wZ8kN3bF6hJ1cY5dS0aE' };
  const read = (v?: string) => envValidationSchema.validate(v === undefined ? base : { ...base, DATABASE_POOL_MAX: v });

  it('defaults to 10, and an empty value counts as unset', () => {
    expect(read().value.DATABASE_POOL_MAX).toBe(10);
    expect(read('').value.DATABASE_POOL_MAX).toBe(10);
    expect(read('').error).toBeUndefined();
    expect(read('40').value.DATABASE_POOL_MAX).toBe(40);
  });

  it('refuses values outside 1 to 200 at startup', () => {
    expect(read('0').error?.message).toMatch(/DATABASE_POOL_MAX/);
    expect(read('500').error?.message).toMatch(/DATABASE_POOL_MAX/);
  });
});
