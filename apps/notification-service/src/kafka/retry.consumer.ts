
import type { Consumer, EachBatchPayload } from "kafkajs";

import { logger } from "../logger";
import { handleIdentityEvent } from "../router/identityEvent.router";
import { handleWorkspaceEvent } from "../router/workspaceEvent.router";

import {
  createConsumer,
  connectConsumer,
  disconnectConsumer,
} from "./kafka.consumer";

import { RetryPublisher } from "./retry.publisher";
import { processRetryEnvelope } from "./retry.processor";
import { RetryEnvelopeSchema } from "./retry.schema";

import {
  createRetryId,
  getRetryTopics,
  type EventDomain,
  type RetryAttempt,
} from "./retry.types";

const CONSUMER = "notification";
const GROUP_ID = "notification-service-retry";

const RETRY_TOPICS = {
  identity: getRetryTopics("identity", CONSUMER),
  workspace: getRetryTopics("workspace", CONSUMER),
};

type RetryTopicInfo = {
  domain: EventDomain;
  attempt: RetryAttempt;
};

function getRetryTopicInfo(
  topic: string
): RetryTopicInfo | null {
  for (const domain of ["identity", "workspace"] as const) {
    const index = RETRY_TOPICS[domain].retries.indexOf(topic);

    if (index !== -1) {
      return {
        domain,
        attempt: (index + 2) as RetryAttempt,
      };
    }
  }

  return null;
}

export async function startRetryConsumer(): Promise<void> {
  const consumer = createConsumer(GROUP_ID);
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  let stopping = false;

  function clearTimers(): void {
    for (const timer of timers.values()) {
      clearTimeout(timer);
    }
    timers.clear();
  }

  async function processBatch({
    batch,
    resolveOffset,
    heartbeat,
    isRunning,
    isStale,
    pause,
  }: EachBatchPayload): Promise<void> {
    const info = getRetryTopicInfo(batch.topic);

    if (!info) {
      throw new Error(`Unexpected retry topic: ${batch.topic}`);
    }

    const publisher = new RetryPublisher({
      domain: info.domain,
      consumer: CONSUMER,
      consumerGroup: GROUP_ID,
      service: "notification-service",
    });

    const route =
      info.domain === "identity"
        ? handleIdentityEvent
        : handleWorkspaceEvent;

    for (const message of batch.messages) {
      if (!isRunning() || isStale() || stopping) {
        break;
      }

      if (message.value === null) {
        throw new Error("Null retry envelope");
      }

      let input: unknown;

      try {
        input = JSON.parse(message.value.toString("utf8"));
      } catch {
        throw new Error("Malformed retry envelope");
      }

      const parsed = RetryEnvelopeSchema.safeParse(input);

      if (!parsed.success) {
        throw new Error("Invalid retry envelope");
      }

      const envelope = parsed.data;

      if (
        envelope.original.topic !== RETRY_TOPICS[info.domain].source ||
        envelope.attempt !== info.attempt ||
        envelope.retryId !==
          createRetryId(envelope.original, envelope.attempt)
      ) {
        throw new Error("Retry envelope does not match topic");
      }

      const result = await processRetryEnvelope(
        envelope,
        route,
        publisher
      );

      if (result.status === "NOT_DUE") {
        const partitionKey = `${batch.topic}:${batch.partition}`;

        // Stop fetching this topic-partition.
        const resume = pause();

        // Rewind to the first unprocessed record.
        consumer.seek({
          topic: batch.topic,
          partition: batch.partition,
          offset: message.offset,
        });

        const delayMs = Math.max(
          0,
          Date.parse(result.nextAttemptAt) - Date.now()
        );

        const existing = timers.get(partitionKey);

        if (existing) {
          clearTimeout(existing);
        }

        const timer = setTimeout(() => {
          timers.delete(partitionKey);

          if (!stopping) {
            resume();
          }
        }, delayMs);

        timers.set(partitionKey, timer);

        logger.info("Retry partition paused until due", {
          topic: batch.topic,
          partition: batch.partition,
          offset: message.offset,
          delayMs,
        });

        break;
      }

      // HANDLED or FORWARDED: safe to resolve.
      resolveOffset(message.offset);

      await heartbeat();
    }
  }

  try {
    await connectConsumer(consumer);

    for (const domain of ["identity", "workspace"] as const) {
      for (const topic of RETRY_TOPICS[domain].retries) {
        await consumer.subscribe({
          topic,
          fromBeginning: true,
        });
      }
    }

    await consumer.run({
      eachBatchAutoResolve: false,
      eachBatch: processBatch,
    });

    logger.info("Notification retry consumer started", {
      groupId: GROUP_ID,
    });
  } catch (error) {
    stopping = true;
    clearTimers();
    await disconnectConsumer(consumer);
    throw error;
  }
}
