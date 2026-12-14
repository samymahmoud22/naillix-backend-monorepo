import { Module } from '@nestjs/common';
import { PaymentsModule } from '../payments/payments.module';
import { PlansService } from './plans.service';
import { LifecycleService } from './lifecycle.service';
import { SubscriptionCheckoutService } from './subscription-checkout.service';
import { SubscriptionRecovery } from './subscription-recovery';
import {
  PlanAdminController,
  PlansController,
  SubscriptionsController,
} from './subscriptions.controller';
@Module({
  imports: [PaymentsModule],
  providers: [LifecycleService, PlansService, SubscriptionCheckoutService, SubscriptionRecovery],
  controllers: [PlanAdminController, PlansController, SubscriptionsController],
})
export class SubscriptionsModule {}
