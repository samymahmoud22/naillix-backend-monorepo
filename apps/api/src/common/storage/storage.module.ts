import { Global, Module } from '@nestjs/common';
import {
  ClamAvMalwareScannerAdapter,
  MALWARE_SCANNER_PORT,
  NoopUnconfiguredMalwareScannerAdapter,
} from './malware-scanner.port';
import { StorageService } from './storage.service';

@Global()
@Module({
  providers: [
    StorageService,
    ClamAvMalwareScannerAdapter,
    NoopUnconfiguredMalwareScannerAdapter,
    {
      provide: MALWARE_SCANNER_PORT,
      useExisting: ClamAvMalwareScannerAdapter,
    },
  ],
  exports: [StorageService, MALWARE_SCANNER_PORT],
})
export class StorageModule {}
