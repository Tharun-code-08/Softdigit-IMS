import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { removeStaleJobSchedulers } from '../../common/queue/job-schedulers';
import { TenantContext } from '../../common/tenant/tenant-context';
import { CrmJudgeService } from './judge.service';

/** Its own queue: the model may be slow, and messages and forms are not to wait for it. */
export const CRM_AI_QUEUE = 'crm-ai';
const JOB_ID = 'crm-ai-judge';

@Injectable()
export class CrmJudgeScheduler implements OnApplicationBootstrap {
  private readonly logger = new Logger(CrmJudgeScheduler.name);

  constructor(@InjectQueue(CRM_AI_QUEUE) private readonly queue: Queue) {}

  async onApplicationBootstrap(): Promise<void> {
    try {
      await removeStaleJobSchedulers(this.queue, [JOB_ID]);
      await this.queue.upsertJobScheduler(JOB_ID, { every: 60_000 }, { name: JOB_ID, data: {}, opts: { removeOnComplete: { count: 10 }, removeOnFail: { age: 7 * 86_400 } } });
    } catch (error) {
      this.logger.error(`The scoring of CRM leads was not scheduled: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

@Processor(CRM_AI_QUEUE)
export class CrmJudgeProcessor extends WorkerHost {
  constructor(private readonly judge: CrmJudgeService) {
    super();
  }

  process() {
    // Work across companies; the sweep takes each company's own context for its leads.
    return TenantContext.runWithSystemAccess(() => this.judge.sweep());
  }
}
