import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { Queue } from 'bullmq';
import { removeStaleJobSchedulers } from '../../common/queue/job-schedulers';
import { DOCUMENT_EMAIL_QUEUE, SWEEP_EVERY_CRON } from './document-email.constants';

@Injectable()
export class DocumentEmailScheduler {
  private readonly logger = new Logger(DocumentEmailScheduler.name);

  constructor(@InjectQueue(DOCUMENT_EMAIL_QUEUE) private readonly queue: Queue) {}

  async registerRepeatableJob() {
    await removeStaleJobSchedulers(this.queue, ['document-email-sweep']);
    await this.queue.upsertJobScheduler(
      'document-email-sweep',
      { pattern: SWEEP_EVERY_CRON },
      { name: 'sweep', data: {}, opts: { removeOnComplete: 10, removeOnFail: 10 } },
    );
    this.logger.log('Scheduled the email sweeper (every 5 minutes)');
  }
}
