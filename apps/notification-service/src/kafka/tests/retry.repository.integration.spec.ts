import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { sequelize } from "../../db/sequelize";
import {
  NotificationRetryJob,
  RetryJobStatus,
} from "../../db/models/notification-retry-job.model";
import {
  claimDueRetryJobs,
  createRetryJob,
  completeRetryJob,
  failRetryJob,
  claimDueDlqJobs,
  completeDlqJob,
  releaseDlqJob,
} from "../retry.repository";
import { Transaction } from "sequelize";

describe("retry repository — PostgreSQL integration", () => {
  const testGroup = `retry-integration-${randomUUID()}`;

  // Shared across all test cases, not reset per createJob().
  let offsetCounter = 0;

  const claimDlqJobs = (limit = 10, leaseMs = 60_000) =>
    claimDueDlqJobs({
      consumerGroup: testGroup,
      limit,
      leaseMs,
    });
  async function createJob(
    overrides: Partial<{
      status: RetryJobStatus;
      nextAttemptAt: Date;
      lockedUntil: Date | null;
      claimToken: string | null;
      attempts: number;
      failureCategory: NotificationRetryJob["failureCategory"];
    }> = {},
  ) {
    const offset = String(++offsetCounter);

    return NotificationRetryJob.create({
      consumerGroup: testGroup,
      sourceTopic: "test.retry.events",
      sourcePartition: 0,
      sourceOffset: offset,
      originalMessage: {
        topic: "test.retry.events",
        partition: 0,
        offset,
        keyBase64: null,
        valueBase64: Buffer.from("{}").toString("base64"),
        timestamp: String(Date.now()),
      },

      status: overrides.status ?? RetryJobStatus.PENDING,
      attempts: 1,

      nextAttemptAt: overrides.nextAttemptAt ?? new Date(Date.now() - 60_000),

      lockedUntil: overrides.lockedUntil ?? null,
      claimToken: overrides.claimToken ?? null,

      lastErrorCode: "TEST_FAILURE",
      completedAt: null,
      ...overrides,
    });
  }

  async function claimJobs() {
    return claimDueRetryJobs({
      consumerGroup: testGroup,
      limit: 10,
      leaseMs: 30_000,
    });
  }

  beforeAll(async () => {
    if (sequelize.getDatabaseName() !== "notification_service_test") {
      throw new Error("Refusing to run against a non-test database");
    }
    await sequelize.authenticate();
  });

  afterEach(async () => {
    await NotificationRetryJob.destroy({ where: { consumerGroup: testGroup } });
  });

  afterAll(async () => {
    await sequelize.close();
  });

  function sourceFailure(permanent = false) {
    return {
      consumerGroup: testGroup,
      original: {
        topic: "test.retry.events",
        partition: 2,
        offset: String(++offsetCounter),
        keyBase64: null,
        valueBase64: Buffer.from("{}").toString("base64"),
        timestamp: String(Date.now()),
      },
      permanent,
      failureCode: permanent ? "invalid_event" : "processing_error",
    };
  }

  it("schedules the first failed attempt after five seconds", async () => {
    const before = Date.now();
    const job = await createRetryJob(sourceFailure());
    const after = Date.now();
    await job.reload();
    expect(job.status).toBe(RetryJobStatus.PENDING);
    expect(job.attempts).toBe(1);
    expect(job.lastErrorCode).toBe("processing_error");
    expect(job.failureCategory).toBeNull();
    expect(job.nextAttemptAt.getTime()).toBeGreaterThanOrEqual(before + 5_000);
    expect(job.nextAttemptAt.getTime()).toBeLessThanOrEqual(after + 5_000);
  });

  it("deduplicates concurrent deliveries without resetting a claimed job", async () => {
    const input = sourceFailure();
    const [first, duplicate] = await Promise.all([
      createRetryJob(input),
      createRetryJob(input),
    ]);
    expect(duplicate.id).toBe(first.id);
    await first.update({ nextAttemptAt: new Date(0) });
    const [claim] = await claimJobs();
    const replay = await createRetryJob(input);
    expect(replay.id).toBe(first.id);
    expect(replay.status).toBe(RetryJobStatus.PROCESSING);
    expect(replay.claimToken).toBe(claim.claimToken);
    expect(replay.attempts).toBe(1);
    expect(
      await NotificationRetryJob.count({ where: { consumerGroup: testGroup } }),
    ).toBe(1);
  });

  it("sends an initial permanent failure directly to the DLQ", async () => {
    const job = await createRetryJob(sourceFailure(true));
    await job.reload();
    expect(job.status).toBe(RetryJobStatus.DLQ_PENDING);
    expect(job.attempts).toBe(1);
    expect(job.lastErrorCode).toBe("invalid_event");
    expect(job.failureCategory).toBe("PERMANENT");
    expect(await claimJobs()).toHaveLength(0);
    expect((await claimDlqJobs()).map(({ id }) => id)).toEqual([job.id]);
  });

  it("does not claim a job before its due time", async () => {
    const job = await createJob({
      nextAttemptAt: new Date(Date.now() + 60_000),
    });

    const claimed = await claimJobs();

    expect(claimed.some((item) => item.id === job.id)).toBe(false);

    const persisted = await job.reload();
    expect(persisted.status).toBe(RetryJobStatus.PENDING);
    expect(persisted.claimToken).toBeNull();
  });

  it("claims a due job and assigns a lease token", async () => {
    const job = await createJob();

    const claimed = await claimJobs();
    const match = claimed.find((item) => item.id === job.id);

    expect(match).toBeDefined();
    expect(match?.status).toBe(RetryJobStatus.PROCESSING);
    expect(match?.claimToken).toBeTruthy();
    expect(match?.lockedUntil?.getTime()).toBeGreaterThan(Date.now());

    // Verify that changes were committed to PostgreSQL.
    const persisted = await job.reload();

    expect(persisted.status).toBe(RetryJobStatus.PROCESSING);
    expect(persisted.claimToken).toBe(match?.claimToken);
    expect(persisted.lockedUntil).not.toBeNull();
  });

  it("does not reclaim a job with an active lease", async () => {
    const existingToken = randomUUID();

    const job = await createJob({
      status: RetryJobStatus.PROCESSING,
      lockedUntil: new Date(Date.now() + 60_000),
      claimToken: existingToken,
    });

    const claimed = await claimJobs();

    expect(claimed.some((item) => item.id === job.id)).toBe(false);

    const persisted = await job.reload();
    expect(persisted.claimToken).toBe(existingToken);
  });

  it("reclaims an expired lease with a new token", async () => {
    const previousToken = randomUUID();

    const job = await createJob({
      status: RetryJobStatus.PROCESSING,
      lockedUntil: new Date(Date.now() - 60_000),
      claimToken: previousToken,
    });

    const claimed = await claimJobs();
    const match = claimed.find((item) => item.id === job.id);

    expect(match).toBeDefined();
    expect(match?.status).toBe(RetryJobStatus.PROCESSING);
    expect(match?.claimToken).toBeTruthy();
    expect(match?.claimToken).not.toBe(previousToken);

    const persisted = await job.reload();

    expect(persisted.claimToken).toBe(match?.claimToken);
    expect(persisted.claimToken).not.toBe(previousToken);
    expect(persisted.lockedUntil?.getTime()).toBeGreaterThan(Date.now());
  });

  it("does not claim the same job twice while its lease is active", async () => {
    const job = await createJob();

    const firstClaim = await claimJobs();

    expect(firstClaim.some((item) => item.id === job.id)).toBe(true);

    const secondClaim = await claimJobs();

    expect(secondClaim.some((item) => item.id === job.id)).toBe(false);
  });

  it("skips a row locked by another transaction", async () => {
    const job = await createJob();

    const transaction = await sequelize.transaction();

    try {
      // Transaction A acquires and holds the row lock.
      await NotificationRetryJob.findOne({
        where: { id: job.id },
        lock: Transaction.LOCK.UPDATE,
        transaction,
      });

      // Transaction B uses claimDueRetryJobs(), which
      // starts a separate transaction and uses SKIP LOCKED.
      const claimed = await claimJobs();

      expect(claimed.some((item) => item.id === job.id)).toBe(false);
    } finally {
      await transaction.rollback();
    }

    // Once Transaction A releases the lock, the job is claimable.
    const claimedAfterRelease = await claimJobs();

    expect(claimedAfterRelease.some((item) => item.id === job.id)).toBe(true);
  });

  it("completes a job with a valid active claim", async () => {
    const job = await createJob();

    const [claimed] = await claimJobs();

    expect(claimed.id).toBe(job.id);
    expect(claimed.claimToken).toBeTruthy();

    const completed = await completeRetryJob({
      id: job.id,
      consumerGroup: testGroup,
      claimToken: claimed.claimToken!,
    });

    expect(completed).toBe(true);

    const persisted = await NotificationRetryJob.findByPk(job.id);

    expect(persisted?.status).toBe(RetryJobStatus.COMPLETED);
    expect(persisted?.attempts).toBe(2);
    expect(persisted?.completedAt).not.toBeNull();
    expect(persisted?.lockedUntil).toBeNull();
    expect(persisted?.claimToken).toBeNull();

    // Completed jobs must never be claimed again.
    expect(await claimJobs()).toHaveLength(0);
  });

  it("rejects a stale worker after lease reclamation", async () => {
    const job = await createJob();

    const [firstClaim] = await claimJobs();
    const staleToken = firstClaim.claimToken!;

    // Simulate expiry without waiting for a timer.
    await NotificationRetryJob.update(
      { lockedUntil: new Date(Date.now() - 1000) },
      { where: { id: job.id } },
    );

    const [secondClaim] = await claimJobs();
    const currentToken = secondClaim.claimToken!;

    expect(currentToken).not.toBe(staleToken);

    const staleCompletion = await completeRetryJob({
      id: job.id,
      consumerGroup: testGroup,
      claimToken: staleToken,
    });

    expect(staleCompletion).toBe(false);

    const currentCompletion = await completeRetryJob({
      id: job.id,
      consumerGroup: testGroup,
      claimToken: currentToken,
    });

    expect(currentCompletion).toBe(true);
  });

  it("rejects completion when the lease has expired", async () => {
    const job = await createJob();

    const [claimed] = await claimJobs();

    await NotificationRetryJob.update(
      { lockedUntil: new Date(Date.now() - 1000) },
      { where: { id: job.id } },
    );

    const completed = await completeRetryJob({
      id: job.id,
      consumerGroup: testGroup,
      claimToken: claimed.claimToken!,
    });

    expect(completed).toBe(false);

    const persisted = await NotificationRetryJob.findByPk(job.id);

    expect(persisted?.status).toBe(RetryJobStatus.PROCESSING);
    expect(persisted?.completedAt).toBeNull();
  });

  it.each([
    [2, 15_000],
    [3, 45_000],
  ])("reschedules after failed attempt %i", async (attempt, delayMs) => {
    const job = await createJob({ attempts: attempt - 1 });

    const claimedJobs = await claimJobs();

    const claimed = claimedJobs.find((candidate) => candidate.id === job.id);

    expect(claimed).toBeDefined();

    if (!claimed) {
      throw new Error(`Job ${job.id} was not claimed`);
    }
    const before = Date.now();

    const result = await failRetryJob({
      id: job.id,
      consumerGroup: testGroup,
      claimToken: claimed.claimToken!,
      failureCode: "SMTP_TEMPORARY_FAILURE",
    });

    expect(result).toBe(true);

    const persisted = await NotificationRetryJob.findByPk(job.id);

    expect(persisted?.status).toBe(RetryJobStatus.PENDING);
    expect(persisted?.attempts).toBe(attempt);
    expect(persisted?.failureCategory).toBeNull();
    expect(persisted?.claimToken).toBeNull();
    expect(persisted?.lockedUntil).toBeNull();
    expect(persisted?.lastErrorCode).toBe("SMTP_TEMPORARY_FAILURE");

    expect(persisted!.nextAttemptAt.getTime()).toBeGreaterThanOrEqual(
      before + delayMs,
    );
    expect(persisted!.nextAttemptAt.getTime()).toBeLessThanOrEqual(
      Date.now() + delayMs,
    );
  });

  it("sends a permanent retry failure directly to the DLQ", async () => {
    const job = await createJob();
    const [claimed] = await claimJobs();

    const result = await failRetryJob({
      id: job.id,
      consumerGroup: testGroup,
      claimToken: claimed.claimToken!,
      failureCode: "invalid_event",
      permanent: true,
    });

    expect(result).toBe(true);

    const persisted = await NotificationRetryJob.findByPk(job.id);

    expect(persisted?.status).toBe(RetryJobStatus.DLQ_PENDING);
    expect(persisted?.attempts).toBe(2);
    expect(persisted?.failureCategory).toBe("PERMANENT");
    expect(persisted?.lastErrorCode).toBe("invalid_event");
    expect(await claimJobs()).toHaveLength(0);
  });

  it("moves exhausted attempt 4 to DLQ_PENDING", async () => {
    const job = await createJob({ attempts: 3 });
    const [claimed] = await claimJobs();

    const result = await failRetryJob({
      id: job.id,
      consumerGroup: testGroup,
      claimToken: claimed.claimToken!,
      failureCode: "MAX_RETRIES_EXHAUSTED",
    });

    expect(result).toBe(true);

    const persisted = await NotificationRetryJob.findByPk(job.id);

    expect(persisted?.status).toBe(RetryJobStatus.DLQ_PENDING);
    expect(persisted?.attempts).toBe(4);
    expect(persisted?.failureCategory).toBe("RETRY_EXHAUSTED");
    expect(persisted?.lastErrorCode).toBe("MAX_RETRIES_EXHAUSTED");
    expect(persisted?.claimToken).toBeNull();
    expect(persisted?.lockedUntil).toBeNull();

    expect(await claimJobs()).toHaveLength(0);
  });

  it("rejects failure transition from a stale worker", async () => {
    const job = await createJob({ attempts: 2 });
    const [firstClaim] = await claimJobs();

    await NotificationRetryJob.update(
      { lockedUntil: new Date(Date.now() - 1000) },
      { where: { id: job.id } },
    );

    const [secondClaim] = await claimJobs();

    const result = await failRetryJob({
      id: job.id,
      consumerGroup: testGroup,
      claimToken: firstClaim.claimToken!,
      failureCode: "STALE_FAILURE",
    });

    expect(result).toBe(false);

    const persisted = await NotificationRetryJob.findByPk(job.id);
    expect(persisted?.status).toBe(RetryJobStatus.PROCESSING);
    expect(persisted?.claimToken).toBe(secondClaim.claimToken);
    expect(persisted?.attempts).toBe(2);
  });

  it("rejects failure transition after lease expiry", async () => {
    const job = await createJob({ attempts: 2 });
    const [claimed] = await claimJobs();

    await NotificationRetryJob.update(
      { lockedUntil: new Date(Date.now() - 1000) },
      { where: { id: job.id } },
    );

    const result = await failRetryJob({
      id: job.id,
      consumerGroup: testGroup,
      claimToken: claimed.claimToken!,
      failureCode: "EXPIRED_LEASE",
    });

    expect(result).toBe(false);
  });

  it("does not claim DLQ_PENDING before its due time", async () => {
    const job = await createJob({
      status: RetryJobStatus.DLQ_PENDING,
      nextAttemptAt: new Date(Date.now() + 60_000),
    });

    const claimed = await claimDlqJobs();

    expect(claimed.some((item) => item.id === job.id)).toBe(false);
  });

  it("claims a due DLQ_PENDING job with a lease and token", async () => {
    const job = await createJob({
      status: RetryJobStatus.DLQ_PENDING,
      nextAttemptAt: new Date(Date.now() - 1_000),
    });

    const claimed = (await claimDlqJobs()).find((item) => item.id === job.id);

    expect(claimed).toBeDefined();
    expect(claimed?.status).toBe(RetryJobStatus.DLQ_PROCESSING);
    expect(claimed?.claimToken).toBeTruthy();
    expect(claimed?.lockedUntil!.getTime()).toBeGreaterThan(Date.now());
  });

  it("does not reclaim an active DLQ lease", async () => {
    const job = await createJob({
      status: RetryJobStatus.DLQ_PROCESSING,
      claimToken: randomUUID(),
      lockedUntil: new Date(Date.now() + 60_000),
    });

    const claimed = await claimDlqJobs();

    expect(claimed.some((item) => item.id === job.id)).toBe(false);
  });

  it("reclaims an expired DLQ lease with a new token", async () => {
    const previousToken = randomUUID();
    const job = await createJob({
      status: RetryJobStatus.DLQ_PROCESSING,
      claimToken: previousToken,
      lockedUntil: new Date(Date.now() - 1_000),
    });

    const claimed = (await claimDlqJobs()).find((item) => item.id === job.id);

    expect(claimed).toBeDefined();
    expect(claimed?.claimToken).toBeTruthy();
    expect(claimed?.claimToken).not.toBe(previousToken);
    expect(
      await releaseDlqJob({
        id: job.id,
        consumerGroup: testGroup,
        claimToken: previousToken,
      }),
    ).toBe(false);
    expect((await job.reload()).claimToken).toBe(claimed?.claimToken);
    expect(claimed?.status).toBe(RetryJobStatus.DLQ_PROCESSING);
  });

  it("marks a DLQ job DEAD_LETTERED with valid ownership", async () => {
    const job = await createJob({
      status: RetryJobStatus.DLQ_PENDING,
      nextAttemptAt: new Date(Date.now() - 1_000),
    });

    const claimed = (await claimDlqJobs()).find((item) => item.id === job.id);

    expect(claimed).toBeDefined();

    const result = await completeDlqJob({
      id: job.id,
      consumerGroup: testGroup,
      claimToken: claimed!.claimToken!,
    });

    expect(result).toBe(true);

    const persisted = await NotificationRetryJob.findByPk(job.id);

    expect(persisted?.status).toBe(RetryJobStatus.DEAD_LETTERED);
    expect(persisted?.completedAt).not.toBeNull();
    expect(persisted?.claimToken).toBeNull();
    expect(persisted?.lockedUntil).toBeNull();
  });

  it.each(["PERMANENT", "RETRY_EXHAUSTED"] as const)(
    "preserves %s on DLQ release with a 30-second delay",
    async (failureCategory) => {
      const job = await createJob({
        status: RetryJobStatus.DLQ_PENDING,
        failureCategory,
        attempts: failureCategory === "PERMANENT" ? 1 : 4,
        nextAttemptAt: new Date(Date.now() - 1_000),
      });

      const claimed = (await claimDlqJobs()).find((item) => item.id === job.id);

      expect(claimed).toBeDefined();

      const before = Date.now();

      const result = await releaseDlqJob({
        id: job.id,
        consumerGroup: testGroup,
        claimToken: claimed!.claimToken!,
      });

      expect(result).toBe(true);

      const persisted = await NotificationRetryJob.findByPk(job.id);

      expect(persisted?.status).toBe(RetryJobStatus.DLQ_PENDING);
      expect(persisted?.claimToken).toBeNull();
      expect(persisted?.lockedUntil).toBeNull();
      expect(persisted?.lastErrorCode).toBe("TEST_FAILURE");
      expect(persisted?.failureCategory).toBe(failureCategory);
      expect(persisted?.attempts).toBe(job.attempts);

      const delay = persisted!.nextAttemptAt.getTime() - before;
      expect(delay).toBeGreaterThanOrEqual(29_000);
      expect(delay).toBeLessThanOrEqual(32_000);
    },
  );

  it("rejects DLQ completion from a stale worker", async () => {
    const job = await createJob({
      status: RetryJobStatus.DLQ_PROCESSING,
      claimToken: randomUUID(),
      lockedUntil: new Date(Date.now() - 1_000),
    });

    const reclaimed = (await claimDlqJobs()).find((item) => item.id === job.id);

    expect(reclaimed).toBeDefined();

    const result = await completeDlqJob({
      id: job.id,
      consumerGroup: testGroup,
      claimToken: randomUUID(),
    });

    expect(result).toBe(false);

    const persisted = await NotificationRetryJob.findByPk(job.id);

    expect(persisted?.status).toBe(RetryJobStatus.DLQ_PROCESSING);
    expect(persisted?.claimToken).toBe(reclaimed!.claimToken);
  });
});
