import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { CacheModule } from '../../common/cache/cache.module';
import { TenantConfigModule } from '../../common/config/config.module';
import { NotificationsProcessor } from './notifications.processor';
import { NotificationsService } from './notifications.service';
import { NotificationService } from './services/notification.service';
import { NotificationPreferenceService } from './services/notification-preference.service';
import { NotificationController } from './notifications.controller';
import { PUSH_QUEUE, PushProcessor, PushService } from './push/push.service';

@Module({
  // TenantConfigModule: whether a company has the CRM on, before something of it is told.
  // CacheModule: what a phone rang for in the last hour.
  imports: [TenantConfigModule, CacheModule, BullModule.registerQueue({ name: 'notifications' }), BullModule.registerQueue({ name: PUSH_QUEUE })],
  providers: [
    // Legacy queue-based delivery (used by alerts/email flows).
    NotificationsProcessor,
    NotificationsService,
    // Sprint 3: persisted in-app notifications + per-user preferences.
    NotificationService,
    NotificationPreferenceService,
    // Mobile A12: pushes to the phone app through Expo (off unless PUSH_PROVIDER=expo).
    PushService,
    PushProcessor,
  ],
  controllers: [NotificationController],
  exports: [NotificationsService, NotificationService, NotificationPreferenceService, PushService],
})
export class NotificationsModule {}
