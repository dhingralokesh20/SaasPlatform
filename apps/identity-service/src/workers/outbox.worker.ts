import { logger } from "../logger";
import { outboxEventService } from "../services/outboxEvent.service";

let running = false;

export const startOutboxWorker = () => {
  logger.info("📦 Outbox worker started");

  setInterval(async () => {
    if (running) {
      return;
    }

    try {
      running = true;

      // Recovery failures must not block publishing, so it has its own catch.
      try {
        await outboxEventService.recoverStaleEvents();
      } catch (error) {
        logger.error(`Outbox stale recovery failed:, ${error}`);
      }

      await outboxEventService.processPendingEvents();
    } catch (error) {
      logger.error(`Outbox worker failed:, ${error}`);
    } finally {
      running = false;
    }
  }, 5000);
};
