import { Logger, Provider } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';
import { redisConnectionOptions } from './redis-connection';

export const REDIS_CLIENT = 'REDIS_CLIENT';

const logger = new Logger('RedisProvider');

export const redisProvider: Provider = {
  provide: REDIS_CLIENT,
  useFactory: (config: ConfigService): Redis => {
    // The same Redis and database as the queues (REDIS_DB). No REDIS_PASSWORD means no auth, as before.
    const connection = redisConnectionOptions(config);
    const { host, port, db } = connection;

    const client = new Redis({
      ...connection,
      retryStrategy: (times) => Math.min(times * 50, 2000),
      maxRetriesPerRequest: null,
      enableReadyCheck: false,
      enableOfflineQueue: false,
    });

    client.on('connect', () => logger.log(`Connected to Redis at ${host}:${port}, database ${db}`));
    client.on('error', (err) => logger.error(`Redis error: ${err.message}`));
    client.on('close', () => logger.warn('Redis connection closed'));

    return client;
  },
  inject: [ConfigService],
};
