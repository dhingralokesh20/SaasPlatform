import { describe, it, expect, beforeEach, vi } from "vitest";
import { DataTypes, fn, literal, Op, Sequelize } from "sequelize";

vi.mock("../../db/models/outboxEvent.model", () => ({
  OutboxEvent: {
    update: vi.fn(),
    increment: vi.fn(),
    create: vi.fn(async (data: object) => ({ id: "row-1", ...data })),
    findAll: vi.fn(async () => []),
  },
}));

import {
  buildNextRetryAtSql,
  outboxRepository,
  STALE_RECOVERY_ERROR,
} from "../outboxEvent.repository";
import { OutboxEvent } from "../../db/models/outboxEvent.model";
import {
  OUTBOX_RETRY_POLICY,
  OUTBOX_STALE_PROCESSING_MS,
} from "../../utils/outbox-retry.util";

const update = vi.mocked(OutboxEvent.update);
const findAll = vi.mocked(OutboxEvent.findAll);

// Offline Postgres query generator (never connects) to check the real SQL
// Sequelize emits for the options the repository passes.
const offline = new Sequelize({ dialect: "postgres", logging: false });
const OfflineOutboxEvent = offline.define(
  "OutboxEvent",
  {
    id: { type: DataTypes.UUID, primaryKey: true },
    status: DataTypes.STRING,
    retryCount: DataTypes.INTEGER,
    lastError: DataTypes.TEXT,
    processedAt: DataTypes.DATE,
    processingStartedAt: DataTypes.DATE,
    nextRetryAt: DataTypes.DATE,
    createdAt: DataTypes.DATE,
    updatedAt: DataTypes.DATE,
  },
  { tableName: "outbox_events", timestamps: false },
);

// Sequelize types queryGenerator as unknown; narrow it to the methods used.
type QueryGenerator = {
  updateQuery: (...args: unknown[]) => { query: string; bind: unknown[] };
  selectQuery: (...args: unknown[]) => string;
};
const queryGenerator = offline.getQueryInterface()
  .queryGenerator as QueryGenerator;

const lastUpdate = () => {
  const [values, options] = update.mock.calls.at(-1) as [
    object,
    { where: object; returning?: unknown },
  ];
  return queryGenerator.updateQuery(
    "outbox_events",
    values,
    options.where,
    { returning: options.returning },
    OfflineOutboxEvent.getAttributes(),
  );
};

const lastSelectSql = () => {
  const [options] = findAll.mock.calls.at(-1) as [Record<string, unknown>];
  return queryGenerator.selectQuery(
    "outbox_events",
    { ...options, model: OfflineOutboxEvent },
    OfflineOutboxEvent,
  );
};

const CLAIM_TOKEN = new Date("2026-01-01T00:00:00.123Z");

const CLAIMABLE_SQL =
  "(\"status\" = $2 OR (\"status\" = $3 AND \"nextRetryAt\" <= NOW() AND \"retryCount\" <= 5))";

const STALE_SQL =
  "(COALESCE(\"processingStartedAt\", \"updatedAt\") < NOW() - INTERVAL '1800000 milliseconds')";

const EXPECTED_NEXT_RETRY_AT_SQL =
  "CASE \"retryCount\" " +
  "WHEN 0 THEN NOW() + INTERVAL '5000 milliseconds' " +
  "WHEN 1 THEN NOW() + INTERVAL '10000 milliseconds' " +
  "WHEN 2 THEN NOW() + INTERVAL '20000 milliseconds' " +
  "WHEN 3 THEN NOW() + INTERVAL '40000 milliseconds' " +
  "WHEN 4 THEN NOW() + INTERVAL '80000 milliseconds' " +
  "ELSE NULL END";

const FAIL_SET_SQL =
  'UPDATE "outbox_events" SET "status"=$1,"retryCount"="retryCount" + 1,' +
  `"lastError"=$2,"processingStartedAt"=$3,"nextRetryAt"=${EXPECTED_NEXT_RETRY_AT_SQL} `;

describe("OutboxRepository", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    update.mockReset();
    update.mockResolvedValue([1, [{}]] as never);
  });

  describe("findClaimableEvents", () => {
    it("selects PENDING plus due, in-budget FAILED events with SKIP LOCKED", async () => {
      const transaction = {} as never;

      await outboxRepository.findClaimableEvents(100, { transaction });

      expect(findAll).toHaveBeenCalledWith({
        where: {
          [Op.or]: [
            { status: "PENDING" },
            {
              status: "FAILED",
              nextRetryAt: { [Op.lte]: fn("NOW") },
              retryCount: { [Op.lte]: OUTBOX_RETRY_POLICY.maxRetries },
            },
          ],
        },
        order: [["createdAt", "ASC"]],
        limit: 100,
        lock: true,
        skipLocked: true,
        transaction,
      });
    });

    it("generates one locking SELECT that excludes future and NULL retry times", async () => {
      await outboxRepository.findClaimableEvents(100);

      // NULL <= NOW() is never true in SQL, so terminal/legacy FAILED rows
      // (nextRetryAt NULL) and future retries are both excluded.
      expect(lastSelectSql()).toBe(
        'SELECT * FROM "outbox_events" AS "OutboxEvent" WHERE ' +
          '("OutboxEvent"."status" = \'PENDING\' OR ("OutboxEvent"."status" = \'FAILED\' ' +
          'AND "OutboxEvent"."nextRetryAt" <= NOW() AND "OutboxEvent"."retryCount" <= 5)) ' +
          'ORDER BY "OutboxEvent"."createdAt" ASC LIMIT 100 FOR UPDATE SKIP LOCKED;',
      );
    });
  });

  describe("markProcessing", () => {
    it("claims under the claim predicate and returns a millisecond claim token", async () => {
      update.mockResolvedValueOnce([1, [{ processingStartedAt: CLAIM_TOKEN }]] as never);

      await expect(outboxRepository.markProcessing("event-1")).resolves.toBe(
        CLAIM_TOKEN,
      );
      expect(lastUpdate().query).toBe(
        'UPDATE "outbox_events" SET "status"=$1,' +
          "\"processingStartedAt\"=date_trunc('milliseconds', NOW()) WHERE " +
          `${CLAIMABLE_SQL} AND "id" = $4 RETURNING "processingStartedAt"`,
      );
    });

    it("returns null when the event was not claimable", async () => {
      update.mockResolvedValueOnce([0, []] as never);

      await expect(outboxRepository.markProcessing("event-1")).resolves.toBeNull();
    });

    it("passes the claim transaction through", async () => {
      const transaction = {} as never;

      await outboxRepository.markProcessing("event-1", { transaction });

      expect(update.mock.calls[0][1]).toMatchObject({ transaction });
    });
  });

  describe("renewClaim", () => {
    it("refreshes the claim only while this worker's token still holds", async () => {
      const renewed = new Date("2026-01-01T00:05:00.456Z");
      update.mockResolvedValueOnce([1, [{ processingStartedAt: renewed }]] as never);

      await expect(
        outboxRepository.renewClaim("event-1", CLAIM_TOKEN),
      ).resolves.toBe(renewed);

      const { query, bind } = lastUpdate();
      expect(query).toBe(
        'UPDATE "outbox_events" SET "status"=$1,' +
          "\"processingStartedAt\"=date_trunc('milliseconds', NOW()) WHERE " +
          '"id" = $2 AND "status" = $3 AND "processingStartedAt" = $4 RETURNING "processingStartedAt"',
      );
      expect(bind).toEqual(["PROCESSING", "event-1", "PROCESSING", CLAIM_TOKEN]);
    });

    it("returns null when the claim was lost", async () => {
      update.mockResolvedValueOnce([0, []] as never);

      await expect(
        outboxRepository.renewClaim("event-1", CLAIM_TOKEN),
      ).resolves.toBeNull();
    });
  });

  describe("markCompleted", () => {
    it("completes only the held claim and clears both timestamps", async () => {
      update.mockResolvedValueOnce([1] as never);

      await expect(
        outboxRepository.markCompleted("event-1", CLAIM_TOKEN),
      ).resolves.toEqual([1]);

      expect(update).toHaveBeenCalledWith(
        {
          status: "COMPLETED",
          processedAt: expect.any(Date),
          processingStartedAt: null,
          nextRetryAt: null,
        },
        {
          where: {
            id: "event-1",
            status: "PROCESSING",
            processingStartedAt: CLAIM_TOKEN,
          },
          transaction: undefined,
        },
      );
      expect(lastUpdate().query).toBe(
        'UPDATE "outbox_events" SET "status"=$1,"processedAt"=$2,' +
          '"processingStartedAt"=$3,"nextRetryAt"=$4 ' +
          'WHERE "id" = $5 AND "status" = $6 AND "processingStartedAt" = $7',
      );
    });
  });

  describe("markFailedAndIncrementRetry", () => {
    it("issues one fenced UPDATE that also schedules the next retry", async () => {
      await outboxRepository.markFailedAndIncrementRetry(
        "event-1",
        CLAIM_TOKEN,
        "broker down",
      );

      expect(update).toHaveBeenCalledTimes(1);
      expect(update).toHaveBeenCalledWith(
        {
          status: "FAILED",
          retryCount: literal('"retryCount" + 1'),
          lastError: "broker down",
          processingStartedAt: null,
          nextRetryAt: literal(EXPECTED_NEXT_RETRY_AT_SQL),
        },
        {
          where: {
            id: "event-1",
            processingStartedAt: CLAIM_TOKEN,
            status: "PROCESSING",
          },
          returning: ["retryCount", "nextRetryAt"],
          transaction: undefined,
        },
      );
      expect(OutboxEvent.increment).not.toHaveBeenCalled();
      expect(lastUpdate().query).toBe(
        FAIL_SET_SQL +
          'WHERE "id" = $4 AND "processingStartedAt" = $5 AND "status" = $6 ' +
          'RETURNING "retryCount","nextRetryAt"',
      );
    });

    it("returns the stored outcome, terminal as a NULL next retry time", async () => {
      update.mockResolvedValueOnce([1, [{ retryCount: 6, nextRetryAt: null }]] as never);

      await expect(
        outboxRepository.markFailedAndIncrementRetry("event-1", CLAIM_TOKEN, "x"),
      ).resolves.toEqual({ retryCount: 6, nextRetryAt: null });
    });

    it("returns null when the claim was no longer held", async () => {
      update.mockResolvedValueOnce([0, []] as never);

      await expect(
        outboxRepository.markFailedAndIncrementRetry("event-1", CLAIM_TOKEN, "x"),
      ).resolves.toBeNull();
    });
  });

  describe("findStaleProcessingEvents", () => {
    it("selects PROCESSING claims older than the threshold with SKIP LOCKED", async () => {
      const transaction = {} as never;

      await outboxRepository.findStaleProcessingEvents(100, { transaction });

      expect(findAll.mock.calls[0][0]).toMatchObject({
        order: [["createdAt", "ASC"]],
        limit: 100,
        lock: true,
        skipLocked: true,
        transaction,
      });
      expect(lastSelectSql()).toBe(
        'SELECT * FROM "outbox_events" AS "OutboxEvent" WHERE ' +
          `${STALE_SQL} AND "OutboxEvent"."status" = 'PROCESSING' ` +
          'ORDER BY "OutboxEvent"."createdAt" ASC LIMIT 100 FOR UPDATE SKIP LOCKED;',
      );
    });

    it("uses the shared 30 minute stale threshold", () => {
      expect(OUTBOX_STALE_PROCESSING_MS).toBe(30 * 60 * 1_000);
      expect(STALE_SQL).toContain(`'${OUTBOX_STALE_PROCESSING_MS} milliseconds'`);
    });
  });

  describe("markStaleProcessingFailed", () => {
    it("recovers in one UPDATE guarded by PROCESSING and the stale cutoff", async () => {
      update.mockResolvedValueOnce([1, [{ retryCount: 1, nextRetryAt: new Date() }]] as never);

      await outboxRepository.markStaleProcessingFailed("event-1");

      const { query, bind } = lastUpdate();
      expect(query).toBe(
        FAIL_SET_SQL +
          `WHERE ${STALE_SQL} AND "id" = $4 AND "status" = $5 ` +
          'RETURNING "retryCount","nextRetryAt"',
      );
      expect(bind).toEqual([
        "FAILED",
        STALE_RECOVERY_ERROR,
        null,
        "event-1",
        "PROCESSING",
      ]);
    });

    it("records a recovery error that flags the ambiguous outcome", () => {
      expect(STALE_RECOVERY_ERROR).toMatch(/stale PROCESSING/);
      expect(STALE_RECOVERY_ERROR).toMatch(/may already have been published/);
    });

    it("returns the stored outcome, or null if the guard no longer matched", async () => {
      const nextRetryAt = new Date("2026-01-01T00:30:05.000Z");
      update.mockResolvedValueOnce([1, [{ retryCount: 1, nextRetryAt }]] as never);
      await expect(
        outboxRepository.markStaleProcessingFailed("event-1"),
      ).resolves.toEqual({ retryCount: 1, nextRetryAt });

      update.mockResolvedValueOnce([0, []] as never);
      await expect(
        outboxRepository.markStaleProcessingFailed("event-1"),
      ).resolves.toBeNull();
    });

    it("passes the savepoint transaction through", async () => {
      const transaction = {} as never;

      await outboxRepository.markStaleProcessingFailed("event-1", { transaction });

      expect(update.mock.calls[0][1]).toMatchObject({ transaction });
    });
  });

  describe("buildNextRetryAtSql", () => {
    it("maps the pre-update retryCount to the policy's delay for that attempt", () => {
      expect(buildNextRetryAtSql()).toBe(EXPECTED_NEXT_RETRY_AT_SQL);
    });

    it("applies the policy's maximum delay cap", () => {
      expect(
        buildNextRetryAtSql({
          ...OUTBOX_RETRY_POLICY,
          maxDelayMs: 15_000,
          maxRetries: 3,
        }),
      ).toBe(
        "CASE \"retryCount\" " +
          "WHEN 0 THEN NOW() + INTERVAL '5000 milliseconds' " +
          "WHEN 1 THEN NOW() + INTERVAL '10000 milliseconds' " +
          "WHEN 2 THEN NOW() + INTERVAL '15000 milliseconds' " +
          "ELSE NULL END",
      );
    });

    it("is always NULL when no retries are allowed", () => {
      expect(buildNextRetryAtSql({ ...OUTBOX_RETRY_POLICY, maxRetries: 0 })).toBe(
        "NULL",
      );
    });

    it("rejects fractional delays instead of emitting them into SQL", () => {
      expect(() =>
        buildNextRetryAtSql({ ...OUTBOX_RETRY_POLICY, baseDelayMs: 1.5 }),
      ).toThrow(RangeError);
    });
  });

  describe("unchanged behaviour", () => {
    it("creates events as PENDING with no retry or claim timestamps", async () => {
      await outboxRepository.createEvent({
        eventType: "OTP_REQUESTED",
        aggregateType: "USER",
        aggregateId: "agg-1",
        payload: { a: 1 },
      });

      expect(OutboxEvent.create).toHaveBeenCalledWith(
        {
          eventType: "OTP_REQUESTED",
          aggregateType: "USER",
          aggregateId: "agg-1",
          payload: { a: 1 },
          status: "PENDING",
          retryCount: 0,
        },
        { transaction: undefined },
      );
    });
  });
});
