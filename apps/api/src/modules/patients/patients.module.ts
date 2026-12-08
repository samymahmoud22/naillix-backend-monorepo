import { Module } from '@nestjs/common';
import {
  AVATAR_OBJECT_STORAGE_PORT,
  S3AvatarStorageAdapter,
} from '../../common/storage/avatar-storage.port';
import { PatientsController } from './patients.controller';
import { PatientsService } from './patients.service';

@Module({
  controllers: [PatientsController],
  providers: [
    PatientsService,
    {
      provide: AVATAR_OBJECT_STORAGE_PORT,
      useClass: S3AvatarStorageAdapter,
    },
  ],
  exports: [PatientsService],
})
export class PatientsModule {}
