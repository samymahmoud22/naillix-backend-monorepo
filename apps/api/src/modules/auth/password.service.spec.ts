import { BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { EnvConfig } from '../../common/config/env.validation';
import { PrismaService } from '../../common/prisma/prisma.service';
import { PasswordService } from './password.service';

describe('PasswordService (unit)', () => {
  let service: PasswordService;
  let mockFindManyHistory: jest.Mock;

  beforeEach(async () => {
    mockFindManyHistory = jest.fn().mockResolvedValue([]);

    const mockConfig = {
      get: jest.fn((key: string) => {
        const map: Record<string, unknown> = {
          PASSWORD_MIN_LENGTH: 8,
          PASSWORD_MAX_LENGTH: 128,
          PASSWORD_HISTORY_LIMIT: 5,
          ARGON2_MEMORY_COST_KIB: 16384,
          ARGON2_TIME_COST: 2,
        };
        return map[key];
      }),
    } as unknown as ConfigService<EnvConfig, true>;

    const mockPrisma = {
      passwordHistory: {
        findMany: mockFindManyHistory,
      },
    } as unknown as PrismaService;

    service = new PasswordService(mockConfig, mockPrisma);
    await service.onModuleInit();
  });

  it('hashes passwords with Argon2id and verifies matching credentials', async () => {
    const plain = 'SyntheticPass#2026';
    const hash = await service.hashPassword(plain);

    expect(hash.startsWith('$argon2id$')).toBe(true);
    expect(hash).not.toContain(plain);
    await expect(service.verifyPassword(hash, plain)).resolves.toBe(true);
    await expect(service.verifyPassword(hash, 'WrongPass#2026')).resolves.toBe(false);
  });

  it('executes dummy hash verification cleanly for enumeration resistance', async () => {
    await expect(service.verifyAgainstDummyHash('AnyCandidate#123')).resolves.toBeUndefined();
  });

  it('enforces password strength and confirmation matching rules', () => {
    expect(() => service.validatePasswordPolicy('ValidPass#1', 'ValidPass#1')).not.toThrow();

    // Mismatched confirmation
    expect(() => service.validatePasswordPolicy('ValidPass#1', 'ValidPass#2')).toThrow(
      BadRequestException,
    );

    // Too short, missing uppercase, missing number/symbol
    expect(() => service.validatePasswordPolicy('short', 'short')).toThrow(BadRequestException);
    expect(() => service.validatePasswordPolicy('alllowercase1', 'alllowercase1')).toThrow(
      BadRequestException,
    );
    expect(() =>
      service.validatePasswordPolicy('NoNumbersOrSymbols', 'NoNumbersOrSymbols'),
    ).toThrow(BadRequestException);
  });

  it('blocks reusing any password present in recent password_history', async () => {
    const oldHash1 = await service.hashPassword('PreviousPass#01');
    const oldHash2 = await service.hashPassword('PreviousPass#02');
    mockFindManyHistory.mockResolvedValue([{ passwordHash: oldHash1 }, { passwordHash: oldHash2 }]);

    await expect(
      service.assertNotReusedPassword('user-uuid', oldHash2, 'PreviousPass#01'),
    ).rejects.toThrow(BadRequestException);

    await expect(
      service.assertNotReusedPassword('user-uuid', oldHash2, 'BrandNewPass#03'),
    ).resolves.toBeUndefined();
  });
});
