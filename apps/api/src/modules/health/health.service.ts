import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { EnvConfig } from '../../common/config/env.validation';
import { PrismaService } from '../../common/prisma/prisma.service';
import type { LivenessResponseDto, ReadinessResponseDto } from './dto/health.dto';

@Injectable()
export class HealthService {
  constructor(
    private readonly configService: ConfigService<EnvConfig, true>,
    private readonly prismaService: PrismaService,
  ) {}

  getLiveness(): LivenessResponseDto {
    return {
      status: 'ok',
      service: 'naillix-api',
      version: '0.1.0',
      environment: this.configService.get('NODE_ENV', { infer: true }),
      uptimeSeconds: Number(process.uptime().toFixed(3)),
      timestamp: new Date().toISOString(),
    };
  }

  async getReadiness(verbose = false): Promise<ReadinessResponseDto> {
    const dbHealth = await this.prismaService.checkHealth();

    if (dbHealth.status === 'down') {
      throw new ServiceUnavailableException('PostgreSQL database is unreachable');
    }

    const base: ReadinessResponseDto = {
      status: 'ready',
      service: 'naillix-api',
      checks: {
        api: 'up',
        database: dbHealth.status,
        ...(verbose && dbHealth.latencyMs !== undefined
          ? { databaseLatencyMs: dbHealth.latencyMs }
          : {}),
        redis: 'pending_phase_10',
        storage: 'pending_phase_05',
        aiService: 'pending_phase_07',
      },
      timestamp: new Date().toISOString(),
    };

    if (verbose) {
      base.timezone = this.configService.get('APP_TIMEZONE', { infer: true });
    }

    return base;
  }
}
