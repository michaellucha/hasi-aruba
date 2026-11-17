import app from "./app";
import { logger } from "./lib/logger";
import { runSeed } from "./seed-startup";
import { startAutoReleaseJob } from "./lib/autoRelease";
import { startBackgroundJobs } from "./lib/backgroundJobs";
import { startDirectRemindersJob } from "./lib/directReminders";
import { startAppointmentReminderJob } from "./lib/appointmentReminder";
import { startHostfullySyncJob } from "./lib/hostfully";
import { startWhatsappJob } from "./lib/whatsapp/service";
import { registerStaffActionNotifier } from "./lib/orgStaffActions";
import { notifyStaffOnWhatsapp } from "./lib/whatsapp/staffNotify";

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

  // Run seed/migrations on startup, then start the auto-release job.
  // The job is only started when migrations succeed so it never queries absent columns.
  try {
    await runSeed();
    startAutoReleaseJob();
    startBackgroundJobs();
    startDirectRemindersJob();
    startAppointmentReminderJob();
    startHostfullySyncJob();
    startWhatsappJob();
    // Lucha staff decisions on the Hasi WhatsApp number (verified staff only; slice D).
    registerStaffActionNotifier(notifyStaffOnWhatsapp);
  } catch (seedErr) {
    logger.warn({ err: seedErr }, "Seed/migration failed — auto-release job not started. Restart to retry.");
  }
});
