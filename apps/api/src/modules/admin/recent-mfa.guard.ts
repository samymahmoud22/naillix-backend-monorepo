import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { UserRole } from '@prisma/client';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { AdminMfaService } from './admin-mfa.service';

export const REQUIRE_RECENT_MFA_KEY = 'naillix:require_recent_mfa';

/**
 * Requires recent TOTP/recovery MFA step-up verification on high-risk administrative
 * mutations whenever MFA is enrolled on the admin account (or globally required in prod).
 */
export const RequireRecentMfa = () => SetMetadata(REQUIRE_RECENT_MFA_KEY, true);

@Injectable()
export class RecentMfaGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly mfaService: AdminMfaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const required = this.reflector.getAllAndOverride<boolean | undefined>(REQUIRE_RECENT_MFA_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!required) {
      return true;
    }

    const req = context.switchToHttp().getRequest<{ user?: AuthenticatedUser }>();
    const user = req.user;
    if (!user || user.role !== UserRole.admin) {
      throw new ForbiddenException('Administrator role required');
    }

    await this.mfaService.assertRecentMfaIfEnrolled(user);
    return true;
  }
}
