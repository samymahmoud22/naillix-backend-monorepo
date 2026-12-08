import { ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { PrismaService } from '../../common/prisma/prisma.service';
import { RedisService } from '../../common/redis/redis.service';
import { StorageService } from '../../common/storage/storage.service';
import { HealthController } from './health.controller';
import { HealthService } from './health.service';

describe('HealthController', () => {
  let controller: HealthController;
  let mockCheckDbHealth: jest.Mock;
  let mockCheckRedisHealth: jest.Mock;
  let mockCheckStorageHealth: jest.Mock;

  beforeEach(async () => {
    mockCheckDbHealth = jest.fn().mockResolvedValue({
      status: 'up',
      latencyMs: 1.35,
    });
    mockCheckRedisHealth = jest.fn().mockResolvedValue({
      status: 'up',
      latencyMs: 0.65,
    });
    mockCheckStorageHealth = jest.fn().mockResolvedValue({
      status: 'up',
      bucket: 'naillix-test-media',
      latencyMs: 2.1,
    });

    const module: TestingModule = await Test.createTestingModule({
      controllers: [HealthController],
      providers: [
        HealthService,
        {
          provide: ConfigService,
          useValue: {
            get: jest.fn((key: string) => {
              if (key === 'NODE_ENV') return 'test';
              if (key === 'APP_TIMEZONE') return 'Africa/Cairo';
              return undefined;
            }),
          },
        },
        {
          provide: PrismaService,
          useValue: {
            checkHealth: mockCheckDbHealth,
          },
        },
        {
          provide: RedisService,
          useValue: {
            checkHealth: mockCheckRedisHealth,
          },
        },
        {
          provide: StorageService,
          useValue: {
            checkHealth: mockCheckStorageHealth,
          },
        },
      ],
    }).compile();

    controller = module.get<HealthController>(HealthController);
  });

  it('returns liveness payload with status ok', () => {
    const res = controller.checkLive();
    expect(res.status).toBe('ok');
    expect(res.service).toBe('naillix-api');
    expect(res.environment).toBe('test');
    expect(typeof res.uptimeSeconds).toBe('number');
  });

  it('returns readiness payload with database and redis up and includes verbose details when requested', async () => {
    const basic = await controller.checkReady({});
    expect(basic.status).toBe('ready');
    expect(basic.checks.api).toBe('up');
    expect(basic.checks.database).toBe('up');
    expect(basic.checks.redis).toBe('up');
    expect(basic.checks.storage).toBe('up');
    expect(basic.checks.databaseLatencyMs).toBeUndefined();
    expect(basic.checks.redisLatencyMs).toBeUndefined();
    expect(basic.checks.storageLatencyMs).toBeUndefined();
    expect(basic.timezone).toBeUndefined();

    const detailed = await controller.check({ verbose: 'true' });
    expect(detailed.timezone).toBe('Africa/Cairo');
    expect(detailed.checks.databaseLatencyMs).toBe(1.35);
    expect(detailed.checks.redisLatencyMs).toBe(0.65);
    expect(detailed.checks.storageLatencyMs).toBe(2.1);
  });

  it('throws 503 ServiceUnavailableException when PostgreSQL, Redis, or Storage check reports down', async () => {
    mockCheckDbHealth.mockResolvedValueOnce({ status: 'down' });
    await expect(controller.checkReady({})).rejects.toBeInstanceOf(ServiceUnavailableException);

    mockCheckRedisHealth.mockResolvedValueOnce({ status: 'down' });
    await expect(controller.checkReady({})).rejects.toBeInstanceOf(ServiceUnavailableException);

    mockCheckStorageHealth.mockResolvedValueOnce({ status: 'down' });
    await expect(controller.checkReady({})).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});
