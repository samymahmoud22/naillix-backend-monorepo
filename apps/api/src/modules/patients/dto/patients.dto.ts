import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Gender, LocaleCode } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsDateString,
  IsEnum,
  IsOptional,
  IsString,
  MaxLength,
  ValidateBy,
  ValidationOptions,
} from 'class-validator';

const trimString = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

const trimStringArray = ({ value }: { value: unknown }): unknown => {
  if (!Array.isArray(value)) return value;
  const cleaned = value
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
  return Array.from(new Set(cleaned));
};

export function IsPastCalendarDate(validationOptions?: ValidationOptions): PropertyDecorator {
  return ValidateBy(
    {
      name: 'isPastCalendarDate',
      validator: {
        validate(value: unknown): boolean {
          if (typeof value !== 'string') return false;
          const parsed = new Date(value);
          if (Number.isNaN(parsed.getTime())) return false;
          const minDate = new Date('1900-01-01T00:00:00.000Z');
          return parsed >= minDate && parsed <= new Date();
        },
        defaultMessage(): string {
          return 'dateOfBirth must be a valid past calendar date (after 1900-01-01)';
        },
      },
    },
    validationOptions,
  );
}

export class UpdatePatientProfileDto {
  @ApiPropertyOptional({
    example: '1996-03-14',
    description: 'Date of birth in ISO YYYY-MM-DD format',
  })
  @IsOptional()
  @IsDateString()
  @IsPastCalendarDate()
  dateOfBirth?: string;

  @ApiPropertyOptional({ enum: Gender, example: Gender.male })
  @IsOptional()
  @IsEnum(Gender)
  gender?: Gender;

  @ApiPropertyOptional({
    type: [String],
    example: ['Penicillin', 'Latex'],
    description: 'Known allergies (e.g., Penicillin, Latex, Nuts, Fragrance)',
  })
  @IsOptional()
  @Transform(trimStringArray)
  @IsArray()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  allergies?: string[];

  @ApiPropertyOptional({
    type: [String],
    example: ['Diabetes', 'Psoriasis'],
    description: 'Existing medical conditions (e.g., Diabetes, Psoriasis, Thyroid, Anemia)',
  })
  @IsOptional()
  @Transform(trimStringArray)
  @IsArray()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  medicalConditions?: string[];

  @ApiPropertyOptional({
    type: [String],
    example: ['Hypertrophic Cardiomyopathy'],
    description:
      'Inherited cardiology/genetic conditions (e.g., Hypertrophic Cardiomyopathy, Long QT Syndrome, Marfan Syndrome, Brugada Syndrome)',
  })
  @IsOptional()
  @Transform(trimStringArray)
  @IsArray()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  @MaxLength(120, { each: true })
  inheritedConditions?: string[];

  @ApiPropertyOptional({
    nullable: true,
    example: 'Vitamin D supplement daily',
  })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(1000)
  currentMedications?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    example: 'Yellow discoloration on thumb nail for 2 weeks.',
  })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(2000)
  notesForDoctor?: string | null;
}

export class PatientSummaryStatsDto {
  @ApiProperty({ example: 12 })
  scansCount!: number;

  @ApiProperty({ example: 2 })
  doctorsCount!: number;

  @ApiProperty({ example: 3 })
  consultationsCount!: number;
}

export class PatientProfileResponseDto {
  @ApiProperty({ example: 'd290f1ee-6c54-4b01-90e6-d701748f0851' })
  userId!: string;

  @ApiProperty({ example: 'patient.demo@naillix.test' })
  email!: string;

  @ApiProperty({ example: 'Synthetic Patient' })
  fullName!: string;

  @ApiPropertyOptional({ nullable: true, example: '+201001234567' })
  phone!: string | null;

  @ApiPropertyOptional({ nullable: true, example: 'avatars/user-uuid/abc.jpg' })
  avatarKey!: string | null;

  @ApiPropertyOptional({ nullable: true, description: 'Short-lived presigned download URL' })
  avatarUrl!: string | null;

  @ApiPropertyOptional({ nullable: true, example: 300 })
  avatarUrlExpiresInSec?: number | null;

  @ApiProperty({ enum: LocaleCode, example: LocaleCode.en })
  locale!: LocaleCode;

  @ApiProperty({ example: 'Africa/Cairo' })
  timezone!: string;

  @ApiPropertyOptional({ nullable: true, example: '1996-03-14' })
  dateOfBirth!: string | null;

  @ApiPropertyOptional({ enum: Gender, nullable: true, example: Gender.male })
  gender!: Gender | null;

  @ApiProperty({ type: [String], example: ['Penicillin'] })
  allergies!: string[];

  @ApiProperty({ type: [String], example: ['Psoriasis'] })
  medicalConditions!: string[];

  @ApiProperty({ type: [String], example: [] })
  inheritedConditions!: string[];

  @ApiPropertyOptional({ nullable: true })
  currentMedications!: string | null;

  @ApiPropertyOptional({ nullable: true })
  notesForDoctor!: string | null;

  @ApiProperty({ example: true })
  isProfileComplete!: boolean;

  @ApiProperty({ type: PatientSummaryStatsDto })
  stats!: PatientSummaryStatsDto;

  @ApiProperty({ example: '2026-12-08T18:00:00.000Z' })
  updatedAt!: Date;
}

export class AvatarUploadResponseDto {
  @ApiProperty({ example: 'avatars/user-uuid/a1b2c3.jpg' })
  storageKey!: string;

  @ApiProperty({ example: 'image/jpeg' })
  mimeType!: string;

  @ApiProperty({ example: 48120 })
  sizeBytes!: number;

  @ApiProperty({ description: 'Short-lived presigned GET URL' })
  presignedUrl!: string;

  @ApiProperty({ example: 300 })
  expiresInSec!: number;
}
