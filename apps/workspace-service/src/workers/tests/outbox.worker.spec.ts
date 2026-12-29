import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

vi.mock("../../services/outboxEvent.service", () => ({
  outboxEventService: {
    recoverStaleEvents: vi.fn(async () => undefined),
    processPendingEvents: vi.fn(async () => undefined),
  },
}));
vi.mock("../../logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import { startOutboxWorker } from "../outbox.worker";
import { outboxEventService } from "../../services/outboxEvent.service";
import { logger } from "../../logger";

const recover = vi.mocked(outboxEventService.recoverStaleEvents);
const process = vi.mocked(outboxEventService.processPendingEvents);

describe("outbox worker", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    recover.mockReset();
    recover.mockResolvedValue(undefined);
    process.mockReset();
    process.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  it("recovers stale claims before claiming new work on each tick", async () => {
    startOutboxWorker();

    await vi.advanceTimersByTimeAsync(5_000);

    expect(recover).toHaveBeenCalledTimes(1);
    expect(process).toHaveBeenCalledTimes(1);
    expect(recover.mock.invocationCallOrder[0]).toBeLessThan(
      process.mock.invocationCallOrder[0],
    );
  });

  it("still publishes when recovery fails", async () => {
    recover.mockRejectedValueOnce(new Error("db down"));
    startOutboxWorker();

    await vi.advanceTimersByTimeAsync(5_000);

    expect(process).toHaveBeenCalledTimes(1);
    expect(logger.error).toHaveBeenCalledWith(
      "Outbox stale recovery failed:, Error: db down",
    );
  });

  it("does not start a tick while the previous one is still running", async () => {
    let finish!: () => void;
    process.mockImplementationOnce(
      () => new Promise<void>((resolve) => (finish = resolve)),
    );
    startOutboxWorker();

    await vi.advanceTimersByTimeAsync(15_000);
    expect(recover).toHaveBeenCalledTimes(1);

    finish();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(recover).toHaveBeenCalledTimes(2);
  });
});
