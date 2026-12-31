import { describe, it, expect, beforeEach, vi } from "vitest";

/**
 * Command-level Redis fake: eval() applies the commands of RATE_LIMIT_SCRIPT
 * (INCR, PTTL, PEXPIRE) in one synchronous step, as Redis runs a script
 * atomically. The script text is asserted so fake and script stay aligned.
 */
const redis = vi.hoisted(() => {
  const store = new Map<string, { value: number; expiresAt: number | null }>();
  let now = 0;

  const live = (key: string) => {
    const entry = store.get(key);
    if (entry && entry.expiresAt !== null && entry.expiresAt <= now) {
      store.delete(key);
      return undefined;
    }
    return entry;
  };

  return {
    store,
    advance(ms: number) {
      now += ms;
    },
    reset() {
      store.clear();
      now = 0;
    },
    eval: vi.fn(async (_script: string, _numKeys: number, key: string, windowMs: number) => {
      const entry = live(key) ?? { value: 0, expiresAt: null };
      entry.value += 1;
      store.set(key, entry);
      let ttl = entry.expiresAt === null ? -1 : entry.expiresAt - now;
      if (ttl < 0) {
        entry.expiresAt = now + Number(windowMs);
        ttl = Number(windowMs);
      }
      return [entry.value, ttl];
    }),
    incr: vi.fn(),
    expire: vi.fn(),
    get: vi.fn(async (key: string) => (live(key) ? String(live(key)!.value) : null)),
  };
});

vi.mock("../../redis", () => ({ redis }));

import { RATE_LIMIT_SCRIPT, rateLimitService } from "../rateLimit.service";

beforeEach(() => {
  redis.reset();
  vi.clearAllMocks();
});

describe("identity RateLimiterService", () => {
  it("consumes through one atomic script call, never INCR then EXPIRE", async () => {
    await expect(
      rateLimitService.consume({ key: "rate-limit:register:1.1.1.1", limit: 2, windowSeconds: 3600 }),
    ).resolves.toEqual({ allowed: true, remaining: 1, retryAfterSeconds: 3600 });

    expect(redis.eval).toHaveBeenCalledExactlyOnceWith(
      RATE_LIMIT_SCRIPT,
      1,
      "rate-limit:register:1.1.1.1",
      3_600_000,
    );
    expect(redis.incr).not.toHaveBeenCalled();
    expect(redis.expire).not.toHaveBeenCalled();
  });

  it("denies past the limit and reports the remaining window", async () => {
    const params = { key: "k", limit: 1, windowSeconds: 60 };
    await rateLimitService.consume(params);
    redis.advance(15_000);

    await expect(rateLimitService.consume(params)).resolves.toEqual({
      allowed: false,
      remaining: 0,
      retryAfterSeconds: 45,
    });
  });

  it("increment() also sets the TTL atomically", async () => {
    await expect(rateLimitService.increment("login", 900)).resolves.toBe(1);
    expect(redis.store.get("login")!.expiresAt).toBe(900_000);
    expect(redis.incr).not.toHaveBeenCalled();
  });

  it("recovers a counter left without a TTL instead of blocking forever", async () => {
    redis.store.set("stuck", { value: 99, expiresAt: null });

    await expect(rateLimitService.consume({ key: "stuck", limit: 5, windowSeconds: 60 })).resolves.toMatchObject({
      allowed: false,
      retryAfterSeconds: 60,
    });

    redis.advance(60_000);
    await expect(rateLimitService.check("stuck", 5)).resolves.toBe(true);
  });

  it("sets the expiry only when none exists", () => {
    expect(RATE_LIMIT_SCRIPT).toContain("redis.call('INCR', KEYS[1])");
    expect(RATE_LIMIT_SCRIPT).toMatch(/if ttl < 0 then\s+redis\.call\('PEXPIRE', KEYS\[1\], ARGV\[1\]\)/);
  });
});
