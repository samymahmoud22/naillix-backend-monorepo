import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { OAuthProvider } from '@prisma/client';
import type { Request } from 'express';
import { AuthRateLimit } from '../../common/decorators/auth-rate-limit.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { AuthService } from './auth.service';
import {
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
import type { SessionClientMeta } from './token-session.service';

@ApiTags('Authentication')
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Public()
  @AuthRateLimit({ keyPrefix: 'register', limit: 15, windowSec: 60 })
  @Post('register')
  @ApiOperation({ summary: 'Register a new patient or doctor account and send 6-digit email OTP' })
  @ApiCreatedResponse({ type: RegisterResponseDto })
  @ApiBadRequestResponse({ description: 'Invalid input, weak password, or disallowed role' })
  @ApiConflictResponse({ description: 'Email is already registered' })
  @ApiTooManyRequestsResponse({ description: 'Rate limit exceeded' })
  async register(@Body() dto: RegisterDto, @Req() req: Request): Promise<RegisterResponseDto> {
    return this.authService.register(dto, this.extractMeta(req));
  }

  @Public()
  @AuthRateLimit({ keyPrefix: 'verify_email', limit: 15, windowSec: 60 })
  @Post('verify-email')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Verify 6-digit email OTP code' })
  @ApiOkResponse({ type: MessageResponseDto })
  @ApiBadRequestResponse({ description: 'Invalid, expired, or already-used OTP code' })
  @ApiTooManyRequestsResponse({ description: 'Rate limit exceeded' })
  async verifyEmail(@Body() dto: VerifyEmailDto, @Req() req: Request): Promise<MessageResponseDto> {
    return this.authService.verifyEmail(dto, this.extractMeta(req));
  }

  @Public()
  @AuthRateLimit({ keyPrefix: 'resend_otp', limit: 10, windowSec: 60 })
  @Post('resend-otp')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Resend 6-digit verification or password-reset OTP' })
  @ApiOkResponse({ type: MessageResponseDto })
  @ApiTooManyRequestsResponse({ description: 'Cooldown or hourly resend limit exceeded' })
  async resendOtp(@Body() dto: ResendOtpDto, @Req() req: Request): Promise<MessageResponseDto> {
    return this.authService.resendOtp(dto, this.extractMeta(req));
  }

  @Public()
  @AuthRateLimit({ keyPrefix: 'login', limit: 20, windowSec: 60 })
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Sign in with email and password' })
  @ApiOkResponse({ type: AuthTokensResponseDto })
  @ApiUnauthorizedResponse({ description: 'Invalid email or password' })
  @ApiForbiddenResponse({ description: 'Email not verified or account suspended' })
  @ApiTooManyRequestsResponse({ description: 'Account temporarily locked after failed attempts' })
  async login(@Body() dto: LoginDto, @Req() req: Request): Promise<AuthTokensResponseDto> {
    return this.authService.login(dto, this.extractMeta(req));
  }

  @Public()
  @AuthRateLimit({ keyPrefix: 'refresh', limit: 30, windowSec: 60 })
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Rotate single-use refresh token and mint a new short-lived JWT access token',
  })
  @ApiOkResponse({ type: AuthTokensResponseDto })
  @ApiUnauthorizedResponse({
    description: 'Expired, invalid, or reused refresh token (reuse invalidates session family)',
  })
  @ApiForbiddenResponse({ description: 'Account suspended' })
  async refresh(@Body() dto: RefreshTokenDto, @Req() req: Request): Promise<AuthTokensResponseDto> {
    return this.authService.refresh(dto, this.extractMeta(req));
  }

  @Public()
  @AuthRateLimit({ keyPrefix: 'forgot_password', limit: 10, windowSec: 60 })
  @Post('forgot-password')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Request a 6-digit password reset OTP via email' })
  @ApiOkResponse({ type: MessageResponseDto })
  @ApiTooManyRequestsResponse({ description: 'Cooldown or rate limit exceeded' })
  async forgotPassword(
    @Body() dto: ForgotPasswordDto,
    @Req() req: Request,
  ): Promise<MessageResponseDto> {
    return this.authService.forgotPassword(dto, this.extractMeta(req));
  }

  @Public()
  @AuthRateLimit({ keyPrefix: 'verify_reset_otp', limit: 10, windowSec: 60 })
  @Post('verify-reset-otp')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Exchange a valid 6-digit password reset OTP for a short-lived single-use resetToken',
  })
  @ApiOkResponse({ type: VerifyResetOtpResponseDto })
  @ApiBadRequestResponse({ description: 'Invalid or expired OTP code' })
  async verifyResetOtp(
    @Body() dto: VerifyResetOtpDto,
    @Req() req: Request,
  ): Promise<VerifyResetOtpResponseDto> {
    return this.authService.verifyResetOtp(dto, this.extractMeta(req));
  }

  @Public()
  @AuthRateLimit({ keyPrefix: 'reset_password', limit: 10, windowSec: 60 })
  @Post('reset-password')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Reset password using resetToken (or email + OTP), enforcing password history',
  })
  @ApiOkResponse({ type: MessageResponseDto })
  @ApiBadRequestResponse({ description: 'Invalid token/OTP, weak password, or reused password' })
  async resetPassword(
    @Body() dto: ResetPasswordDto,
    @Req() req: Request,
  ): Promise<MessageResponseDto> {
    return this.authService.resetPassword(dto, this.extractMeta(req));
  }

  @Public()
  @AuthRateLimit({ keyPrefix: 'oauth_google', limit: 15, windowSec: 60 })
  @Post('oauth/google')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Sign in or register via Google OAuth ID token' })
  @ApiOkResponse({ type: AuthTokensResponseDto })
  @ApiBadRequestResponse({ description: 'Missing role for new account or invalid payload' })
  @ApiUnauthorizedResponse({ description: 'Invalid Google ID token' })
  @ApiConflictResponse({ description: 'Unverified local account or conflicting role exists' })
  @ApiServiceUnavailableResponse({ description: 'Google OAuth credentials pending configuration' })
  async loginWithGoogle(
    @Body() dto: OAuthLoginDto,
    @Req() req: Request,
  ): Promise<AuthTokensResponseDto> {
    return this.authService.loginWithOAuth(OAuthProvider.google, dto, this.extractMeta(req));
  }

  @Public()
  @AuthRateLimit({ keyPrefix: 'oauth_apple', limit: 15, windowSec: 60 })
  @Post('oauth/apple')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Sign in or register via Apple Sign In ID token' })
  @ApiOkResponse({ type: AuthTokensResponseDto })
  @ApiBadRequestResponse({ description: 'Missing role for new account or invalid payload' })
  @ApiUnauthorizedResponse({ description: 'Invalid Apple identity token' })
  @ApiConflictResponse({ description: 'Unverified local account or conflicting role exists' })
  @ApiServiceUnavailableResponse({ description: 'Apple Sign In credentials pending configuration' })
  async loginWithApple(
    @Body() dto: OAuthLoginDto,
    @Req() req: Request,
  ): Promise<AuthTokensResponseDto> {
    return this.authService.loginWithOAuth(OAuthProvider.apple, dto, this.extractMeta(req));
  }

  @ApiBearerAuth('jwt-access')
  @AuthRateLimit({ keyPrefix: 'change_password', limit: 10, windowSec: 60 })
  @Post('change-password')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Change current authenticated user password and revoke active sessions',
  })
  @ApiOkResponse({ type: MessageResponseDto })
  @ApiBadRequestResponse({ description: 'Weak password or password matches recent history' })
  @ApiUnauthorizedResponse({ description: 'Invalid token or incorrect currentPassword' })
  async changePassword(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ChangePasswordDto,
    @Req() req: Request,
  ): Promise<MessageResponseDto> {
    return this.authService.changePassword(user, dto, this.extractMeta(req));
  }

  @ApiBearerAuth('jwt-access')
  @Post('logout')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Revoke current session and access token' })
  @ApiOkResponse({ type: MessageResponseDto })
  @ApiUnauthorizedResponse({ description: 'Authentication required' })
  async logout(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: LogoutDto,
    @Req() req: Request,
  ): Promise<MessageResponseDto> {
    return this.authService.logout(user, dto, this.extractMeta(req));
  }

  @ApiBearerAuth('jwt-access')
  @Post('logout-all')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Revoke all active sessions across all devices for current user' })
  @ApiOkResponse({ type: MessageResponseDto })
  @ApiUnauthorizedResponse({ description: 'Authentication required' })
  async logoutAll(
    @CurrentUser() user: AuthenticatedUser,
    @Req() req: Request,
  ): Promise<MessageResponseDto> {
    return this.authService.logoutAllDevices(user, this.extractMeta(req));
  }

  @ApiBearerAuth('jwt-access')
  @Get('me')
  @ApiOperation({ summary: 'Get current authenticated user profile and verification state' })
  @ApiOkResponse({ type: AuthUserResponseDto })
  @ApiUnauthorizedResponse({ description: 'Authentication required' })
  async getMe(@CurrentUser() user: AuthenticatedUser): Promise<AuthUserResponseDto> {
    return this.authService.getCurrentUserProfile(user);
  }

  @ApiBearerAuth('jwt-access')
  @Get('sessions')
  @ApiOperation({ summary: 'List active sessions for current authenticated user' })
  @ApiOkResponse({ type: [ActiveSessionResponseDto] })
  @ApiUnauthorizedResponse({ description: 'Authentication required' })
  async getSessions(@CurrentUser() user: AuthenticatedUser): Promise<ActiveSessionResponseDto[]> {
    return this.authService.listSessions(user);
  }

  @ApiBearerAuth('jwt-access')
  @Delete('sessions/:sessionId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Revoke a specific active session belonging to current user' })
  @ApiOkResponse({ type: MessageResponseDto })
  @ApiNotFoundResponse({ description: 'Session not found' })
  @ApiUnauthorizedResponse({ description: 'Authentication required' })
  async revokeSession(
    @CurrentUser() user: AuthenticatedUser,
    @Param('sessionId', ParseUUIDPipe) sessionId: string,
    @Req() req: Request,
  ): Promise<MessageResponseDto> {
    return this.authService.revokeSession(user, sessionId, this.extractMeta(req));
  }

  private extractMeta(req: Request): SessionClientMeta {
    const forwarded = req.headers['x-forwarded-for'];
    const ipAddress =
      typeof forwarded === 'string' && forwarded.trim().length > 0
        ? forwarded.split(',')[0].trim()
        : req.ip || req.socket.remoteAddress;

    const uaHeader = req.headers['user-agent'];
    const userAgent = typeof uaHeader === 'string' ? uaHeader : undefined;

    return { ipAddress, userAgent };
  }
}
