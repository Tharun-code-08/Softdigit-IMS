import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { removeStaleJobSchedulers } from '../../common/queue/job-schedulers';
import { TenantContext } from '../../common/tenant/tenant-context';
import { CrmChatService } from './chat.service';

/** Its own queue: somebody is waiting for the answer, and scoring is not to hold it up. */
export const CRM_AI_CHAT_QUEUE = 'crm-ai-chat';
const JOB_ID = 'crm-ai-chat';

@Injectable()
export class CrmChatScheduler implements OnApplicationBootstrap {
  private readonly logger = new Logger(CrmChatScheduler.name);

  constructor(@InjectQueue(CRM_AI_CHAT_QUEUE) private readonly queue: Queue) {}

  async onApplicationBootstrap(): Promise<void> {
    try {
      await removeStaleJobSchedulers(this.queue, [JOB_ID]);
      await this.queue.upsertJobScheduler(JOB_ID, { every: 10_000 }, { name: JOB_ID, data: {}, opts: { removeOnComplete: { count: 10 }, removeOnFail: { age: 7 * 86_400 } } });
    } catch (error) {
      this.logger.error(`The AI\'s answers in CRM chats were not scheduled: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

@Processor(CRM_AI_CHAT_QUEUE)
export class CrmChatProcessor extends WorkerHost {
  constructor(private readonly chat: CrmChatService) {
    super();
  }

  process() {
    // Work across companies; the sweep takes each company's own context for its chats.
    return TenantContext.runWithSystemAccess(() => this.chat.sweep());
  }
}
