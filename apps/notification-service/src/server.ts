import "dotenv/config";

import { logger } from "./logger";
import { connectDB } from "./db";
import { seedEmailTemplates } from "./email/templates/seeds";

import { startIdentityConsumer } from "./consumers/identity.consumer";
import { startworkspaceConsumer } from "./consumers/workspace.consumer";
import { startEmailWorker } from "./email/worker/email.worker";

import { kafkaProducerManager } from "./kafka/kafka.producer";
import { startNotificationWorkers } from "./kafka/notification-workers";

async function bootstrap() {
  await connectDB();
  await seedEmailTemplates();

  await kafkaProducerManager.connect();

  void startIdentityConsumer();
  void startworkspaceConsumer();

  startEmailWorker();

  const stopNotificationWorkers = startNotificationWorkers();

  process.once("SIGTERM", () => {
    void stopNotificationWorkers().catch((error) => {
      logger.error("Worker shutdown failed", {
        error,
      });
    });
  });

  process.once("SIGINT", () => {
    void stopNotificationWorkers().catch((error) => {
      logger.error("Worker shutdown failed", {
        error,
      });
    });
  });

  logger.info("Notification Service Started");
}

bootstrap().catch((error) => {
  logger.error("Notification Service bootstrap failed", {
    error,
  });

  process.exitCode = 1;
});
