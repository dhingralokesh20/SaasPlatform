import type { EachMessageHandler } from "kafkajs";
import {
  createConsumer,
  connectConsumer,
  disconnectConsumer,
} from "../kafka/kafka.consumer";
import { logger } from "../logger";
import { handleIdentityMessage } from "./identityEvent.handler";

export const IDENTITY_CONSUMER_GROUP = "workspace-identity-service";
export const IDENTITY_TOPIC = "identity.events";

const RETRY_DELAYS = [1000, 2000, 5000, 10000, 30000];

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * KafkaJS commits an offset only after eachMessage resolves. A thrown error
 * (e.g. PostgreSQL unavailable) leaves it uncommitted: KafkaJS retries the
 * message and, once its retries are exhausted, restarts the consumer from
 * the last committed offset. The inbox makes the redelivery idempotent.
 */
export const identityMessageHandler: EachMessageHandler = async ({
  topic,
  partition,
  message,
}) => {
  const meta = { topic, partition, offset: message.offset };

  try {
    await handleIdentityMessage(message.value, meta);
  } catch (error) {
    logger.error("Identity event processing failed; offset not committed", {
      ...meta,
      error: error instanceof Error ? error.message : "Unknown error",
    });

    throw error;
  }
};

export async function startIdentityConsumer() {
  let attempt = 0;

  const consumer = createConsumer(IDENTITY_CONSUMER_GROUP);

  while (true) {
    try {
      await connectConsumer(consumer);

      // Only applies while the group has no committed offset: a new group
      // starts from the earliest retained event, so registrations published
      // before this consumer first started are still projected. Afterwards
      // the group resumes from its committed offset.
      await consumer.subscribe({
        topic: IDENTITY_TOPIC,
        fromBeginning: true,
      });

      logger.info("Subscribed to identity.events", {
        groupId: IDENTITY_CONSUMER_GROUP,
      });

      await consumer.run({
        eachMessage: identityMessageHandler,
      });

      return;
    } catch (error) {
      logger.error("Kafka consumer startup failed. Retrying...", {
        error,
        attempt: attempt + 1,
      });

      await disconnectConsumer(consumer);

      const retryDelay =
        RETRY_DELAYS[Math.min(attempt, RETRY_DELAYS.length - 1)];

      await delay(retryDelay);

      attempt++;
    }
  }
}
