import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import type { EnvConfig } from '../config/env.validation';
import { PrismaService } from './prisma.service';

describe('PrismaService (unit)', () => {
  const createUnconfiguredService = (): PrismaService => {
    const mockConfig = {
      get: jest.fn().mockReturnValue(undefined),
    } as unknown as ConfigService<EnvConfig, true>;
    return new PrismaService(mockConfig);
  };

  it('reports not_configured when DATABASE_URL is absent', async () => {
    const service = createUnconfiguredService();
    await expect(service.onModuleInit()).resolves.toBeUndefined();
    const health = await service.checkHealth();
    expect(health).toEqual({ status: 'not_configured' });
  });

  it('identifies Prisma error codes accurately', () => {
    const p2002 = new Prisma.PrismaClientKnownRequestError('Unique', {
      code: 'P2002',
      clientVersion: '6.5.0',
    });
    const p2003 = new Prisma.PrismaClientKnownRequestError('FK', {
      code: 'P2003',
      clientVersion: '6.5.0',
    });
    const p2034 = new Prisma.PrismaClientKnownRequestError('Serialization', {
      code: 'P2034',
      clientVersion: '6.5.0',
    });

    expect(PrismaService.isUniqueConstraintViolation(p2002)).toBe(true);
    expect(PrismaService.isForeignKeyViolation(p2003)).toBe(true);
    expect(PrismaService.isSerializationConflict(p2034)).toBe(true);
    expect(PrismaService.isUniqueConstraintViolation(new Error('other'))).toBe(false);
  });

  it('retries transient P2034 serialization conflicts up to maxRetriesOnSerializationFailure', async () => {
    const service = createUnconfiguredService();
    const p2034 = new Prisma.PrismaClientKnownRequestError('Serialization failure', {
      code: 'P2034',
      clientVersion: '6.5.0',
    });

    const txSpy = jest
      .spyOn(service, '$transaction')
      .mockRejectedValueOnce(p2034)
      .mockResolvedValueOnce('committed_ok');

    const result = await service.executeInTransaction(() => Promise.resolve('committed_ok'), {
      isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
      maxRetriesOnSerializationFailure: 2,
    });

    expect(result).toBe('committed_ok');
    expect(txSpy).toHaveBeenCalledTimes(2);
  });
});
