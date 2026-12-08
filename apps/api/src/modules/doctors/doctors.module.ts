import { Module } from '@nestjs/common';
import {
  AVATAR_OBJECT_STORAGE_PORT,
  S3AvatarStorageAdapter,
} from '../../common/storage/avatar-storage.port';
import { DoctorsController } from './doctors.controller';
import { DoctorsService } from './doctors.service';

@Module({
  controllers: [DoctorsController],
  providers: [
    DoctorsService,
    {
      provide: AVATAR_OBJECT_STORAGE_PORT,
      useClass: S3AvatarStorageAdapter,
    },
  ],
  exports: [DoctorsService],
})
export class DoctorsModule {}
