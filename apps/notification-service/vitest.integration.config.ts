import { defineConfig } from "vitest/config";
import { config } from "dotenv";

const { parsed, error } = config({ path: ".env.integration", override: true });
if (error) throw error;
if (parsed?.DB_NAME !== "notification_service_test") {
  throw new Error("Integration tests require notification_service_test");
}

export default defineConfig({
  test: {
    include: ["src/**/*.integration.spec.ts"],
    globalSetup: ["./integration.setup.ts"],
    testTimeout: 15_000,
    hookTimeout: 15_000,
    maxWorkers: 1,
  },
});
