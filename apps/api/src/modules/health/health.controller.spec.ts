import { ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { PrismaService } from '../../common/prisma/prisma.service';
import { HealthController } from './health.controller';
import { HealthService } from './health.service';

describe('HealthController', () => {
  let controller: HealthController;
  let mockCheckHealth: jest.Mock;

  beforeEach(async () => {
    mockCheckHealth = jest.fn().mockResolvedValue({
      status: 'up',
      latencyMs: 1.35,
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
            checkHealth: mockCheckHealth,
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

  it('returns readiness payload with database up and includes verbose details only when requested', async () => {
    const basic = await controller.checkReady({});
    expect(basic.status).toBe('ready');
    expect(basic.checks.api).toBe('up');
    expect(basic.checks.database).toBe('up');
    expect(basic.checks.databaseLatencyMs).toBeUndefined();
    expect(basic.timezone).toBeUndefined();

    const detailed = await controller.check({ verbose: 'true' });
    expect(detailed.timezone).toBe('Africa/Cairo');
    expect(detailed.checks.databaseLatencyMs).toBe(1.35);
  });

  it('throws 503 ServiceUnavailableException when PostgreSQL check reports down', async () => {
    mockCheckHealth.mockResolvedValueOnce({ status: 'down' });
    await expect(controller.checkReady({})).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});
