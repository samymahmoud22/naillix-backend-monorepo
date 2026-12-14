import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { DevicePlatform, LocaleCode, NotificationCategory } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

const trimString = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

export class ListNotificationsQueryDto {
  @ApiPropertyOptional({
    description: 'Opaque base64url cursor returned as nextCursor from the previous page',
  })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(200)
  cursor?: string;

  @ApiPropertyOptional({ example: 20, default: 20, minimum: 1, maximum: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;

  @ApiPropertyOptional({ enum: NotificationCategory })
  @IsOptional()
  @IsEnum(NotificationCategory)
  category?: NotificationCategory;

  @ApiPropertyOptional({ example: false })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === undefined ? undefined : value === true || value === 'true' || value === '1',
  )
  @IsBoolean()
  unreadOnly?: boolean;
}

export class RegisterDeviceTokenDto {
  @ApiProperty({
    example: 'fcm-device-registration-token-sample',
    description: 'Firebase Cloud Messaging registration token from Flutter / client SDK',
  })
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MinLength(16)
  @MaxLength(512)
  token!: string;

  @ApiProperty({ enum: DevicePlatform, example: DevicePlatform.android })
  @IsEnum(DevicePlatform)
  platform!: DevicePlatform;

  @ApiPropertyOptional({ example: 'Pixel 8 Pro' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(120)
  deviceLabel?: string;

  @ApiPropertyOptional({
    description: 'Optional previous FCM token to atomically deactivate during token rotation',
  })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MinLength(16)
  @MaxLength(512)
  previousToken?: string;
}

export class NotificationItemResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ enum: NotificationCategory })
  category!: NotificationCategory;

  @ApiProperty({ example: 'appointment.confirmed' })
  type!: string;

  @ApiProperty({ enum: LocaleCode })
  locale!: LocaleCode;

  @ApiProperty({ example: 'Appointment confirmed' })
  title!: string;

  @ApiProperty({
    example: 'Your appointment booking is confirmed. Open Naillix for schedule details.',
  })
  body!: string;

  @ApiPropertyOptional({ nullable: true, example: 'appointment' })
  resourceType!: string | null;

  @ApiPropertyOptional({ nullable: true })
  resourceId!: string | null;

  @ApiPropertyOptional({ nullable: true, example: 'naillix://appointments/uuid' })
  deepLink!: string | null;

  @ApiProperty({ example: false })
  isRead!: boolean;

  @ApiPropertyOptional({ nullable: true })
  readAt!: Date | null;

  @ApiProperty()
  createdAt!: Date;
}

export class NotificationListResponseDto {
  @ApiProperty({ type: [NotificationItemResponseDto] })
  items!: NotificationItemResponseDto[];

  @ApiPropertyOptional({ nullable: true })
  nextCursor!: string | null;

  @ApiProperty({ example: 3 })
  unreadCount!: number;
}

export class UnreadCountResponseDto {
  @ApiProperty({ example: 3 })
  unreadCount!: number;
}

export class MarkAllReadResponseDto {
  @ApiProperty({ example: 4 })
  updatedCount!: number;

  @ApiProperty({ example: 0 })
  unreadCount!: number;

  @ApiProperty()
  readAt!: string;
}

export class DeviceRegistrationResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ enum: DevicePlatform })
  platform!: DevicePlatform;

  @ApiPropertyOptional({ nullable: true })
  deviceLabel!: string | null;

  @ApiProperty({
    example: 'fcm-de...mple',
    description: 'Masked token preview; full push tokens are never returned by APIs',
  })
  tokenPreview!: string;

  @ApiProperty({ example: true })
  isActive!: boolean;

  @ApiProperty()
  lastSeenAt!: Date;

  @ApiProperty()
  createdAt!: Date;
}
