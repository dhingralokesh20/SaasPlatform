
import { beforeEach, describe, expect, it, vi } from "vitest";
import { OriginalKafkaMessage } from "../retry.types";
import { NotificationRetryJob } from "../../db/models/notification-retry-job.model";
import { createRetryJob, releaseDlqJob } from "../retry.repository";

vi.mock("../../db/sequelize", () => ({
  sequelize: {
    transaction: vi.fn(),
  },
}));

vi.mock("../../db/models/notification-retry-job.model", () => ({
  NotificationRetryJob: {
    findOrCreate: vi.fn(),
    update: vi.fn(),
  },
  RetryJobStatus: {
    PENDING: "PENDING",
    DLQ_PENDING: "DLQ_PENDING",
    DLQ_PROCESSING: "DLQ_PROCESSING",
  },
}));


const findOrCreate = vi.mocked(NotificationRetryJob.findOrCreate);

it("releases a DLQ job without overwriting the processing failure", async () => {
  const update = vi.mocked(NotificationRetryJob.update);
  update.mockResolvedValueOnce([1]);

  const released = await releaseDlqJob({
    id: "job-1",
    consumerGroup: "notification-identity-service",
    claimToken: "claim-1",
  });

  expect(released).toBe(true);
  expect(update.mock.calls[0][0]).toStrictEqual({
    status: "DLQ_PENDING",
    nextAttemptAt: expect.any(Date),
    lockedUntil: null,
    claimToken: null,
  });
});

const original: OriginalKafkaMessage = {
  topic: "identity.events",
  partition: 0,
  offset: "42",
  keyBase64: null,
  valueBase64: Buffer.from('{"type":"TEST"}').toString("base64"),
  timestamp: "1734000000000",
};

describe("createRetryJob", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("creates a pending retry job with the correct source identity", async () => {
    const job = { id: "job-1", status: "PENDING" };

    findOrCreate.mockResolvedValueOnce([job as never, true]);

    const result = await createRetryJob({
      consumerGroup: "notification-identity",
      original,
      failureCode: "EMAIL_PROVIDER_UNAVAILABLE",
    });

    expect(result).toBe(job);

    expect(findOrCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          consumerGroup: "notification-identity",
          sourceTopic: "identity.events",
          sourcePartition: 0,
          sourceOffset: "42",
        },
        defaults: expect.objectContaining({
          originalMessage: original,
          status: "PENDING",
          attempts: 1,
          lastErrorCode: "EMAIL_PROVIDER_UNAVAILABLE",
          nextAttemptAt: expect.any(Date),
        }),
      })
    );
  });

  it("returns an existing job without resetting its schedule", async () => {
    const existingJob = {
      id: "job-1",
      status: "PROCESSING",
      attempts: 2,
      nextAttemptAt: new Date("2026-12-13T10:00:00Z"),
    };

    findOrCreate.mockResolvedValueOnce([existingJob as never, false]);

    const result = await createRetryJob({
      consumerGroup: "notification-identity",
      original,
      failureCode: "EMAIL_PROVIDER_UNAVAILABLE",
    });

    expect(result).toBe(existingJob);
    expect(result.attempts).toBe(2);
    expect(result.nextAttemptAt).toEqual(
      new Date("2026-12-13T10:00:00Z")
    );
  });

  it("propagates database failures to the caller", async () => {
    findOrCreate.mockRejectedValueOnce(
      new Error("database connection lost")
    );

    await expect(
      createRetryJob({
        consumerGroup: "notification-identity",
        original,
        failureCode: "EMAIL_PROVIDER_UNAVAILABLE",
      })
    ).rejects.toThrow("database connection lost");
  });
});
