import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Patch,
  Put,
  Req,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { Request } from 'express';
import { AuthRateLimit } from '../../common/decorators/auth-rate-limit.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import type { SessionClientMeta } from '../auth/token-session.service';
import {
  DeleteAccountDto,
  DeleteAccountResponseDto,
  NotificationPreferencesResponseDto,
  UpdateAvatarMetadataDto,
  UpdateNotificationPreferencesDto,
  UpdateUserPersonalInfoDto,
  UpdateUserPreferencesDto,
  UserAccountResponseDto,
  UserPreferencesResponseDto,
} from './dto/users.dto';
import { UsersService } from './users.service';

@ApiTags('Users')
@ApiBearerAuth('jwt-access')
@Controller('users')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Patch('me')
  @ApiOperation({
    summary: 'Update current authenticated user personal information (email/role/status immutable)',
  })
  @ApiOkResponse({ type: UserAccountResponseDto })
  @ApiBadRequestResponse({
    description: 'Validation error or forbidden/non-whitelisted fields (e.g., role, status, email)',
  })
  @ApiUnauthorizedResponse({ description: 'Authentication required' })
  async updateMe(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateUserPersonalInfoDto,
    @Req() req: Request,
  ): Promise<UserAccountResponseDto> {
    return this.usersService.updatePersonalInfo(user, dto, this.extractMeta(req));
  }

  @Patch('me/avatar')
  @ApiOperation({
    summary:
      'Update profile avatar metadata (validates private key boundary; binary S3 upload deferred to Phase 05)',
  })
  @ApiOkResponse({ type: UserAccountResponseDto })
  @ApiBadRequestResponse({ description: 'Invalid avatar MIME type, file size, or object key' })
  @ApiUnauthorizedResponse({ description: 'Authentication required' })
  async updateAvatar(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateAvatarMetadataDto,
    @Req() req: Request,
  ): Promise<UserAccountResponseDto> {
    return this.usersService.updateAvatarMetadata(user, dto, this.extractMeta(req));
  }

  @Patch('me/preferences')
  @ApiOperation({ summary: 'Update UI language (en, ar, fr) and IANA timezone preferences' })
  @ApiOkResponse({ type: UserPreferencesResponseDto })
  @ApiBadRequestResponse({ description: 'Invalid locale or timezone' })
  @ApiUnauthorizedResponse({ description: 'Authentication required' })
  async updatePreferences(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateUserPreferencesDto,
    @Req() req: Request,
  ): Promise<UserPreferencesResponseDto> {
    return this.usersService.updatePreferences(user, dto, this.extractMeta(req));
  }

  @Get('me/notification-preferences')
  @ApiOperation({ summary: 'Retrieve current user notification channel preferences' })
  @ApiOkResponse({ type: NotificationPreferencesResponseDto })
  @ApiUnauthorizedResponse({ description: 'Authentication required' })
  async getNotificationPreferences(
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<NotificationPreferencesResponseDto> {
    return this.usersService.getNotificationPreferences(user);
  }

  @Put('me/notification-preferences')
  @ApiOperation({
    summary:
      'Update role-permitted notification preferences (security and payment alerts remain enforced)',
  })
  @ApiOkResponse({ type: NotificationPreferencesResponseDto })
  @ApiForbiddenResponse({
    description: 'Attempting to modify preferences reserved for another role',
  })
  @ApiUnauthorizedResponse({ description: 'Authentication required' })
  async updateNotificationPreferences(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateNotificationPreferencesDto,
    @Req() req: Request,
  ): Promise<NotificationPreferencesResponseDto> {
    return this.usersService.updateNotificationPreferences(user, dto, this.extractMeta(req));
  }

  @AuthRateLimit({ keyPrefix: 'delete_account', limit: 5, windowSec: 300 })
  @Delete('me')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Permanently delete (soft-delete & anonymize PII) current user account with password confirmation',
  })
  @ApiOkResponse({ type: DeleteAccountResponseDto })
  @ApiBadRequestResponse({ description: 'Missing password/confirmation' })
  @ApiUnauthorizedResponse({ description: 'Incorrect currentPassword or invalid token' })
  @ApiConflictResponse({ description: 'Active pending/scheduled consultations block deletion' })
  async deleteMe(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: DeleteAccountDto,
    @Req() req: Request,
  ): Promise<DeleteAccountResponseDto> {
    return this.usersService.deleteAccount(user, dto, this.extractMeta(req));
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
