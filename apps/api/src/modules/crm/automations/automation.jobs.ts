import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { removeStaleJobSchedulers } from '../../../common/queue/job-schedulers';
import { TenantContext } from '../../../common/tenant/tenant-context';
import { AutomationTriggers } from './automation-triggers.service';

export const AUTOMATION_QUEUE = 'crm-automations';
const JOB_ID = 'crm-automations-sweep';
/** How late an automation can be. */
const EVERY = 30_000;

/** The database holds what is due; this only comes round to look. */
@Injectable()
export class AutomationScheduler implements OnApplicationBootstrap {
  private readonly logger = new Logger(AutomationScheduler.name);

  constructor(@InjectQueue(AUTOMATION_QUEUE) private readonly queue: Queue) {}

  async onApplicationBootstrap(): Promise<void> {
    try {
      await removeStaleJobSchedulers(this.queue, [JOB_ID]);
      await this.queue.upsertJobScheduler(JOB_ID, { every: EVERY }, { name: JOB_ID, data: {}, opts: { removeOnComplete: { count: 10 }, removeOnFail: { age: 7 * 86_400 } } });
    } catch (error) {
      this.logger.error(`Automations were not scheduled: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

@Processor(AUTOMATION_QUEUE)
export class AutomationProcessor extends WorkerHost {
  constructor(private readonly triggers: AutomationTriggers) {
    super();
  }

  process() {
    // To find the companies. Each company's automations run as that company.
    return TenantContext.runWithSystemAccess(() => this.triggers.sweep());
  }
}
