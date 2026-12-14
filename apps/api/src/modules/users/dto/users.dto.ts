import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  DoctorVerificationStatus,
  LocaleCode,
  OAuthProvider,
  UserRole,
  UserStatus,
} from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateBy,
  ValidateNested,
  ValidationOptions,
} from 'class-validator';

const trimString = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

export function IsIanaTimeZone(validationOptions?: ValidationOptions): PropertyDecorator {
  return ValidateBy(
    {
      name: 'isIanaTimeZone',
      validator: {
        validate(value: unknown): boolean {
          if (typeof value !== 'string' || value.trim().length === 0) {
            return false;
          }
          try {
            Intl.DateTimeFormat(undefined, { timeZone: value.trim() });
            return true;
          } catch {
            return false;
          }
        },
        defaultMessage(): string {
          return 'timezone must be a valid IANA time zone identifier (e.g., Africa/Cairo)';
        },
      },
    },
    validationOptions,
  );
}

export class UpdateUserPersonalInfoDto {
  @ApiPropertyOptional({ example: 'Asem Shalaby', maxLength: 150 })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  fullName?: string;

  @ApiPropertyOptional({
    nullable: true,
    example: '+201001234567',
    description: 'Phone number in E.164 or local format; pass null to clear',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Matches(/^\+?[0-9\s-]{7,20}$/, {
    message: 'phone must be a valid phone number between 7 and 20 characters',
  })
  @MaxLength(30)
  phone?: string | null;

  @ApiPropertyOptional({ enum: LocaleCode, example: LocaleCode.ar })
  @IsOptional()
  @IsEnum(LocaleCode)
  locale?: LocaleCode;

  @ApiPropertyOptional({ example: 'Africa/Cairo' })
  @IsOptional()
  @Transform(trimString)
  @IsIanaTimeZone()
  @MaxLength(50)
  timezone?: string;
}

export class UpdateUserPreferencesDto {
  @ApiPropertyOptional({ enum: LocaleCode, example: LocaleCode.ar })
  @IsOptional()
  @IsEnum(LocaleCode)
  locale?: LocaleCode;

  @ApiPropertyOptional({ example: 'Africa/Cairo' })
  @IsOptional()
  @Transform(trimString)
  @IsIanaTimeZone()
  @MaxLength(50)
  timezone?: string;
}

export class UpdateAvatarMetadataDto {
  @ApiProperty({
    example: 'avatars/d290f1ee-6c54-4b01-90e6-d701748f0851/profile.jpg',
    description: 'Private object storage key scoped to current user ID',
  })
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  storageKey!: string;

  @ApiProperty({
    example: 'image/jpeg',
    enum: ['image/jpeg', 'image/png', 'image/webp'],
  })
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  mimeType!: string;

  @ApiProperty({ example: 245760, minimum: 1, maximum: 10485760 })
  @IsInt()
  @Min(1)
  @Max(10485760)
  fileSizeBytes!: number;
}

export class AdminAlertPreferencesDto {
  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @IsBoolean()
  newDoctorApplications?: boolean;

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @IsBoolean()
  failedPayments?: boolean;

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @IsBoolean()
  settlementReminders?: boolean;

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @IsBoolean()
  refundRequests?: boolean;

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @IsBoolean()
  productUpdates?: boolean;
}

export class UpdateNotificationPreferencesDto {
  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @IsBoolean()
  appointmentReminders?: boolean;

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @IsBoolean()
  doctorReplies?: boolean;

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @IsBoolean()
  scanResults?: boolean;

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @IsBoolean()
  planReminders?: boolean;

  @ApiPropertyOptional({ example: true, description: 'Doctor role only' })
  @IsOptional()
  @IsBoolean()
  consultationRequests?: boolean;

  @ApiPropertyOptional({ example: true, description: 'Doctor role only' })
  @IsOptional()
  @IsBoolean()
  patientMessages?: boolean;

  @ApiPropertyOptional({ example: true, description: 'Doctor role only' })
  @IsOptional()
  @IsBoolean()
  settlementUpdates?: boolean;

  @ApiPropertyOptional({ example: true, description: 'Optional email notifications toggle' })
  @IsOptional()
  @IsBoolean()
  emailEnabled?: boolean;

  @ApiPropertyOptional({ example: true, description: 'Optional push notifications toggle' })
  @IsOptional()
  @IsBoolean()
  pushEnabled?: boolean;

  @ApiPropertyOptional({ example: true, description: 'Optional in-app notifications toggle' })
  @IsOptional()
  @IsBoolean()
  inAppEnabled?: boolean;

  @ApiPropertyOptional({ type: AdminAlertPreferencesDto, description: 'Admin role only' })
  @IsOptional()
  @ValidateNested()
  @Type(() => AdminAlertPreferencesDto)
  adminAlerts?: AdminAlertPreferencesDto;
}

export class DeleteAccountDto {
  @ApiPropertyOptional({
    example: 'StrongPass#2026',
    description: 'Required for password-enabled accounts to confirm permanent deletion',
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(256)
  currentPassword?: string;

  @ApiPropertyOptional({
    enum: OAuthProvider,
    description:
      'Required for passwordless OAuth-only account deletion (TASK-04.3): identity provider for recent reauthentication',
  })
  @IsOptional()
  @IsEnum(OAuthProvider)
  reauthProvider?: OAuthProvider;

  @ApiPropertyOptional({
    description:
      'Fresh provider-issued OIDC ID token for passwordless OAuth account deletion (TASK-04.3)',
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(8192)
  reauthIdToken?: string;

  @ApiPropertyOptional({
    description: 'Optional OIDC nonce bound to the recent reauthentication ID token',
  })
  @IsOptional()
  @IsString()
  @MaxLength(256)
  reauthNonce?: string;

  @ApiPropertyOptional({
    deprecated: true,
    description:
      'Deprecated: typed confirmation alone is no longer accepted for OAuth-only deletion',
  })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(20)
  confirmationText?: string;
}

// ----------------------------------------------------------------------------
// Response DTOs (Explicit field projection — zero sensitive metadata)
// ----------------------------------------------------------------------------

export class UserAccountResponseDto {
  @ApiProperty({ example: 'd290f1ee-6c54-4b01-90e6-d701748f0851' })
  id!: string;

  @ApiProperty({ example: 'patient.demo@naillix.test' })
  email!: string;

  @ApiProperty({ example: 'Synthetic Patient' })
  fullName!: string;

  @ApiPropertyOptional({ nullable: true, example: '+201001234567' })
  phone!: string | null;

  @ApiPropertyOptional({ nullable: true, example: 'avatars/user-uuid/profile.jpg' })
  avatarUrl!: string | null;

  @ApiProperty({ enum: UserRole, example: UserRole.patient })
  role!: UserRole;

  @ApiProperty({ enum: UserStatus, example: UserStatus.active })
  status!: UserStatus;

  @ApiProperty({ example: true })
  emailVerified!: boolean;

  @ApiProperty({ enum: LocaleCode, example: LocaleCode.en })
  locale!: LocaleCode;

  @ApiProperty({ example: 'Africa/Cairo' })
  timezone!: string;

  @ApiPropertyOptional({
    enum: DoctorVerificationStatus,
    example: DoctorVerificationStatus.pending,
  })
  doctorVerificationStatus?: DoctorVerificationStatus;

  @ApiProperty({ example: '2026-12-08T18:00:00.000Z' })
  updatedAt!: Date;
}

export class UserPreferencesResponseDto {
  @ApiProperty({ enum: LocaleCode, example: LocaleCode.ar })
  locale!: LocaleCode;

  @ApiProperty({ example: 'Africa/Cairo' })
  timezone!: string;

  @ApiProperty({ example: '2026-12-08T18:00:00.000Z' })
  updatedAt!: Date;
}

export class NotificationPreferencesResponseDto {
  @ApiProperty({
    example: true,
    description: 'Account security & payment alerts always remain enabled per policy',
  })
  securityAndPaymentAlerts!: true;

  @ApiProperty({ example: true })
  appointmentReminders!: boolean;

  @ApiProperty({ example: true })
  doctorReplies!: boolean;

  @ApiProperty({ example: true })
  scanResults!: boolean;

  @ApiProperty({ example: true })
  planReminders!: boolean;

  @ApiProperty({ example: true })
  emailEnabled!: boolean;

  @ApiProperty({ example: true })
  pushEnabled!: boolean;

  @ApiProperty({ example: true })
  inAppEnabled!: boolean;

  @ApiPropertyOptional({ example: true })
  consultationRequests?: boolean;

  @ApiPropertyOptional({ example: true })
  patientMessages?: boolean;

  @ApiPropertyOptional({ example: true })
  settlementUpdates?: boolean;

  @ApiPropertyOptional({ type: Object })
  adminAlerts?: Record<string, boolean>;

  @ApiProperty({ example: '2026-12-08T18:00:00.000Z' })
  updatedAt!: Date;
}

export class DeleteAccountResponseDto {
  @ApiProperty({
    example: 'Your account has been deleted and all active sessions have been signed out.',
  })
  message!: string;

  @ApiProperty({ example: '2026-12-08T18:30:00.000Z' })
  deletedAt!: string;
}
