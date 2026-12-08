import { Global, Module } from '@nestjs/common';
import {
  MALWARE_SCANNER_PORT,
  NoopUnconfiguredMalwareScannerAdapter,
} from './malware-scanner.port';
import { StorageService } from './storage.service';

@Global()
@Module({
  providers: [
    StorageService,
    NoopUnconfiguredMalwareScannerAdapter,
    {
      provide: MALWARE_SCANNER_PORT,
      useExisting: NoopUnconfiguredMalwareScannerAdapter,
    },
  ],
  exports: [StorageService, MALWARE_SCANNER_PORT],
})
export class StorageModule {}
