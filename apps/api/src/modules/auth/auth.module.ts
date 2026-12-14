import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { OAuthProvider } from '@prisma/client';
import type { EnvConfig } from '../../common/config/env.validation';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { OtpService } from './otp.service';
import { PasswordService } from './password.service';
import { JwksOAuthVerifier } from './providers/jwks-oauth.verifier';
import { APPLE_OAUTH_VERIFIER, GOOGLE_OAUTH_VERIFIER } from './providers/oauth-verifier.interface';
import { TokenSessionService } from './token-session.service';

@Module({
  imports: [JwtModule.register({})],
  controllers: [AuthController],
  providers: [
    PasswordService,
    OtpService,
    TokenSessionService,
    AuthService,
    {
      provide: GOOGLE_OAUTH_VERIFIER,
      inject: [ConfigService],
      useFactory: (configService: ConfigService<EnvConfig, true>): JwksOAuthVerifier =>
        new JwksOAuthVerifier({
          provider: OAuthProvider.google,
          allowedIssuers: ['https://accounts.google.com', 'accounts.google.com'],
          expectedAudience: configService.get('GOOGLE_CLIENT_ID', { infer: true }),
          jwksUrl: configService.get('GOOGLE_JWKS_URL', { infer: true }),
        }),
    },
    {
      provide: APPLE_OAUTH_VERIFIER,
      inject: [ConfigService],
      useFactory: (configService: ConfigService<EnvConfig, true>): JwksOAuthVerifier =>
        new JwksOAuthVerifier({
          provider: OAuthProvider.apple,
          allowedIssuers: ['https://appleid.apple.com'],
          expectedAudience: configService.get('APPLE_SERVICE_ID', { infer: true }),
          jwksUrl: configService.get('APPLE_JWKS_URL', { infer: true }),
        }),
    },
  ],
  exports: [
    JwtModule,
    AuthService,
    PasswordService,
    TokenSessionService,
    GOOGLE_OAUTH_VERIFIER,
    APPLE_OAUTH_VERIFIER,
  ],
})
export class AuthModule {}
