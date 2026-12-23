
import { beforeEach, describe, expect, it, vi } from "vitest";

import { processRetryEnvelope } from "../retry.processor";
import { PermanentEventError } from "../../consumers/eventMessage";

import type { ValidatedRetryEnvelope } from "../retry.schema";
import type { RetryPublisher } from "../retry.publisher";

vi.mock("../../consumers/eventMessage", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("../../consumers/eventMessage")
    >();

  return {
    ...actual,
    processEvent: vi.fn(),
  };
});

import { processEvent } from "../../consumers/eventMessage";

const mockedProcessEvent = vi.mocked(processEvent);

const original = {
  topic: "identity.events" as const,
  partition: 0,
  offset: "42",
  keyBase64: null,
  valueBase64: Buffer.from("{}").toString("base64"),
  timestamp: "1700000000000",
  headers: {},
};

function makeEnvelope(
  attempt: 2 | 3 | 4,
  nextAttemptAt = new Date(Date.now() - 1000).toISOString()
): ValidatedRetryEnvelope {
  return {
    retryId: `identity.events:0:42:${attempt}`,
    original,
    attempt,
    nextAttemptAt,
    failure: {
      code: "processing_error",
      failedAt: new Date().toISOString(),
    },
  };
}

describe("processRetryEnvelope", () => {
  const route = vi.fn();

  const publishRetry = vi.fn();
  const publishDlq = vi.fn();

  const publisher = {
    publishRetry,
    publishDlq,
  } as unknown as RetryPublisher;

  beforeEach(() => {
    vi.clearAllMocks();
    mockedProcessEvent.mockResolvedValue(undefined);
    publishRetry.mockResolvedValue(undefined);
    publishDlq.mockResolvedValue(undefined);
  });

  it("does not process an event before its due time", async () => {
    const future = new Date(Date.now() + 60_000).toISOString();

    const result = await processRetryEnvelope(
      makeEnvelope(2, future),
      route,
      publisher
    );

    expect(result).toEqual({
      status: "NOT_DUE",
      nextAttemptAt: future,
    });

    expect(mockedProcessEvent).not.toHaveBeenCalled();
    expect(publishRetry).not.toHaveBeenCalled();
  });

  it("processes a due event successfully", async () => {
    const result = await processRetryEnvelope(
      makeEnvelope(2),
      route,
      publisher
    );

    expect(result).toEqual({ status: "HANDLED" });
    expect(mockedProcessEvent).toHaveBeenCalledOnce();
    expect(publishRetry).not.toHaveBeenCalled();
    expect(publishDlq).not.toHaveBeenCalled();
  });

  it.each([
    [2, 2],
    [3, 3],
  ] as const)(
    "forwards transient failure at attempt %i",
    async (attempt, completedAttempts) => {
      mockedProcessEvent.mockRejectedValue(
        new Error("SMTP unavailable")
      );

      const result = await processRetryEnvelope(
        makeEnvelope(attempt),
        route,
        publisher
      );

      expect(result).toEqual({ status: "FORWARDED" });
      expect(publishRetry).toHaveBeenCalledWith(
        original,
        completedAttempts,
        expect.objectContaining({
          code: "processing_error",
        })
      );
    }
  );

  it("sends exhausted transient failures to DLQ", async () => {
    mockedProcessEvent.mockRejectedValue(
      new Error("SMTP unavailable")
    );

    const result = await processRetryEnvelope(
      makeEnvelope(4),
      route,
      publisher
    );

    expect(result).toEqual({ status: "FORWARDED" });
    expect(publishDlq).toHaveBeenCalledWith(
      original,
      4,
      "RETRY_EXHAUSTED",
      expect.objectContaining({
        code: "processing_error",
      })
    );
  });

  it("sends permanent failures directly to DLQ", async () => {
    mockedProcessEvent.mockRejectedValue(
      new PermanentEventError("invalid_event")
    );

    const result = await processRetryEnvelope(
      makeEnvelope(2),
      route,
      publisher
    );

    expect(result).toEqual({ status: "FORWARDED" });
    expect(publishDlq).toHaveBeenCalledWith(
      original,
      2,
      "PERMANENT",
      expect.objectContaining({
        code: "invalid_event",
      })
    );
  });

  it("propagates retry publishing failures", async () => {
    mockedProcessEvent.mockRejectedValue(
      new Error("SMTP unavailable")
    );

    publishRetry.mockRejectedValue(
      new Error("Kafka unavailable")
    );

    await expect(
      processRetryEnvelope(
        makeEnvelope(2),
        route,
        publisher
      )
    ).rejects.toThrow("Kafka unavailable");
  });
});
