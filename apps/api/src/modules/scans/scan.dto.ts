import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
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
import { GeneticDiagnosisFlag } from '@prisma/client';

export const symptoms = ['pain', 'discoloration', 'swelling', 'itching', 'cracking', 'other'];
const filters = ['healthy', 'monitor', 'see_a_doctor', 'reviewed', 'pending'];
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
