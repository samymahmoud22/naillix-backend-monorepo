import { Module } from '@nestjs/common';
import { AdminVerificationController } from './admin-verification.controller';
import { DoctorVerificationController } from './doctor-verification.controller';
import { DoctorVerificationService } from './doctor-verification.service';
import { VerificationNotificationsService } from './verification-notifications.service';
import { VerificationStatePolicy } from './verification-state.policy';

@Module({
  controllers: [DoctorVerificationController, AdminVerificationController],
  providers: [DoctorVerificationService, VerificationStatePolicy, VerificationNotificationsService],
  exports: [DoctorVerificationService, VerificationStatePolicy],
})
export class DoctorVerificationModule {}
