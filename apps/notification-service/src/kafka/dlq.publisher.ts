import type { ProducerRecord } from "kafkajs";
import type { NotificationRetryJob } from "../db/models/notification-retry-job.model";
import {
  createDlqId,
  getRetryTopics,
  type DeadLetterEnvelope,
  type EventDomain,
} from "./retry.types";
import { kafkaProducerManager } from "./kafka.producer";

export interface DlqPublisher {
  publish(
    job: NotificationRetryJob,
    domain: EventDomain,
    consumer: string,
  ): Promise<void>;
}

export const dlqPublisher: DlqPublisher = {
  async publish(job, domain, consumer) {
    const topics = getRetryTopics(domain, consumer);

    if (job.sourceTopic !== topics.source) {
      throw new Error(
        `Source topic mismatch: ${job.sourceTopic}`,
      );
    }

    const dlqId = createDlqId(
      job.originalMessage,
      job.consumerGroup,
    );

    const envelope: DeadLetterEnvelope = {
      dlqId,
      original: job.originalMessage,
      failure: {
        category: "RETRY_EXHAUSTED",
        code: job.lastErrorCode ?? "UNKNOWN_FAILURE",
        failedAt: new Date().toISOString(),
      },
      attempts: job.attempts,
      consumerGroup: job.consumerGroup,
      service: "notification-service",
    };

    const record: ProducerRecord = {
      topic: topics.dlq,
      messages: [
        {
          key: dlqId,
          value: JSON.stringify(envelope),
        },
      ],
    };

    await kafkaProducerManager.publish(record);
  },
};