import { ForbiddenException, OnModuleDestroy } from '@nestjs/common';
import {
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
  WebSocketGateway,
} from '@nestjs/websockets';
import { Namespace, Socket } from 'socket.io';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { ChatTransport } from '../chat/chat-transport';
import type {
  RealtimeNotificationItemPayload,
  RealtimeNotificationProviderPort,
} from './notification-providers.ports';

interface SocketDispatchEnvelope {
  event: 'notification:created' | 'notification:read' | 'notification:unread_count';
  userId: string;
  payload: Record<string, unknown>;
}

const userRoom = (userId: string): string => `user:${userId}`;

@WebSocketGateway({ namespace: '/notifications' })
export class NotificationsGateway
  implements
    OnGatewayInit,
    OnGatewayConnection,
    OnGatewayDisconnect,
    OnModuleDestroy,
    RealtimeNotificationProviderPort
{
  private ns?: Namespace;
  private timer?: NodeJS.Timeout;
  private readonly sessions = new WeakMap<Socket, { token: string; actor: AuthenticatedUser }>();

  constructor(
    private readonly auth: JwtAuthGuard,
    private readonly transport: ChatTransport,
  ) {}

  afterInit(ns: Namespace): void {
    this.ns = ns;
    ns.use((socket, next) => {
      void this.admit(socket).then(
        () => next(),
        () => next(new Error('Authentication required')),
      );
    });

    ns.on('notifications.dispatch', (envelope: SocketDispatchEnvelope) => {
      void this.deliverLocal(envelope);
    });

    if (this.transport.pub?.status === 'wait') {
      void this.transport.pub.connect().catch(() => undefined);
    }
    if (this.transport.sub?.status === 'wait') {
      void this.transport.sub.connect().catch(() => undefined);
    }

    let sweeping = false;
    this.timer = setInterval(() => {
      if (sweeping) return;
      sweeping = true;
      void Promise.all([...ns.sockets.values()].map((s) => this.revalidateSocket(s))).finally(
        () => {
          sweeping = false;
        },
      );
    }, this.transport.ttl * 400);
    this.timer.unref();
  }

  private async admit(socket: Socket): Promise<void> {
    if (Object.keys(socket.handshake.auth).length !== 1) {
      throw new ForbiddenException();
    }
    const token: unknown = socket.handshake.auth.token;
    if (typeof token !== 'string' || token.length === 0 || token.length > 8192) {
      throw new ForbiddenException();
    }
    const actor = await this.auth.authenticate(token);
    this.sessions.set(socket, { token, actor });
    delete socket.handshake.auth.token;
  }

  async handleConnection(socket: Socket): Promise<void> {
    const session = this.sessions.get(socket);
    if (!session) {
      socket.disconnect(true);
      return;
    }
    await socket.join(userRoom(session.actor.id));
  }

  handleDisconnect(socket: Socket): void {
    this.sessions.delete(socket);
  }

  private async revalidateSocket(socket: Socket): Promise<boolean> {
    const session = this.sessions.get(socket);
    if (!session) {
      socket.disconnect(true);
      return false;
    }
    try {
      const fresh = await this.auth.authenticate(session.token);
      session.actor = fresh;
      return true;
    } catch {
      this.sessions.delete(socket);
      socket.disconnect(true);
      return false;
    }
  }

  async emitNotificationCreated(
    userId: string,
    item: RealtimeNotificationItemPayload,
    unreadCount: number,
  ): Promise<void> {
    await this.broadcast({
      event: 'notification:created',
      userId,
      payload: { notification: item, unreadCount },
    });
    await this.broadcast({
      event: 'notification:unread_count',
      userId,
      payload: { unreadCount },
    });
  }

  async emitNotificationRead(
    userId: string,
    notificationId: string | null,
    readAt: string,
    unreadCount: number,
  ): Promise<void> {
    await this.broadcast({
      event: 'notification:read',
      userId,
      payload: { notificationId, readAt, unreadCount },
    });
    await this.broadcast({
      event: 'notification:unread_count',
      userId,
      payload: { unreadCount },
    });
  }

  private async broadcast(envelope: SocketDispatchEnvelope): Promise<void> {
    if (!this.ns) return;
    await this.deliverLocal(envelope);
    if (this.transport.pub) {
      if (this.transport.pub.status === 'wait') {
        await this.transport.pub.connect().catch(() => undefined);
      }
      if (this.transport.pub.status === 'ready') {
        this.ns.serverSideEmit('notifications.dispatch', envelope);
      }
    }
  }

  private async deliverLocal(envelope: SocketDispatchEnvelope): Promise<void> {
    if (!this.ns) return;
    const roomSockets = this.ns.adapter.rooms.get(userRoom(envelope.userId));
    if (!roomSockets || roomSockets.size === 0) return;

    for (const socketId of [...roomSockets]) {
      const socket = this.ns.sockets.get(socketId);
      if (!socket) continue;
      const valid = await this.revalidateSocket(socket);
      if (valid) {
        socket.emit(envelope.event, envelope.payload);
      }
    }
  }

  onModuleDestroy(): void {
    if (this.timer) {
      clearInterval(this.timer);
    }
  }
}
