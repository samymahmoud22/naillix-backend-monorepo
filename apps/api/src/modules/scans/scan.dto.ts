import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  AiScanStatus,
  GeneticDiagnosisFlag,
  ScanReviewActionType,
  ScanReviewStatus,
} from '@prisma/client';

export const symptoms = ['pain', 'discoloration', 'swelling', 'itching', 'cracking', 'other'];
const filters = ['healthy', 'monitor', 'see_a_doctor', 'reviewed', 'pending'];

/**
 * Confirmed photo retake reason tags extracted from Figma doctor review screens.
 */
export const RETAKE_REASON_TAGS = [
  'Too blurry',
  'Poor lighting',
  'Wrong angle',
  'Nail not fully visible',
  'Too far away',
] as const;

export type RetakeReasonTag = (typeof RETAKE_REASON_TAGS)[number];

export class DoctorPendingScansQuery {
  @ApiPropertyOptional({ enum: ScanReviewStatus, default: ScanReviewStatus.pending })
  @IsOptional()
  @IsEnum(ScanReviewStatus)
  reviewStatus?: ScanReviewStatus;

  @ApiPropertyOptional({ enum: AiScanStatus })
  @IsOptional()
  @IsEnum(AiScanStatus)
  aiStatus?: AiScanStatus;

  @ApiPropertyOptional({ default: 1 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100000)
  page = 1;

  @ApiPropertyOptional({ default: 20, maximum: 100 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 20;
}

export class CreateScanReviewDto {
  @ApiProperty({ enum: ScanReviewActionType })
  @IsEnum(ScanReviewActionType)
  actionType!: ScanReviewActionType;

  @ApiPropertyOptional({
    maxLength: 4000,
    description:
      'Doctor professional review observations (required for clinical_review; optional guidance note for retake_request).',
  })
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  assessmentText?: string;

  @ApiPropertyOptional({
    enum: RETAKE_REASON_TAGS,
    isArray: true,
    description: 'Confirmed Figma retake reason tags (required when actionType is retake_request).',
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(RETAKE_REASON_TAGS.length)
  @ArrayUnique()
  @IsIn(RETAKE_REASON_TAGS, { each: true })
  retakeReasons?: RetakeReasonTag[];
}
export class ScanInput {
  @ApiPropertyOptional({ enum: symptoms, isArray: true })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? [value] : value))
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(6)
  @IsIn(symptoms, { each: true })
  symptoms?: string[];
  @ApiPropertyOptional({ enum: GeneticDiagnosisFlag })
  @IsOptional()
  @IsEnum(GeneticDiagnosisFlag)
  geneticDiagnosisFlag?: GeneticDiagnosisFlag;
  @ApiPropertyOptional({ maxLength: 2000 })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  patientNote?: string;
}
export class ScanHistoryQuery {
  @ApiPropertyOptional({ enum: filters }) @IsOptional() @IsIn(filters) status?:
    'healthy' | 'monitor' | 'see_a_doctor' | 'reviewed' | 'pending';
  @ApiPropertyOptional({ description: 'Exact scan UUID or UTC date YYYY-MM-DD' })
  @IsOptional()
  @IsString()
  @MaxLength(36)
  q?: string;
  @ApiPropertyOptional({ default: 1 }) @Type(() => Number) @IsInt() @Min(1) @Max(100000) page = 1;
  @ApiPropertyOptional({ default: 20, maximum: 100 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 20;
}
