import { describe, it, expect, beforeEach, vi } from "vitest";
import type { Request, Response } from "express";

/**
 * Command-level Redis fake. eval() runs the commands of RATE_LIMIT_SCRIPT
 * (INCR, PTTL, PEXPIRE) against an in-memory keyspace in one synchronous
 * step, as Redis runs a script atomically. The script text itself is
 * asserted below so the fake and the script cannot drift apart silently.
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
      entry.value += 1; // INCR
      store.set(key, entry);
      let ttl = entry.expiresAt === null ? -1 : entry.expiresAt - now; // PTTL
      if (ttl < 0) {
        entry.expiresAt = now + Number(windowMs); // PEXPIRE
        ttl = Number(windowMs);
      }
      return [entry.value, ttl];
    }),
  };
});

vi.mock("../../redis", () => ({ redis }));

import { RateLimitMiddleware } from "../rateLimit.middleware";
import { RATE_LIMIT_SCRIPT, rateLimitService } from "../../services/rateLimit.service";

const run = async (req: Partial<Request>) => {
  const next = vi.fn();
  await RateLimitMiddleware("invitation-accept", { limit: 2, windowSeconds: 900 })(
    req as Request,
    {} as Response,
    next,
  );
  return next.mock.calls[0][0];
};

beforeEach(() => {
  redis.reset();
  vi.clearAllMocks();
});

describe("RateLimitMiddleware", () => {
  it("keys authenticated requests by user and counts in one atomic script call", async () => {
    await expect(run({ user: { userId: "u1" } as Request["user"], ip: "1.1.1.1" })).resolves.toBeUndefined();

    expect(redis.eval).toHaveBeenCalledExactlyOnceWith(
      RATE_LIMIT_SCRIPT,
      1,
      "rate-limit:workspace:invitation-accept:user:u1",
      900_000,
    );
  });

  it("rejects requests past the limit with 429 and a retry hint", async () => {
    const req = { ip: "1.1.1.1" };
    await run(req);
    await run(req);
    redis.advance(600_000);

    await expect(run(req)).resolves.toMatchObject({
      statusCode: 429,
      code: "RATE_LIMIT_EXCEEDED",
      data: { retryAfterSeconds: 300 },
    });
  });

  it("starts a new window after the TTL elapses", async () => {
    const req = { ip: "1.1.1.1" };
    await run(req);
    await run(req);
    redis.advance(900_000);

    await expect(run(req)).resolves.toBeUndefined();
  });

  it("passes Redis failures to the error handler", async () => {
    redis.eval.mockRejectedValueOnce(new Error("redis down"));
    await expect(run({ ip: "1.1.1.1" })).resolves.toMatchObject({ message: "redis down" });
  });
});

describe("RATE_LIMIT_SCRIPT", () => {
  it("increments and sets the expiry in the same script", () => {
    expect(RATE_LIMIT_SCRIPT).toContain("redis.call('INCR', KEYS[1])");
    expect(RATE_LIMIT_SCRIPT).toContain("redis.call('PTTL', KEYS[1])");
    expect(RATE_LIMIT_SCRIPT).toMatch(/if ttl < 0 then\s+redis\.call\('PEXPIRE', KEYS\[1\], ARGV\[1\]\)/);
  });

  it("recovers a counter that was left without a TTL", async () => {
    // State produced by the old INCR-then-EXPIRE code crashing in between.
    redis.store.set("stuck", { value: 50, expiresAt: null });

    const first = await rateLimitService.consume({ key: "stuck", limit: 5, windowSeconds: 60 });
    expect(first).toMatchObject({ allowed: false, retryAfterSeconds: 60 });
    expect(redis.store.get("stuck")!.expiresAt).not.toBeNull();

    redis.advance(60_000);
    await expect(
      rateLimitService.consume({ key: "stuck", limit: 5, windowSeconds: 60 }),
    ).resolves.toMatchObject({ allowed: true, remaining: 4 });
  });
});
