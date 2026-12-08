import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { EnvConfig } from '../../common/config/env.validation';
import { PrismaService } from '../../common/prisma/prisma.service';
import { RedisService } from '../../common/redis/redis.service';
import type { LivenessResponseDto, ReadinessResponseDto } from './dto/health.dto';

@Injectable()
export class HealthService {
  constructor(
    private readonly configService: ConfigService<EnvConfig, true>,
    private readonly prismaService: PrismaService,
    private readonly redisService: RedisService,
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
    const [dbHealth, redisHealth] = await Promise.all([
      this.prismaService.checkHealth(),
      this.redisService.checkHealth(),
    ]);

    if (dbHealth.status === 'down') {
      throw new ServiceUnavailableException('PostgreSQL database is unreachable');
    }
    if (redisHealth.status === 'down') {
      throw new ServiceUnavailableException('Redis cache/rate-limit store is unreachable');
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
        redis: redisHealth.status,
        ...(verbose && redisHealth.latencyMs !== undefined
          ? { redisLatencyMs: redisHealth.latencyMs }
          : {}),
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
