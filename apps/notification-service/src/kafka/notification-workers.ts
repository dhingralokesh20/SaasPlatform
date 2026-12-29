
import { NOTIFICATION_WORKERS } from "./worker.config";
import { startPollingWorker } from "./worker.runner";
import { runRetryWorker } from "./retry.worker";
import { runDlqWorker } from "./dlq.worker";
import { logger } from "../logger";

const POLL_INTERVAL_MS = 2_000;
const ERROR_DELAY_MS = 5_000;

const BATCH_SIZE = 5;
const LEASE_MS = 60_000;

export function startNotificationWorkers() {
  const stopWorkers: Array<() => Promise<void>> = [];

  for (const config of Object.values(
    NOTIFICATION_WORKERS,
  )) {
    const stopRetryWorker = startPollingWorker({
      name: `${config.domain}-retry-worker`,
      pollIntervalMs: POLL_INTERVAL_MS,
      errorDelayMs: ERROR_DELAY_MS,

      run: async () => {
        const result = await runRetryWorker({
          consumerGroup: config.consumerGroup,
          route: config.route,
          limit: BATCH_SIZE,
          leaseMs: LEASE_MS,
        });

        if (result.claimed > 0) {
          logger.info("Retry worker batch completed", {
            domain: config.domain,
            ...result,
          });
        }
      },
    });

    const stopDlqWorker = startPollingWorker({
      name: `${config.domain}-dlq-worker`,
      pollIntervalMs: POLL_INTERVAL_MS,
      errorDelayMs: ERROR_DELAY_MS,

      run: async () => {
        const result = await runDlqWorker({
          consumerGroup: config.consumerGroup,
          domain: config.domain,
          consumer: config.consumer,
          limit: BATCH_SIZE,
          leaseMs: LEASE_MS,
        });

        if (result.claimed > 0) {
          logger.info("DLQ worker batch completed", {
            domain: config.domain,
            ...result,
          });
        }
      },
    });

    stopWorkers.push(
      stopRetryWorker,
      stopDlqWorker,
    );
  }

  return async () => {
    await Promise.all(
      stopWorkers.map((stop) => stop()),
    );
  };
}
