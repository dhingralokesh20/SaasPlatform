
import {
  EventSchema,
  type ValidatedEvent,
} from "@worksphere/shared-contracts";

import type { EachMessageHandler } from "kafkajs";
import { logger } from "../logger";

export class PermanentEventError extends Error {
  constructor(
    reason:
      | "null_value"
      | "malformed_json"
      | "invalid_event"
      | "unsupported_route"
  ) {
    super(reason);
    this.name = "PermanentEventError";
  }
}

export type EventRouter = (
  event: ValidatedEvent
) => Promise<void>;

function parseEvent(value: Buffer | null): ValidatedEvent {
  if (value === null) {
    throw new PermanentEventError("null_value");
  }

  let input: unknown;

  try {
    input = JSON.parse(value.toString("utf8"));
  } catch {
    throw new PermanentEventError("malformed_json");
  }

  const result = EventSchema.safeParse(input);

  if (!result.success) {
    throw new PermanentEventError("invalid_event");
  }

  return result.data;
}

/**
 * Shared processing boundary.
 *
 * Used by both source consumers and retry consumers.
 * Does not manage Kafka offsets or publish retries.
 */
export async function processEvent(
  value: Buffer | null,
  route: EventRouter
): Promise<void> {
  const event = parseEvent(value);

  logger.info("Kafka event received", {
    eventType: event.eventType,
    eventId: event.eventId,
  });

  await route(event);
}

/**
 * Existing KafkaJS adapter.
 *
 * Kept for compatibility with current source consumers.
 */
export function eventMessageHandler(
  route: EventRouter
): EachMessageHandler {
  return async ({ topic, partition, message }) => {
    try {
      await processEvent(message.value, route);
    } catch (error) {
      const permanent = error instanceof PermanentEventError;

      logger.error("Kafka event processing failed", {
        topic,
        partition,
        offset: message.offset,
        classification: permanent ? "permanent" : "transient",
        reason: permanent ? error.message : "processing_error",
      });

      throw error;
    }
  };
}
