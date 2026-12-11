import { Module } from '@nestjs/common';
import { ReportEntitlements, ScanAccess } from './scan-access';
import { ScansController } from './scans.controller';
import { ScansService } from './scans.service';
import { InferenceClient } from './inference.client';
import { ScanWorker } from './scan-worker';

@Module({
  controllers: [ScansController],
  exports: [ScanAccess],
  providers: [
    ScansService,
    InferenceClient,
    ScanWorker,
    ScanAccess,
    { provide: ReportEntitlements, useExisting: ScanAccess },
  ],
})
export class ScansModule {}
