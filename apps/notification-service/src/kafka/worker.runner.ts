
import { logger } from "../logger";

export interface PollingWorkerOptions {
  name: string;
  pollIntervalMs: number;
  errorDelayMs: number;
  run: () => Promise<void>;
}

export function startPollingWorker(
  options: PollingWorkerOptions,
): () => Promise<void> {
  let stopped = false;

  let timer: ReturnType<typeof setTimeout> | undefined;

  let activeRun: Promise<void> | undefined;

  function schedule(delayMs: number) {
    if (stopped) return;

    timer = setTimeout(execute, delayMs);
  }

  function execute() {
    if (stopped) return;

    activeRun = runOnce();
  }

  async function runOnce() {
    let nextDelay = options.pollIntervalMs;

    try {
      await options.run();
    } catch (error) {
      nextDelay = options.errorDelayMs;

      logger.error("Polling worker execution failed", {
        worker: options.name,
        error,
      });
    } finally {
      schedule(nextDelay);
    }
  }

  logger.info("Polling worker started", {
    worker: options.name,
    pollIntervalMs: options.pollIntervalMs,
  });

  execute();

  return async () => {
    stopped = true;

    if (timer !== undefined) {
      clearTimeout(timer);
    }

    await activeRun;

    logger.info("Polling worker stopped", {
      worker: options.name,
    });
  };
}
