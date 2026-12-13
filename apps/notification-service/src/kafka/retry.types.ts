
export type EventDomain = "identity" | "workspace";

export type RetryStage = 1 | 2 | 3;
export type RetryAttempt = 2 | 3 | 4;

export type FailureCategory = "PERMANENT" | "RETRY_EXHAUSTED";

export interface RetryTopicConfig {
  source: string;
  retries: readonly [string, string, string];
  dlq: string;
}

export function getRetryTopics(
  domain: EventDomain,
  consumer: string
): RetryTopicConfig {
  if (!/^[a-zA-Z0-9_-]+$/.test(consumer)) {
    throw new Error(`Invalid Kafka consumer identifier: ${consumer}`);
  }

  const prefix = `${domain}.events.${consumer}`;

  return {
    source: `${domain}.events`,
    retries: [
      `${prefix}.retry.5s`,
      `${prefix}.retry.15s`,
      `${prefix}.retry.45s`,
    ],
    dlq: `${prefix}.dlq`,
  };
}

export interface OriginalKafkaMessage {
  // Always refers to the original source event,
  // never the retry topic's coordinates.
  topic: string;
  partition: number;
  offset: string;

  keyBase64: string | null;
  valueBase64: string | null;

  timestamp: string;

  // Each header value is Base64-encoded.
  // Multiple values are preserved in order.
  headers?: Record<string, string[]>;
}

export interface FailureMetadata {
  category: FailureCategory;
  code: string;
  failedAt: string;
}

export interface RetryEnvelope {
  retryId: string;
  original: OriginalKafkaMessage;

  // Next processing attempt.
  attempt: RetryAttempt;
  nextAttemptAt: string;

  failure: {
    code: string;
    failedAt: string;
  };
}

export interface DeadLetterEnvelope {
  dlqId: string;
  original: OriginalKafkaMessage;

  failure: FailureMetadata;

  // Total processing attempts completed.
  attempts: number;

  consumerGroup: string;
  service: string;
}

export interface RetryPolicy {
  maxAttempts: number;
  retryDelaysMs: readonly [number, number, number];
}

export const DEFAULT_RETRY_POLICY: RetryPolicy = {
  maxAttempts: 4,
  retryDelaysMs: [5_000, 15_000, 45_000],
};

export function createRetryId(
  original: OriginalKafkaMessage,
  attempt: RetryAttempt
): string {
  return [
    original.topic,
    original.partition,
    original.offset,
    attempt,
  ].join(":");
}

export function createDlqId(
  original: OriginalKafkaMessage,
  consumerGroup: string
): string {
  return [
    consumerGroup,
    original.topic,
    original.partition,
    original.offset,
  ].join(":");
}
