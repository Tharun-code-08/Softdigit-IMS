import type { ConfigService } from '@nestjs/config';

/** Where the app's Redis is, and as whom it signs in. */
export interface RedisConnectionOptions {
  host: string;
  port: number;
  db: number;
  username?: string;
  password?: string;
}

/**
 * The one Redis connection every client uses: the cache and throttler, every BullMQ
 * queue (the BullModule root and QueueService), and the queue health check. Before this,
 * REDIS_DB reached only QueueService's three queues while the other queues and the cache
 * stayed on db 0, so two APIs on one Redis took each other's jobs whatever REDIS_DB said.
 */
export function redisConnectionOptions(config: Pick<ConfigService, 'get'>): RedisConnectionOptions {
  const read = (key: string): string | undefined => {
    const value = config.get<string | number>(key);
    return value === undefined || value === null || String(value).trim() === '' ? undefined : String(value).trim();
  };
  const rawDb = read('REDIS_DB');
  const db = Number(rawDb ?? 0);
  if (!Number.isInteger(db) || db < 0) throw new Error(`REDIS_DB must be a whole number, 0 or more (got "${rawDb}")`);
  const port = Number(read('REDIS_PORT') ?? 6379);
  if (!Number.isInteger(port) || port <= 0) throw new Error(`REDIS_PORT must be a port number (got "${read('REDIS_PORT')}")`);
  // The password is used as given (only an empty value means none); spaces may be part of it.
  const password = config.get<string>('REDIS_PASSWORD');
  return {
    host: read('REDIS_HOST') ?? '127.0.0.1',
    port,
    db,
    username: read('REDIS_USERNAME'),
    password: password === undefined || password === null || password === '' ? undefined : String(password),
  };
}
