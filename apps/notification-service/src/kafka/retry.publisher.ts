
import type { ProducerRecord } from "kafkajs";

import { kafkaProducerManager } from "./kafka.producer";
import {
  createDlqId,
  createRetryId,
  DEFAULT_RETRY_POLICY,
  getRetryTopics,
} from "./retry.types";

import type {
  EventDomain,
  FailureCategory,
  OriginalKafkaMessage,
  RetryAttempt,
} from "./retry.types";

export interface RetryContext {
  domain: EventDomain;
  consumer: string;
  consumerGroup: string;
  service: string;
}

export interface PublishFailure {
  code: string;
  failedAt: string;
}

export class RetryPublisher {
  constructor(private readonly context: RetryContext) {}

  async publishRetry(
    original: OriginalKafkaMessage,
    completedAttempts: 1 | 2 | 3,
    failure: PublishFailure
  ): Promise<void> {
    const nextAttempt = (completedAttempts + 1) as RetryAttempt;

    const topics = getRetryTopics(
      this.context.domain,
      this.context.consumer
    );

    const delayMs =
      DEFAULT_RETRY_POLICY.retryDelaysMs[completedAttempts - 1];

    const topic = topics.retries[completedAttempts - 1];

    const envelope = {
      retryId: createRetryId(original, nextAttempt),
      original,
      attempt: nextAttempt,
      nextAttemptAt: new Date(
        Date.now() + delayMs
      ).toISOString(),
      failure,
    };

    await this.publish(topic, envelope.retryId, envelope);
  }

  async publishDlq(
    original: OriginalKafkaMessage,
    attempts: number,
    category: FailureCategory,
    failure: PublishFailure
  ): Promise<void> {
    const topics = getRetryTopics(
      this.context.domain,
      this.context.consumer
    );

    const dlqId = createDlqId(
      original,
      this.context.consumerGroup
    );

    const envelope = {
      dlqId,
      original,
      attempts,
      failure: {
        category,
        ...failure,
      },
      consumerGroup: this.context.consumerGroup,
      service: this.context.service,
    };

    await this.publish(topics.dlq, dlqId, envelope);
  }

  private async publish(
    topic: string,
    key: string,
    payload: object
  ): Promise<void> {
    const record: ProducerRecord = {
      topic,
      messages: [
        {
          key,
          value: JSON.stringify(payload),
        },
      ],
    };

    await kafkaProducerManager.publish(record);
  }
}
