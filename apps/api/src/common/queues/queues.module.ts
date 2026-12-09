import { Global, Module } from '@nestjs/common';
import { DiscoveryModule } from '@nestjs/core';
import { PrismaModule } from '../../prisma/prisma.module';
import { BullShutdownService } from './bull-shutdown.service';
import { JobFailureService } from './job-failure.service';
import { QueueRegistryService } from './queue-registry.service';

/**
 * Names of every BullMQ queue this app registers via `BullModule.registerQueue`.
 * Used by `BullShutdownService` to drain them on SIGTERM/SIGINT, and by tests
 * to assert the registry stays in sync.
 */
export const REGISTERED_QUEUES = ['exports', 'notifications', 'push', 'whatsapp', 'data-imports', 'whatsapp-intake'] as const;

@Global()
@Module({
  imports: [PrismaModule, DiscoveryModule],
  providers: [
    JobFailureService,
    BullShutdownService,
    QueueRegistryService,
    { provide: 'BULL_QUEUE_NAMES', useValue: [...REGISTERED_QUEUES] },
  ],
  exports: [JobFailureService, BullShutdownService, QueueRegistryService],
})
export class QueuesModule {}
