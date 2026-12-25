import { PrismaPg } from '@prisma/adapter-pg';

/** Counts the reads that go to the database, below Prisma. To be called before anything connects. Every read runs in a transaction, which first says whose rows it may see. */
export function countQueries(): { of: (work: () => Promise<unknown>) => Promise<number> } {
  let queries = 0;
  const { connect } = PrismaPg.prototype;
  jest.spyOn(PrismaPg.prototype, 'connect').mockImplementation(async function connectCounted(this: PrismaPg) {
    const database = await connect.call(this);
    const start = database.startTransaction.bind(database);
    database.startTransaction = async (level) => {
      const tx = await start(level);
      const read = tx.queryRaw.bind(tx);
      tx.queryRaw = (sql) => { queries += 1; return read(sql); };
      return tx;
    };
    return database;
  });
  return { of: async (work) => { const before = queries; await work(); return queries - before; } };
}
