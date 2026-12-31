import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, type OnApplicationBootstrap, type OnModuleInit } from '@nestjs/common';
import type { Job, Queue } from 'bullmq';
import { EventBus, type EventConsumer } from '../../../common/event-platform/event-bus';
import type { EventEnvelope } from '../../../common/event-platform/event-envelope';
import { removeStaleJobSchedulers } from '../../../common/queue/job-schedulers';
import { runJobAsCompany } from '../../../common/tenant/job-tenant';
import { TenantContext } from '../../../common/tenant/tenant-context';
import { QUOTATION_STATUS_EVENT } from '../../sales-quotations/deal-news';
import { DealQuotationsService, type QuotationNews } from './deal-quotations.service';

export const DEAL_QUOTATION_QUEUE = 'crm-deal-quotations';
const EXPIRE = 'crm-deal-quotations-expired';

/**
 * Queues the news of a deal's quotation. The relay calls consumers inside its claim transaction, so this only queues;
 * one job per event, by its id.
 */
@Injectable()
export class DealQuotationConsumer implements EventConsumer, OnModuleInit, OnApplicationBootstrap {
  readonly name = 'crm-deal-quotations';
  private readonly logger = new Logger(DealQuotationConsumer.name);

  constructor(
    @InjectQueue(DEAL_QUOTATION_QUEUE) private readonly queue: Queue,
    private readonly bus: EventBus,
  ) {}

  onModuleInit(): void {
    this.bus.register(this);
  }

  /** Once an hour: quotations that ran out. */
  async onApplicationBootstrap(): Promise<void> {
    try {
      await removeStaleJobSchedulers(this.queue, [EXPIRE]);
      await this.queue.upsertJobScheduler(EXPIRE, { every: 3_600_000 }, { name: EXPIRE, data: {}, opts: { removeOnComplete: { count: 10 }, removeOnFail: { age: 7 * 86_400 } } });
    } catch (error) {
      this.logger.error(`The check for expired quotations was not scheduled: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  handles(eventType: string): boolean {
    return eventType === QUOTATION_STATUS_EVENT;
  }

  async handle(envelope: EventEnvelope): Promise<void> {
    const data = { ...envelope.payload, companyId: envelope.companyId, eventId: envelope.eventId };
    await this.queue.add('news', data, { jobId: `deal-quote-${envelope.eventId}`, attempts: 5, backoff: { type: 'exponential', delay: 5_000 }, removeOnComplete: 1000, removeOnFail: 5000 });
  }
}

@Processor(DEAL_QUOTATION_QUEUE)
export class DealQuotationProcessor extends WorkerHost {
  private readonly logger = new Logger(DealQuotationProcessor.name);

  constructor(private readonly quotations: DealQuotationsService) {
    super();
  }

  process(job: Job<QuotationNews>) {
    // To find the companies. Each company's deals are written as that company.
    if (job.name === EXPIRE) return TenantContext.runWithSystemAccess(() => this.quotations.expire());
    return runJobAsCompany('deal quotation', () => job.data.companyId, () => this.quotations.apply(job.data), this.logger);
  }
}
