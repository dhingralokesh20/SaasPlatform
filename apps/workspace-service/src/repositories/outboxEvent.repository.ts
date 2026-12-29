import { col, fn, literal, Op, where, WhereOptions } from "sequelize";
import { OutboxEvent } from "../db/models/outboxEvent.model";
import { RepositoryOptions } from "../types/repository.types";
import {
  getRetryDelayMs,
  OUTBOX_RETRY_POLICY,
  OUTBOX_STALE_PROCESSING_MS,
  OutboxRetryPolicy,
} from "../utils/outbox-retry.util";
import { BaseRepository } from "./base.repository";

/**
 * SQL for the next attempt time, derived from getRetryDelayMs so the policy
 * has one implementation. SET expressions see the pre-update row, so the
 * branch for old "retryCount" = n - 1 is the n-th unsuccessful attempt. Past
 * the retry budget it is NULL (terminal). Delays are integers computed from
 * constants, never from input.
 */
export const buildNextRetryAtSql = (
  policy: Readonly<OutboxRetryPolicy> = OUTBOX_RETRY_POLICY,
) => {
  const branches: string[] = [];

  for (let failedAttempts = 1; failedAttempts <= policy.maxRetries; failedAttempts++) {
    const delayMs = getRetryDelayMs(failedAttempts, policy);

    if (!Number.isSafeInteger(delayMs)) {
      throw new RangeError("Outbox retry delays must be whole milliseconds");
    }

    branches.push(
      `WHEN ${failedAttempts - 1} THEN NOW() + INTERVAL '${delayMs} milliseconds'`,
    );
  }

  return branches.length === 0
    ? "NULL"
    : `CASE "retryCount" ${branches.join(" ")} ELSE NULL END`;
};

const NEXT_RETRY_AT_SQL = buildNextRetryAtSql();

// Claim timestamps double as fencing tokens: workers guard their later updates
// on processingStartedAt = <token>. Truncated to milliseconds so the value
// round-trips exactly through a JS Date (Postgres stores microseconds).
const CLAIM_TIMESTAMP_SQL = "date_trunc('milliseconds', NOW())";

const STALE_CUTOFF_SQL = `NOW() - INTERVAL '${OUTBOX_STALE_PROCESSING_MS} milliseconds'`;

export const STALE_RECOVERY_ERROR =
  "Recovered stale PROCESSING claim: outcome unknown, the event may already have been published";

// New events, plus FAILED events whose retry is due and within budget. A NULL
// nextRetryAt (terminal or pre-retry-era FAILED rows) never satisfies <= NOW().
const claimable = (): WhereOptions => ({
  [Op.or]: [
    { status: "PENDING" },
    {
      status: "FAILED",
      nextRetryAt: { [Op.lte]: fn("NOW") },
      retryCount: { [Op.lte]: OUTBOX_RETRY_POLICY.maxRetries },
    },
  ],
});

// PROCESSING claims not renewed within the stale threshold. Legacy rows
// claimed before processingStartedAt existed fall back to updatedAt, which
// Sequelize sets on every update of the row (including the claim).
const staleProcessing = (): WhereOptions => ({
  status: "PROCESSING",
  [Op.and]: [
    where(fn("COALESCE", col("processingStartedAt"), col("updatedAt")), {
      [Op.lt]: literal(STALE_CUTOFF_SQL),
    }),
  ],
});

export type RecordedFailure = {
  retryCount: number;
  nextRetryAt: Date | null;
};

export class OutboxRepository extends BaseRepository<OutboxEvent> {
  constructor() {
    super(OutboxEvent);
  }

  async findClaimableEvents(limit = 100, options?: RepositoryOptions) {
    return this.model.findAll({
      where: claimable(),
      order: [["createdAt", "ASC"]],
      limit,
      lock: true,
      skipLocked: true,
      transaction: options?.transaction,
    });
  }

  async findStaleProcessingEvents(limit = 100, options?: RepositoryOptions) {
    return this.model.findAll({
      where: staleProcessing(),
      order: [["createdAt", "ASC"]],
      limit,
      lock: true,
      skipLocked: true,
      transaction: options?.transaction,
    });
  }

  async createEvent(
    data: {
      eventType: string;
      aggregateType: string;
      aggregateId?: string | null;
      payload: Record<string, any>;
    },
    options?: RepositoryOptions,
  ) {
    return this.create(
      {
        eventType: data.eventType,
        aggregateType: data.aggregateType,
        aggregateId: data.aggregateId ?? null,
        payload: data.payload,
        status: "PENDING",
        retryCount: 0,
      },
      options,
    );
  }

  /**
   * Guarded by the same predicate as the claim query, so a terminal or
   * not-yet-due FAILED event can never be moved to PROCESSING. Returns the
   * claim token (processingStartedAt, database clock), or null if the event
   * was not claimable.
   */
  async markProcessing(
    id: string,
    options?: RepositoryOptions,
  ): Promise<Date | null> {
    return this.setClaimTimestamp({ id, ...claimable() }, options);
  }

  /**
   * Refreshes a held claim just before publishing, so the stale threshold only
   * has to cover one event. Returns the new token, or null if the claim was
   * lost (e.g. recovered as stale and possibly re-claimed by another worker).
   */
  async renewClaim(
    id: string,
    claimToken: Date,
    options?: RepositoryOptions,
  ): Promise<Date | null> {
    return this.setClaimTimestamp(
      { id, status: "PROCESSING", processingStartedAt: claimToken },
      options,
    );
  }

  // Fenced by the claim token so a worker whose claim was recovered can't
  // complete an event another worker now holds.
  async markCompleted(
    id: string,
    claimToken: Date,
    options?: RepositoryOptions,
  ) {
    return this.update(
      {
        id,
        status: "PROCESSING",
        processingStartedAt: claimToken,
      },
      {
        status: "COMPLETED",
        processedAt: new Date(),
        processingStartedAt: null,
        nextRetryAt: null,
      },
      options,
    );
  }

  /**
   * Records a failed publish for a claim this worker still holds. Returns the
   * stored outcome, or null if the claim was no longer held.
   */
  async markFailedAndIncrementRetry(
    id: string,
    claimToken: Date,
    error: string,
    options?: RepositoryOptions,
  ): Promise<RecordedFailure | null> {
    return this.failProcessing(
      { id, processingStartedAt: claimToken },
      error,
      options,
    );
  }

  /**
   * Recovers an abandoned claim into the retry lifecycle. Guarded by the same
   * stale predicate as the selection, so a claim renewed (or completed) since
   * it was selected is left alone. Returns null if it was not recovered.
   */
  async markStaleProcessingFailed(
    id: string,
    options?: RepositoryOptions,
  ): Promise<RecordedFailure | null> {
    return this.failProcessing(
      { id, ...staleProcessing() },
      STALE_RECOVERY_ERROR,
      options,
    );
  }

  private async setClaimTimestamp(
    whereClause: WhereOptions,
    options?: RepositoryOptions,
  ): Promise<Date | null> {
    const [affected, rows] = await this.model.update(
      {
        status: "PROCESSING",
        processingStartedAt: literal(CLAIM_TIMESTAMP_SQL),
      },
      {
        where: whereClause,
        returning: ["processingStartedAt"],
        transaction: options?.transaction,
      },
    );

    return affected === 0 ? null : rows[0].processingStartedAt;
  }

  /**
   * One guarded UPDATE: FAILED status, database-side retryCount increment,
   * lastError, cleared processingStartedAt and the next retry time (NULL once
   * the retry budget is spent).
   */
  private async failProcessing(
    whereClause: WhereOptions,
    error: string,
    options?: RepositoryOptions,
  ): Promise<RecordedFailure | null> {
    const [affected, rows] = await this.model.update(
      {
        status: "FAILED",
        retryCount: literal('"retryCount" + 1'),
        lastError: error,
        processingStartedAt: null,
        nextRetryAt: literal(NEXT_RETRY_AT_SQL),
      },
      {
        where: { ...whereClause, status: "PROCESSING" },
        returning: ["retryCount", "nextRetryAt"],
        transaction: options?.transaction,
      },
    );

    if (affected === 0) {
      return null;
    }

    return {
      retryCount: rows[0].retryCount,
      nextRetryAt: rows[0].nextRetryAt,
    };
  }
}

export const outboxRepository = new OutboxRepository();
