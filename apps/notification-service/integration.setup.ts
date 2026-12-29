import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";

export default function setup() {
  // The CLI selects the dotenv file via NODE_ENV and the database via --env.
  const cli = createRequire(import.meta.url).resolve(
    "sequelize-cli/lib/sequelize",
  );
  execFileSync(process.execPath, [cli, "db:migrate", "--env", "test"], {
    env: { ...process.env, NODE_ENV: "test" },
    stdio: "inherit",
  });
}
