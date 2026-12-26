import { PrismaPg } from '@prisma/adapter-pg';

/** Counts the reads that go to the database, below Prisma. To be called before anything connects. Every read runs in a transaction, which first says whose rows it may see. */
/** `mostRows`: how many rows the largest answer had of the reads that name a table. */
export function countQueries(): { of: (work: () => Promise<unknown>) => Promise<number>; mostRows: (table: string, work: () => Promise<unknown>) => Promise<number> } {
  let queries = 0;
  let watched: { table: string; most: number } | null = null;
  const { connect } = PrismaPg.prototype;
  jest.spyOn(PrismaPg.prototype, 'connect').mockImplementation(async function connectCounted(this: PrismaPg) {
    const database = await connect.call(this);
    const start = database.startTransaction.bind(database);
    database.startTransaction = async (level) => {
      const tx = await start(level);
      const read = tx.queryRaw.bind(tx);
      tx.queryRaw = async (query) => {
        queries += 1;
        const answer = await read(query);
        if (watched && query.sql.includes(watched.table)) watched.most = Math.max(watched.most, answer.rows.length);
        return answer;
      };
      return tx;
    };
    return database;
  });
  return {
    of: async (work) => { const before = queries; await work(); return queries - before; },
    mostRows: async (table, work) => {
      const now = { table, most: 0 };
      watched = now;
      try { await work(); } finally { watched = null; }
      return now.most;
    },
  };
}
