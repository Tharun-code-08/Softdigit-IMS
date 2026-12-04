import { BullModule } from '@nestjs/bullmq';
import { Module, OnModuleInit } from '@nestjs/common';
import { EventBus } from '../../common/event-platform/event-bus';
import { TenantConfigModule } from '../../common/config/config.module';
import { PrismaModule } from '../../prisma/prisma.module';
import { CacheModule } from '../../common/cache/cache.module';
import { SecurityAlertsService } from '../auth/security-alerts.service';
import { ApiKeysController } from './api-keys.controller';
import { ApiKeysService } from './api-keys.service';
import { TenantWebhookConsumer, WEBHOOK_DELIVERY_QUEUE, WebhookDeliveryProcessor, WebhookDeliveryScheduler } from './webhooks/webhook-delivery.jobs';
import { WebhooksController } from './webhooks/webhooks.controller';
import { WebhooksService } from './webhooks/webhooks.service';

/**
 * Module api-access: tenant API keys (B6.2a; JwtAuthGuard authenticates requests carrying a key through
 * ApiKeysService) and outbound webhooks (B6.2b; platform events become signed deliveries to the company's endpoints).
 */
@Module({
  imports: [PrismaModule, TenantConfigModule, CacheModule, BullModule.registerQueue({ name: WEBHOOK_DELIVERY_QUEUE })],
  controllers: [ApiKeysController, WebhooksController],
  providers: [ApiKeysService, SecurityAlertsService, WebhooksService, TenantWebhookConsumer, WebhookDeliveryScheduler, WebhookDeliveryProcessor],
  exports: [ApiKeysService, WebhooksService],
})
export class ApiAccessModule implements OnModuleInit {
  constructor(
    private readonly bus: EventBus,
    private readonly consumer: TenantWebhookConsumer,
  ) {}

  onModuleInit(): void {
    this.bus.register(this.consumer);
  }
}
