import {
  claimDueDlqJobs,
  completeDlqJob,
  releaseDlqJob,
} from "./retry.repository";
import {
  dlqPublisher,
  type DlqPublisher,
} from "./dlq.publisher";
import type { EventDomain } from "./retry.types";

export interface RunDlqWorkerOptions {
  consumerGroup: string;
  domain: EventDomain;
  consumer: string;
  limit: number;
  leaseMs: number;
}

export interface DlqWorkerResult {
  claimed: number;
  published: number;
  released: number;
  lostOwnership: number;
  releaseFailed: number;
}

export async function runDlqWorker(
  options: RunDlqWorkerOptions,
  publisher: DlqPublisher = dlqPublisher,
): Promise<DlqWorkerResult> {
  const jobs = await claimDueDlqJobs({
    consumerGroup: options.consumerGroup,
    limit: options.limit,
    leaseMs: options.leaseMs,
  });

  const result: DlqWorkerResult = {
    claimed: jobs.length,
    published: 0,
    released: 0,
    lostOwnership: 0,
    releaseFailed: 0,
  };

  for (const job of jobs) {
    const claimToken = job.claimToken;

    if (!claimToken) {
      throw new Error(`Claimed DLQ job ${job.id} has no token`);
    }

    // Keep publication and completion in separate error paths.
    try {
      await publisher.publish(
        job,
        options.domain,
        options.consumer,
      );
    } catch {
      try {
        const released = await releaseDlqJob({
          id: job.id,
          consumerGroup: options.consumerGroup,
          claimToken,
          failureCode: "DLQ_PUBLISH_FAILED",
        });

        if (released) {
          result.released++;
        } else {
          result.lostOwnership++;
        }
      } catch {
        // The lease will eventually expire.
        // Log and alert on this in the application runner.
        result.releaseFailed++;
      }

      continue;
    }

    // Kafka has acknowledged publication.
    // Do not release the job if this database operation fails.
    const completed = await completeDlqJob({
      id: job.id,
      consumerGroup: options.consumerGroup,
      claimToken,
    });

    if (completed) {
      result.published++;
    } else {
      result.lostOwnership++;
    }
  }

  return result;
}