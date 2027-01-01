import { QueryTypes } from "sequelize";
import { sequelize } from "../db/sequelize";
import { ProcessedEvent } from "../db/models";
import { RepositoryOptions } from "../types/repository.types";
import { BaseRepository } from "./base.repository";

export class ProcessedEventRepository extends BaseRepository<ProcessedEvent> {
  constructor() {
    super(ProcessedEvent);
  }

  /**
   * Claims an event for processing within the caller's transaction.
   *
   * ON CONFLICT DO NOTHING makes PostgreSQL arbitrate concurrent duplicates:
   * a second inserter blocks on the first one's uncommitted row and then
   * either inserts (first rolled back) or gets no row (first committed).
   * Returns false when the event was already processed.
   */
  async recordIfAbsent(
    data: {
      eventId: string;
      eventType: string;
      aggregateId: string | null;
      source: string;
    },
    options?: RepositoryOptions,
  ): Promise<boolean> {
    const rows = await sequelize.query<{ id: string }>(
      `INSERT INTO processed_events
         (id, "eventId", "eventType", "aggregateId", source, "processedAt")
       VALUES (gen_random_uuid(), $1, $2, $3, $4, NOW())
       ON CONFLICT ("eventId") DO NOTHING
       RETURNING id`,
      {
        bind: [data.eventId, data.eventType, data.aggregateId, data.source],
        type: QueryTypes.SELECT,
        transaction: options?.transaction,
      },
    );

    return rows.length > 0;
  }
}

export const processedEventRepository = new ProcessedEventRepository();
