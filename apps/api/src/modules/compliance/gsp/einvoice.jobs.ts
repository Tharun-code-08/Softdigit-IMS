import { InjectQueue, OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import type { Job, Queue } from 'bullmq';
import type { EventConsumer } from '../../../common/event-platform/event-bus';
import type { EventEnvelope } from '../../../common/event-platform/event-envelope';
import { runJobAsCompany } from '../../../common/tenant/job-tenant';
import { PrismaService } from '../../../prisma/prisma.service';
import { EINVOICE_REQUESTED } from '../../accounting/posting/einvoice-request.service';
import { EinvoiceService } from './einvoice.service';

export const EINVOICE_QUEUE = 'einvoice';
/** Attempts per request when the portal or network is unavailable: 30 s, 1, 2 and 4 minutes apart. */
export const EINVOICE_ATTEMPTS = 5;

export type EinvoiceJob = { einvoiceId: string };

/**
 * Turns each `einvoice.requested` event into a job. The relay calls consumers inside its claim transaction, so this only
 * queues; the job (one per event, by its id) calls the provider.
 */
@Injectable()
export class EinvoiceRequestedConsumer implements EventConsumer {
  readonly name = 'einvoice-requested';

  constructor(@InjectQueue(EINVOICE_QUEUE) private readonly queue: Queue<EinvoiceJob>) {}

  handles(eventType: string): boolean {
    return eventType === EINVOICE_REQUESTED;
  }

  async handle(envelope: EventEnvelope): Promise<void> {
    const einvoiceId = typeof envelope.payload.einvoiceId === 'string' ? envelope.payload.einvoiceId : envelope.aggregateId;
    await this.queue.add(
      'generate',
      { einvoiceId },
      { jobId: `einvoice-${envelope.eventId}`, attempts: EINVOICE_ATTEMPTS, backoff: { type: 'exponential', delay: 30_000 }, removeOnComplete: 1000, removeOnFail: 5000 },
    );
  }
}

/** Gets e-invoices their IRN, as the company whose e-invoice it is. */
@Processor(EINVOICE_QUEUE)
export class EinvoiceProcessor extends WorkerHost {
  private readonly logger = new Logger(EinvoiceProcessor.name);

  constructor(
    private readonly einvoices: EinvoiceService,
    private readonly prisma: PrismaService,
  ) {
    super();
  }

  process(job: Job<EinvoiceJob>) {
    return runJobAsCompany(
      'e-invoice',
      async () => (await this.prisma.einvoiceDocument.findUnique({ where: { id: job.data.einvoiceId }, select: { companyId: true } }))?.companyId,
      () => this.einvoices.process(job.data.einvoiceId, { finalAttempt: job.attemptsMade + 1 >= (job.opts.attempts ?? 1) }),
      this.logger,
    );
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job<EinvoiceJob> | undefined, err: Error) {
    this.logger.warn(`E-invoice job ${job?.id ?? '?'} failed (attempt ${job?.attemptsMade ?? '?'}): ${err.message}`);
  }
}
