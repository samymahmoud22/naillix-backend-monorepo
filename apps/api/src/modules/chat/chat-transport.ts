import {
  CanActivate,
  ExecutionContext,
  HttpException,
  Injectable,
  OnApplicationShutdown,
  ServiceUnavailableException,
  type INestApplication,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import Redis from 'ioredis';
import { Server, type ServerOptions } from 'socket.io';
import type { Request } from 'express';
import type { EnvConfig } from '../../common/config/env.validation';
import { RedisService } from '../../common/redis/redis.service';
type Limit = 'CONNECT' | 'JOIN' | 'SEND' | 'UPLOAD' | 'INVALID';
@Injectable()
export class ChatTransport implements OnApplicationShutdown {
  readonly pub?: Redis;
  readonly sub?: Redis;
  readonly prefix: string;
  readonly ttl: number;
  constructor(
    readonly cfg: ConfigService<EnvConfig, true>,
    private redis: RedisService,
  ) {
    const test = cfg.get('NODE_ENV', { infer: true }) === 'test' || !!process.env.JEST_WORKER_ID;
    const url = cfg.get(test ? 'TEST_REDIS_URL' : 'REDIS_URL', { infer: true });
    this.prefix =
      cfg.get('CHAT_CHANNEL_PREFIX', { infer: true }) +
      ':chat:' +
      (test ? 'test' : cfg.get('NODE_ENV', { infer: true })) +
      ':' +
      (url ? new URL(url).pathname.slice(1) : 'none');
    this.ttl = cfg.get('CHAT_PRESENCE_SECONDS', { infer: true });
    if (url) {
      this.pub = new Redis(url, { maxRetriesPerRequest: 1, lazyConnect: true });
      this.sub = this.pub.duplicate();
    }
  }
  async limit(action: Limit, id: string): Promise<void> {
    if (!this.pub) throw new ServiceUnavailableException();
    const n = this.cfg.get(`CHAT_${action}_PER_MIN` as const, { infer: true });
    const { count } = await this.redis.incrementRateLimit(
      this.prefix + ':limit:' + action + ':' + id,
      60,
    );
    if (count > n) throw new HttpException('Chat rate limit exceeded', 429);
  }
  async seen(id: string, socket: string, connected: boolean): Promise<void> {
    if (!this.pub) return;
    const k = this.prefix + ':online:' + id,
      now = Date.now(),
      m = this.pub.multi();
    m.zremrangebyscore(k, '-inf', now);
    if (connected) m.zadd(k, now + this.ttl * 1000, socket);
    else m.zrem(k, socket);
    await m
      .expire(k, this.ttl)
      .set(this.prefix + ':seen:' + id, now, 'EX', this.ttl * 4)
      .exec();
  }
  async presence(id: string): Promise<{ online: boolean; lastSeen: string | null }> {
    const k = this.prefix + ':online:' + id;
    if (!this.pub) throw new ServiceUnavailableException();
    const [n, last] = await Promise.all([
      this.pub.zcount(k, Date.now() + 1, '+inf'),
      this.pub.get(this.prefix + ':seen:' + id),
    ]);
    return { online: n > 0, lastSeen: last ? new Date(Number(last)).toISOString() : null };
  }
  async onApplicationShutdown(): Promise<void> {
    await Promise.all(
      [this.sub, this.pub].map(async (client) => {
        if (!client || client.status === 'end') return;
        if (client.status === 'wait') {
          client.disconnect();
          return;
        }
        await client.quit().catch(() => client.disconnect());
      }),
    );
  }
}
@Injectable()
export class ChatWriteLimit implements CanActivate {
  constructor(private t: ChatTransport) {}
  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const r = ctx.switchToHttp().getRequest<Request & { user: { id: string } }>();
    await this.t.limit('SEND', r.user.id);
    if (r.is('multipart/form-data')) await this.t.limit('UPLOAD', r.user.id);
    return true;
  }
}
export class ChatIoAdapter extends IoAdapter {
  constructor(
    app: INestApplication,
    private transport: ChatTransport,
  ) {
    super(app);
  }
  createIOServer(port: number, options?: ServerOptions): Server {
    const t = this.transport,
      origins = t.cfg
        .get('API_CORS_ORIGINS', { infer: true })
        .split(',')
        .map((s) => s.trim());
    return super.createIOServer(port, {
      ...options,
      transports: ['websocket'],
      allowUpgrades: false,
      maxHttpBufferSize: t.cfg.get('CHAT_PACKET_BYTES', { infer: true }),
      connectTimeout: 5000,
      allowRequest: (req, cb) => {
        if (req.headers.origin && !origins.includes(req.headers.origin)) {
          cb('Unavailable', false);
          return;
        }
        void t.limit('CONNECT', req.socket.remoteAddress ?? 'unknown').then(
          () => cb(null, true),
          () => cb('Unavailable', false),
        );
      },
      ...(t.pub && t.sub ? { adapter: createAdapter(t.pub, t.sub, { key: t.prefix }) } : {}),
    } satisfies Partial<ServerOptions>) as Server;
  }
}
