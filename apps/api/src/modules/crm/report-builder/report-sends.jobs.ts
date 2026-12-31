import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { removeStaleJobSchedulers } from '../../../common/queue/job-schedulers';
import { TenantContext } from '../../../common/tenant/tenant-context';
import { ReportSendsService } from './report-sends.service';

export const REPORT_QUEUE = 'crm-report-sends';
const JOB_ID = 'crm-report-sends-sweep';
/** How late a report can be. */
const EVERY = 300_000;

/** The database holds what is due; this only comes round to look. One report at a time, so they never crowd the database. */
@Injectable()
export class ReportSendScheduler implements OnApplicationBootstrap {
  private readonly logger = new Logger(ReportSendScheduler.name);

  constructor(@InjectQueue(REPORT_QUEUE) private readonly queue: Queue) {}

  async onApplicationBootstrap(): Promise<void> {
    try {
      await removeStaleJobSchedulers(this.queue, [JOB_ID]);
      await this.queue.upsertJobScheduler(JOB_ID, { every: EVERY }, { name: JOB_ID, data: {}, opts: { removeOnComplete: { count: 10 }, removeOnFail: { age: 7 * 86_400 } } });
    } catch (error) {
      this.logger.error(`Report emails were not scheduled: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

@Processor(REPORT_QUEUE, { concurrency: 1 })
export class ReportSendProcessor extends WorkerHost {
  constructor(private readonly sends: ReportSendsService) {
    super();
  }

  process() {
    // To find the companies. Each company's reports are sent as that company.
    return TenantContext.runWithSystemAccess(() => this.sends.sweep());
  }
}
