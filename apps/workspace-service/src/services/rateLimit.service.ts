import { redis } from "../redis";

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

class RateLimiterService {
  /**
   * Fixed-window counter. The key is created with its TTL atomically
   * (SET NX EX) before incrementing, so a crash can never leave a counter
   * without an expiry.
   */
  async consume(params: {
    key: string;
    limit: number;
    windowSeconds: number;
  }): Promise<RateLimitResult> {
    const { key, limit, windowSeconds } = params;

    await redis.set(key, 0, "EX", windowSeconds, "NX");

    const currentCount = await redis.incr(key);
    const ttl = await redis.ttl(key);

    return {
      allowed: currentCount <= limit,
      remaining: Math.max(limit - currentCount, 0),
      retryAfterSeconds: ttl > 0 ? ttl : 0,
    };
  }
}

export const rateLimitService = new RateLimiterService();
