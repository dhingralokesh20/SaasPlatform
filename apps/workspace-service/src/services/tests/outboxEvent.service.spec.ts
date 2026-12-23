import { describe, it, expect, beforeEach, vi } from "vitest";

/**
 * In-memory outbox table with a controllable clock. The fake repository
 * mirrors the SQL asserted in outboxEvent.repository.spec.ts:
 *  - claim: PENDING, or FAILED with nextRetryAt <= NOW() within budget;
 *  - stale: PROCESSING with COALESCE(processingStartedAt, updatedAt) < NOW() - threshold;
 *  - FOR UPDATE SKIP LOCKED: rows locked by an open top-level transaction are skipped;
 *  - claim tokens: processingStartedAt fences renew/complete/fail;
 *  - every write sets updatedAt, as Sequelize does.
 */
const db = vi.hoisted(() => {
  type Row = {
    id: string;
    eventId: string;
    eventType: string;
    aggregateType: string;
    aggregateId: string | null;
    payload: Record<string, unknown>;
    status: string;
    retryCount: number;
    lastError: string | null;
    processedAt: Date | null;
    processingStartedAt: Date | null;
    nextRetryAt: Date | null;
    version: number;
    createdAt: Date;
    updatedAt: Date;
  };
  type Tx = { id: number; parent?: Tx };

  const START = new Date("2026-01-01T00:00:00.000Z");
  const rows: Row[] = [];
  const locks = new Map<string, number>();
  const clock = { now: START };
  const config = {
    staleMs: 0,
    maxRetries: 0,
    staleError: "",
    getRetryDelayMs: (_: number): number | null => null,
  };
  let txCounter = 0;

  const now = () => new Date(clock.now.getTime());
  const find = (id: string) => rows.find((r) => r.id === id);
  const sameTime = (a: Date | null, b: Date | null) =>
    a !== null && b !== null && a.getTime() === b.getTime();
  const rootOf = (tx?: Tx) => {
    let t = tx;
    while (t?.parent) t = t.parent;
    return t;
  };
  const write = (row: Row, changes: Partial<Row>) =>
    Object.assign(row, changes, { updatedAt: now() });

  const isClaimable = (row: Row) =>
    row.status === "PENDING" ||
    (row.status === "FAILED" &&
      row.nextRetryAt !== null &&
      row.nextRetryAt.getTime() <= clock.now.getTime() &&
      row.retryCount <= config.maxRetries);

  const isStale = (row: Row) =>
    row.status === "PROCESSING" &&
    (row.processingStartedAt ?? row.updatedAt).getTime() <
      clock.now.getTime() - config.staleMs;

  const lockedSelect = (predicate: (r: Row) => boolean, limit: number, tx?: Tx) => {
    const owner = rootOf(tx)?.id;
    const selected = rows
      .filter(predicate)
      .filter((r) => !locks.has(r.id) || locks.get(r.id) === owner)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
      .slice(0, limit);
    if (owner !== undefined) selected.forEach((r) => locks.set(r.id, owner));
    return selected.map((r) => ({ ...r, toJSON: () => ({ ...r }) }));
  };

  const fail = (row: Row, error: string) => {
    const retryCount = row.retryCount + 1;
    const delay = config.getRetryDelayMs(retryCount);
    write(row, {
      status: "FAILED",
      retryCount,
      lastError: error,
      processingStartedAt: null,
      nextRetryAt: delay === null ? null : new Date(clock.now.getTime() + delay),
    });
    return { retryCount: row.retryCount, nextRetryAt: row.nextRetryAt };
  };

  return {
    rows,
    clock,
    config,
    START,
    reset() {
      rows.length = 0;
      locks.clear();
      clock.now = START;
    },
    advance(ms: number) {
      clock.now = new Date(clock.now.getTime() + ms);
    },
    seed(id: string, overrides: Partial<Row> = {}) {
      rows.push({
        id,
        eventId: `evt-${id}`,
        eventType: "OTP_REQUESTED",
        aggregateType: "USER",
        aggregateId: `agg-${id}`,
        payload: { n: id },
        status: "PENDING",
        retryCount: 0,
        lastError: null,
        processedAt: null,
        processingStartedAt: null,
        nextRetryAt: null,
        version: 3,
        createdAt: new Date(`2025-12-31T00:00:0${rows.length}.000Z`),
        updatedAt: now(),
        ...overrides,
      });
    },
    row: (id: string) => find(id)!,
    transaction: vi.fn(
      async (
        optionsOrCallback: { transaction?: Tx } | ((t: Tx) => unknown),
        maybeCallback?: (t: Tx) => unknown,
      ) => {
        const callback =
          typeof optionsOrCallback === "function" ? optionsOrCallback : maybeCallback!;
        const parent =
          typeof optionsOrCallback === "function"
            ? undefined
            : optionsOrCallback.transaction;
        const tx: Tx = { id: ++txCounter, parent };
        try {
          return await callback(tx);
        } finally {
          if (!parent) {
            for (const [rowId, owner] of locks) {
              if (owner === tx.id) locks.delete(rowId);
            }
          }
        }
      },
    ),
    outboxRepository: {
      findClaimableEvents: vi.fn(
        async (limit: number, options?: { transaction?: Tx }) =>
          lockedSelect(isClaimable, limit, options?.transaction),
      ),
      findStaleProcessingEvents: vi.fn(
        async (limit: number, options?: { transaction?: Tx }) =>
          lockedSelect(isStale, limit, options?.transaction),
      ),
      markProcessing: vi.fn(async (id: string) => {
        const row = find(id);
        if (!row || !isClaimable(row)) return null;
        write(row, { status: "PROCESSING", processingStartedAt: now() });
        return row.processingStartedAt;
      }),
      renewClaim: vi.fn(async (id: string, token: Date) => {
        const row = find(id);
        if (!row || row.status !== "PROCESSING" || !sameTime(row.processingStartedAt, token)) {
          return null;
        }
        write(row, { processingStartedAt: now() });
        return row.processingStartedAt;
      }),
      markCompleted: vi.fn(async (id: string, token: Date) => {
        const row = find(id);
        if (!row || row.status !== "PROCESSING" || !sameTime(row.processingStartedAt, token)) {
          return [0];
        }
        write(row, {
          status: "COMPLETED",
          processedAt: now(),
          processingStartedAt: null,
          nextRetryAt: null,
        });
        return [1];
      }),
      markFailedAndIncrementRetry: vi.fn(
        async (id: string, token: Date, error: string) => {
          const row = find(id);
          if (!row || row.status !== "PROCESSING" || !sameTime(row.processingStartedAt, token)) {
            return null;
          }
          return fail(row, error);
        },
      ),
      markStaleProcessingFailed: vi.fn(async (id: string) => {
        const row = find(id);
        if (!row || !isStale(row)) return null;
        return fail(row, config.staleError);
      }),
    },
  };
});

vi.mock("../../db/sequelize", () => ({
  sequelize: { transaction: db.transaction },
}));
vi.mock("../../db/models/outboxEvent.model", () => ({ OutboxEvent: {} }));
vi.mock("../../repositories/outboxEvent.repository", () => ({
  outboxRepository: db.outboxRepository,
  STALE_RECOVERY_ERROR:
    "Recovered stale PROCESSING claim: outcome unknown, the event may already have been published",
}));
vi.mock("../../publishers/kafka.publisher", () => ({
  kafkaPublisher: { publish: vi.fn(async () => undefined) },
}));
vi.mock("../../logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import { outboxEventService } from "../outboxEvent.service";
import { kafkaPublisher } from "../../publishers/kafka.publisher";
import { logger } from "../../logger";
import { STALE_RECOVERY_ERROR } from "../../repositories/outboxEvent.repository";
import {
  getRetryDelayMs,
  OUTBOX_RETRY_POLICY,
  OUTBOX_STALE_PROCESSING_MS,
} from "../../utils/outbox-retry.util";

db.config.getRetryDelayMs = (n) => getRetryDelayMs(n);
db.config.maxRetries = OUTBOX_RETRY_POLICY.maxRetries;
db.config.staleMs = OUTBOX_STALE_PROCESSING_MS;
db.config.staleError = STALE_RECOVERY_ERROR;

const publish = vi.mocked(kafkaPublisher.publish);
const repo = db.outboxRepository;
const tick = () => outboxEventService.processPendingEvents();
const recover = () => outboxEventService.recoverStaleEvents();
const STALE = OUTBOX_STALE_PROCESSING_MS;
const ago = (ms: number) => new Date(db.clock.now.getTime() - ms);

const failPublishFor = (...failingEventIds: string[]) =>
  publish.mockImplementation(async (event) => {
    if (failingEventIds.includes(event.eventId)) {
      throw new Error("broker unavailable");
    }
  });

beforeEach(() => {
  db.reset();
  vi.clearAllMocks();
  publish.mockReset();
  publish.mockResolvedValue(undefined);
  // mockReset (not clear) drops unconsumed *Once overrides and restores the
  // fake implementations, so a failing test can't leak into the next one.
  for (const name of Object.keys(repo) as Array<keyof typeof repo>) {
    repo[name].mockReset();
  }
});

describe("OutboxEventService.processPendingEvents", () => {
  describe("claiming", () => {
    it("still claims and completes PENDING events", async () => {
      db.seed("1");

      await tick();

      expect(db.row("1")).toMatchObject({
        status: "COMPLETED",
        processingStartedAt: null,
        nextRetryAt: null,
      });
    });

    it("claims a FAILED event whose retry is due, including exactly at its time", async () => {
      db.seed("1", { status: "FAILED", retryCount: 1, nextRetryAt: ago(1) });
      db.seed("2", { status: "FAILED", retryCount: 1, nextRetryAt: db.clock.now });

      await tick();

      expect(publish).toHaveBeenCalledTimes(2);
    });

    it("does not claim future, NULL, or over-budget FAILED events", async () => {
      db.seed("future", {
        status: "FAILED",
        retryCount: 1,
        nextRetryAt: new Date(db.clock.now.getTime() + 1),
      });
      db.seed("null", { status: "FAILED", retryCount: 1, nextRetryAt: null });
      db.seed("spent", {
        status: "FAILED",
        retryCount: OUTBOX_RETRY_POLICY.maxRetries + 1,
        nextRetryAt: new Date(0),
      });

      await tick();

      expect(publish).not.toHaveBeenCalled();
    });

    it("never claims PROCESSING or COMPLETED events", async () => {
      db.seed("processing", { status: "PROCESSING", processingStartedAt: ago(1) });
      db.seed("done", { status: "COMPLETED" });

      await tick();

      expect(publish).not.toHaveBeenCalled();
    });

    it("skips an event whose claim returned no token", async () => {
      db.seed("1");
      repo.markProcessing.mockResolvedValueOnce(null);

      await tick();

      expect(publish).not.toHaveBeenCalled();
    });
  });

  describe("claim renewal and fencing", () => {
    it("renews the claim immediately before publishing and completes with the renewed token", async () => {
      db.seed("1");

      await tick();

      expect(repo.renewClaim).toHaveBeenCalledWith("1", db.START);
      expect(repo.renewClaim.mock.invocationCallOrder[0]).toBeLessThan(
        publish.mock.invocationCallOrder[0],
      );
      expect(repo.markCompleted).toHaveBeenCalledWith("1", db.START);
    });

    it("skips publishing when the claim was lost before the event's turn", async () => {
      db.seed("1");
      db.seed("2");
      // Event 2's claim is recovered (and re-claimed elsewhere) while the
      // worker is still busy with event 1.
      publish.mockImplementationOnce(async () => {
        db.row("2").processingStartedAt = new Date(db.clock.now.getTime() + 60_000);
      });

      await tick();

      expect(publish).toHaveBeenCalledTimes(1);
      expect(logger.warn).toHaveBeenCalledWith(
        "Skipping outbox event: claim no longer held",
        { eventId: "evt-2" },
      );
      expect(db.row("2").status).toBe("PROCESSING");
    });

    it("does not complete over another worker's claim after its own was lost", async () => {
      db.seed("1");
      const otherClaim = new Date(db.clock.now.getTime() + 60_000);
      publish.mockImplementationOnce(async () => {
        db.row("1").processingStartedAt = otherClaim;
      });

      await tick();

      expect(db.row("1")).toMatchObject({
        status: "PROCESSING",
        processingStartedAt: otherClaim,
      });
      expect(logger.warn).toHaveBeenCalledWith(
        "Outbox event published after its claim was lost",
        { eventId: "evt-1" },
      );
    });

    it("does not record a failure over another worker's claim", async () => {
      db.seed("1");
      const otherClaim = new Date(db.clock.now.getTime() + 60_000);
      publish.mockImplementationOnce(async () => {
        db.row("1").processingStartedAt = otherClaim;
        throw new Error("broker unavailable");
      });

      await tick();

      expect(db.row("1")).toMatchObject({
        status: "PROCESSING",
        retryCount: 0,
        processingStartedAt: otherClaim,
      });
      expect(logger.error).toHaveBeenCalledWith(
        "Outbox publish failure not recorded: claim no longer held",
        { eventId: "evt-1" },
      );
    });

    it("does not publish when the renewal itself fails, and continues the batch", async () => {
      db.seed("1");
      db.seed("2");
      repo.renewClaim.mockRejectedValueOnce(new Error("db connection lost"));

      await tick();

      expect(publish).toHaveBeenCalledTimes(1);
      expect(db.row("1").status).toBe("PROCESSING");
      expect(db.row("2").status).toBe("COMPLETED");
      expect(logger.error).toHaveBeenCalledWith(
        "Could not renew outbox claim before publishing",
        { eventId: "evt-1", error: "db connection lost" },
      );
    });
  });

  describe("publish failure", () => {
    it("records FAILED with one retry, the error and the first backoff", async () => {
      db.seed("1");
      failPublishFor("evt-1");

      await tick();

      expect(db.row("1")).toMatchObject({
        status: "FAILED",
        retryCount: 1,
        lastError: "broker unavailable",
        processingStartedAt: null,
        nextRetryAt: new Date(db.clock.now.getTime() + 5_000),
      });
    });

    it("retries on schedule with growing backoff, then fails terminally", async () => {
      db.seed("1");
      failPublishFor("evt-1");

      await tick();

      for (const [index, delay] of [5_000, 10_000, 20_000, 40_000, 80_000].entries()) {
        expect(db.row("1")).toMatchObject({ retryCount: index + 1 });
        db.advance(delay - 1);
        await tick();
        expect(publish).toHaveBeenCalledTimes(index + 1);
        db.advance(1);
        await tick();
        expect(publish).toHaveBeenCalledTimes(index + 2);
      }

      expect(db.row("1")).toMatchObject({
        status: "FAILED",
        retryCount: 6,
        nextRetryAt: null,
      });
      expect(logger.error).toHaveBeenCalledWith(
        "Outbox event permanently failed: retry limit reached",
        { eventId: "evt-1", retryCount: 6, error: "broker unavailable" },
      );
    });

    it("republishes a retry with the original envelope", async () => {
      db.seed("1");
      failPublishFor("evt-1");
      await tick();
      db.advance(5_000);
      await tick();

      const expected = {
        eventId: "evt-1",
        eventType: "OTP_REQUESTED",
        aggregateType: "USER",
        aggregateId: "agg-1",
        schemaVersion: 3,
        source: "workspace-service",
        publishedAt: "2025-12-31T00:00:00.000Z",
        payload: { n: "1" },
      };
      expect(publish.mock.calls).toEqual([[expected], [expected]]);
    });

    it("does not stop the rest of the batch, even if bookkeeping fails", async () => {
      db.seed("1");
      db.seed("2");
      db.seed("3");
      failPublishFor("evt-1", "evt-2");
      repo.markFailedAndIncrementRetry.mockRejectedValueOnce(new Error("db down"));

      await tick();

      expect(db.row("1").status).toBe("PROCESSING");
      expect(db.row("2")).toMatchObject({ status: "FAILED", retryCount: 1 });
      expect(db.row("3").status).toBe("COMPLETED");
      expect(logger.error).toHaveBeenCalledWith(
        "Failed to record outbox publish failure",
        { eventId: "evt-1", error: "db down" },
      );
    });
  });

  describe("completion failure after a successful publish", () => {
    it("leaves the event PROCESSING with its claim time and schedules nothing", async () => {
      db.seed("1");
      repo.markCompleted.mockRejectedValueOnce(new Error("db connection lost"));

      await tick();

      expect(db.row("1")).toMatchObject({
        status: "PROCESSING",
        retryCount: 0,
        nextRetryAt: null,
        processingStartedAt: db.clock.now,
      });
      expect(repo.markFailedAndIncrementRetry).not.toHaveBeenCalled();
    });
  });
});

describe("OutboxEventService.recoverStaleEvents", () => {
  const seedProcessing = (id: string, age: number, overrides = {}) =>
    db.seed(id, { status: "PROCESSING", processingStartedAt: ago(age), ...overrides });

  it("recovers an old PROCESSING event into the retry lifecycle", async () => {
    seedProcessing("1", STALE + 1);

    await recover();

    expect(db.row("1")).toMatchObject({
      status: "FAILED",
      retryCount: 1,
      lastError: STALE_RECOVERY_ERROR,
      processingStartedAt: null,
      nextRetryAt: new Date(db.clock.now.getTime() + 5_000),
    });
    expect(logger.warn).toHaveBeenCalledWith(
      "Recovered stale outbox event; retry scheduled",
      {
        eventId: "evt-1",
        retryCount: 1,
        nextRetryAt: new Date(db.clock.now.getTime() + 5_000),
      },
    );
  });

  it("does not recover a recent PROCESSING event", async () => {
    seedProcessing("1", 60_000);

    await recover();

    expect(db.row("1")).toMatchObject({ status: "PROCESSING", retryCount: 0 });
  });

  it("treats the cutoff boundary as not stale until strictly older", async () => {
    seedProcessing("at", STALE);
    seedProcessing("past", STALE + 1);

    await recover();

    expect(db.row("at").status).toBe("PROCESSING");
    expect(db.row("past").status).toBe("FAILED");

    db.advance(1);
    await recover();
    expect(db.row("at").status).toBe("FAILED");
  });

  describe("legacy rows with NULL processingStartedAt", () => {
    it("recovers when updatedAt (last write, at or after the claim) is past the cutoff", async () => {
      db.seed("1", {
        status: "PROCESSING",
        processingStartedAt: null,
        updatedAt: ago(STALE + 1),
      });

      await recover();

      expect(db.row("1")).toMatchObject({ status: "FAILED", retryCount: 1 });
    });

    it("does not recover when updatedAt is recent", async () => {
      db.seed("1", {
        status: "PROCESSING",
        processingStartedAt: null,
        updatedAt: ago(STALE - 1),
      });

      await recover();

      expect(db.row("1").status).toBe("PROCESSING");
    });

    it("prefers processingStartedAt over an older updatedAt", async () => {
      seedProcessing("1", 60_000, { updatedAt: ago(STALE * 2) });

      await recover();

      expect(db.row("1").status).toBe("PROCESSING");
    });
  });

  it("consumes the retry budget from the existing count and backs off accordingly", async () => {
    seedProcessing("1", STALE + 1, { retryCount: 2 });

    await recover();

    expect(db.row("1")).toMatchObject({
      retryCount: 3,
      nextRetryAt: new Date(db.clock.now.getTime() + 20_000),
    });
  });

  it("makes an event with no retries left terminally FAILED", async () => {
    seedProcessing("1", STALE + 1, { retryCount: OUTBOX_RETRY_POLICY.maxRetries });

    await recover();

    expect(db.row("1")).toMatchObject({
      status: "FAILED",
      retryCount: 6,
      nextRetryAt: null,
      processingStartedAt: null,
    });
    expect(logger.error).toHaveBeenCalledWith(
      "Outbox event permanently failed: retry limit reached",
      { eventId: "evt-1", retryCount: 6, error: STALE_RECOVERY_ERROR },
    );

    db.advance(24 * 60 * 60 * 1_000);
    await tick();
    expect(publish).not.toHaveBeenCalled();
  });

  it("never touches COMPLETED, FAILED or PENDING events", async () => {
    db.seed("done", { status: "COMPLETED", updatedAt: ago(STALE * 2) });
    db.seed("failed", { status: "FAILED", updatedAt: ago(STALE * 2) });
    db.seed("pending", { updatedAt: ago(STALE * 2) });

    await recover();

    expect(repo.markStaleProcessingFailed).not.toHaveBeenCalled();
    expect(db.row("done").status).toBe("COMPLETED");
  });

  it("leaves a row alone if it completed or was renewed after being selected", async () => {
    seedProcessing("completed", STALE + 1);
    seedProcessing("renewed", STALE + 1);
    // Simulate selection from a snapshot taken before both rows changed.
    repo.findStaleProcessingEvents.mockImplementationOnce(async () => {
      const snapshot = db.rows
        .filter((r) => r.status === "PROCESSING")
        .map((r) => ({ ...r, toJSON: () => ({ ...r }) }));
      db.row("completed").status = "COMPLETED";
      db.row("renewed").processingStartedAt = db.clock.now;
      return snapshot;
    });

    await recover();

    expect(db.row("completed").status).toBe("COMPLETED");
    expect(db.row("renewed")).toMatchObject({ status: "PROCESSING", retryCount: 0 });
    expect(logger.warn).toHaveBeenCalledWith(
      "Stale outbox event no longer eligible for recovery",
      { eventId: "evt-completed" },
    );
  });

  it("does not let two concurrent recovery workers recover the same event", async () => {
    seedProcessing("1", STALE + 1);
    seedProcessing("2", STALE + 1);

    await Promise.all([recover(), recover()]);

    expect(db.row("1")).toMatchObject({ status: "FAILED", retryCount: 1 });
    expect(db.row("2")).toMatchObject({ status: "FAILED", retryCount: 1 });
    expect(repo.markStaleProcessingFailed).toHaveBeenCalledTimes(2);
  });

  it("isolates each recovery in a savepoint so one failure doesn't abort the batch", async () => {
    seedProcessing("1", STALE + 1);
    seedProcessing("2", STALE + 1);
    repo.markStaleProcessingFailed.mockRejectedValueOnce(new Error("deadlock detected"));

    await expect(recover()).resolves.toBeUndefined();

    expect(db.row("1").status).toBe("PROCESSING");
    expect(db.row("2")).toMatchObject({ status: "FAILED", retryCount: 1 });
    expect(logger.error).toHaveBeenCalledWith("Failed to recover stale outbox event", {
      eventId: "evt-1",
      error: "deadlock detected",
    });
    const savepointCalls = db.transaction.mock.calls.filter(
      ([options]) => typeof options !== "function",
    );
    expect(savepointCalls).toHaveLength(2);
  });

  it("never publishes from the recovery path", async () => {
    seedProcessing("1", STALE + 1);

    await recover();

    expect(publish).not.toHaveBeenCalled();
  });

  it("hands recovered events to the normal claim path once their retry is due", async () => {
    seedProcessing("1", STALE + 1);
    await recover();

    db.advance(4_999);
    await tick();
    expect(publish).not.toHaveBeenCalled();

    db.advance(1);
    await tick();
    expect(publish).toHaveBeenCalledTimes(1);
    expect(db.row("1")).toMatchObject({
      status: "COMPLETED",
      retryCount: 1,
      nextRetryAt: null,
      processingStartedAt: null,
    });
  });

  it("can publish an ambiguous event twice: completion lost, then recovered and retried", async () => {
    db.seed("1");
    // Kafka accepts the message but the completion write fails.
    repo.markCompleted.mockRejectedValueOnce(new Error("db connection lost"));
    await tick();
    expect(db.row("1").status).toBe("PROCESSING");

    db.advance(STALE + 1);
    await recover();
    db.advance(5_000);
    await tick();

    // At-least-once: the same event (same eventId) was published twice.
    // Consumers dedupe on eventId; this is not exactly-once delivery.
    expect(publish).toHaveBeenCalledTimes(2);
    expect(publish.mock.calls[0][0].eventId).toBe("evt-1");
    expect(publish.mock.calls[1][0].eventId).toBe("evt-1");
    expect(db.row("1")).toMatchObject({ status: "COMPLETED", retryCount: 1 });
  });

  it("does not recover an event whose claim is renewed for each publish in a long batch", async () => {
    db.seed("1");
    db.seed("2");
    // Each publish takes longer than half the threshold; the batch as a whole
    // takes longer than the threshold, but each claim is renewed before use.
    publish.mockImplementation(async () => {
      db.advance(STALE / 2 + 60_000);
      await recover();
    });

    await tick();

    expect(db.row("1").status).toBe("COMPLETED");
    expect(db.row("2").status).toBe("COMPLETED");
    expect(repo.markStaleProcessingFailed).not.toHaveBeenCalled();
  });
});
