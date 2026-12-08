import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { DoctorVerificationStatus, LocaleCode, UserRole, UserStatus } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  Equals,
  IsBoolean,
  IsEmail,
  IsEnum,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  Length,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

const normalizeEmail = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim().toLowerCase() : value;

const trimString = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

export type PublicRegistrableRole = 'patient' | 'doctor';
export type ResendableOtpPurpose = 'email_verify' | 'password_reset';

export class RegisterDto {
  @ApiProperty({ example: 'patient.demo@naillix.test' })
  @Transform(normalizeEmail)
  @IsEmail()
  @MaxLength(255)
  email!: string;

  @ApiProperty({
    example: 'StrongPass#2026',
    description: 'Min 8 chars, uppercase, lowercase, and a number or symbol',
  })
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  password!: string;

  @ApiProperty({ example: 'StrongPass#2026' })
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  confirmPassword!: string;

  @ApiProperty({ example: 'Synthetic Patient' })
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  fullName!: string;

  @ApiProperty({
    enum: ['patient', 'doctor'],
    example: 'patient',
    description: 'Public registration only permits patient or doctor roles (never admin)',
  })
  @IsIn(['patient', 'doctor'])
  role!: PublicRegistrableRole;

  @ApiProperty({
    example: true,
    description: 'Must be true to accept Terms of Service and Privacy Policy',
  })
  @IsBoolean()
  @Equals(true, { message: 'You must accept the Terms of Service and Privacy Policy' })
  acceptTerms!: boolean;

  @ApiPropertyOptional({ example: '+201000000099' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(30)
  phone?: string;

  @ApiPropertyOptional({ enum: LocaleCode, example: LocaleCode.en })
  @IsOptional()
  @IsEnum(LocaleCode)
  locale?: LocaleCode;

  @ApiPropertyOptional({
    example: 'Dermatology',
    description: 'Optional initial specialty when registering as a doctor',
  })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(100)
  specialty?: string;
}

export class VerifyEmailDto {
  @ApiProperty({ example: 'patient.demo@naillix.test' })
  @Transform(normalizeEmail)
  @IsEmail()
  @MaxLength(255)
  email!: string;

  @ApiProperty({ example: '123456', description: 'Six-digit email verification code' })
  @Transform(trimString)
  @IsString()
  @Matches(/^\d{6}$/, { message: 'Verification code must be a 6-digit number' })
  code!: string;
}

export class ResendOtpDto {
  @ApiProperty({ example: 'patient.demo@naillix.test' })
  @Transform(normalizeEmail)
  @IsEmail()
  @MaxLength(255)
  email!: string;

  @ApiProperty({ enum: ['email_verify', 'password_reset'], example: 'email_verify' })
  @IsIn(['email_verify', 'password_reset'])
  purpose!: ResendableOtpPurpose;
}

export class LoginDto {
  @ApiProperty({ example: 'patient.demo@naillix.test' })
  @Transform(normalizeEmail)
  @IsEmail()
  @MaxLength(255)
  email!: string;

  @ApiProperty({ example: 'StrongPass#2026' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(256)
  password!: string;

  @ApiPropertyOptional({ example: false, default: false })
  @IsOptional()
  @IsBoolean()
  rememberMe?: boolean;
}

export class RefreshTokenDto {
  @ApiProperty({ description: 'Opaque single-use refresh token' })
  @IsString()
  @IsNotEmpty()
  @Length(32, 256)
  refreshToken!: string;
}

export class LogoutDto {
  @ApiPropertyOptional({
    description: 'Optional refresh token to revoke alongside current session',
  })
  @IsOptional()
  @IsString()
  @Length(32, 256)
  refreshToken?: string;
}

export class ForgotPasswordDto {
  @ApiProperty({ example: 'patient.demo@naillix.test' })
  @Transform(normalizeEmail)
  @IsEmail()
  @MaxLength(255)
  email!: string;
}

export class VerifyResetOtpDto {
  @ApiProperty({ example: 'patient.demo@naillix.test' })
  @Transform(normalizeEmail)
  @IsEmail()
  @MaxLength(255)
  email!: string;

  @ApiProperty({ example: '123456' })
  @Transform(trimString)
  @IsString()
  @Matches(/^\d{6}$/, { message: 'Verification code must be a 6-digit number' })
  code!: string;
}

export class ResetPasswordDto {
  @ApiPropertyOptional({
    description: 'Single-use password reset token returned by POST /auth/verify-reset-otp',
  })
  @IsOptional()
  @IsString()
  @Length(20, 256)
  resetToken?: string;

  @ApiPropertyOptional({
    example: 'patient.demo@naillix.test',
    description: 'Required when resetting directly with email + 6-digit OTP code',
  })
  @IsOptional()
  @Transform(normalizeEmail)
  @IsEmail()
  @MaxLength(255)
  email?: string;

  @ApiPropertyOptional({
    example: '123456',
    description: 'Required when resetting directly without resetToken',
  })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @Matches(/^\d{6}$/, { message: 'Verification code must be a 6-digit number' })
  code?: string;

  @ApiProperty({ example: 'NewStrongPass#2027' })
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  newPassword!: string;

  @ApiProperty({ example: 'NewStrongPass#2027' })
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  confirmPassword!: string;
}

export class ChangePasswordDto {
  @ApiProperty({ example: 'StrongPass#2026' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(256)
  currentPassword!: string;

  @ApiProperty({ example: 'UpdatedPass#2027' })
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  newPassword!: string;

  @ApiProperty({ example: 'UpdatedPass#2027' })
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  confirmPassword!: string;
}

export class OAuthLoginDto {
  @ApiProperty({ description: 'OIDC identity token issued by Google or Apple' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(8192)
  idToken!: string;

  @ApiPropertyOptional({
    enum: ['patient', 'doctor'],
    description: 'Required when creating a brand-new account via OAuth (never admin)',
  })
  @IsOptional()
  @IsIn(['patient', 'doctor'])
  role?: PublicRegistrableRole;

  @ApiPropertyOptional({
    example: 'Synthetic OAuth User',
    description: 'Fallback full name (Apple only sends name on initial authorization)',
  })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(150)
  fullName?: string;

  @ApiPropertyOptional({ description: 'Expected raw nonce used during OIDC authorization' })
  @IsOptional()
  @IsString()
  @MaxLength(256)
  nonce?: string;

  @ApiPropertyOptional({ example: false, default: false })
  @IsOptional()
  @IsBoolean()
  rememberMe?: boolean;

  @ApiPropertyOptional({ enum: LocaleCode, example: LocaleCode.en })
  @IsOptional()
  @IsEnum(LocaleCode)
  locale?: LocaleCode;
}

// ----------------------------------------------------------------------------
// Response DTOs
// ----------------------------------------------------------------------------

export class AuthUserResponseDto {
  @ApiProperty({ example: 'd290f1ee-6c54-4b01-90e6-d701748f0851' })
  id!: string;

  @ApiProperty({ example: 'patient.demo@naillix.test' })
  email!: string;

  @ApiProperty({ example: 'Synthetic Patient' })
  fullName!: string;

  @ApiPropertyOptional({ nullable: true, example: '+201000000099' })
  phone!: string | null;

  @ApiPropertyOptional({ nullable: true, example: 'avatars/user-uuid/photo.jpg' })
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
}

export class RegisterResponseDto {
  @ApiProperty({
    example: 'Account created. Please check your email for the 6-digit verification code.',
  })
  message!: string;

  @ApiProperty({ example: true })
  verificationRequired!: true;

  @ApiProperty({ type: AuthUserResponseDto })
  user!: AuthUserResponseDto;
}

export class AuthTokensResponseDto {
  @ApiProperty({ example: 'Bearer' })
  tokenType!: 'Bearer';

  @ApiProperty({ description: 'Short-lived JWT access token' })
  accessToken!: string;

  @ApiProperty({ description: 'Single-use rotating refresh token' })
  refreshToken!: string;

  @ApiProperty({ example: 900 })
  expiresInSec!: number;

  @ApiProperty({ type: AuthUserResponseDto })
  user!: AuthUserResponseDto;
}

export class MessageResponseDto {
  @ApiProperty({ example: 'Operation completed successfully' })
  message!: string;
}

export class VerifyResetOtpResponseDto {
  @ApiProperty({ description: 'Short-lived single-use password reset token' })
  resetToken!: string;

  @ApiProperty({ example: 600 })
  expiresInSec!: number;
}

export class ActiveSessionResponseDto {
  @ApiProperty({ example: '8a1c0c56-9881-4430-9f5c-32eb0249982c' })
  id!: string;

  @ApiProperty({ nullable: true, example: '127.0.0.1' })
  ipAddress!: string | null;

  @ApiProperty({ nullable: true, example: 'Mozilla/5.0' })
  userAgent!: string | null;

  @ApiProperty({ example: '2026-12-08T18:00:00.000Z' })
  createdAt!: Date;

  @ApiProperty({ example: '2026-12-15T18:00:00.000Z' })
  expiresAt!: Date;

  @ApiProperty({ example: true })
  isCurrent!: boolean;
}
