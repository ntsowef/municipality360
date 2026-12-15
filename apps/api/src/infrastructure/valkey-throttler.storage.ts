import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import type { ThrottlerStorage } from '@nestjs/throttler';
import Redis from 'ioredis';

import { API_CONFIG, type ApiConfig } from '../config/api-config.js';

interface ThrottlerStorageRecord {
  totalHits: number;
  timeToExpire: number;
  isBlocked: boolean;
  timeToBlockExpire: number;
}

const INCREMENT_SCRIPT = `
local current = redis.call('INCR', KEYS[1])
if current == 1 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
end
local ttl = redis.call('PTTL', KEYS[1])
return { current, ttl }
`;

/**
 * Distributed Valkey-backed rate-limit storage for `@nestjs/throttler` (E1-7, API-1, GRAPHQL_API §5).
 * Ensures multi-replica API deployments enforce shared per-client request ceilings.
 */
@Injectable()
export class ValkeyThrottlerStorage implements ThrottlerStorage, OnModuleDestroy {
  private readonly redis: Redis;

  constructor(@Inject(API_CONFIG) config: ApiConfig) {
    this.redis = new Redis({
      host: config.valkey.host,
      port: config.valkey.port,
      password: config.valkey.password,
      keyPrefix: 'm360:throttle:',
      lazyConnect: false,
      maxRetriesPerRequest: 2,
      enableOfflineQueue: true,
    });
  }

  async increment(
    key: string,
    ttl: number,
    limit: number,
    blockDuration: number,
    throttlerName: string,
  ): Promise<ThrottlerStorageRecord> {
    const namespacedKey = `${throttlerName}:${key}`;
    const blockKey = `block:${namespacedKey}`;

    const blockedTtl = await this.redis.pttl(blockKey);
    if (blockedTtl > 0) {
      return {
        totalHits: limit + 1,
        timeToExpire: Math.ceil(blockedTtl / 1000),
        isBlocked: true,
        timeToBlockExpire: Math.ceil(blockedTtl / 1000),
      };
    }

    const res = (await this.redis.eval(INCREMENT_SCRIPT, 1, namespacedKey, String(ttl))) as [number, number];
    const totalHits = res[0];
    const pttl = Math.max(0, res[1]);

    const timeToExpire = Math.max(1, Math.ceil(pttl / 1000));
    const isBlocked = totalHits > limit;
    let timeToBlockExpire = isBlocked ? timeToExpire : 0;
    if (isBlocked && blockDuration > 0) {
      await this.redis.set(blockKey, '1', 'PX', blockDuration);
      timeToBlockExpire = Math.max(1, Math.ceil(blockDuration / 1000));
    }

    return {
      totalHits,
      timeToExpire,
      isBlocked,
      timeToBlockExpire,
    };
  }

  async onModuleDestroy(): Promise<void> {
    await this.redis.quit().catch(() => {
      this.redis.disconnect();
    });
  }
}
