import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { EntitlementService } from '../../modules/subscriptions/entitlement.service';
import type { Request } from 'express';
import { REQUIRE_ACTIVE_SUBSCRIPTION_KEY } from '../decorators/active-subscription.decorator';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import type { AuthenticatedUser } from '../interfaces/authenticated-user.interface';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class ActiveSubscriptionGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly prismaService: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) {
      return true;
    }

    const requiredPlanPrefixes = this.reflector.getAllAndOverride<string[] | undefined>(
      REQUIRE_ACTIVE_SUBSCRIPTION_KEY,
      [context.getHandler(), context.getClass()],
    );

    if (requiredPlanPrefixes === undefined) {
      return true;
    }

    const request = context.switchToHttp().getRequest<Request & { user?: AuthenticatedUser }>();

    if (!request.user) {
      throw new UnauthorizedException('Authentication required');
    }

    return this.requirePlan(request.user.id, requiredPlanPrefixes);
  }

  async requirePlan(userId: string, requiredPlanPrefixes: string[]): Promise<boolean> {
    const now = new Date();
    // Figma cancel flow confirms users keep full access until currentPeriodEnd even when canceled.
    const activeSubs = await this.prismaService.subscription.findMany({
      where: {
        userId,
        OR: [EntitlementService.where('plus', now), EntitlementService.where('pro', now)],
      },
      select: {
        id: true,
        planCode: true,
        status: true,
        currentPeriodEnd: true,
      },
    });

    const hasMatchingSubscription =
      requiredPlanPrefixes.length === 0
        ? activeSubs.length > 0
        : activeSubs.some((sub) =>
            requiredPlanPrefixes.some((prefix) => sub.planCode.startsWith(prefix)),
          );

    if (!hasMatchingSubscription) {
      throw new ForbiddenException({
        statusCode: 403,
        error: 'SUBSCRIPTION_REQUIRED',
        message: 'An active subscription is required to access this resource',
      });
    }

    return true;
  }
}
