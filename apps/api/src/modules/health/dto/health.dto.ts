import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBooleanString, IsOptional } from 'class-validator';

export class HealthQueryDto {
  @ApiPropertyOptional({
    description: 'Include extended runtime details when set to "true"',
    example: 'false',
  })
  @IsOptional()
  @IsBooleanString()
  verbose?: string;
}

export class LivenessResponseDto {
  @ApiProperty({ example: 'ok' })
  status!: 'ok';

  @ApiProperty({ example: 'naillix-api' })
  service!: string;

  @ApiProperty({ example: '0.1.0' })
  version!: string;

  @ApiProperty({ example: 'development' })
  environment!: string;

  @ApiProperty({ example: 12.345 })
  uptimeSeconds!: number;

  @ApiProperty({ example: '2026-12-07T18:45:00.000Z' })
  timestamp!: string;
}

export class ReadinessChecksDto {
  @ApiProperty({ example: 'up' })
  api!: 'up';

  @ApiProperty({ example: 'pending_phase_02' })
  database!: string;

  @ApiProperty({ example: 'pending_phase_10' })
  redis!: string;

  @ApiProperty({ example: 'pending_phase_05' })
  storage!: string;

  @ApiProperty({ example: 'pending_phase_07' })
  aiService!: string;
}

export class ReadinessResponseDto {
  @ApiProperty({ example: 'ready' })
  status!: 'ready';

  @ApiProperty({ example: 'naillix-api' })
  service!: string;

  @ApiProperty({ type: ReadinessChecksDto })
  checks!: ReadinessChecksDto;

  @ApiPropertyOptional({ example: 'Africa/Cairo' })
  timezone?: string;

  @ApiProperty({ example: '2026-12-07T18:45:00.000Z' })
  timestamp!: string;
}
