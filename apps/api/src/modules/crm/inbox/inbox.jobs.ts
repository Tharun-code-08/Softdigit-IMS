import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { removeStaleJobSchedulers } from '../../../common/queue/job-schedulers';
import { TenantContext } from '../../../common/tenant/tenant-context';
import { EmailCaptureService } from './email-capture.service';
import { WaCaptureService } from './wa-capture.service';

export const INBOX_QUEUE = 'crm-inbox';
const JOB_ID = 'crm-inbox-sweep';

@Injectable()
export class InboxScheduler implements OnApplicationBootstrap {
  private readonly logger = new Logger(InboxScheduler.name);

  constructor(@InjectQueue(INBOX_QUEUE) private readonly queue: Queue) {}

  async onApplicationBootstrap(): Promise<void> {
    try {
      await removeStaleJobSchedulers(this.queue, [JOB_ID]);
      await this.queue.upsertJobScheduler(JOB_ID, { every: 60_000 }, { name: JOB_ID, data: {}, opts: { removeOnComplete: { count: 10 }, removeOnFail: { age: 7 * 86_400 } } });
    } catch (error) {
      this.logger.error(`The sweep of the CRM inbox was not scheduled: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

/** Takes up messages that were saved and not worked through. */
@Processor(INBOX_QUEUE)
export class InboxProcessor extends WorkerHost {
  constructor(
    private readonly capture: WaCaptureService,
    private readonly mail: EmailCaptureService,
  ) {
    super();
  }

  process() {
    // To find the companies with messages waiting. Each company's are then worked on as that company.
    return TenantContext.runWithSystemAccess(async () => {
      await this.capture.sweep();
      await this.mail.sweep();
    });
  }
}
