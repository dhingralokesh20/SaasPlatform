
import type { EachMessageHandler } from "kafkajs";

import {
  PermanentEventError,
  processEvent,
  type EventRouter,
} from "../consumers/eventMessage";

import { logger } from "../logger";
import { RetryPublisher } from "./retry.publisher";
import { serializeOriginalMessage } from "./retry.serializer";

export function createRetryAwareHandler(
  publisher: RetryPublisher,
  route: EventRouter
): EachMessageHandler {
  return async ({ topic, partition, message }) => {
    try {
      await processEvent(message.value, route);
      return;
    } catch (error) {
      const permanent = error instanceof PermanentEventError;

      const original = serializeOriginalMessage(
        topic,
        partition,
        message
      );

      const failure = {
        code: permanent
          ? error.message
          : "processing_error",
        failedAt: new Date().toISOString(),
      };

      logger.error("Kafka event processing failed", {
        topic,
        partition,
        offset: message.offset,
        classification: permanent ? "permanent" : "transient",
        reason: failure.code,
      });

      if (permanent) {
        await publisher.publishDlq(
          original,
          1,
          "PERMANENT",
          failure
        );
      } else {
        await publisher.publishRetry(
          original,
          1,
          failure
        );
      }
    }
  };
}
