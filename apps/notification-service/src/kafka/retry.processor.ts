
import { PermanentEventError, processEvent, type EventRouter } from "../consumers/eventMessage";
import { RetryPublisher } from "./retry.publisher";
import { deserializeOriginalMessage } from "./retry.serializer";
import type { ValidatedRetryEnvelope } from "./retry.schema";

export type RetryProcessingResult =
  | { status: "NOT_DUE"; nextAttemptAt: string }
  | { status: "HANDLED" }
  | { status: "FORWARDED" };

export async function processRetryEnvelope(
  envelope: ValidatedRetryEnvelope,
  route: EventRouter,
  publisher: RetryPublisher
): Promise<RetryProcessingResult> {
  const dueAt = Date.parse(envelope.nextAttemptAt);

  if (dueAt > Date.now()) {
    return {
      status: "NOT_DUE",
      nextAttemptAt: envelope.nextAttemptAt,
    };
  }

  const original = deserializeOriginalMessage(envelope.original);

  try {
    await processEvent(original.value, route);

    return { status: "HANDLED" };
  } catch (error) {
    const permanent = error instanceof PermanentEventError;

    const failure = {
      code: permanent ? error.message : "processing_error",
      failedAt: new Date().toISOString(),
    };

    if (permanent) {
      await publisher.publishDlq(
        envelope.original,
        envelope.attempt,
        "PERMANENT",
        failure
      );
    } else if (envelope.attempt === 4) {
      await publisher.publishDlq(
        envelope.original,
        envelope.attempt,
        "RETRY_EXHAUSTED",
        failure
      );
    } else {
      await publisher.publishRetry(
        envelope.original,
        envelope.attempt,
        failure
      );
    }

    return { status: "FORWARDED" };
  }
}
