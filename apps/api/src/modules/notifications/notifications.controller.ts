import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { Request } from 'express';
import { AuthRateLimit } from '../../common/decorators/auth-rate-limit.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import type { SessionClientMeta } from '../auth/token-session.service';
import { DeviceTokenService } from './device-token.service';
import {
  DeviceRegistrationResponseDto,
  ListNotificationsQueryDto,
  MarkAllReadResponseDto,
  NotificationItemResponseDto,
  NotificationListResponseDto,
  RegisterDeviceTokenDto,
  UnreadCountResponseDto,
} from './dto/notifications.dto';
import { NotificationsService } from './notifications.service';

@ApiTags('Notifications')
@ApiBearerAuth('jwt-access')
@Controller('notifications')
export class NotificationsController {
  constructor(
    private readonly notificationsService: NotificationsService,
    private readonly deviceTokenService: DeviceTokenService,
  ) {}

  @Get()
  @ApiOperation({
    summary:
      'Retrieve cursor-paginated in-app notifications for the authenticated user with category and unread filtering',
  })
  @ApiOkResponse({ type: NotificationListResponseDto })
  @ApiUnauthorizedResponse({ description: 'Authentication required' })
  async listNotifications(
    @CurrentUser() actor: AuthenticatedUser,
    @Query() query: ListNotificationsQueryDto,
  ): Promise<NotificationListResponseDto> {
    return this.notificationsService.listMyNotifications(actor, query);
  }

  @Get('unread-count')
  @ApiOperation({
    summary: 'Retrieve current unread notification count for the authenticated user',
  })
  @ApiOkResponse({ type: UnreadCountResponseDto })
  @ApiUnauthorizedResponse({ description: 'Authentication required' })
  async getUnreadCount(@CurrentUser() actor: AuthenticatedUser): Promise<UnreadCountResponseDto> {
    return this.notificationsService.getUnreadCount(actor);
  }

  @Post('read-all')
  @HttpCode(HttpStatus.OK)
  @AuthRateLimit({ keyPrefix: 'notif-read-all', limit: 30, windowSec: 60 })
  @ApiOperation({ summary: 'Mark all unread notifications as read for the authenticated user' })
  @ApiOkResponse({ type: MarkAllReadResponseDto })
  @ApiTooManyRequestsResponse({ description: 'Rate limit exceeded' })
  async markAllAsRead(@CurrentUser() actor: AuthenticatedUser): Promise<MarkAllReadResponseDto> {
    return this.notificationsService.markAllAsRead(actor);
  }

  @Get('devices')
  @ApiOperation({
    summary: 'List active push device registrations for the authenticated user (tokens masked)',
  })
  @ApiOkResponse({ type: [DeviceRegistrationResponseDto] })
  async listDevices(
    @CurrentUser() actor: AuthenticatedUser,
  ): Promise<DeviceRegistrationResponseDto[]> {
    return this.deviceTokenService.listMyDevices(actor);
  }

  @Post('devices')
  @HttpCode(HttpStatus.OK)
  @AuthRateLimit({ keyPrefix: 'notif-device-reg', limit: 30, windowSec: 60 })
  @ApiOperation({
    summary:
      'Register or rotate an FCM device token bound to the authenticated user and current session',
  })
  @ApiOkResponse({ type: DeviceRegistrationResponseDto })
  @ApiBadRequestResponse({ description: 'Invalid token format or payload' })
  @ApiForbiddenResponse({ description: 'Cannot rotate another user device token' })
  @ApiTooManyRequestsResponse({ description: 'Rate limit exceeded' })
  async registerDevice(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: RegisterDeviceTokenDto,
    @Req() req: Request,
  ): Promise<DeviceRegistrationResponseDto> {
    return this.deviceTokenService.registerOrRotateDevice(actor, dto, this.extractMeta(req));
  }

  @Delete('devices/:deviceId')
  @ApiOperation({ summary: 'Deregister an authorized push device registration' })
  @ApiOkResponse({
    schema: { type: 'object', properties: { deregistered: { type: 'boolean', example: true } } },
  })
  @ApiForbiddenResponse({ description: 'Cannot deregister another user device' })
  @ApiNotFoundResponse({ description: 'Device registration not found' })
  async deregisterDevice(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('deviceId', ParseUUIDPipe) deviceId: string,
    @Req() req: Request,
  ): Promise<{ deregistered: boolean }> {
    return this.deviceTokenService.deregisterDevice(actor, deviceId, this.extractMeta(req));
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Retrieve details of a single notification owned by the authenticated user',
  })
  @ApiOkResponse({ type: NotificationItemResponseDto })
  @ApiForbiddenResponse({ description: 'Notification belongs to another user' })
  @ApiNotFoundResponse({ description: 'Notification not found' })
  async getNotification(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<NotificationItemResponseDto> {
    return this.notificationsService.getMyNotificationById(actor, id);
  }

  @Patch(':id/read')
  @AuthRateLimit({ keyPrefix: 'notif-read', limit: 60, windowSec: 60 })
  @ApiOperation({ summary: 'Mark a single notification as read (idempotent)' })
  @ApiOkResponse({ type: NotificationItemResponseDto })
  @ApiForbiddenResponse({ description: 'Notification belongs to another user' })
  @ApiNotFoundResponse({ description: 'Notification not found' })
  async markAsRead(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<NotificationItemResponseDto> {
    return this.notificationsService.markAsRead(actor, id);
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
