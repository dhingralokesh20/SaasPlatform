import { describe, it, expect, beforeEach, vi } from "vitest";
import type { Request, Response } from "express";

const redis = vi.hoisted(() => {
  const counters = new Map<string, number>();
  return {
    counters,
    set: vi.fn(async (key: string, value: number, _ex: string, _ttl: number, nx: string) => {
      if (nx === "NX" && counters.has(key)) return null;
      counters.set(key, value);
      return "OK";
    }),
    incr: vi.fn(async (key: string) => {
      const next = (counters.get(key) ?? 0) + 1;
      counters.set(key, next);
      return next;
    }),
    ttl: vi.fn(async () => 300),
  };
});

vi.mock("../../redis", () => ({ redis }));

import { RateLimitMiddleware } from "../rateLimit.middleware";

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
  redis.counters.clear();
  vi.clearAllMocks();
});

describe("RateLimitMiddleware", () => {
  it("keys authenticated requests by user and sets the TTL before counting", async () => {
    await expect(run({ user: { userId: "u1" } as Request["user"], ip: "1.1.1.1" })).resolves.toBeUndefined();

    expect(redis.set).toHaveBeenCalledWith(
      "rate-limit:workspace:invitation-accept:user:u1",
      0,
      "EX",
      900,
      "NX",
    );
  });

  it("rejects requests past the limit with 429 and a retry hint", async () => {
    const req = { ip: "1.1.1.1" };
    await run(req);
    await run(req);

    await expect(run(req)).resolves.toMatchObject({
      statusCode: 429,
      code: "RATE_LIMIT_EXCEEDED",
      data: { retryAfterSeconds: 300 },
    });
    expect([...redis.counters.keys()]).toEqual([
      "rate-limit:workspace:invitation-accept:ip:1.1.1.1",
    ]);
  });

  it("passes Redis failures to the error handler", async () => {
    redis.incr.mockRejectedValueOnce(new Error("redis down"));
    await expect(run({ ip: "1.1.1.1" })).resolves.toMatchObject({ message: "redis down" });
  });
});
