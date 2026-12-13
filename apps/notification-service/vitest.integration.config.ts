
import { defineConfig } from "vitest/config";
import { config } from "dotenv";

config({ path: ".env.integration" });

export default defineConfig({
  test: {
    include: ["src/**/*.integration.spec.ts"],
    testTimeout: 15_000,
    hookTimeout: 15_000,
    maxWorkers: 1,
  },
});
