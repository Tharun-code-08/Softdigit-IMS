import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { removeStaleJobSchedulers } from '../../../common/queue/job-schedulers';
import { TenantContext } from '../../../common/tenant/tenant-context';
import { PayslipFilesService } from './payslip-files.service';

export const PAYSLIP_FILES_QUEUE = 'hr-payslip-files';
const JOB_ID = 'hr-payslip-files-tick';
const EVERY_MS = 60_000;

/** Every minute, and at once after a release. What is missing stands in the database, so a lost job loses nothing. */
@Injectable()
export class PayslipFilesQueue implements OnApplicationBootstrap {
  private readonly logger = new Logger(PayslipFilesQueue.name);

  constructor(@InjectQueue(PAYSLIP_FILES_QUEUE) private readonly queue: Queue) {}

  async onApplicationBootstrap(): Promise<void> {
    try {
      await removeStaleJobSchedulers(this.queue, [JOB_ID]);
      await this.queue.upsertJobScheduler(JOB_ID, { every: EVERY_MS }, { name: JOB_ID, data: {}, opts: { removeOnComplete: { count: 20 }, removeOnFail: { age: 86_400 } } });
    } catch (error) {
      this.logger.error(`The PDFs of payslips were not scheduled: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /** After the transaction that gave payslips out. */
  async begin(): Promise<void> {
    await this.queue.add('released', {}, { removeOnComplete: true, removeOnFail: { age: 86_400 } })
      .catch((error: unknown) => this.logger.warn(`The PDFs of payslips wait for the next minute: ${error instanceof Error ? error.message : String(error)}`));
  }
}

@Processor(PAYSLIP_FILES_QUEUE)
export class PayslipFilesProcessor extends WorkerHost {
  constructor(private readonly files: PayslipFilesService) {
    super();
  }

  process() {
    // To find the companies. The rest runs as each one of them.
    return TenantContext.runWithSystemAccess(() => this.files.run());
  }
}
