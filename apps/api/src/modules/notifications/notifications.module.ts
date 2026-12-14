import { Global, Module } from '@nestjs/common';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { AuthModule } from '../auth/auth.module';
import { ChatModule } from '../chat/chat.module';
import { DeviceTokenService } from './device-token.service';
import { MailModuleEmailNotificationProvider } from './email-notification.provider';
import { FirebaseFcmPushProvider } from './firebase-fcm.provider';
import { NotificationDeliveryService } from './notification-delivery.service';
import { NotificationEventConsumerService } from './notification-event-consumer.service';
import {
  EMAIL_NOTIFICATION_PROVIDER_PORT,
  PUSH_NOTIFICATION_PROVIDER_PORT,
  REALTIME_NOTIFICATION_PROVIDER_PORT,
} from './notification-providers.ports';
import { NotificationQueueService } from './notification-queue.service';
import { NotificationReconciliationService } from './notification-reconciliation.service';
import { NotificationRoutingService } from './notification-routing.service';
import { NotificationTemplateService } from './notification-template.service';
import { NotificationsController } from './notifications.controller';
import { NotificationsGateway } from './notifications.gateway';
import { NotificationsService } from './notifications.service';

@Global()
@Module({
  imports: [AuthModule, ChatModule],
  controllers: [NotificationsController],
  providers: [
    JwtAuthGuard,
    NotificationTemplateService,
    NotificationRoutingService,
    DeviceTokenService,
    FirebaseFcmPushProvider,
    MailModuleEmailNotificationProvider,
    NotificationsGateway,
    {
      provide: PUSH_NOTIFICATION_PROVIDER_PORT,
      useExisting: FirebaseFcmPushProvider,
    },
    {
      provide: EMAIL_NOTIFICATION_PROVIDER_PORT,
      useExisting: MailModuleEmailNotificationProvider,
    },
    {
      provide: REALTIME_NOTIFICATION_PROVIDER_PORT,
      useExisting: NotificationsGateway,
    },
    NotificationDeliveryService,
    NotificationEventConsumerService,
    NotificationQueueService,
    NotificationReconciliationService,
    NotificationsService,
  ],
  exports: [
    NotificationTemplateService,
    NotificationRoutingService,
    DeviceTokenService,
    NotificationDeliveryService,
    NotificationEventConsumerService,
    NotificationQueueService,
    NotificationReconciliationService,
    NotificationsService,
    PUSH_NOTIFICATION_PROVIDER_PORT,
    EMAIL_NOTIFICATION_PROVIDER_PORT,
    REALTIME_NOTIFICATION_PROVIDER_PORT,
  ],
})
export class NotificationsModule {}
