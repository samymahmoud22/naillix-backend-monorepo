import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  OnModuleDestroy,
} from '@nestjs/common';
import {
  OnGatewayInit,
  OnGatewayConnection,
  OnGatewayDisconnect,
  WebSocketGateway,
} from '@nestjs/websockets';
import { Namespace, Socket } from 'socket.io';
import type { Subscription } from 'rxjs';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { VerifiedDoctorGuard } from '../../common/guards/verified-doctor.guard';
import { ActiveSubscriptionGuard } from '../../common/guards/active-subscription.guard';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { ChatTransport } from './chat-transport';
import { ChatEvents } from './chat-events';
import { ConversationService } from './conversation.service';
import { MessageService } from './message.service';
import { Change, parse, receiptInput, roomInput, sendInput } from './chat.contract';
type Ack = (result: { ok: boolean; data?: unknown; status?: number }) => void;
const room = (id: string): string => 'conversation:' + id;
@WebSocketGateway({ namespace: '/chat' })
export class ChatGateway
  implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect, OnModuleDestroy
{
  private ns!: Namespace;
  private subscription?: Subscription;
  private timer?: NodeJS.Timeout;
  private readonly sessions = new WeakMap<
    Socket,
    { token: string; actor: AuthenticatedUser; busy: number }
  >();
  constructor(
    private auth: JwtAuthGuard,
    private roles: RolesGuard,
    private verification: VerifiedDoctorGuard,
    private subscriptions: ActiveSubscriptionGuard,
    private access: ConversationService,
    private messages: MessageService,
    private transport: ChatTransport,
    private events: ChatEvents,
  ) {}
  afterInit(ns: Namespace): void {
    this.ns = ns;
    ns.use((s, next) => {
      void this.admit(s).then(
        () => next(),
        () => next(new Error('Authentication required')),
      );
    });
    ns.on('chat.change', (change: Change) => void this.deliver(change));
    this.subscription = this.events.committed.subscribe((change) => {
      void this.deliver(change);
      if (this.transport.pub?.status === 'ready') ns.serverSideEmit('chat.change', change);
    });
    let sweeping = false;
    this.timer = setInterval(() => {
      if (sweeping) return;
      sweeping = true;
      void Promise.all([...ns.sockets.values()].map((s) => this.refresh(s))).finally(() => {
        sweeping = false;
      });
    }, this.transport.ttl * 400);
    this.timer.unref();
  }
  private async admit(s: Socket): Promise<void> {
    await this.transport.limit('CONNECT', 'namespace:' + s.handshake.address);
    if (Object.keys(s.handshake.auth).length !== 1) throw new ForbiddenException();
    const token: unknown = s.handshake.auth.token;
    if (typeof token !== 'string' || token.length > 8192) throw new ForbiddenException();
    const actor = await this.auth.authenticate(token);
    this.roles.requireRole(actor, ['patient', 'doctor']);
    if (actor.role === 'doctor') {
      this.verification.requireVerified(actor);
      await this.subscriptions.requirePlan(actor.id, ['naillix_pro']);
    }
    this.sessions.set(s, { token, actor, busy: 0 });
    delete s.handshake.auth.token;
  }
  private async actor(s: Socket): Promise<AuthenticatedUser> {
    const session = this.sessions.get(s);
    if (!session) throw new ForbiddenException();
    try {
      return await this.auth.authenticate(session.token);
    } catch (e) {
      s.disconnect(true);
      throw e;
    }
  }
  private async refresh(s: Socket): Promise<void> {
    try {
      const actor = await this.actor(s);
      for (const r of s.rooms)
        if (r.startsWith('conversation:')) {
          try {
            await this.access.require(actor, r.slice('conversation:'.length));
          } catch {
            await s.leave(r);
          }
        }
      if (s.connected) await this.transport.seen(actor.id, s.id, true);
    } catch {
      s.disconnect(true);
    }
  }
  handleConnection(s: Socket): void {
    const session = this.sessions.get(s);
    if (!session) {
      s.disconnect(true);
      return;
    }
    void this.transport.seen(session.actor.id, s.id, true).catch(() => s.disconnect(true));
    const expiry = setTimeout(
      () => s.disconnect(true),
      Math.max(1, session.actor.tokenExpiresAtSec * 1000 - Date.now()),
    );
    expiry.unref();
    s.once('disconnect', () => clearTimeout(expiry));
    s.onAny((event: string, ...args: unknown[]) => {
      const cb = args.at(-1),
        ack: Ack =
          typeof cb === 'function'
            ? (cb as Ack)
            : (data) => {
                if (!data.ok) s.emit('chat:error', data);
              };
      if (session.busy >= 8) {
        s.disconnect(true);
        return;
      }
      session.busy++;
      void this.dispatch(
        s,
        event,
        args.length === (typeof cb === 'function' ? 2 : 1) ? args[0] : null,
      )
        .then(
          (data) => ack({ ok: true, data }),
          async (e: unknown) => {
            const status = e instanceof HttpException ? e.getStatus() : 503;
            ack({ ok: false, status });
            if (status === 400 || status === 403 || status === 404) {
              try {
                await this.transport.limit('INVALID', session.actor.id);
              } catch {
                s.disconnect(true);
              }
            }
          },
        )
        .finally(() => session.busy--);
    });
  }
  handleDisconnect(s: Socket): void {
    const user = this.sessions.get(s);
    this.sessions.delete(s);
    if (user) void this.transport.seen(user.actor.id, s.id, false).catch(() => undefined);
  }
  private async dispatch(s: Socket, event: string, input: unknown): Promise<unknown> {
    const user = await this.actor(s);
    if (event === 'message:send') {
      await this.transport.limit('SEND', user.id);
      const { conversationId, ...body } = parse(sendInput, input);
      this.joined(s, conversationId);
      return this.messages.send(user, conversationId, body);
    }
    if (event === 'message:read' || event === 'message:delivered') {
      await this.transport.limit('SEND', user.id);
      const p = parse(receiptInput, input);
      this.joined(s, p.conversationId);
      return this.messages.receipt(user, p.conversationId, p.messageId, event === 'message:read');
    }
    if (!['conversation:join', 'conversation:leave', 'presence:get'].includes(event))
      throw new BadRequestException();
    const { conversationId: id } = parse(roomInput, input);
    await this.transport.limit('JOIN', user.id);
    if (event === 'conversation:leave') {
      await s.leave(room(id));
      return { conversationId: id };
    }
    const c = await this.access.require(user, id);
    if (event === 'conversation:join') {
      if (s.rooms.size >= 33 && !s.rooms.has(room(id))) throw new ForbiddenException();
      await s.join(room(id));
    } else this.joined(s, id);
    return {
      conversationId: id,
      ...(await this.transport.presence(user.id === c.doctorId ? c.patientId : c.doctorId)),
    };
  }
  private joined(s: Socket, id: string): void {
    if (!s.rooms.has(room(id))) throw new ForbiddenException();
  }
  private async deliver(change: Change): Promise<void> {
    const ids = this.ns.adapter.rooms.get(room(change.conversationId));
    if (!ids) return;
    await Promise.all(
      [...ids].map(async (socketId) => {
        const s = this.ns.sockets.get(socketId);
        if (!s) return;
        try {
          const user = await this.actor(s);
          const data = await this.messages.get(user, change.conversationId, change.messageId);
          if (s.connected && s.rooms.has(room(change.conversationId))) {
            s.emit(change.event, data);
            s.emit('conversation:updated', { conversationId: change.conversationId });
          }
        } catch {
          await s.leave(room(change.conversationId));
        }
      }),
    );
  }
  onModuleDestroy(): void {
    clearInterval(this.timer);
    this.subscription?.unsubscribe();
  }
}
