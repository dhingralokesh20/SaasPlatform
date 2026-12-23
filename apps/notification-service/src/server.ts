import "dotenv/config";

import { logger } from "./logger";
import { connectDB } from "./db";
import { seedEmailTemplates } from "./email/templates/seeds";

import { startIdentityConsumer } from "./consumers/identity.consumer";
import { startworkspaceConsumer } from "./consumers/workspace.consumer";
import { startEmailWorker } from "./email/worker/email.worker";

import { kafkaProducerManager } from "./kafka/kafka.producer";

async function bootstrap() {
  await connectDB();
  await seedEmailTemplates();

  // Required before retry/DLQ publishing.
  await kafkaProducerManager.connect();

  // Existing consumers still use eventMessageHandler.
  // We'll switch them to retry-aware handlers later.
  void startIdentityConsumer();
  void startworkspaceConsumer();

  startEmailWorker();

  logger.info("Notification Service Started");
}

bootstrap().catch((error) => {
  logger.error("Notification Service bootstrap failed", {
    error,
  });

  process.exitCode = 1;
});
