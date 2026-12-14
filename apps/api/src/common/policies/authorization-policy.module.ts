import { EntitlementService } from '../../modules/subscriptions/entitlement.service';
import { SubscriptionClock } from '../../modules/subscriptions/subscription-policy';
import { Global, Module } from '@nestjs/common';
import { AuthorizationPolicyService } from './authorization-policy.service';

@Global()
@Module({
  providers: [AuthorizationPolicyService, SubscriptionClock, EntitlementService],
  exports: [AuthorizationPolicyService, SubscriptionClock, EntitlementService],
})
export class AuthorizationPolicyModule {}
