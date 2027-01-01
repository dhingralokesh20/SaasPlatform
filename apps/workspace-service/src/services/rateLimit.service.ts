import { redis } from "../redis";

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

/**
 * Fixed-window counter, executed atomically by Redis.
 *
 * INCR creates a missing key without an expiry, so the TTL is set in the
 * same script whenever the key has none (PTTL < 0). That covers the first
 * request of a window and also recovers counters left without a TTL by
 * older non-atomic code, which would otherwise block a client forever.
 * Such a recovered counter keeps its count and expires after one window.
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
  async consume(params: {
    key: string;
    limit: number;
    windowSeconds: number;
  }): Promise<RateLimitResult> {
    const { key, limit, windowSeconds } = params;

    const [count, ttlMs] = (await redis.eval(
      RATE_LIMIT_SCRIPT,
      1,
      key,
      windowSeconds * 1000,
    )) as [number, number];

    return {
      allowed: count <= limit,
      remaining: Math.max(limit - count, 0),
      retryAfterSeconds: Math.max(Math.ceil(ttlMs / 1000), 0),
    };
  }
}

export const rateLimitService = new RateLimiterService();
