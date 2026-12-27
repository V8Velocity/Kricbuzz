import crypto from 'node:crypto';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { AppError } from '@krikbuzz/shared';
import type { RedisHandle } from '../../lib/redis.js';

/**
 * Atomic Redis sliding-window rate limiter script.
 * KEYS[1]: sorted set key
 * ARGV[1]: current timestamp in ms
 * ARGV[2]: window duration in ms
 * ARGV[3]: max allowed requests in window
 * ARGV[4]: unique request member id
 * Returns: { allowed (0|1), remaining, retryAfterMs }
 */
const SLIDING_WINDOW_LUA = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local windowMs = tonumber(ARGV[2])
local maxRequests = tonumber(ARGV[3])
local member = ARGV[4]

redis.call('ZREMRANGEBYSCORE', key, '-inf', now - windowMs)
local currentCount = redis.call('ZCARD', key)

if currentCount >= maxRequests then
  local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
  local oldestTs = tonumber(oldest[2]) or now
  local retryAfterMs = math.max(1000, windowMs - (now - oldestTs))
  return {0, 0, retryAfterMs}
end

redis.call('ZADD', key, now, member)
redis.call('PEXPIRE', key, windowMs + 1000)
local remaining = math.max(0, maxRequests - currentCount - 1)
return {1, remaining, 0}
`;

export interface RateLimitConfig {
  prefix: string;
  windowMs: number;
  maxRequests: number;
  message: string;
  redis: RedisHandle;
  keyExtractor?: (req: Request) => string;
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

export function getClientIp(req: Request): string {
  return req.ip || req.socket.remoteAddress || 'unknown';
}

export function createSlidingWindowRateLimiter(config: RateLimitConfig): RequestHandler {
  const memoryBuckets = new Map<string, number[]>();

  const checkMemory = (key: string, now: number): RateLimitResult => {
    const cutoff = now - config.windowMs;
    const timestamps = (memoryBuckets.get(key) ?? []).filter((ts) => ts > cutoff);

    if (timestamps.length >= config.maxRequests) {
      const oldest = timestamps[0] ?? now;
      const retryAfterMs = Math.max(1000, config.windowMs - (now - oldest));
      memoryBuckets.set(key, timestamps);
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds: Math.ceil(retryAfterMs / 1000),
      };
    }

    timestamps.push(now);
    memoryBuckets.set(key, timestamps);

    // Prevent unbounded memory growth across many unique keys
    if (memoryBuckets.size > 5000) {
      for (const [bucketKey, bucketValues] of memoryBuckets.entries()) {
        if (bucketValues.length === 0 || (bucketValues[bucketValues.length - 1] ?? 0) <= cutoff) {
          memoryBuckets.delete(bucketKey);
        }
      }
    }

    return {
      allowed: true,
      remaining: Math.max(0, config.maxRequests - timestamps.length),
      retryAfterSeconds: 0,
    };
  };

  const checkRedis = async (key: string, now: number): Promise<RateLimitResult | null> => {
    try {
      if (config.redis.client.status === 'wait') {
        await config.redis.client.connect();
      }
      if (config.redis.client.status !== 'ready') {
        return null;
      }

      const member = `${now}:${crypto.randomBytes(6).toString('hex')}`;
      const raw = (await config.redis.client.eval(
        SLIDING_WINDOW_LUA,
        1,
        key,
        String(now),
        String(config.windowMs),
        String(config.maxRequests),
        member,
      )) as [number, number, number];

      const allowed = Number(raw[0]) === 1;
      const remaining = Number(raw[1]);
      const retryAfterMs = Number(raw[2]);

      return {
        allowed,
        remaining,
        retryAfterSeconds: allowed ? 0 : Math.max(1, Math.ceil(retryAfterMs / 1000)),
      };
    } catch {
      return null;
    }
  };

  return async (req: Request, res: Response, next: NextFunction) => {
    const rawKey = config.keyExtractor ? config.keyExtractor(req) : getClientIp(req);
    const fullKey = `rl:${config.prefix}:${rawKey}`;
    const now = Date.now();

    const result = (await checkRedis(fullKey, now)) ?? checkMemory(fullKey, now);

    res.setHeader('X-RateLimit-Limit', String(config.maxRequests));
    res.setHeader('X-RateLimit-Remaining', String(result.remaining));

    if (!result.allowed) {
      res.setHeader('Retry-After', String(result.retryAfterSeconds));
      next(
        new AppError('RATE_LIMITED', config.message, {
          retryable: true,
        }),
      );
      return;
    }

    next();
  };
}
