import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NotificationRetryJob } from "../../db/models/notification-retry-job.model";
import type { DlqPublisher } from "../dlq.publisher";

vi.mock("../retry.repository", () => ({
  claimDueDlqJobs: vi.fn(),
  completeDlqJob: vi.fn(),
  releaseDlqJob: vi.fn(),
}));

import {
  claimDueDlqJobs,
  completeDlqJob,
  releaseDlqJob,
} from "../retry.repository";
import { runDlqWorker } from "../dlq.worker";

const claimMock = vi.mocked(claimDueDlqJobs);
const completeMock = vi.mocked(completeDlqJob);
const releaseMock = vi.mocked(releaseDlqJob);

const options = {
  consumerGroup: "notification-consumer",
  domain: "identity" as const,
  consumer: "notification",
  limit: 10,
  leaseMs: 60_000,
};

function fakeJob(): NotificationRetryJob {
  return {
    id: "retry-job-1",
    consumerGroup: options.consumerGroup,
    claimToken: "claim-token-1",
    lockedUntil: new Date(Date.now() + 60_000),
  } as NotificationRetryJob;
}

function fakePublisher(): DlqPublisher {
  return {
    publish: vi.fn().mockResolvedValue(undefined),
  };
}

describe("DLQ worker", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    claimMock.mockResolvedValue([fakeJob()]);
    completeMock.mockResolvedValue(true);
    releaseMock.mockResolvedValue(true);
  });

  it("marks DEAD_LETTERED only after publish resolves", async () => {
    const sequence: string[] = [];

    const publisher: DlqPublisher = {
      publish: vi.fn(async () => {
        sequence.push("kafka-ack");
      }),
    };

    completeMock.mockImplementation(async () => {
      sequence.push("db-complete");
      return true;
    });

    const result = await runDlqWorker(options, publisher);

    expect(sequence).toEqual(["kafka-ack", "db-complete"]);
    expect(result.published).toBe(1);
    expect(releaseMock).not.toHaveBeenCalled();
  });

  it("releases a job when Kafka publishing fails", async () => {
    const publisher: DlqPublisher = {
      publish: vi.fn().mockRejectedValue(new Error("Kafka unavailable")),
    };

    const result = await runDlqWorker(options, publisher);

    expect(completeMock).not.toHaveBeenCalled();
    expect(releaseMock).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        id: "retry-job-1",
        consumerGroup: options.consumerGroup,
        claimToken: "claim-token-1",
      }),
    );
    expect(result.released).toBe(1);
  });

  it("does not release a job after Kafka ACK if DB completion fails", async () => {
    const publisher = fakePublisher();

    completeMock.mockRejectedValue(new Error("PostgreSQL unavailable"));

    await expect(runDlqWorker(options, publisher)).rejects.toThrow(
      "PostgreSQL unavailable",
    );

    expect(publisher.publish).toHaveBeenCalledOnce();
    expect(releaseMock).not.toHaveBeenCalled();
  });

  it("reports lost ownership when completion is fenced out", async () => {
    completeMock.mockResolvedValue(false);

    const result = await runDlqWorker(options, fakePublisher());

    expect(result.lostOwnership).toBe(1);
    expect(result.published).toBe(0);
    expect(releaseMock).not.toHaveBeenCalled();
  });

  it("does nothing when no DLQ jobs are due", async () => {
    claimMock.mockResolvedValue([]);

    const publisher = fakePublisher();
    const result = await runDlqWorker(options, publisher);

    expect(result.claimed).toBe(0);
    expect(publisher.publish).not.toHaveBeenCalled();
  });

  it.each([
    ["expired lease", { lockedUntil: new Date(0) }],
    ["missing lease", { lockedUntil: null }],
    ["missing claim token", { claimToken: null }],
  ] as const)("skips jobs with %s", async (_, overrides) => {
    claimMock.mockResolvedValue([Object.assign(fakeJob(), overrides)]);
    const publisher = fakePublisher();
    const result = await runDlqWorker(options, publisher);

    expect(result.claimed).toBe(1);
    expect(result.lostOwnership).toBe(1);
    expect(result.published).toBe(0);
    expect(publisher.publish).not.toHaveBeenCalled();
    expect(completeMock).not.toHaveBeenCalled();
    expect(releaseMock).not.toHaveBeenCalled();
  });
});
