import { ConfigService } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { HealthController } from './health.controller';
import { HealthService } from './health.service';

describe('HealthController', () => {
  let controller: HealthController;

  beforeEach(async () => {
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

  it('returns readiness payload and includes timezone only when verbose=true', () => {
    const basic = controller.checkReady({});
    expect(basic.status).toBe('ready');
    expect(basic.checks.api).toBe('up');
    expect(basic.timezone).toBeUndefined();

    const detailed = controller.check({ verbose: 'true' });
    expect(detailed.timezone).toBe('Africa/Cairo');
  });
});
