import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ConsultationType, DoctorVerificationStatus, Gender, LocaleCode } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { IsIanaTimeZone } from '../../users/dto/users.dto';
import { IsPastCalendarDate } from '../../patients/dto/patients.dto';

const trimString = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

export type DoctorDirectorySortOption = 'top_rated' | 'best_price' | 'experience';

export class UpdateDoctorProfileDto {
  @ApiPropertyOptional({ example: '1986-05-10' })
  @IsOptional()
  @IsDateString()
  @IsPastCalendarDate()
  dateOfBirth?: string;

  @ApiPropertyOptional({ enum: Gender, example: Gender.female })
  @IsOptional()
  @IsEnum(Gender)
  gender?: Gender;

  @ApiPropertyOptional({ example: 'Dermatology', maxLength: 100 })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  specialty?: string;

  @ApiPropertyOptional({
    nullable: true,
    example: 'Board-certified dermatologist focused on nail and skin conditions.',
  })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(2000)
  bio?: string | null;

  @ApiPropertyOptional({ example: 8, minimum: 0, maximum: 70 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(70)
  yearsExperience?: number;

  @ApiPropertyOptional({ nullable: true, example: 'MSc in Dermatology' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(150)
  medicalDegree?: string | null;

  @ApiPropertyOptional({ nullable: true, example: 'Cairo University' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(200)
  university?: string | null;

  @ApiPropertyOptional({ nullable: true, example: 'EG-DERM-2026-881' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(100)
  licenseNumber?: string | null;

  @ApiPropertyOptional({ nullable: true, example: '2028-12-31' })
  @IsOptional()
  @IsDateString()
  licenseExpiresAt?: string | null;

  @ApiPropertyOptional({ nullable: true, example: 'Maadi Nail & Skin Clinic' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(200)
  clinicName?: string | null;

  @ApiPropertyOptional({ nullable: true, example: 'Cairo' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(100)
  clinicCity?: string | null;

  @ApiPropertyOptional({ nullable: true, example: '12 Road 9, Maadi, Cairo' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(500)
  clinicAddress?: string | null;

  @ApiPropertyOptional({ example: 250, minimum: 0, maximum: 50000 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(50000)
  videoFeeEgp?: number;

  @ApiPropertyOptional({ example: 250, minimum: 0, maximum: 50000 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(50000)
  chatFeeEgp?: number;

  @ApiPropertyOptional({ example: 500, minimum: 0, maximum: 50000 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(50000)
  clinicFeeEgp?: number;

  @ApiPropertyOptional({ enum: [15, 30, 45], example: 30 })
  @IsOptional()
  @IsInt()
  @IsIn([15, 30, 45])
  sessionDurationMin?: number;
}

export class AvailabilitySlotDto {
  @ApiProperty({
    example: 0,
    description: 'Day of week: 0=Sunday .. 6=Saturday',
    minimum: 0,
    maximum: 6,
  })
  @IsInt()
  @Min(0)
  @Max(6)
  dayOfWeek!: number;

  @ApiProperty({ example: '16:00', description: '24-hour HH:mm start time' })
  @IsString()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, { message: 'startTime must be in HH:mm 24-hour format' })
  startTime!: string;

  @ApiProperty({
    example: '21:00',
    description: '24-hour HH:mm end time (must be after startTime)',
  })
  @IsString()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, { message: 'endTime must be in HH:mm 24-hour format' })
  endTime!: string;

  @ApiPropertyOptional({ example: true, default: true })
  @IsOptional()
  @IsBoolean()
  isAvailable?: boolean;
}

export class UpdateDoctorAvailabilityDto {
  @ApiPropertyOptional({
    example: 'Africa/Cairo',
    description: 'Optional valid IANA timezone for doctor schedule display',
  })
  @IsOptional()
  @Transform(trimString)
  @IsIanaTimeZone()
  @MaxLength(50)
  timezone?: string;

  @ApiProperty({ type: [AvailabilitySlotDto] })
  @IsArray()
  @ArrayMaxSize(42)
  @ValidateNested({ each: true })
  @Type(() => AvailabilitySlotDto)
  slots!: AvailabilitySlotDto[];
}

export class ListDoctorsQueryDto {
  @ApiPropertyOptional({ description: 'Search by doctor name, specialty, clinic name, or city' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(100)
  q?: string;

  @ApiPropertyOptional({ example: 'Dermatology' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(100)
  specialty?: string;

  @ApiPropertyOptional({ enum: ConsultationType, example: ConsultationType.video })
  @IsOptional()
  @IsEnum(ConsultationType)
  consultationType?: ConsultationType;

  @ApiPropertyOptional({ example: 'Cairo', description: 'Filter by clinic city or address' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(100)
  location?: string;

  @ApiPropertyOptional({ example: 100, minimum: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  minFee?: number;

  @ApiPropertyOptional({ example: 600, minimum: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  maxFee?: number;

  @ApiPropertyOptional({ example: 4.5, minimum: 0, maximum: 5 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(5)
  minRating?: number;

  @ApiPropertyOptional({
    example: true,
    description: 'Filter doctors available today (Cairo GMT+2)',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  availableToday?: boolean;

  @ApiPropertyOptional({
    enum: ['top_rated', 'best_price', 'experience'],
    default: 'top_rated',
  })
  @IsOptional()
  @IsIn(['top_rated', 'best_price', 'experience'])
  sort?: DoctorDirectorySortOption;

  @ApiPropertyOptional({ example: 1, default: 1, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ example: 10, default: 10, minimum: 1, maximum: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;
}

// ----------------------------------------------------------------------------
// Response DTOs
// ----------------------------------------------------------------------------

export class AvailabilitySlotResponseDto {
  @ApiProperty({ example: 'd290f1ee-6c54-4b01-90e6-d701748f0851' })
  id!: string;

  @ApiProperty({ example: 0 })
  dayOfWeek!: number;

  @ApiProperty({ example: '16:00' })
  startTime!: string;

  @ApiProperty({ example: '21:00' })
  endTime!: string;

  @ApiProperty({ example: true })
  isAvailable!: boolean;
}

export class DoctorFeesDto {
  @ApiProperty({ example: 250 })
  videoFeeEgp!: number;

  @ApiProperty({ example: 250 })
  chatFeeEgp!: number;

  @ApiProperty({ example: 500 })
  clinicFeeEgp!: number;

  @ApiProperty({ example: 30 })
  sessionDurationMin!: number;
}

export class DoctorDashboardStatsDto {
  @ApiProperty({ example: 120 })
  patientsCount!: number;

  @ApiProperty({ example: 4 })
  pendingScansCount!: number;

  @ApiProperty({ example: 6 })
  todayVisitsCount!: number;
}

export class DoctorOwnProfileResponseDto {
  @ApiProperty()
  userId!: string;

  @ApiProperty()
  email!: string;

  @ApiProperty()
  fullName!: string;

  @ApiPropertyOptional({ nullable: true })
  phone!: string | null;

  @ApiPropertyOptional({ nullable: true })
  avatarKey!: string | null;

  @ApiPropertyOptional({ nullable: true })
  avatarUrl!: string | null;

  @ApiPropertyOptional({ nullable: true })
  avatarUrlExpiresInSec?: number | null;

  @ApiProperty({ enum: LocaleCode })
  locale!: LocaleCode;

  @ApiProperty()
  timezone!: string;

  @ApiPropertyOptional({ nullable: true })
  dateOfBirth!: string | null;

  @ApiPropertyOptional({ enum: Gender, nullable: true })
  gender!: Gender | null;

  @ApiProperty()
  specialty!: string;

  @ApiPropertyOptional({ nullable: true })
  bio!: string | null;

  @ApiProperty()
  yearsExperience!: number;

  @ApiPropertyOptional({ nullable: true })
  medicalDegree!: string | null;

  @ApiPropertyOptional({ nullable: true })
  university!: string | null;

  @ApiPropertyOptional({ nullable: true })
  licenseNumber!: string | null;

  @ApiPropertyOptional({ nullable: true })
  licenseExpiresAt!: string | null;

  @ApiProperty({ enum: DoctorVerificationStatus })
  verificationStatus!: DoctorVerificationStatus;

  @ApiPropertyOptional({ nullable: true })
  verificationNotes!: string | null;

  @ApiPropertyOptional({ nullable: true })
  verifiedAt!: Date | null;

  @ApiPropertyOptional({ nullable: true })
  clinicName!: string | null;

  @ApiPropertyOptional({ nullable: true })
  clinicCity!: string | null;

  @ApiPropertyOptional({ nullable: true })
  clinicAddress!: string | null;

  @ApiProperty({ type: DoctorFeesDto })
  fees!: DoctorFeesDto;

  @ApiProperty({ example: 4.9 })
  ratingAvg!: number;

  @ApiProperty({ example: 86 })
  ratingCount!: number;

  @ApiProperty({ example: true })
  hasActiveProSubscription!: boolean;

  @ApiProperty({ example: true })
  isProfileComplete!: boolean;

  @ApiProperty({ type: DoctorDashboardStatsDto })
  stats!: DoctorDashboardStatsDto;

  @ApiProperty({ type: [AvailabilitySlotResponseDto] })
  availability!: AvailabilitySlotResponseDto[];

  @ApiProperty()
  updatedAt!: Date;
}

export class PublicDoctorReviewDto {
  @ApiProperty({ example: 'Omar K.' })
  authorDisplay!: string;

  @ApiProperty({ example: 5 })
  rating!: number;

  @ApiPropertyOptional({ nullable: true })
  comment!: string | null;

  @ApiProperty()
  createdAt!: Date;
}

export class PublicDoctorSummaryDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  fullName!: string;

  @ApiPropertyOptional({ nullable: true, description: 'Short-lived presigned avatar URL' })
  avatarUrl!: string | null;

  @ApiProperty()
  specialty!: string;

  @ApiPropertyOptional({ nullable: true })
  bio!: string | null;

  @ApiProperty()
  yearsExperience!: number;

  @ApiPropertyOptional({ nullable: true })
  medicalDegree!: string | null;

  @ApiPropertyOptional({ nullable: true })
  university!: string | null;

  @ApiProperty({ example: true })
  verified!: boolean;

  @ApiPropertyOptional({ nullable: true })
  clinicName!: string | null;

  @ApiPropertyOptional({ nullable: true })
  clinicCity!: string | null;

  @ApiPropertyOptional({ nullable: true })
  clinicAddress!: string | null;

  @ApiProperty({ type: [String], example: ['video', 'chat', 'clinic'] })
  supportedConsultationTypes!: ConsultationType[];

  @ApiProperty({ type: DoctorFeesDto })
  fees!: DoctorFeesDto;

  @ApiProperty({ example: 4.9 })
  ratingAvg!: number;

  @ApiProperty({ example: 200 })
  ratingCount!: number;

  @ApiProperty({ type: [AvailabilitySlotResponseDto] })
  availability!: AvailabilitySlotResponseDto[];
}

export class PublicDoctorDetailDto extends PublicDoctorSummaryDto {
  @ApiProperty()
  timezone!: string;

  @ApiProperty({ type: [PublicDoctorReviewDto] })
  recentReviews!: PublicDoctorReviewDto[];
}

export class PaginationMetaDto {
  @ApiProperty({ example: 1 })
  page!: number;

  @ApiProperty({ example: 10 })
  limit!: number;

  @ApiProperty({ example: 1 })
  total!: number;

  @ApiProperty({ example: 1 })
  totalPages!: number;
}

export class PaginatedDoctorsResponseDto {
  @ApiProperty({ type: [PublicDoctorSummaryDto] })
  items!: PublicDoctorSummaryDto[];

  @ApiProperty({ type: PaginationMetaDto })
  meta!: PaginationMetaDto;
}
