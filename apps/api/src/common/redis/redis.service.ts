import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';
import type { EnvConfig } from '../config/env.validation';

export interface RedisHealthResult {
  status: 'up' | 'down' | 'not_configured';
  latencyMs?: number;
}

export interface RateLimitCounterResult {
  count: number;
  ttlSec: number;
}

interface MemoryEntry {
  value: string;
  expiresAtMs: number;
}

const LUA_INCR_WITH_WINDOW = `
local current = redis.call('INCR', KEYS[1])
if current == 1 then
  redis.call('EXPIRE', KEYS[1], tonumber(ARGV[1]))
end
local ttl = redis.call('TTL', KEYS[1])
if ttl < 0 then
  redis.call('EXPIRE', KEYS[1], tonumber(ARGV[1]))
  ttl = tonumber(ARGV[1])
end
return { current, ttl }
`;

@Injectable()
export class RedisService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RedisService.name);
  private readonly client: Redis | null;
  private readonly isIsolatedTestRedis: boolean;
  private readonly fallbackStore = new Map<string, MemoryEntry>();

  constructor(configService: ConfigService<EnvConfig, true>) {
    const nodeEnv = configService.get('NODE_ENV', { infer: true });
    const isTestRuntime = nodeEnv === 'test' || Boolean(process.env.JEST_WORKER_ID);
    const testRedisUrl = configService.get('TEST_REDIS_URL', { infer: true });
    const primaryRedisUrl = configService.get('REDIS_URL', { infer: true });
    this.isIsolatedTestRedis = isTestRuntime && Boolean(testRedisUrl);
    const resolvedUrl = this.isIsolatedTestRedis && testRedisUrl ? testRedisUrl : primaryRedisUrl;

    if (resolvedUrl) {
      this.client = new Redis(resolvedUrl, {
        lazyConnect: true,
        maxRetriesPerRequest: 2,
        enableReadyCheck: true,
      });
      this.client.on('error', (err: Error) => {
        this.logger.error(`Redis client error: ${err.message}`);
      });
    } else {
      this.client = null;
    }
  }

  async onModuleInit(): Promise<void> {
    if (!this.client) {
      this.logger.warn('REDIS_URL is not set; using in-memory fallback store');
      return;
    }
    if (this.client.status === 'wait') {
      await this.client.connect();
      this.logger.log('Connected to Redis');
    }
  }

  async onModuleDestroy(): Promise<void> {
    if (this.client && this.client.status !== 'end') {
      await this.client.quit();
    }
    this.fallbackStore.clear();
  }

  async checkHealth(): Promise<RedisHealthResult> {
    if (!this.client) {
      return { status: 'not_configured' };
    }
    const start = performance.now();
    try {
      const pong = await this.client.ping();
      if (pong !== 'PONG') {
        return { status: 'down' };
      }
      return {
        status: 'up',
        latencyMs: Number((performance.now() - start).toFixed(2)),
      };
    } catch {
      return { status: 'down' };
    }
  }

  async incrementRateLimit(key: string, windowSec: number): Promise<RateLimitCounterResult> {
    if (this.client) {
      const raw = (await this.client.eval(LUA_INCR_WITH_WINDOW, 1, key, String(windowSec))) as [
        number,
        number,
      ];
      return {
        count: Number(raw[0]),
        ttlSec: Math.max(1, Number(raw[1])),
      };
    }

    const now = Date.now();
    const existing = this.getValidMemoryEntry(key, now);
    if (!existing) {
      this.fallbackStore.set(key, {
        value: '1',
        expiresAtMs: now + windowSec * 1000,
      });
      return { count: 1, ttlSec: windowSec };
    }

    const nextCount = Number(existing.value) + 1;
    existing.value = String(nextCount);
    const ttlSec = Math.max(1, Math.ceil((existing.expiresAtMs - now) / 1000));
    return { count: nextCount, ttlSec };
  }

  async setWithTtl(key: string, value: string, ttlSec: number): Promise<void> {
    if (this.client) {
      await this.client.set(key, value, 'EX', ttlSec);
      return;
    }
    this.fallbackStore.set(key, {
      value,
      expiresAtMs: Date.now() + ttlSec * 1000,
    });
  }

  async setNxWithTtl(key: string, value: string, ttlSec: number): Promise<boolean> {
    if (this.client) {
      const res = await this.client.set(key, value, 'EX', ttlSec, 'NX');
      return res === 'OK';
    }
    const now = Date.now();
    if (this.getValidMemoryEntry(key, now)) {
      return false;
    }
    this.fallbackStore.set(key, {
      value,
      expiresAtMs: now + ttlSec * 1000,
    });
    return true;
  }

  async get(key: string): Promise<string | null> {
    if (this.client) {
      return this.client.get(key);
    }
    const entry = this.getValidMemoryEntry(key, Date.now());
    return entry ? entry.value : null;
  }

  async getTtlSec(key: string): Promise<number> {
    if (this.client) {
      const ttl = await this.client.ttl(key);
      return ttl > 0 ? ttl : 0;
    }
    const now = Date.now();
    const entry = this.getValidMemoryEntry(key, now);
    return entry ? Math.max(0, Math.ceil((entry.expiresAtMs - now) / 1000)) : 0;
  }

  async getDel(key: string): Promise<string | null> {
    if (this.client) {
      const val = await this.client.call('GETDEL', key);
      return typeof val === 'string' ? val : null;
    }
    const entry = this.getValidMemoryEntry(key, Date.now());
    this.fallbackStore.delete(key);
    return entry ? entry.value : null;
  }

  async del(...keys: string[]): Promise<void> {
    if (keys.length === 0) return;
    if (this.client) {
      await this.client.del(...keys);
      return;
    }
    for (const k of keys) {
      this.fallbackStore.delete(k);
    }
  }

  /**
   * Targeted test-only cleanup for rate-limit keys inside TEST_REDIS_URL so consecutive
   * E2E runs remain repeatable without flushing development or production Redis.
   */
  async clearTestRateLimitKeys(prefix = 'auth:ratelimit:'): Promise<number> {
    if (!this.isIsolatedTestRedis) {
      throw new Error('clearTestRateLimitKeys may only run against isolated TEST_REDIS_URL');
    }

    let deleted = 0;
    if (this.client) {
      let cursor = '0';
      do {
        const [nextCursor, keys] = await this.client.scan(
          cursor,
          'MATCH',
          `${prefix}*`,
          'COUNT',
          200,
        );
        cursor = nextCursor;
        if (keys.length > 0) {
          deleted += await this.client.del(...keys);
        }
      } while (cursor !== '0');
      return deleted;
    }

    for (const k of [...this.fallbackStore.keys()]) {
      if (k.startsWith(prefix)) {
        this.fallbackStore.delete(k);
        deleted += 1;
      }
    }
    return deleted;
  }

  private getValidMemoryEntry(key: string, nowMs: number): MemoryEntry | undefined {
    const entry = this.fallbackStore.get(key);
    if (!entry) return undefined;
    if (entry.expiresAtMs <= nowMs) {
      this.fallbackStore.delete(key);
      return undefined;
    }
    return entry;
  }
}
