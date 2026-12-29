import { InferAttributes } from "sequelize";
import { sequelize } from "../db/sequelize";
import { OutboxEvent } from "../db/models/outboxEvent.model";
import { logger } from "../logger";
import { EventPublisher } from "../publishers/event-publisher.interface";
import { kafkaPublisher } from "../publishers/kafka.publisher";
import {
  outboxRepository,
  RecordedFailure,
  STALE_RECOVERY_ERROR,
} from "../repositories/outboxEvent.repository";
import { RepositoryOptions } from "../types/repository.types";

type ClaimedEvent = {
  event: InferAttributes<OutboxEvent>;
  // processingStartedAt as set by the claim; fences this worker's updates.
  claimToken: Date;
};

interface CreateOutboxEventParams {
  eventType: string;
  aggregateType: string;
  aggregateId?: string | null;
  payload: Record<string, any>;
}

class OutboxEventService {
  constructor(private readonly publisher: EventPublisher) {}

  async createEvent(
    params: CreateOutboxEventParams,
    options?: RepositoryOptions,
  ) {
    return outboxRepository.createEvent(
      {
        eventType: params.eventType,
        aggregateType: params.aggregateType,
        aggregateId: params.aggregateId ?? null,
        payload: params.payload,
      },
      options,
    );
  }

  async processPendingEvents() {
    const claims = await sequelize.transaction(async (transaction) => {
      // New events plus FAILED events whose retry is due.
      const claimableEvents = await outboxRepository.findClaimableEvents(100, {
        transaction,
      });
      const claimed: ClaimedEvent[] = [];

      for (const event of claimableEvents) {
        const claimToken = await outboxRepository.markProcessing(event.id, {
          transaction,
        });

        if (claimToken) {
          claimed.push({ event: event.toJSON(), claimToken });
        }
      }

      return claimed;
    });

    // Each event is handled on its own so one failure can't strand the rest
    // of the claimed batch in PROCESSING.
    for (const claim of claims) {
      await this.publishEvent(claim);
    }
  }

  /**
   * Moves PROCESSING claims abandoned past the stale threshold (worker crash,
   * or a publish whose completion was never recorded) back into the retry
   * lifecycle. Their outcome is unknown: Kafka may already have accepted the
   * message, so the retry can publish a duplicate (consumers dedupe on
   * eventId). Never publishes directly.
   */
  async recoverStaleEvents() {
    const outcomes = await sequelize.transaction(async (transaction) => {
      const staleEvents = await outboxRepository.findStaleProcessingEvents(
        100,
        { transaction },
      );
      const recovered: Array<{ eventId: string; outcome: RecordedFailure | null }> =
        [];

      for (const event of staleEvents) {
        try {
          // A savepoint per event: a failed statement would otherwise abort
          // the whole transaction and the rest of the batch with it.
          const outcome = await sequelize.transaction(
            { transaction },
            (savepoint) =>
              outboxRepository.markStaleProcessingFailed(event.id, {
                transaction: savepoint,
              }),
          );
          recovered.push({ eventId: event.eventId, outcome });
        } catch (error) {
          logger.error("Failed to recover stale outbox event", {
            eventId: event.eventId,
            error: errorMessage(error),
          });
        }
      }

      return recovered;
    });

    // Logged only after commit, when the recovery is actually durable.
    for (const { eventId, outcome } of outcomes) {
      if (!outcome) {
        logger.warn("Stale outbox event no longer eligible for recovery", {
          eventId,
        });
      } else if (outcome.nextRetryAt === null) {
        logger.error("Outbox event permanently failed: retry limit reached", {
          eventId,
          retryCount: outcome.retryCount,
          error: STALE_RECOVERY_ERROR,
        });
      } else {
        logger.warn("Recovered stale outbox event; retry scheduled", {
          eventId,
          retryCount: outcome.retryCount,
          nextRetryAt: outcome.nextRetryAt,
        });
      }
    }
  }

  private async publishEvent({ event, claimToken }: ClaimedEvent) {
    let heldToken: Date | null;

    try {
      // Renew the claim right before publishing, so the stale threshold only
      // has to cover this event, and skip it if the claim was lost meanwhile.
      heldToken = await outboxRepository.renewClaim(event.id, claimToken);
    } catch (error) {
      // Not published; the claim stays PROCESSING and is recovered once stale.
      logger.error("Could not renew outbox claim before publishing", {
        eventId: event.eventId,
        error: errorMessage(error),
      });
      return;
    }

    if (!heldToken) {
      logger.warn("Skipping outbox event: claim no longer held", {
        eventId: event.eventId,
      });
      return;
    }

    try {
      await this.publisher.publish({
        eventId: event.eventId,
        eventType: event.eventType,
        aggregateType: event.aggregateType,
        aggregateId: event.aggregateId,
        schemaVersion: event.version,
        source: "workspace-service",
        publishedAt: event.createdAt.toISOString(),
        payload: event.payload,
      });
    } catch (error) {
      await this.recordPublishFailure(event, heldToken, error);
      return;
    }

    try {
      const [completed] = await outboxRepository.markCompleted(
        event.id,
        heldToken,
      );

      if (completed === 0) {
        // Published, but the claim was recovered as stale first; the retry
        // that follows may publish this event again.
        logger.warn("Outbox event published after its claim was lost", {
          eventId: event.eventId,
        });
      }
    } catch (error) {
      // Kafka may already have accepted the message, so it must not be marked
      // FAILED here. It stays PROCESSING until stale recovery retries it,
      // which may publish a duplicate.
      logger.error("Outbox event published but not marked completed", {
        eventId: event.eventId,
        error: errorMessage(error),
      });
    }
  }

  private async recordPublishFailure(
    event: InferAttributes<OutboxEvent>,
    claimToken: Date,
    error: unknown,
  ) {
    let recorded: RecordedFailure | null;

    try {
      recorded = await outboxRepository.markFailedAndIncrementRetry(
        event.id,
        claimToken,
        errorMessage(error),
      );
    } catch (bookkeepingError) {
      // Nothing was stored, so no retry is scheduled for this attempt.
      logger.error("Failed to record outbox publish failure", {
        eventId: event.eventId,
        error: errorMessage(bookkeepingError),
      });
      return;
    }

    if (!recorded) {
      logger.error("Outbox publish failure not recorded: claim no longer held", {
        eventId: event.eventId,
      });
      return;
    }

    if (recorded.nextRetryAt === null) {
      logger.error("Outbox event permanently failed: retry limit reached", {
        eventId: event.eventId,
        retryCount: recorded.retryCount,
        error: errorMessage(error),
      });
      return;
    }

    logger.warn("Outbox publish failed; retry scheduled", {
      eventId: event.eventId,
      retryCount: recorded.retryCount,
      nextRetryAt: recorded.nextRetryAt,
    });
  }
}

const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : "Unknown error";

export const outboxEventService =
  new OutboxEventService(kafkaPublisher);