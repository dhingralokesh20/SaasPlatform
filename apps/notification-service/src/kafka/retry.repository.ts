import { NotificationRetryJob } from "../db/models/notification-retry-job.model";
import { RetryJobStatus } from "../db/models/notification-retry-job.model";
import type { OriginalKafkaMessage } from "./retry.types";
import { randomUUID } from "node:crypto";
import { Op, Transaction } from "sequelize";
import { sequelize } from "../db/sequelize";

export interface CreateRetryJobInput {
  consumerGroup: string;
  original: OriginalKafkaMessage;
  failureCode: string;
}

export async function createRetryJob(
  input: CreateRetryJobInput,
): Promise<NotificationRetryJob> {
  const [job] = await NotificationRetryJob.findOrCreate({
    where: {
      consumerGroup: input.consumerGroup,
      sourceTopic: input.original.topic,
      sourcePartition: input.original.partition,
      sourceOffset: input.original.offset,
    },

    defaults: {
      consumerGroup: input.consumerGroup,
      sourceTopic: input.original.topic,
      sourcePartition: input.original.partition,
      sourceOffset: input.original.offset,
      originalMessage: input.original,

      status: RetryJobStatus.PENDING,
      attempts: 1,

      nextAttemptAt: new Date(Date.now() + 5_000),

      lockedUntil: null,
      claimToken: null,

      lastErrorCode: input.failureCode,
      completedAt: null,
    },
  });

  return job;
}

export interface ClaimDueRetryJobsOptions {
  consumerGroup: string;
  limit: number;
  leaseMs: number;
}

export async function completeRetryJob({
  id,
  consumerGroup,
  claimToken,
}: {
  id: string;
  consumerGroup: string;
  claimToken: string;
}): Promise<boolean> {
  const [updatedCount] = await NotificationRetryJob.update(
    {
      status: RetryJobStatus.COMPLETED,
      completedAt: new Date(),
      lockedUntil: null,
      claimToken: null,
    },
    {
      where: {
        id,
        consumerGroup,
        status: RetryJobStatus.PROCESSING,
        claimToken,
        lockedUntil: {
          [Op.gt]: new Date(),
        },
      },
    },
  );

  return updatedCount === 1;
}

export async function claimDueRetryJobs({
  consumerGroup,
  limit,
  leaseMs,
}: ClaimDueRetryJobsOptions): Promise<NotificationRetryJob[]> {
  if (!Number.isInteger(limit) || limit < 1) {
    throw new Error("limit must be a positive integer");
  }

  if (!Number.isInteger(leaseMs) || leaseMs < 1) {
    throw new Error("leaseMs must be a positive integer");
  }

  return sequelize.transaction(async (transaction) => {
    const now = new Date();

    const jobs = await NotificationRetryJob.findAll({
      where: {
        consumerGroup,
        [Op.or]: [
          {
            status: RetryJobStatus.PENDING,
            nextAttemptAt: { [Op.lte]: now },
          },
          {
            status: RetryJobStatus.PROCESSING,
            lockedUntil: { [Op.lte]: now },
          },
        ],
      },
      order: [["nextAttemptAt", "ASC"]],
      limit,
      lock: Transaction.LOCK.UPDATE,
      skipLocked: true,
      transaction,
    });

    const lockedUntil = new Date(now.getTime() + leaseMs);

    for (const job of jobs) {
      await job.update(
        {
          status: RetryJobStatus.PROCESSING,
          lockedUntil,
          claimToken: randomUUID(),
        },
        { transaction },
      );
    }

    return jobs;
  });
}

const MAX_ATTEMPTS = 4;

const RETRY_DELAYS_MS: Record<number, number> = {
  2: 15_000,
  3: 45_000,
};
export async function failRetryJob({
  id,
  consumerGroup,
  claimToken,
  failureCode,
}: {
  id: string;
  consumerGroup: string;
  claimToken: string;
  failureCode: string;
}): Promise<boolean> {
  return sequelize.transaction(async (transaction) => {
    const job = await NotificationRetryJob.findOne({
      where: {
        id,
        consumerGroup,
        status: RetryJobStatus.PROCESSING,
        claimToken,
        lockedUntil: { [Op.gt]: new Date() },
      },
      lock: transaction.LOCK.UPDATE,
      transaction,
    });

    if (!job) return false;

    if (job.attempts >= MAX_ATTEMPTS) {
      await job.update(
        {
          status: RetryJobStatus.DLQ_PENDING,
          lockedUntil: null,
          claimToken: null,
          lastErrorCode: failureCode,
        },
        { transaction },
      );

      return true;
    }

    const nextAttempt = job.attempts + 1;

    const delayMs = RETRY_DELAYS_MS[job.attempts];

    if (delayMs === undefined) {
      throw new Error(`Missing retry delay for attempt ${job.attempts}`);
    }
    await job.update(
      {
        status: RetryJobStatus.PENDING,
        attempts: nextAttempt,
        nextAttemptAt: new Date(Date.now() + delayMs),
        lockedUntil: null,
        claimToken: null,
        lastErrorCode: failureCode,
      },
      { transaction },
    );

    return true;
  });
}

export async function claimDueDlqJobs({
  consumerGroup,
  limit,
  leaseMs,
}: ClaimDueRetryJobsOptions): Promise<NotificationRetryJob[]> {
  if (!Number.isInteger(limit) || limit < 1) {
    throw new Error("limit must be a positive integer");
  }

  if (!Number.isInteger(leaseMs) || leaseMs < 1) {
    throw new Error("leaseMs must be a positive integer");
  }

  return sequelize.transaction(async (transaction) => {
    const now = new Date();

    const jobs = await NotificationRetryJob.findAll({
      where: {
        consumerGroup,
        [Op.or]: [
          {
            status: RetryJobStatus.DLQ_PENDING,
            nextAttemptAt: { [Op.lte]: now },
          },
          {
            status: RetryJobStatus.DLQ_PROCESSING,
            lockedUntil: { [Op.lte]: now },
          },
        ],
      },
      order: [["nextAttemptAt", "ASC"]],
      limit,
      lock: Transaction.LOCK.UPDATE,
      skipLocked: true,
      transaction,
    });

    const lockedUntil = new Date(now.getTime() + leaseMs);

    for (const job of jobs) {
      await job.update(
        {
          status: RetryJobStatus.DLQ_PROCESSING,
          lockedUntil,
          claimToken: randomUUID(),
        },
        { transaction },
      );
    }

    return jobs;
  });
}

export async function completeDlqJob({
  id,
  consumerGroup,
  claimToken,
}: {
  id: string;
  consumerGroup: string;
  claimToken: string;
}): Promise<boolean> {
  const [updatedCount] = await NotificationRetryJob.update(
    {
      status: RetryJobStatus.DEAD_LETTERED,
      completedAt: new Date(),
      lockedUntil: null,
      claimToken: null,
    },
    {
      where: {
        id,
        consumerGroup,
        status: RetryJobStatus.DLQ_PROCESSING,
        claimToken,
        lockedUntil: { [Op.gt]: new Date() },
      },
    },
  );

  return updatedCount === 1;
}

const DLQ_RETRY_DELAY_MS = 30_000;

export async function releaseDlqJob({
  id,
  consumerGroup,
  claimToken,
  failureCode,
}: {
  id: string;
  consumerGroup: string;
  claimToken: string;
  failureCode: string;
}): Promise<boolean> {
  const [updatedCount] = await NotificationRetryJob.update(
    {
      status: RetryJobStatus.DLQ_PENDING,
      nextAttemptAt: new Date(Date.now() + DLQ_RETRY_DELAY_MS),
      lockedUntil: null,
      claimToken: null,
      lastErrorCode: failureCode,
    },
    {
      where: {
        id,
        consumerGroup,
        status: RetryJobStatus.DLQ_PROCESSING,
        claimToken,
        lockedUntil: { [Op.gt]: new Date() },
      },
    },
  );

  return updatedCount === 1;
}
