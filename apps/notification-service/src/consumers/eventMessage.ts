import { EventSchema, type ValidatedEvent } from "@worksphere/shared-contracts";
import type { EachMessageHandler } from "kafkajs";
import { logger } from "../logger";

export class PermanentEventError extends Error {
  constructor(reason: "null_value" | "malformed_json" | "invalid_event" | "unsupported_route") {
    super(reason);
    this.name = "PermanentEventError";
  }
}

function parseEvent(value: Buffer | null): ValidatedEvent {
  if (value === null) throw new PermanentEventError("null_value");

  let input: unknown;
  try {
    input = JSON.parse(value.toString("utf8"));
  } catch {
    // JSON parser errors can include sensitive fragments of the message.
    throw new PermanentEventError("malformed_json");
  }

  const result = EventSchema.safeParse(input);
  if (!result.success) throw new PermanentEventError("invalid_event");
  return result.data;
}

export function eventMessageHandler(
  route: (event: ValidatedEvent) => Promise<void>,
): EachMessageHandler {
  return async ({ topic, partition, message }) => {
    try {
      const event = parseEvent(message.value);
      logger.info("Kafka event received", {
        eventType: event.eventType,
        eventId: event.eventId,
      });
      await route(event);
    } catch (error) {
      const permanent = error instanceof PermanentEventError;
      logger.error("Kafka event processing failed", {
        topic,
        partition,
        offset: message.offset,
        classification: permanent ? "permanent" : "transient",
        reason: permanent ? error.message : "processing_error",
      });
      // Until there is a durable DLQ, neither failure may resolve the offset.
      throw error;
    }
  };
}
