
import type { EachMessageHandler } from "kafkajs";

import {
  PermanentEventError,
  processEvent,
  type EventRouter,
} from "../consumers/eventMessage";

import { logger } from "../logger";
import { createRetryJob } from "./retry.repository";
import { serializeOriginalMessage } from "./retry.serializer";

export function createRetryAwareHandler(
  consumerGroup: string,
  route: EventRouter,
): EachMessageHandler {
  return async ({ topic, partition, message }) => {
    try {
      await processEvent(message.value, route);
    } catch (error) {
      const permanent =
        error instanceof PermanentEventError;

      const failureCode = permanent
        ? error.message
        : "processing_error";

      const original = serializeOriginalMessage(
        topic,
        partition,
        message,
      );

      logger.error("Kafka event processing failed", {
        topic,
        partition,
        offset: message.offset,
        consumerGroup,
        classification: permanent
          ? "permanent"
          : "transient",
        reason: failureCode,
      });

      const job = await createRetryJob({
        consumerGroup,
        original,
        failureCode,
        permanent,
      });

      logger.info("Failure persisted successfully", {
        jobId: job.id,
        consumerGroup,
        status: job.status,
      });
    }
  };
}
