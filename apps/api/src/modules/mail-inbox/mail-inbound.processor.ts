import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import { TenantContext } from '../../common/tenant/tenant-context';
import { MAIL_INBOUND_QUEUE } from './mail-inbound.rules';
import { MailInboundService, type InboundMailJob } from './mail-inbound.service';

/**
 * Reads received mail in the background, so the webhook can answer Amazon at once. Starts
 * with system access (the message names an address, not a company); the service then writes
 * each copy as the workspace it is for. A failure is retried by the queue.
 */
@Processor(MAIL_INBOUND_QUEUE)
export class MailInboundProcessor extends WorkerHost {
  private readonly logger = new Logger(MailInboundProcessor.name);

  constructor(private readonly inbound: MailInboundService) {
    super();
  }

  process(job: Job<InboundMailJob>) {
    return TenantContext.runWithSystemAccess(() => this.inbound.ingest(job.data));
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job<InboundMailJob> | undefined, err: Error) {
    this.logger.error(`Received mail ${job?.data?.providerMessageId ?? '?'} not read (attempt ${job?.attemptsMade ?? '?'}): ${err.message}`);
  }
}
