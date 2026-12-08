import { Global, Module } from '@nestjs/common';
import { AuthorizationPolicyService } from './authorization-policy.service';

@Global()
@Module({
  providers: [AuthorizationPolicyService],
  exports: [AuthorizationPolicyService],
})
export class AuthorizationPolicyModule {}
