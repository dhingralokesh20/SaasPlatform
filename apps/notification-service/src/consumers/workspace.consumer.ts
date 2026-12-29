import {
  createConsumer,
  connectConsumer,
  disconnectConsumer,
} from "../kafka/kafka.consumer";

import { logger } from "../logger";
import { handleWorkspaceEvent } from "../router/workspaceEvent.router";
import { createRetryAwareHandler } from "../kafka/retry.handler";
import { NOTIFICATION_WORKERS } from "../kafka/worker.config";

const RETRY_DELAYS = [1000, 2000, 5000, 10000, 30000];

const CONSUMER_GROUP = NOTIFICATION_WORKERS.workspace.consumerGroup;

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function startworkspaceConsumer() {
  let attempt = 0;

  const consumer = createConsumer(CONSUMER_GROUP);
  while (true) {
    try {
      await connectConsumer(consumer);

      await consumer.subscribe({
        topic: "workspace.events",
        fromBeginning: false,
      });

      logger.info("Subscribed to workspace.events");

      await consumer.run({
        eachMessage: createRetryAwareHandler(
          CONSUMER_GROUP,
          handleWorkspaceEvent,
        ),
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

      logger.info("Retrying Kafka consumer startup", {
        retryInMs: retryDelay,
      });

      await delay(retryDelay);

      attempt++;
    }
  }
}
