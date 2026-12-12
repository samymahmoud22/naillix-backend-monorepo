import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { DoctorVerificationStatus, UserRole } from '@prisma/client';
import type { Request } from 'express';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { REQUIRE_VERIFIED_DOCTOR_KEY } from '../decorators/verified-doctor.decorator';
import type { AuthenticatedUser } from '../interfaces/authenticated-user.interface';

@Injectable()
export class VerifiedDoctorGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) {
      return true;
    }

    const requireVerifiedDoctor = this.reflector.getAllAndOverride<boolean>(
      REQUIRE_VERIFIED_DOCTOR_KEY,
      [context.getHandler(), context.getClass()],
    );

    if (!requireVerifiedDoctor) {
      return true;
    }

    const request = context.switchToHttp().getRequest<Request & { user?: AuthenticatedUser }>();

    if (!request.user) {
      throw new UnauthorizedException('Authentication required');
    }

    return this.requireVerified(request.user);
  }

  requireVerified(user: AuthenticatedUser): boolean {
    if (user.role !== UserRole.doctor) {
      throw new ForbiddenException('Doctor role is required to access this resource');
    }

    if (user.doctorVerificationStatus !== DoctorVerificationStatus.verified) {
      throw new ForbiddenException(
        'Verified doctor credentials are required to access this resource',
      );
    }

    return true;
  }
}
