import { Controller, Get, Query } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../../common/decorators/public.decorator';
import { HealthQueryDto, LivenessResponseDto, ReadinessResponseDto } from './dto/health.dto';
import { HealthService } from './health.service';

@ApiTags('Health')
@Public()
@Controller('health')
export class HealthController {
  constructor(private readonly healthService: HealthService) {}

  @Get()
  @ApiOperation({ summary: 'General service, PostgreSQL, and Redis health check' })
  @ApiOkResponse({ type: ReadinessResponseDto })
  async check(@Query() query: HealthQueryDto): Promise<ReadinessResponseDto> {
    return this.healthService.getReadiness(query.verbose === 'true');
  }

  @Get('live')
  @ApiOperation({ summary: 'Liveness probe (/api/v1/health/live)' })
  @ApiOkResponse({ type: LivenessResponseDto })
  checkLive(): LivenessResponseDto {
    return this.healthService.getLiveness();
  }

  @Get('ready')
  @ApiOperation({
    summary: 'Readiness probe including PostgreSQL and Redis (/api/v1/health/ready)',
  })
  @ApiOkResponse({ type: ReadinessResponseDto })
  async checkReady(@Query() query: HealthQueryDto): Promise<ReadinessResponseDto> {
    return this.healthService.getReadiness(query.verbose === 'true');
  }
}
