import { redis } from "../redis";
import {
  ConsumeRateLimitParams,
  RateLimitResult,
} from "../types/ratelimit.type";

/**
 * Fixed-window increment, executed atomically by Redis.
 *
 * INCR creates a missing key without an expiry, so the TTL is set in the
 * same script whenever the key has none (PTTL < 0). That covers the first
 * request of a window and also recovers counters left without a TTL by the
 * previous INCR-then-EXPIRE code, which would otherwise block forever.
 * A recovered counter keeps its count and expires after one window.
 *
 * KEYS[1] = counter key, ARGV[1] = window in milliseconds.
 * Returns { count, remaining TTL in milliseconds }.
 */
export const RATE_LIMIT_SCRIPT = `
local count = redis.call('INCR', KEYS[1])
local ttl = redis.call('PTTL', KEYS[1])
if ttl < 0 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
  ttl = tonumber(ARGV[1])
end
return { count, ttl }
`;

class RateLimiterService {
  private async incrementWithExpiry(key: string, windowSeconds: number) {
    const [count, ttlMs] = (await redis.eval(
      RATE_LIMIT_SCRIPT,
      1,
      key,
      windowSeconds * 1000,
    )) as [number, number];

    return { count, ttlMs };
  }

  async consume(params: ConsumeRateLimitParams): Promise<RateLimitResult> {
    const { key, limit, windowSeconds } = params;

    const { count, ttlMs } = await this.incrementWithExpiry(key, windowSeconds);

    return {
      allowed: count <= limit,
      remaining: Math.max(limit - count, 0),
      retryAfterSeconds: Math.max(Math.ceil(ttlMs / 1000), 0),
    };
  }

  async reset(key: string): Promise<void> {
    await redis.del(key);
  }

  async getRetryAfter(key: string): Promise<number> {
    const ttl = await redis.ttl(key);

    return ttl > 0 ? ttl : 0;
  }
  async check(key: string, limit: number): Promise<boolean> {
    const currentCount = await redis.get(key);

    return Number(currentCount || 0) < limit;
  }

  async increment(key: string, windowSeconds: number): Promise<number> {
    const { count } = await this.incrementWithExpiry(key, windowSeconds);

    return count;
  }
}

export const rateLimitService = new RateLimiterService();
