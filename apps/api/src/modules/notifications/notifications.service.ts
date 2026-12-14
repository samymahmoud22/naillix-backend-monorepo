import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import {
  AuthorizationPolicyService,
  PermissionAction,
} from '../../common/policies/authorization-policy.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import type {
  ListNotificationsQueryDto,
  MarkAllReadResponseDto,
  NotificationItemResponseDto,
  NotificationListResponseDto,
  UnreadCountResponseDto,
} from './dto/notifications.dto';
import {
  REALTIME_NOTIFICATION_PROVIDER_PORT,
  type RealtimeNotificationProviderPort,
} from './notification-providers.ports';

interface CursorPayload {
  createdAt: string;
  id: string;
}

const SAFE_NOTIFICATION_SELECT = {
  id: true,
  userId: true,
  category: true,
  type: true,
  locale: true,
  title: true,
  body: true,
  resourceType: true,
  resourceId: true,
  deepLink: true,
  isRead: true,
  readAt: true,
  createdAt: true,
} as const;

@Injectable()
export class NotificationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authorizationPolicy: AuthorizationPolicyService,
    @Inject(REALTIME_NOTIFICATION_PROVIDER_PORT)
    private readonly realtimeProvider: RealtimeNotificationProviderPort,
  ) {}

  async listMyNotifications(
    actor: AuthenticatedUser,
    query: ListNotificationsQueryDto,
  ): Promise<NotificationListResponseDto> {
    this.authorizationPolicy.assertPermission(actor, PermissionAction.USER_READ_SELF);

    const limit = query.limit ?? 20;
    const decodedCursor = query.cursor ? this.decodeCursor(query.cursor) : null;

    const whereClauses: Prisma.NotificationWhereInput[] = [{ userId: actor.id }];

    if (query.category) {
      whereClauses.push({ category: query.category });
    }
    if (query.unreadOnly) {
      whereClauses.push({ isRead: false });
    }
    if (decodedCursor) {
      const cursorDate = new Date(decodedCursor.createdAt);
      whereClauses.push({
        OR: [
          { createdAt: { lt: cursorDate } },
          {
            AND: [{ createdAt: cursorDate }, { id: { lt: decodedCursor.id } }],
          },
        ],
      });
    }

    const [rows, unreadCount] = await Promise.all([
      this.prisma.notification.findMany({
        where: { AND: whereClauses },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: limit + 1,
        select: SAFE_NOTIFICATION_SELECT,
      }),
      this.prisma.notification.count({
        where: { userId: actor.id, isRead: false },
      }),
    ]);

    const hasMore = rows.length > limit;
    const pageRows = hasMore ? rows.slice(0, limit) : rows;
    const last = pageRows[pageRows.length - 1];

    return {
      items: pageRows.map((row) => this.mapItem(row)),
      nextCursor:
        hasMore && last
          ? this.encodeCursor({ createdAt: last.createdAt.toISOString(), id: last.id })
          : null,
      unreadCount,
    };
  }

  async getMyNotificationById(
    actor: AuthenticatedUser,
    notificationId: string,
  ): Promise<NotificationItemResponseDto> {
    this.authorizationPolicy.assertPermission(actor, PermissionAction.USER_READ_SELF);

    const row = await this.prisma.notification.findUnique({
      where: { id: notificationId },
      select: SAFE_NOTIFICATION_SELECT,
    });

    if (!row) {
      throw new NotFoundException('Notification not found');
    }

    if (row.userId !== actor.id) {
      throw new ForbiddenException('You do not have permission to access this notification');
    }

    return this.mapItem(row);
  }

  async getUnreadCount(actor: AuthenticatedUser): Promise<UnreadCountResponseDto> {
    this.authorizationPolicy.assertPermission(actor, PermissionAction.USER_READ_SELF);

    const unreadCount = await this.prisma.notification.count({
      where: { userId: actor.id, isRead: false },
    });

    return { unreadCount };
  }

  async markAsRead(
    actor: AuthenticatedUser,
    notificationId: string,
  ): Promise<NotificationItemResponseDto> {
    this.authorizationPolicy.assertPermission(actor, PermissionAction.USER_UPDATE_SELF);

    const existing = await this.prisma.notification.findUnique({
      where: { id: notificationId },
      select: SAFE_NOTIFICATION_SELECT,
    });

    if (!existing) {
      throw new NotFoundException('Notification not found');
    }

    if (existing.userId !== actor.id) {
      throw new ForbiddenException('You do not have permission to update this notification');
    }

    const now = new Date();
    const result = await this.prisma.notification.updateMany({
      where: { id: notificationId, userId: actor.id, isRead: false },
      data: { isRead: true, readAt: now },
    });

    const refreshed = await this.prisma.notification.findUniqueOrThrow({
      where: { id: notificationId },
      select: SAFE_NOTIFICATION_SELECT,
    });

    if (result.count > 0) {
      const unreadCount = await this.prisma.notification.count({
        where: { userId: actor.id, isRead: false },
      });
      await this.realtimeProvider.emitNotificationRead(
        actor.id,
        refreshed.id,
        (refreshed.readAt ?? now).toISOString(),
        unreadCount,
      );
    }

    return this.mapItem(refreshed);
  }

  async markAllAsRead(actor: AuthenticatedUser): Promise<MarkAllReadResponseDto> {
    this.authorizationPolicy.assertPermission(actor, PermissionAction.USER_UPDATE_SELF);

    const now = new Date();
    const updated = await this.prisma.notification.updateMany({
      where: { userId: actor.id, isRead: false },
      data: { isRead: true, readAt: now },
    });

    await this.realtimeProvider.emitNotificationRead(actor.id, null, now.toISOString(), 0);

    return {
      updatedCount: updated.count,
      unreadCount: 0,
      readAt: now.toISOString(),
    };
  }

  private mapItem(row: {
    id: string;
    category: NotificationItemResponseDto['category'];
    type: string;
    locale: NotificationItemResponseDto['locale'];
    title: string;
    body: string;
    resourceType: string | null;
    resourceId: string | null;
    deepLink: string | null;
    isRead: boolean;
    readAt: Date | null;
    createdAt: Date;
  }): NotificationItemResponseDto {
    return {
      id: row.id,
      category: row.category,
      type: row.type,
      locale: row.locale,
      title: row.title,
      body: row.body,
      resourceType: row.resourceType,
      resourceId: row.resourceId,
      deepLink: row.deepLink,
      isRead: row.isRead,
      readAt: row.readAt,
      createdAt: row.createdAt,
    };
  }

  private encodeCursor(payload: CursorPayload): string {
    return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  }

  private decodeCursor(cursor: string): CursorPayload {
    try {
      const parsed = JSON.parse(
        Buffer.from(cursor, 'base64url').toString('utf8'),
      ) as Partial<CursorPayload>;
      if (
        typeof parsed.createdAt !== 'string' ||
        typeof parsed.id !== 'string' ||
        Number.isNaN(Date.parse(parsed.createdAt))
      ) {
        throw new Error('Invalid cursor structure');
      }
      return { createdAt: parsed.createdAt, id: parsed.id };
    } catch {
      throw new BadRequestException('Invalid pagination cursor');
    }
  }
}
