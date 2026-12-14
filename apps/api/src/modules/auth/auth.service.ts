import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  DoctorVerificationStatus,
  LocaleCode,
  OAuthProvider,
  OtpPurpose,
  User,
  UserRole,
  UserStatus,
} from '@prisma/client';
import type { EnvConfig } from '../../common/config/env.validation';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { MailService } from '../../common/mail/mail.module';
import { PrismaService } from '../../common/prisma/prisma.service';
import { RedisService } from '../../common/redis/redis.service';
import type {
  ActiveSessionResponseDto,
  AuthTokensResponseDto,
  AuthUserResponseDto,
  ChangePasswordDto,
  ForgotPasswordDto,
  LoginDto,
  LogoutDto,
  MessageResponseDto,
  OAuthLoginDto,
  RefreshTokenDto,
  RegisterDto,
  RegisterResponseDto,
  ResendOtpDto,
  ResetPasswordDto,
  VerifyEmailDto,
  VerifyResetOtpDto,
  VerifyResetOtpResponseDto,
} from './dto/auth.dto';
import { OtpService } from './otp.service';
import { PasswordService } from './password.service';
import {
  APPLE_OAUTH_VERIFIER,
  GOOGLE_OAUTH_VERIFIER,
  IOAuthProviderVerifier,
} from './providers/oauth-verifier.interface';
import { SessionClientMeta, TokenSessionService } from './token-session.service';

type UserWithDoctorStatus = User & {
  doctorProfile?: { verificationStatus: DoctorVerificationStatus } | null;
};

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly configService: ConfigService<EnvConfig, true>,
    private readonly prismaService: PrismaService,
    private readonly redisService: RedisService,
    private readonly mailService: MailService,
    private readonly passwordService: PasswordService,
    private readonly otpService: OtpService,
    private readonly tokenSessionService: TokenSessionService,
    @Inject(GOOGLE_OAUTH_VERIFIER)
    private readonly googleVerifier: IOAuthProviderVerifier,
    @Inject(APPLE_OAUTH_VERIFIER)
    private readonly appleVerifier: IOAuthProviderVerifier,
  ) {}

  async register(dto: RegisterDto, meta: SessionClientMeta): Promise<RegisterResponseDto> {
    this.passwordService.validatePasswordPolicy(dto.password, dto.confirmPassword);

    const existing = await this.prismaService.user.findUnique({
      where: { email: dto.email },
      select: { id: true },
    });

    if (existing) {
      throw new ConflictException('Unable to complete registration with the provided email');
    }

    const passwordHash = await this.passwordService.hashPassword(dto.password);
    const assignedRole = dto.role === 'doctor' ? UserRole.doctor : UserRole.patient;

    const { createdUser, plainCode, expiresInMinutes } =
      await this.prismaService.executeInTransaction(async (tx) => {
        const user = await tx.user.create({
          data: {
            email: dto.email,
            passwordHash,
            role: assignedRole,
            fullName: dto.fullName,
            phone: dto.phone ?? null,
            locale: dto.locale ?? LocaleCode.en,
            status: UserStatus.active,
            emailVerifiedAt: null,
            passwordHistory: {
              create: { passwordHash },
            },
            notificationPreference: {
              create: {},
            },
            ...(assignedRole === UserRole.patient
              ? { patientProfile: { create: {} } }
              : {
                  doctorProfile: {
                    create: {
                      specialty: dto.specialty ?? 'Dermatology',
                      verificationStatus: DoctorVerificationStatus.pending,
                    },
                  },
                }),
          },
          include: {
            doctorProfile: {
              select: { verificationStatus: true },
            },
          },
        });

        const otp = await this.otpService.createOtpRecord(
          {
            userId: user.id,
            normalizedEmail: user.email,
            purpose: OtpPurpose.email_verify,
          },
          tx,
        );

        await tx.auditLog.create({
          data: {
            actorId: user.id,
            actorRole: user.role,
            action: 'auth.registered',
            targetType: 'user',
            targetId: user.id,
            ipAddress: meta.ipAddress?.slice(0, 45) ?? null,
            metadata: {
              role: user.role,
              doctorVerificationStatus: user.doctorProfile?.verificationStatus ?? null,
            },
          },
        });

        return {
          createdUser: user,
          plainCode: otp.plainCode,
          expiresInMinutes: otp.expiresInMinutes,
        };
      });

    // Establish initial resend cooldown so immediate duplicate spam is prevented
    const cooldownSec = this.configService.get('OTP_RESEND_COOLDOWN_SEC', { infer: true });
    await this.redisService.setWithTtl(
      `auth:otp:cooldown:${OtpPurpose.email_verify}:${createdUser.email}`,
      '1',
      cooldownSec,
    );

    await this.deliverOtpSafely({
      toEmail: createdUser.email,
      fullName: createdUser.fullName,
      otpCode: plainCode,
      purpose: OtpPurpose.email_verify,
      expiresInMinutes,
    });

    return {
      message: 'Account created. Please check your email for the 6-digit verification code.',
      verificationRequired: true,
      user: this.toSafeUserDto(createdUser),
    };
  }

  async verifyEmail(dto: VerifyEmailDto, meta: SessionClientMeta): Promise<MessageResponseDto> {
    try {
      await this.otpService.verifyAndConsumeOtp(dto.email, OtpPurpose.email_verify, dto.code);
    } catch (error: unknown) {
      await this.prismaService.auditLog.create({
        data: {
          action: 'auth.otp_failed',
          targetType: 'otp_code',
          ipAddress: meta.ipAddress?.slice(0, 45) ?? null,
          metadata: { purpose: OtpPurpose.email_verify },
        },
      });
      throw error;
    }

    const user = await this.prismaService.user.findUnique({
      where: { email: dto.email },
    });

    if (!user || user.status === UserStatus.deleted || user.deletedAt !== null) {
      throw new BadRequestException('Invalid or expired verification code');
    }

    if (!user.emailVerifiedAt) {
      await this.prismaService.executeInTransaction(async (tx) => {
        await tx.user.update({
          where: { id: user.id },
          data: { emailVerifiedAt: new Date() },
        });
        await tx.auditLog.create({
          data: {
            actorId: user.id,
            actorRole: user.role,
            action: 'auth.email_verified',
            targetType: 'user',
            targetId: user.id,
            ipAddress: meta.ipAddress?.slice(0, 45) ?? null,
          },
        });
      });
    }

    return {
      message: 'Email address verified successfully. You may now sign in.',
    };
  }

  async resendOtp(dto: ResendOtpDto, meta: SessionClientMeta): Promise<MessageResponseDto> {
    const purpose =
      dto.purpose === 'email_verify' ? OtpPurpose.email_verify : OtpPurpose.password_reset;

    await this.otpService.enforceResendLimits(dto.email, purpose);

    const user = await this.prismaService.user.findUnique({
      where: { email: dto.email },
    });

    const isEligible =
      user !== null &&
      user.status === UserStatus.active &&
      user.deletedAt === null &&
      (purpose === OtpPurpose.password_reset || user.emailVerifiedAt === null);

    if (isEligible && user) {
      const { plainCode, expiresInMinutes } = await this.otpService.createOtpRecord({
        userId: user.id,
        normalizedEmail: user.email,
        purpose,
      });

      await this.prismaService.auditLog.create({
        data: {
          actorId: user.id,
          actorRole: user.role,
          action: 'auth.otp_resent',
          targetType: 'user',
          targetId: user.id,
          ipAddress: meta.ipAddress?.slice(0, 45) ?? null,
          metadata: { purpose },
        },
      });

      await this.deliverOtpSafely({
        toEmail: user.email,
        fullName: user.fullName,
        otpCode: plainCode,
        purpose,
        expiresInMinutes,
      });
    }

    // Enumeration-resistant response
    return {
      message: 'If an eligible account exists for this email, a verification code has been sent.',
    };
  }

  async login(dto: LoginDto, meta: SessionClientMeta): Promise<AuthTokensResponseDto> {
    await this.assertNotLockedOut(dto.email, meta.ipAddress);

    const user = await this.prismaService.user.findUnique({
      where: { email: dto.email },
      include: {
        doctorProfile: {
          select: { verificationStatus: true },
        },
      },
    });

    if (!user || !user.passwordHash || user.status === UserStatus.deleted || user.deletedAt) {
      await this.passwordService.verifyAgainstDummyHash(dto.password);
      await this.recordLoginFailure(dto.email, meta.ipAddress, null);
      throw new UnauthorizedException('Invalid email or password');
    }

    const validPassword = await this.passwordService.verifyPassword(
      user.passwordHash,
      dto.password,
    );

    if (!validPassword) {
      await this.recordLoginFailure(dto.email, meta.ipAddress, user.id);
      throw new UnauthorizedException('Invalid email or password');
    }

    if (user.status === UserStatus.suspended) {
      await this.prismaService.auditLog.create({
        data: {
          actorId: user.id,
          actorRole: user.role,
          action: 'auth.login_blocked_suspended',
          targetType: 'user',
          targetId: user.id,
          ipAddress: meta.ipAddress?.slice(0, 45) ?? null,
        },
      });
      throw new ForbiddenException('Account is suspended');
    }

    if (!user.emailVerifiedAt) {
      throw new ForbiddenException({
        statusCode: HttpStatus.FORBIDDEN,
        error: 'EMAIL_NOT_VERIFIED',
        message: 'Please verify your email address before signing in',
      });
    }

    await this.clearLoginFailures(dto.email, meta.ipAddress);

    const tokens = await this.prismaService.executeInTransaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: { lastLoginAt: new Date() },
      });

      const issued = await this.tokenSessionService.createSessionAndTokens(
        { id: user.id, role: user.role },
        Boolean(dto.rememberMe),
        meta,
        tx,
      );

      await tx.auditLog.create({
        data: {
          actorId: user.id,
          actorRole: user.role,
          action: 'auth.login_succeeded',
          targetType: 'refresh_token',
          targetId: issued.sessionId,
          ipAddress: meta.ipAddress?.slice(0, 45) ?? null,
          metadata: { rememberMe: Boolean(dto.rememberMe) },
        },
      });

      return issued;
    });

    return {
      tokenType: 'Bearer',
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      expiresInSec: tokens.expiresInSec,
      user: this.toSafeUserDto(user),
    };
  }

  async refresh(dto: RefreshTokenDto, meta: SessionClientMeta): Promise<AuthTokensResponseDto> {
    const tokens = await this.tokenSessionService.rotateRefreshToken(dto.refreshToken, meta);

    const session = await this.prismaService.refreshToken.findUniqueOrThrow({
      where: { id: tokens.sessionId },
      include: {
        user: {
          include: {
            doctorProfile: {
              select: { verificationStatus: true },
            },
          },
        },
      },
    });

    return {
      tokenType: 'Bearer',
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      expiresInSec: tokens.expiresInSec,
      user: this.toSafeUserDto(session.user),
    };
  }

  async forgotPassword(
    dto: ForgotPasswordDto,
    meta: SessionClientMeta,
  ): Promise<MessageResponseDto> {
    await this.otpService.enforceResendLimits(dto.email, OtpPurpose.password_reset);

    const user = await this.prismaService.user.findUnique({
      where: { email: dto.email },
    });

    if (user && user.status === UserStatus.active && user.deletedAt === null) {
      const { plainCode, expiresInMinutes } = await this.otpService.createOtpRecord({
        userId: user.id,
        normalizedEmail: user.email,
        purpose: OtpPurpose.password_reset,
      });

      await this.prismaService.auditLog.create({
        data: {
          actorId: user.id,
          actorRole: user.role,
          action: 'auth.password_reset_requested',
          targetType: 'user',
          targetId: user.id,
          ipAddress: meta.ipAddress?.slice(0, 45) ?? null,
        },
      });

      await this.deliverOtpSafely({
        toEmail: user.email,
        fullName: user.fullName,
        otpCode: plainCode,
        purpose: OtpPurpose.password_reset,
        expiresInMinutes,
      });
    }

    return {
      message: 'If an eligible account exists for this email, a password reset code has been sent.',
    };
  }

  async verifyResetOtp(
    dto: VerifyResetOtpDto,
    meta: SessionClientMeta,
  ): Promise<VerifyResetOtpResponseDto> {
    await this.otpService.verifyAndConsumeOtp(dto.email, OtpPurpose.password_reset, dto.code);

    const user = await this.prismaService.user.findUnique({
      where: { email: dto.email },
    });

    if (!user || user.status !== UserStatus.active || user.deletedAt !== null) {
      throw new BadRequestException('Invalid or expired verification code');
    }

    const issued = await this.otpService.issuePasswordResetToken(user.id, user.email);

    await this.prismaService.auditLog.create({
      data: {
        actorId: user.id,
        actorRole: user.role,
        action: 'auth.password_reset_otp_verified',
        targetType: 'user',
        targetId: user.id,
        ipAddress: meta.ipAddress?.slice(0, 45) ?? null,
      },
    });

    return issued;
  }

  async resetPassword(dto: ResetPasswordDto, meta: SessionClientMeta): Promise<MessageResponseDto> {
    this.passwordService.validatePasswordPolicy(dto.newPassword, dto.confirmPassword);

    let targetEmail: string;
    if (dto.resetToken) {
      const tokenPayload = await this.otpService.consumePasswordResetToken(dto.resetToken);
      targetEmail = tokenPayload.email;
    } else if (dto.email && dto.code) {
      await this.otpService.verifyAndConsumeOtp(dto.email, OtpPurpose.password_reset, dto.code);
      targetEmail = dto.email;
    } else {
      throw new BadRequestException(
        'Provide either a valid resetToken or email with a 6-digit verification code',
      );
    }

    const user = await this.prismaService.user.findUnique({
      where: { email: targetEmail },
    });

    if (!user || user.status !== UserStatus.active || user.deletedAt !== null) {
      throw new BadRequestException('Unable to reset password for this account');
    }

    await this.passwordService.assertNotReusedPassword(user.id, user.passwordHash, dto.newPassword);

    const newHash = await this.passwordService.hashPassword(dto.newPassword);

    await this.prismaService.executeInTransaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: {
          passwordHash: newHash,
          ...(user.emailVerifiedAt ? {} : { emailVerifiedAt: new Date() }),
        },
      });

      await tx.passwordHistory.create({
        data: {
          userId: user.id,
          passwordHash: newHash,
        },
      });

      await this.tokenSessionService.revokeAllUserSessions(user.id, undefined, tx);

      await tx.auditLog.create({
        data: {
          actorId: user.id,
          actorRole: user.role,
          action: 'auth.password_reset_completed',
          targetType: 'user',
          targetId: user.id,
          ipAddress: meta.ipAddress?.slice(0, 45) ?? null,
        },
      });
    });

    await this.clearLoginFailures(user.email, meta.ipAddress);

    return {
      message: 'Your password has been reset successfully. Please sign in with your new password.',
    };
  }

  async changePassword(
    currentUser: AuthenticatedUser,
    dto: ChangePasswordDto,
    meta: SessionClientMeta,
  ): Promise<MessageResponseDto> {
    this.passwordService.validatePasswordPolicy(dto.newPassword, dto.confirmPassword);

    const user = await this.prismaService.user.findUnique({
      where: { id: currentUser.id },
    });

    if (!user || !user.passwordHash) {
      throw new BadRequestException('Password authentication is not enabled for this account');
    }

    const isCurrentValid = await this.passwordService.verifyPassword(
      user.passwordHash,
      dto.currentPassword,
    );
    if (!isCurrentValid) {
      throw new UnauthorizedException('Current password is incorrect');
    }

    await this.passwordService.assertNotReusedPassword(user.id, user.passwordHash, dto.newPassword);

    const newHash = await this.passwordService.hashPassword(dto.newPassword);

    await this.prismaService.executeInTransaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: { passwordHash: newHash },
      });

      await tx.passwordHistory.create({
        data: {
          userId: user.id,
          passwordHash: newHash,
        },
      });

      await this.tokenSessionService.revokeAllUserSessions(
        user.id,
        {
          jti: currentUser.jti,
          tokenExpiresAtSec: currentUser.tokenExpiresAtSec,
        },
        tx,
      );

      await tx.auditLog.create({
        data: {
          actorId: user.id,
          actorRole: user.role,
          action: 'auth.password_changed',
          targetType: 'user',
          targetId: user.id,
          ipAddress: meta.ipAddress?.slice(0, 45) ?? null,
        },
      });
    });

    return {
      message: 'Password updated successfully. All active sessions have been signed out.',
    };
  }

  async logout(
    currentUser: AuthenticatedUser,
    dto: LogoutDto,
    meta: SessionClientMeta,
  ): Promise<MessageResponseDto> {
    await this.tokenSessionService.revokeCurrentSession({
      userId: currentUser.id,
      sessionId: currentUser.sessionId,
      jti: currentUser.jti,
      tokenExpiresAtSec: currentUser.tokenExpiresAtSec,
      rawRefreshToken: dto.refreshToken,
    });

    await this.prismaService.deviceRegistration.updateMany({
      where: {
        userId: currentUser.id,
        sessionId: currentUser.sessionId,
        isActive: true,
      },
      data: {
        isActive: false,
        revokedAt: new Date(),
        invalidatedReason: 'session_logout',
      },
    });

    await this.prismaService.auditLog.create({
      data: {
        actorId: currentUser.id,
        actorRole: currentUser.role,
        action: 'auth.logout',
        targetType: 'refresh_token',
        targetId: currentUser.sessionId,
        ipAddress: meta.ipAddress?.slice(0, 45) ?? null,
      },
    });

    return { message: 'Signed out successfully' };
  }

  async logoutAllDevices(
    currentUser: AuthenticatedUser,
    meta: SessionClientMeta,
  ): Promise<MessageResponseDto> {
    await this.tokenSessionService.revokeAllUserSessions(currentUser.id, {
      jti: currentUser.jti,
      tokenExpiresAtSec: currentUser.tokenExpiresAtSec,
    });

    await this.prismaService.deviceRegistration.updateMany({
      where: {
        userId: currentUser.id,
        isActive: true,
      },
      data: {
        isActive: false,
        revokedAt: new Date(),
        invalidatedReason: 'logout_all',
      },
    });

    await this.prismaService.auditLog.create({
      data: {
        actorId: currentUser.id,
        actorRole: currentUser.role,
        action: 'auth.logout_all',
        targetType: 'user',
        targetId: currentUser.id,
        ipAddress: meta.ipAddress?.slice(0, 45) ?? null,
      },
    });

    return { message: 'Signed out from all devices successfully' };
  }

  async getCurrentUserProfile(currentUser: AuthenticatedUser): Promise<AuthUserResponseDto> {
    const user = await this.prismaService.user.findUniqueOrThrow({
      where: { id: currentUser.id },
      include: {
        doctorProfile: {
          select: { verificationStatus: true },
        },
      },
    });

    return this.toSafeUserDto(user);
  }

  async listSessions(currentUser: AuthenticatedUser): Promise<ActiveSessionResponseDto[]> {
    return this.tokenSessionService.listActiveSessions(currentUser.id, currentUser.sessionId);
  }

  async revokeSession(
    currentUser: AuthenticatedUser,
    sessionId: string,
    meta: SessionClientMeta,
  ): Promise<MessageResponseDto> {
    await this.tokenSessionService.revokeSpecificSession(currentUser.id, sessionId);

    await this.prismaService.auditLog.create({
      data: {
        actorId: currentUser.id,
        actorRole: currentUser.role,
        action: 'auth.session_revoked',
        targetType: 'refresh_token',
        targetId: sessionId,
        ipAddress: meta.ipAddress?.slice(0, 45) ?? null,
      },
    });

    return { message: 'Session revoked successfully' };
  }

  async loginWithOAuth(
    provider: OAuthProvider,
    dto: OAuthLoginDto,
    meta: SessionClientMeta,
  ): Promise<AuthTokensResponseDto> {
    const verifier = provider === OAuthProvider.google ? this.googleVerifier : this.appleVerifier;

    const identity = await verifier.verifyIdToken(dto.idToken, dto.nonce);

    if (!identity.emailVerified) {
      throw new ForbiddenException(
        'Cannot authenticate or link an OAuth account without a verified provider email address',
      );
    }

    const existingOAuth = await this.prismaService.oAuthAccount.findUnique({
      where: {
        provider_providerUserId: {
          provider,
          providerUserId: identity.subject,
        },
      },
      include: {
        user: {
          include: {
            doctorProfile: {
              select: { verificationStatus: true },
            },
          },
        },
      },
    });

    // Case 1: Existing OAuth link found
    if (existingOAuth) {
      const linkedUser = existingOAuth.user;
      if (linkedUser.status === UserStatus.deleted || linkedUser.deletedAt !== null) {
        throw new UnauthorizedException('Account is no longer active');
      }
      if (linkedUser.status === UserStatus.suspended) {
        throw new ForbiddenException('Account is suspended');
      }

      const issued = await this.prismaService.executeInTransaction(async (tx) => {
        await tx.user.update({
          where: { id: linkedUser.id },
          data: { lastLoginAt: new Date() },
        });
        const sessionTokens = await this.tokenSessionService.createSessionAndTokens(
          { id: linkedUser.id, role: linkedUser.role },
          Boolean(dto.rememberMe),
          meta,
          tx,
        );
        await tx.auditLog.create({
          data: {
            actorId: linkedUser.id,
            actorRole: linkedUser.role,
            action: 'auth.oauth_login_succeeded',
            targetType: 'refresh_token',
            targetId: sessionTokens.sessionId,
            ipAddress: meta.ipAddress?.slice(0, 45) ?? null,
            metadata: { provider },
          },
        });
        return sessionTokens;
      });

      return {
        tokenType: 'Bearer',
        accessToken: issued.accessToken,
        refreshToken: issued.refreshToken,
        expiresInSec: issued.expiresInSec,
        user: this.toSafeUserDto(linkedUser),
      };
    }

    // Case 2: Check whether a local/other account with this email already exists
    const existingEmailUser = await this.prismaService.user.findUnique({
      where: { email: identity.email },
      include: {
        doctorProfile: {
          select: { verificationStatus: true },
        },
      },
    });

    if (existingEmailUser) {
      if (existingEmailUser.status === UserStatus.deleted || existingEmailUser.deletedAt !== null) {
        throw new UnauthorizedException('Account is no longer active');
      }
      if (existingEmailUser.status === UserStatus.suspended) {
        throw new ForbiddenException('Account is suspended');
      }
      if (existingEmailUser.role === UserRole.admin) {
        throw new ForbiddenException('Administrator accounts cannot be linked via social OAuth');
      }
      // Strict security rule: NEVER auto-link to a local account whose email was never verified!
      if (!existingEmailUser.emailVerifiedAt) {
        throw new ConflictException(
          'An unverified account already exists with this email. Verify your email first before linking OAuth.',
        );
      }
      if (dto.role && existingEmailUser.role !== dto.role) {
        throw new ConflictException('This email is already registered under a different role');
      }

      const issued = await this.prismaService.executeInTransaction(async (tx) => {
        await tx.oAuthAccount.create({
          data: {
            userId: existingEmailUser.id,
            provider,
            providerUserId: identity.subject,
          },
        });
        await tx.user.update({
          where: { id: existingEmailUser.id },
          data: { lastLoginAt: new Date() },
        });
        const sessionTokens = await this.tokenSessionService.createSessionAndTokens(
          { id: existingEmailUser.id, role: existingEmailUser.role },
          Boolean(dto.rememberMe),
          meta,
          tx,
        );
        await tx.auditLog.create({
          data: {
            actorId: existingEmailUser.id,
            actorRole: existingEmailUser.role,
            action: 'auth.oauth_linked',
            targetType: 'user',
            targetId: existingEmailUser.id,
            ipAddress: meta.ipAddress?.slice(0, 45) ?? null,
            metadata: { provider },
          },
        });
        return sessionTokens;
      });

      return {
        tokenType: 'Bearer',
        accessToken: issued.accessToken,
        refreshToken: issued.refreshToken,
        expiresInSec: issued.expiresInSec,
        user: this.toSafeUserDto(existingEmailUser),
      };
    }

    // Case 3: Brand-new user registration via OAuth -> requires explicit role ('patient' | 'doctor')
    if (!dto.role) {
      throw new BadRequestException(
        'Role selection (patient or doctor) is required when creating a new account via OAuth',
      );
    }

    const assignedRole = dto.role === 'doctor' ? UserRole.doctor : UserRole.patient;
    const resolvedName =
      dto.fullName ?? identity.fullName ?? identity.email.split('@')[0] ?? 'Naillix User';

    const { newUser, issued } = await this.prismaService.executeInTransaction(async (tx) => {
      const now = new Date();
      const user = await tx.user.create({
        data: {
          email: identity.email,
          passwordHash: null,
          role: assignedRole,
          fullName: resolvedName.slice(0, 150),
          locale: dto.locale ?? LocaleCode.en,
          status: UserStatus.active,
          emailVerifiedAt: now,
          lastLoginAt: now,
          oauthAccounts: {
            create: {
              provider,
              providerUserId: identity.subject,
            },
          },
          notificationPreference: {
            create: {},
          },
          ...(assignedRole === UserRole.patient
            ? { patientProfile: { create: {} } }
            : {
                doctorProfile: {
                  create: {
                    specialty: 'Dermatology',
                    verificationStatus: DoctorVerificationStatus.pending,
                  },
                },
              }),
        },
        include: {
          doctorProfile: {
            select: { verificationStatus: true },
          },
        },
      });

      const sessionTokens = await this.tokenSessionService.createSessionAndTokens(
        { id: user.id, role: user.role },
        Boolean(dto.rememberMe),
        meta,
        tx,
      );

      await tx.auditLog.create({
        data: {
          actorId: user.id,
          actorRole: user.role,
          action: 'auth.oauth_registered',
          targetType: 'user',
          targetId: user.id,
          ipAddress: meta.ipAddress?.slice(0, 45) ?? null,
          metadata: {
            provider,
            role: user.role,
            doctorVerificationStatus: user.doctorProfile?.verificationStatus ?? null,
          },
        },
      });

      return { newUser: user, issued: sessionTokens };
    });

    return {
      tokenType: 'Bearer',
      accessToken: issued.accessToken,
      refreshToken: issued.refreshToken,
      expiresInSec: issued.expiresInSec,
      user: this.toSafeUserDto(newUser),
    };
  }

  // --------------------------------------------------------------------------
  // Internal Brute-Force & Helper Methods
  // --------------------------------------------------------------------------

  private async assertNotLockedOut(email: string, ipAddress?: string): Promise<void> {
    const maxFailures = this.configService.get('AUTH_LOGIN_MAX_FAILURES', { infer: true });
    const emailKey = `auth:login_fail:email:${email}`;
    const ipKey = `auth:login_fail:ip:${ipAddress ?? 'unknown'}`;

    const [emailCountRaw, ipCountRaw] = await Promise.all([
      this.redisService.get(emailKey),
      this.redisService.get(ipKey),
    ]);

    const emailFailures = emailCountRaw ? Number(emailCountRaw) : 0;
    const ipFailures = ipCountRaw ? Number(ipCountRaw) : 0;

    if (emailFailures >= maxFailures || ipFailures >= maxFailures * 3) {
      throw new HttpException(
        {
          statusCode: HttpStatus.TOO_MANY_REQUESTS,
          error: 'ACCOUNT_TEMPORARILY_LOCKED',
          message: 'Too many failed sign-in attempts. Please try again later.',
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  private async recordLoginFailure(
    email: string,
    ipAddress: string | undefined,
    userId: string | null,
  ): Promise<void> {
    const lockoutSec = this.configService.get('AUTH_LOGIN_LOCKOUT_SEC', { infer: true });
    const maxFailures = this.configService.get('AUTH_LOGIN_MAX_FAILURES', { infer: true });

    const emailKey = `auth:login_fail:email:${email}`;
    const ipKey = `auth:login_fail:ip:${ipAddress ?? 'unknown'}`;

    const [emailResult] = await Promise.all([
      this.redisService.incrementRateLimit(emailKey, lockoutSec),
      this.redisService.incrementRateLimit(ipKey, lockoutSec),
    ]);

    const action = emailResult.count >= maxFailures ? 'auth.login_locked_out' : 'auth.login_failed';

    await this.prismaService.auditLog.create({
      data: {
        actorId: userId,
        action,
        targetType: 'user',
        targetId: userId,
        ipAddress: ipAddress?.slice(0, 45) ?? null,
        metadata: { consecutiveFailures: emailResult.count },
      },
    });
  }

  private async clearLoginFailures(email: string, ipAddress?: string): Promise<void> {
    await this.redisService.del(
      `auth:login_fail:email:${email}`,
      `auth:login_fail:ip:${ipAddress ?? 'unknown'}`,
    );
  }

  private async deliverOtpSafely(params: {
    toEmail: string;
    fullName: string;
    otpCode: string;
    purpose: OtpPurpose;
    expiresInMinutes: number;
  }): Promise<void> {
    try {
      await this.mailService.sendOtpEmail(params);
    } catch (error: unknown) {
      this.logger.error(
        `SMTP delivery failed for purpose=${params.purpose}: ${error instanceof Error ? error.message : 'unknown error'}`,
      );
    }
  }

  private toSafeUserDto(user: UserWithDoctorStatus): AuthUserResponseDto {
    return {
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      phone: user.phone,
      avatarUrl: user.avatarUrl,
      role: user.role,
      status: user.status,
      emailVerified: Boolean(user.emailVerifiedAt),
      locale: user.locale,
      timezone: user.timezone,
      ...(user.doctorProfile
        ? { doctorVerificationStatus: user.doctorProfile.verificationStatus }
        : {}),
    };
  }
}
