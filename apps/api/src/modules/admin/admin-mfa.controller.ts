import { Body, Controller, Get, HttpCode, HttpStatus, Post, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { IsString, Matches, MaxLength, MinLength } from 'class-validator';
import type { Request } from 'express';
import { AuthRateLimit } from '../../common/decorators/auth-rate-limit.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { AdminMfaService } from './admin-mfa.service';

export class TotpCodeDto {
  @ApiProperty({ example: '123456', description: '6-digit RFC 6238 TOTP code' })
  @IsString()
  @Matches(/^\d{6}$/, { message: 'code must be a 6-digit numeric TOTP token' })
  code!: string;
}

export class RecoveryCodeDto {
  @ApiProperty({ example: 'A1B2C-D3E4F' })
  @IsString()
  @MinLength(8)
  @MaxLength(32)
  recoveryCode!: string;
}

export class DisableMfaDto {
  @ApiProperty({ minLength: 8, maxLength: 128 })
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  currentPassword!: string;
}

@ApiTags('Admin MFA')
@ApiBearerAuth('jwt-access')
@Roles(UserRole.admin)
@Controller('admin/mfa')
export class AdminMfaController {
  constructor(private readonly mfaService: AdminMfaService) {}

  @Get('status')
  @ApiOperation({
    summary: 'Retrieve administrator MFA enrollment and current session step-up status',
  })
  getStatus(@CurrentUser() admin: AuthenticatedUser) {
    return this.mfaService.getStatus(admin);
  }

  @Post('enroll')
  @HttpCode(HttpStatus.CREATED)
  @AuthRateLimit({ keyPrefix: 'admin-mfa-enroll', limit: 10, windowSec: 300 })
  @ApiOperation({
    summary: 'Initiate TOTP MFA enrollment (returns otpauth URI; requires confirmation)',
  })
  enroll(@CurrentUser() admin: AuthenticatedUser, @Req() req: Request) {
    return this.mfaService.beginEnrollment(admin, req.ip);
  }

  @Post('confirm')
  @HttpCode(HttpStatus.OK)
  @AuthRateLimit({ keyPrefix: 'admin-mfa-confirm', limit: 10, windowSec: 300 })
  @ApiOperation({
    summary: 'Confirm TOTP MFA enrollment and receive 8 single-use recovery codes once',
  })
  confirm(@CurrentUser() admin: AuthenticatedUser, @Body() dto: TotpCodeDto, @Req() req: Request) {
    return this.mfaService.confirmEnrollment(admin, dto.code, req.ip);
  }

  @Post('verify')
  @HttpCode(HttpStatus.OK)
  @AuthRateLimit({ keyPrefix: 'admin-mfa-verify', limit: 10, windowSec: 300 })
  @ApiOperation({
    summary: 'Verify TOTP challenge to establish recent MFA step-up for sensitive actions',
  })
  verify(@CurrentUser() admin: AuthenticatedUser, @Body() dto: TotpCodeDto, @Req() req: Request) {
    return this.mfaService.verifyChallenge(admin, dto.code, req.ip);
  }

  @Post('recovery')
  @HttpCode(HttpStatus.OK)
  @AuthRateLimit({ keyPrefix: 'admin-mfa-recovery', limit: 5, windowSec: 300 })
  @ApiOperation({ summary: 'Consume a single-use recovery code to establish MFA step-up' })
  useRecovery(
    @CurrentUser() admin: AuthenticatedUser,
    @Body() dto: RecoveryCodeDto,
    @Req() req: Request,
  ) {
    return this.mfaService.verifyRecoveryCode(admin, dto.recoveryCode, req.ip);
  }

  @Post('disable')
  @HttpCode(HttpStatus.OK)
  @AuthRateLimit({ keyPrefix: 'admin-mfa-disable', limit: 5, windowSec: 300 })
  @ApiOperation({
    summary: 'Disable administrator MFA (requires current password and active MFA step-up)',
  })
  disable(
    @CurrentUser() admin: AuthenticatedUser,
    @Body() dto: DisableMfaDto,
    @Req() req: Request,
  ) {
    return this.mfaService.disableMfa(admin, dto.currentPassword, req.ip);
  }
}
