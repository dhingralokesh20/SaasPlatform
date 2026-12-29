
import {
  claimDueRetryJobs,
  completeRetryJob,
  failRetryJob,
} from "./retry.repository";

import {
  PermanentEventError,
  processEvent,
  type EventRouter,
} from "../consumers/eventMessage";

import { deserializeOriginalMessage } from "./retry.serializer";
import { logger } from "../logger";

export interface RunRetryWorkerOptions {
  consumerGroup: string;
  route: EventRouter;
  limit: number;
  leaseMs: number;
}

export interface RetryWorkerResult {
  claimed: number;
  completed: number;
  failed: number;
  lostOwnership: number;
  persistenceFailed: number;
}

export async function runRetryWorker(
  options: RunRetryWorkerOptions,
): Promise<RetryWorkerResult> {
  const jobs = await claimDueRetryJobs({
    consumerGroup: options.consumerGroup,
    limit: options.limit,
    leaseMs: options.leaseMs,
  });

  const result: RetryWorkerResult = {
    claimed: jobs.length,
    completed: 0,
    failed: 0,
    lostOwnership: 0,
    persistenceFailed: 0,
  };

  for (const job of jobs) {
    const claimToken = job.claimToken;

    if (
      !claimToken ||
      !job.lockedUntil ||
      job.lockedUntil.getTime() <= Date.now()
    ) {
      result.lostOwnership++;
      continue;
    }

    try {
      const original = deserializeOriginalMessage(
        job.originalMessage,
      );

      await processEvent(
        original.value,
        options.route,
      );
    } catch (error) {
      const permanent =
        error instanceof PermanentEventError;

      const failureCode = permanent
        ? error.message
        : "processing_error";

      try {
        const updated = await failRetryJob({
          id: job.id,
          consumerGroup: options.consumerGroup,
          claimToken,
          failureCode,
          permanent,
        });

        if (updated) {
          result.failed++;
        } else {
          result.lostOwnership++;
        }
      } catch {
        result.persistenceFailed++;

        logger.error("Failed to persist retry failure", {
          jobId: job.id,
          consumerGroup: options.consumerGroup,
        });
      }

      continue;
    }

    // Processing succeeded. Keep completion errors
    // separate from actual processing failures.
    try {
      const completed = await completeRetryJob({
        id: job.id,
        consumerGroup: options.consumerGroup,
        claimToken,
      });

      if (completed) {
        result.completed++;
      } else {
        result.lostOwnership++;
      }
    } catch {
      result.persistenceFailed++;

      logger.error("Failed to complete retry job", {
        jobId: job.id,
        consumerGroup: options.consumerGroup,
      });
    }
  }

  return result;
}
