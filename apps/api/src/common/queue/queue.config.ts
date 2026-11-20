import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { ConnectionOptions } from 'bullmq';
import { redisConnectionOptions } from '../cache/redis-connection';

@Injectable()
export class QueueConfig {
  constructor(private readonly config: ConfigService) {}

  getRedisConnection(): ConnectionOptions {
    return {
      ...redisConnectionOptions(this.config),
      maxRetriesPerRequest: null,
      enableReadyCheck: false,
      enableOfflineQueue: true,
    };
  }

  getQueueConfig(_queueName: string) {
    return {
      connection: this.getRedisConnection(),
      settings: {
        retryProcessDelay: 5000,
        stalledInterval: 5000,
        maxStalledCount: 2,
        lockDuration: 30000,
        lockRenewTime: 15000,
      },
    };
  }
}
