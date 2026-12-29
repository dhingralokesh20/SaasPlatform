import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NotificationRetryJob } from "../../db/models/notification-retry-job.model";

vi.mock("../kafka.producer", () => ({
  kafkaProducerManager: {
    publish: vi.fn(),
  },
}));

import { kafkaProducerManager } from "../kafka.producer";
import { dlqPublisher } from "../dlq.publisher";
import { createDlqId } from "../retry.types";

const publishMock = vi.mocked(kafkaProducerManager.publish);

const original = {
  topic: "identity.events",
  partition: 2,
  offset: "105",
  keyBase64: Buffer.from("user-123").toString("base64"),
  valueBase64: Buffer.from('{"type":"USER_REGISTERED"}').toString("base64"),
  timestamp: "1760000000000",
  headers: {
    "correlation-id": [Buffer.from("abc").toString("base64")],
  },
};

const job = {
  id: "retry-job-123",
  consumerGroup: "notification-consumer",
  sourceTopic: "identity.events",
  originalMessage: original,
  lastErrorCode: "SMTP_TEMPORARY_FAILURE",
  attempts: 4,
} as unknown as NotificationRetryJob;

describe("DLQ publisher", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    publishMock.mockResolvedValue(undefined);
  });

  it("publishes the expected topic, key and envelope", async () => {
    await dlqPublisher.publish(job, "identity", "notification");

    expect(publishMock).toHaveBeenCalledOnce();

    const record = publishMock.mock.calls[0]![0];
    const message = record.messages[0]!;

    expect(record.topic).toBe("identity.events.notification.dlq");

    expect(message.key).toBe(createDlqId(original, "notification-consumer"));

    const envelope = JSON.parse(String(message.value));

    expect(envelope).toMatchObject({
      dlqId: createDlqId(original, "notification-consumer"),
      original,
      failure: {
        category: "RETRY_EXHAUSTED",
        code: "SMTP_TEMPORARY_FAILURE",
      },
      attempts: 4,
      consumerGroup: "notification-consumer",
      service: "notification-service",
    });

    expect(Number.isNaN(Date.parse(envelope.failure.failedAt))).toBe(false);
  });

  it("rejects a mismatched source topic", async () => {
    await expect(
      dlqPublisher.publish(job, "workspace", "notification"),
    ).rejects.toThrow("Source topic mismatch");

    expect(publishMock).not.toHaveBeenCalled();
  });

  it("propagates Kafka publishing failures", async () => {
    publishMock.mockRejectedValue(new Error("Broker unavailable"));

    await expect(
      dlqPublisher.publish(job, "identity", "notification"),
    ).rejects.toThrow("Broker unavailable");
  });

  it("uses a deterministic DLQ identifier", async () => {
    await dlqPublisher.publish(job, "identity", "notification");
    await dlqPublisher.publish(job, "identity", "notification");

    const first = publishMock.mock.calls[0]![0].messages[0]!.key;
    const second = publishMock.mock.calls[1]![0].messages[0]!.key;

    expect(first).toBe(second);
  });
});
