import { Module } from '@nestjs/common';
import { ReportEntitlements, ScanAccess } from './scan-access';
import { ScansController } from './scans.controller';
import { DoctorScanReviewsController } from './doctor-scan-reviews.controller';
import { ScansService } from './scans.service';
import { ScanReviewsService } from './scan-reviews.service';
import { InferenceClient } from './inference.client';
import { ScanWorker } from './scan-worker';

@Module({
  controllers: [ScansController, DoctorScanReviewsController],
  exports: [ScanAccess, ScanReviewsService],
  providers: [
    ScansService,
    ScanReviewsService,
    InferenceClient,
    ScanWorker,
    ScanAccess,
    { provide: ReportEntitlements, useExisting: ScanAccess },
  ],
})
export class ScansModule {}
