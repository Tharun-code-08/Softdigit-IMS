import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Job, Queue } from 'bullmq';
import type { EventConsumer } from '../../../common/event-platform/event-bus';
import type { EventEnvelope } from '../../../common/event-platform/event-envelope';
import { removeStaleJobSchedulers } from '../../../common/queue/job-schedulers';
import { TenantContext } from '../../../common/tenant/tenant-context';
import { WEBHOOK_EVENT_TYPES } from './webhook-events';
import { WebhooksService } from './webhooks.service';

export const WEBHOOK_DELIVERY_QUEUE = 'webhook-delivery';
export const WEBHOOK_DELIVERY_JOB_ID = 'webhook-delivery-tick';
/** How often due deliveries are sent (ms). */
export const WEBHOOK_DELIVERY_EVERY_MS_DEFAULT = 15_000;

/** B6.2b: turns platform events into webhook deliveries for the endpoints subscribed to them. */
@Injectable()
export class TenantWebhookConsumer implements EventConsumer {
  readonly name = 'tenant-webhooks';

  constructor(private readonly webhooks: WebhooksService) {}

  handles(eventType: string): boolean {
    return WEBHOOK_EVENT_TYPES.has(eventType);
  }

  async handle(envelope: EventEnvelope): Promise<void> {
    await TenantContext.runWithSystemAccess(() => this.webhooks.enqueue(envelope));
  }
}

/** Registers the delivery tick. On unless WEBHOOK_DELIVERY_ENABLED is 'false' or '0'. */
@Injectable()
export class WebhookDeliveryScheduler implements OnApplicationBootstrap {
  private readonly logger = new Logger(WebhookDeliveryScheduler.name);

  constructor(
    @InjectQueue(WEBHOOK_DELIVERY_QUEUE) private readonly queue: Queue,
    private readonly config: ConfigService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    const flag = String(this.config.get('WEBHOOK_DELIVERY_ENABLED') ?? '').trim().toLowerCase();
    if (['false', '0'].includes(flag)) {
      this.logger.log('Webhook delivery disabled via WEBHOOK_DELIVERY_ENABLED');
      await removeStaleJobSchedulers(this.queue, []).catch(() => undefined);
      return;
    }
    try {
      const every = Math.max(5_000, Number(this.config.get('WEBHOOK_DELIVERY_EVERY_MS') ?? WEBHOOK_DELIVERY_EVERY_MS_DEFAULT) || WEBHOOK_DELIVERY_EVERY_MS_DEFAULT);
      await removeStaleJobSchedulers(this.queue, [WEBHOOK_DELIVERY_JOB_ID]);
      await this.queue.upsertJobScheduler(WEBHOOK_DELIVERY_JOB_ID, { every }, { name: WEBHOOK_DELIVERY_JOB_ID, data: {}, opts: { removeOnComplete: { count: 100 }, removeOnFail: { age: 86_400 } } });
      this.logger.log(`Webhook delivery scheduled every ${every} ms`);
    } catch (err) {
      this.logger.error(`Failed to register webhook delivery: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}

/** Sends the deliveries due (with system access: deliveries of every company, each signed with its endpoint's secret). */
@Processor(WEBHOOK_DELIVERY_QUEUE)
export class WebhookDeliveryProcessor extends WorkerHost {
  constructor(private readonly webhooks: WebhooksService) {
    super();
  }

  process(_job: Job) {
    return TenantContext.runWithSystemAccess(() => this.webhooks.deliverDue());
  }
}
