import { Module } from '@nestjs/common';
import {
  AVATAR_OBJECT_STORAGE_PORT,
  S3AvatarStorageAdapter,
} from '../../common/storage/avatar-storage.port';
import { AuthModule } from '../auth/auth.module';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';

@Module({
  imports: [AuthModule],
  controllers: [UsersController],
  providers: [
    UsersService,
    {
      provide: AVATAR_OBJECT_STORAGE_PORT,
      useClass: S3AvatarStorageAdapter,
    },
  ],
  exports: [UsersService],
})
export class UsersModule {}
