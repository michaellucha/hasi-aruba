import app from "./app";
import { logger } from "./lib/logger";
import { runSeed } from "./seed-startup";

const rawPort = process.env["PORT"];

if (!rawPort) {
  throw new Error(
    "PORT environment variable is required but was not provided.",
  );
}

const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

app.listen(port, async (err) => {
  if (err) {
    logger.error({ err }, "Error listening on port");
    process.exit(1);
  }

  logger.info({ port }, "Server listening");

  // Run seed on startup (idempotent — checks before inserting)
  try {
    await runSeed();
  } catch (seedErr) {
    logger.warn({ err: seedErr }, "Seed failed (non-fatal)");
  }
});
