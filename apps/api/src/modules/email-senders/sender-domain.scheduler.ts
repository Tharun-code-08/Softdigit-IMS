import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { Queue } from 'bullmq';
import { removeStaleJobSchedulers } from '../../common/queue/job-schedulers';
import { SENDER_DOMAIN_CHECK_CRON, SENDER_DOMAIN_QUEUE } from './own-domain.constants';

/** Registers the repeating check of own-domain DKIM status (every 10 minutes while anything is pending). */
@Injectable()
export class SenderDomainScheduler {
  private readonly logger = new Logger(SenderDomainScheduler.name);

  constructor(@InjectQueue(SENDER_DOMAIN_QUEUE) private readonly queue: Queue) {}

  async registerRepeatableJob() {
    await removeStaleJobSchedulers(this.queue, ['sender-domain-check']);
    await this.queue.upsertJobScheduler(
      'sender-domain-check',
      { pattern: SENDER_DOMAIN_CHECK_CRON },
      { name: 'check', data: {}, opts: { removeOnComplete: 10, removeOnFail: 10 } },
    );
    this.logger.log('Scheduled the own-domain check (every 10 minutes)');
  }
}
