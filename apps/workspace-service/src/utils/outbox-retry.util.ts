/**
 * Bounded exponential backoff and stale-claim threshold for the outbox.
 *
 * This file is duplicated verbatim in identity-service and workspace-service;
 * keep both copies identical.
 *
 * Attempt semantics: an event's retryCount is the number of unsuccessful or
 * unresolved processing attempts: Kafka publish failures, plus PROCESSING
 * claims abandoned long enough to be recovered as stale (their outcome is
 * unknown; Kafka may have accepted the message). Successful completions never
 * increment it. After the n-th such attempt (retryCount = n) the next attempt
 * is scheduled getRetryDelayMs(n) later. With maxRetries = 5 an event gets the
 * initial attempt plus at most 5 retries; the 6th unsuccessful attempt is
 * terminal (FAILED with no nextRetryAt).
 */
export interface OutboxRetryPolicy {
  baseDelayMs: number;
  multiplier: number;
  maxDelayMs: number;
  maxRetries: number;
}

export const OUTBOX_RETRY_POLICY: Readonly<OutboxRetryPolicy> = Object.freeze({
  baseDelayMs: 5_000,
  multiplier: 2,
  maxDelayMs: 15 * 60 * 1_000,
  maxRetries: 5,
});

/**
 * How long a claim may go without being renewed before it is treated as
 * abandoned and recovered. Workers renew the claim immediately before each
 * publish, so this only has to outlast one event's publish + completion.
 * The worst case for one publish with the current Kafka client settings is
 * roughly 10-16 minutes (producer.connect: 10 retries with backoff up to 30s;
 * send: 5 retries, each bounded by the 30s default requestTimeout). 30 minutes
 * leaves about a 2x margin. Exceeding it is not unsafe (claims are fenced), it
 * only risks a duplicate publish.
 */
export const OUTBOX_STALE_PROCESSING_MS = 30 * 60 * 1_000;

/**
 * Delay before the next attempt after `failedAttempts` unsuccessful attempts:
 * min(baseDelay * multiplier^(failedAttempts - 1), maxDelay), or null once
 * the retry budget is spent (terminal failure).
 */
export const getRetryDelayMs = (
  failedAttempts: number,
  policy: Readonly<OutboxRetryPolicy> = OUTBOX_RETRY_POLICY,
): number | null => {
  if (!Number.isInteger(failedAttempts) || failedAttempts < 1) {
    throw new RangeError("failedAttempts must be a positive integer");
  }

  if (failedAttempts > policy.maxRetries) {
    return null;
  }

  return Math.min(
    policy.baseDelayMs * policy.multiplier ** (failedAttempts - 1),
    policy.maxDelayMs,
  );
};
