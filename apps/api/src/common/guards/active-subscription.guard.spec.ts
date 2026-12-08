import { ExecutionContext, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { SubscriptionStatus, UserRole } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service';
import { ActiveSubscriptionGuard } from './active-subscription.guard';

describe('ActiveSubscriptionGuard (unit)', () => {
  const createContext = (user?: { id: string; role: UserRole }): ExecutionContext =>
    ({
      getHandler: () => ({}),
      getClass: () => ({}),
      switchToHttp: () => ({
        getRequest: () => ({ user }),
      }),
    }) as unknown as ExecutionContext;

  it('allows routes without @RequireActiveSubscription decorator', async () => {
    const reflector = {
      getAllAndOverride: jest.fn().mockReturnValue(undefined),
    } as unknown as Reflector;
    const prisma = { subscription: { findMany: jest.fn() } } as unknown as PrismaService;
    const guard = new ActiveSubscriptionGuard(reflector, prisma);

    await expect(
      guard.canActivate(createContext({ id: 'u1', role: UserRole.doctor })),
    ).resolves.toBe(true);
  });

  it('rejects unauthenticated requests when subscription is required', async () => {
    const reflector = {
      getAllAndOverride: jest.fn().mockReturnValueOnce(false).mockReturnValueOnce(['naillix_pro']),
    } as unknown as Reflector;
    const prisma = { subscription: { findMany: jest.fn() } } as unknown as PrismaService;
    const guard = new ActiveSubscriptionGuard(reflector, prisma);

    await expect(guard.canActivate(createContext(undefined))).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('permits canceled subscriptions still within currentPeriodEnd and rejects missing/mismatched plans', async () => {
    const mockFindMany = jest.fn();
    const prisma = { subscription: { findMany: mockFindMany } } as unknown as PrismaService;

    const createGuard = (prefixes: string[]): ActiveSubscriptionGuard => {
      const reflector = {
        getAllAndOverride: jest.fn().mockReturnValueOnce(false).mockReturnValueOnce(prefixes),
      } as unknown as Reflector;
      return new ActiveSubscriptionGuard(reflector, prisma);
    };

    mockFindMany.mockResolvedValueOnce([
      {
        id: 'sub-1',
        planCode: 'naillix_pro_monthly',
        status: SubscriptionStatus.canceled,
        currentPeriodEnd: new Date(Date.now() + 86_400_000),
      },
    ]);

    await expect(
      createGuard(['naillix_pro']).canActivate(
        createContext({ id: 'doc-1', role: UserRole.doctor }),
      ),
    ).resolves.toBe(true);

    // Patient plan does not satisfy doctor 'naillix_pro' requirement
    mockFindMany.mockResolvedValueOnce([
      {
        id: 'sub-2',
        planCode: 'naillix_plus_monthly',
        status: SubscriptionStatus.active,
        currentPeriodEnd: new Date(Date.now() + 86_400_000),
      },
    ]);

    await expect(
      createGuard(['naillix_pro']).canActivate(
        createContext({ id: 'doc-2', role: UserRole.doctor }),
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
