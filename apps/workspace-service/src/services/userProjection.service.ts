import type { UserRegisteredEvent } from "@worksphere/shared-contracts";
import { sequelize } from "../db/sequelize";
import { processedEventRepository } from "../repositories/processedEvent.repository";
import { platformUserRepository } from "../repositories/platformUserRepository";

export type ProjectionResult =
  | "CREATED"
  // A projection already existed (e.g. from sync-platform-users); kept as is.
  | "ALREADY_PROJECTED"
  // The eventId was already processed: redelivery or a concurrent duplicate.
  | "DUPLICATE_EVENT";

class UserProjectionService {
  /**
   * Applies USER_REGISTERED to the platform_users projection. The inbox row
   * and the projection row commit or roll back together, so an event is
   * either fully applied and recorded or neither. Any database error
   * propagates so the Kafka offset is not committed and the event is
   * redelivered.
   */
  async applyUserRegistered(
    event: UserRegisteredEvent,
  ): Promise<ProjectionResult> {
    return sequelize.transaction(async (transaction) => {
      const claimed = await processedEventRepository.recordIfAbsent(
        {
          eventId: event.eventId,
          eventType: event.eventType,
          aggregateId: event.aggregateId,
          source: event.source,
        },
        { transaction },
      );

      if (!claimed) {
        return "DUPLICATE_EVENT";
      }

      const created = await platformUserRepository.createIfAbsent(
        {
          userId: event.payload.userId,
          email: event.payload.email.trim().toLowerCase(),
          firstName: event.payload.firstName,
          lastName: event.payload.lastName,
          status: event.payload.status,
        },
        { transaction },
      );

      return created ? "CREATED" : "ALREADY_PROJECTED";
    });
  }
}

export const userProjectionService = new UserProjectionService();
