import { describe, it, expect } from "vitest";
import {
  getRetryDelayMs,
  OUTBOX_RETRY_POLICY,
  OutboxRetryPolicy,
} from "../outbox-retry.util";

describe("outbox retry policy", () => {
  it("uses the agreed defaults", () => {
    expect(OUTBOX_RETRY_POLICY).toEqual({
      baseDelayMs: 5_000,
      multiplier: 2,
      maxDelayMs: 900_000,
      maxRetries: 5,
    });
    expect(Object.isFrozen(OUTBOX_RETRY_POLICY)).toBe(true);
  });

  it.each([
    [1, 5_000],
    [2, 10_000],
    [3, 20_000],
    [4, 40_000],
    [5, 80_000],
  ])("schedules the retry after failure %i in %i ms", (failedAttempts, delay) => {
    expect(getRetryDelayMs(failedAttempts)).toBe(delay);
  });

  it("is terminal once the retry budget is spent", () => {
    expect(getRetryDelayMs(OUTBOX_RETRY_POLICY.maxRetries + 1)).toBeNull();
    expect(getRetryDelayMs(100)).toBeNull();
  });

  describe("maximum delay cap", () => {
    const longPolicy: OutboxRetryPolicy = {
      ...OUTBOX_RETRY_POLICY,
      maxRetries: 20,
    };

    it("grows exponentially until the cap", () => {
      // 5s * 2^7 = 640s, still under the 900s cap.
      expect(getRetryDelayMs(8, longPolicy)).toBe(640_000);
    });

    it("never exceeds the cap", () => {
      // 5s * 2^8 = 1280s would exceed 900s.
      expect(getRetryDelayMs(9, longPolicy)).toBe(900_000);
      expect(getRetryDelayMs(20, longPolicy)).toBe(900_000);
    });

    it("returns exactly the cap when the exponential value equals it", () => {
      expect(
        getRetryDelayMs(3, { ...longPolicy, maxDelayMs: 20_000 }),
      ).toBe(20_000);
    });
  });

  it("honours a custom base and multiplier", () => {
    const policy: OutboxRetryPolicy = {
      baseDelayMs: 1_000,
      multiplier: 3,
      maxDelayMs: 60_000,
      maxRetries: 4,
    };

    expect([1, 2, 3, 4, 5].map((n) => getRetryDelayMs(n, policy))).toEqual([
      1_000, 3_000, 9_000, 27_000, null,
    ]);
  });

  it("allows no retries when maxRetries is 0", () => {
    expect(getRetryDelayMs(1, { ...OUTBOX_RETRY_POLICY, maxRetries: 0 })).toBeNull();
  });

  it.each([0, -1, 1.5, Number.NaN])(
    "rejects an invalid attempt number (%s)",
    (failedAttempts) => {
      expect(() => getRetryDelayMs(failedAttempts)).toThrow(RangeError);
    },
  );
});
