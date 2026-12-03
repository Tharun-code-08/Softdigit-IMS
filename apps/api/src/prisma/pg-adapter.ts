import { PrismaPg } from '@prisma/adapter-pg';

type PgDriverAdapter = Awaited<ReturnType<PrismaPg['connect']>>;
type PgTransaction = Awaited<ReturnType<PgDriverAdapter['startTransaction']>>;

/**
 * Runs a transaction's queries one after another.
 *
 * A transaction holds a single pg connection, and Prisma sometimes sends it several queries at once (an `include` of
 * two or more relations loads them with Promise.all; so does any Promise.all on `tx`). pg already queues them on the
 * connection, so the result is the same, but pg warns that queuing ("client.query() when the client is already
 * executing a query") is deprecated and will be removed in pg 9. Queuing them here first keeps the same order and
 * behaviour without relying on that.
 *
 * Savepoints go through executeRaw, so they wait their turn too. A failed query doesn't stop the ones queued after it.
 * (Not safe with a pg `userDefinedTypeParser` that queries the same transaction: that would wait for itself. We don't
 * set one.)
 */
export function serializeTransactionQueries<T extends Pick<PgTransaction, 'queryRaw' | 'executeRaw'>>(tx: T): T {
  let tail: Promise<unknown> = Promise.resolve();
  const inTurn = <R>(run: () => Promise<R>): Promise<R> => {
    const next = tail.then(run, run);
    tail = next.catch(() => undefined);
    return next;
  };
  const queryRaw = tx.queryRaw.bind(tx);
  const executeRaw = tx.executeRaw.bind(tx);
  tx.queryRaw = ((query) => inTurn(() => queryRaw(query))) as T['queryRaw'];
  tx.executeRaw = ((query) => inTurn(() => executeRaw(query))) as T['executeRaw'];
  return tx;
}

/** PrismaPg whose transactions send one query at a time (see serializeTransactionQueries). */
class SerialTransactionPrismaPg extends PrismaPg {
  override async connect(): Promise<PgDriverAdapter> {
    const adapter = await super.connect();
    const startTransaction = adapter.startTransaction.bind(adapter);
    adapter.startTransaction = async (isolationLevel) => serializeTransactionQueries(await startTransaction(isolationLevel));
    return adapter;
  }
}

/**
 * Prisma 7 connects through a driver adapter instead of its own query engine.
 * Every PrismaClient (the API service, seed and maintenance scripts) uses
 * node-postgres with the same DATABASE_URL.
 */
export function createPgAdapter(connectionString = process.env.DATABASE_URL): PrismaPg {
  if (!connectionString) {
    throw new Error('DATABASE_URL is not set');
  }
  // Prisma's PG adapter serializes Date parameters without a zone. Pin every
  // pooled session to UTC so timestamptz writes and raw SQL windows agree even
  // when the database host's default zone is Asia/Calcutta (or another locale).
  return new SerialTransactionPrismaPg({ connectionString, options: '-c timezone=UTC' });
}
