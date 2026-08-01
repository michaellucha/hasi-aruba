/**
 * Background jobs for completion reminders and anti-bypass question delivery.
 *
 * Delivery-state contract
 * ──────────────────────
 * sendEmail() always resolves (never throws) — Resend failures are durably stored in
 * the outbox for admin retry.  We therefore treat `await sendEmail()` as a durable
 * delivery acceptance checkpoint:  delivery-state DB fields (confirmationReminderSentAt,
 * antiBypassSentAt, antiBypassReminderSentAt) are set ONLY AFTER the await returns so
 * a record is never permanently consumed by an email that was never durably queued.
 *
 * Concurrent-run safety
 * ─────────────────────
 * A "re-check" SELECT before sending and an atomic WHERE IS NULL claim after sending
 * prevent double-sends in the rare event two background runs overlap.  An occasional
 * duplicate delivery is far better than a permanently-silenced customer.
 */
import {
  db, jobsTable, customerRequestsTable, providerProfilesTable,
  antiBypassResponsesTable, platformSettingsTable,
} from "@workspace/db";
import { eq, and, isNull, isNotNull, lt } from "drizzle-orm";
import { generateId } from "./tokens";
import { sendEmail, completionReminderEmail, antiBypassQuestionEmail } from "./email";
import { logger } from "./logger";

async function getPublicUrl(): Promise<string> {
  const [settings] = await db.select().from(platformSettingsTable)
    .where(eq(platformSettingsTable.id, "singleton")).limit(1).catch(() => [null]);
  return (settings as any)?.hasiPublicUrl ?? "https://hasiaruba.com";
}

// ─── Completion reminders ─────────────────────────────────────────────────────

/**
 * Send one 24-hour reminder to customers who haven't responded to the completion
 * confirmation.  Delivery state is recorded AFTER sendEmail resolves.
 */
export async function sendCompletionReminders(): Promise<void> {
  const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const jobs = await db
    .select({ id: jobsTable.id, requestId: jobsTable.requestId, providerId: jobsTable.providerId })
    .from(jobsTable)
    .where(and(
      eq(jobsTable.status, "completion_pending"),
      isNotNull(jobsTable.completionPendingAt),
      lt(jobsTable.completionPendingAt, cutoff),
      isNull(jobsTable.confirmationReminderSentAt),
    ));

  for (const job of jobs) {
    try {
      const [request] = await db.select().from(customerRequestsTable)
        .where(eq(customerRequestsTable.id, job.requestId)).limit(1);
      if (!request?.confirmationToken || !request?.email) continue;

      // Re-check: skip if a concurrent run already claimed this slot
      const [freshCheck] = await db.select({ id: jobsTable.id })
        .from(jobsTable)
        .where(and(eq(jobsTable.id, job.id), isNull(jobsTable.confirmationReminderSentAt)))
        .limit(1);
      if (!freshCheck) continue;

      const [provider] = await db.select({ displayName: providerProfilesTable.displayName })
        .from(providerProfilesTable).where(eq(providerProfilesTable.id, job.providerId)).limit(1);
      const publicUrl = await getPublicUrl();
      const lang = (request.preferredLanguage as "en" | "es") ?? "en";
      const confirmUrl = `${publicUrl}/confirm/${request.confirmationToken}`;
      const html = completionReminderEmail(lang, request.requestNumber, provider?.displayName ?? "Provider", confirmUrl);

      // Send FIRST — sendEmail always resolves (durable outbox fallback)
      await sendEmail({
        to: request.email,
        subject: lang === "es"
          ? `Recordatorio: Confirma el trabajo — ${request.requestNumber}`
          : `Reminder: Confirm job completion — ${request.requestNumber}`,
        html,
      });

      // Record delivery AFTER the email is durably accepted
      await db.update(jobsTable)
        .set({ confirmationReminderSentAt: new Date() })
        .where(and(eq(jobsTable.id, job.id), isNull(jobsTable.confirmationReminderSentAt)));
      logger.info({ jobId: job.id }, "Completion reminder sent");
    } catch (err) {
      logger.error({ err, jobId: job.id }, "Failed to send completion reminder");
    }
  }
}

// ─── Anti-bypass initial-send retry ──────────────────────────────────────────

/**
 * Handles the rare case where the initial anti-bypass trigger set antiBypassToken
 * but the subsequent antiBypassSentAt update failed (e.g. DB error after sendEmail).
 * Also covers any case where the send was never attempted after the token was claimed.
 */
export async function retryPendingAntiBypassInitialSends(): Promise<void> {
  const jobs = await db
    .select({ id: jobsTable.id, requestId: jobsTable.requestId, antiBypassToken: jobsTable.antiBypassToken })
    .from(jobsTable)
    .where(and(
      isNotNull(jobsTable.antiBypassToken),
      isNull(jobsTable.antiBypassSentAt),
    ));

  for (const job of jobs) {
    try {
      if (!job.antiBypassToken) continue;
      const [request] = await db.select().from(customerRequestsTable)
        .where(eq(customerRequestsTable.id, job.requestId)).limit(1);
      if (!request?.email) continue;

      // Re-check: skip if claimed concurrently
      const [freshCheck] = await db.select({ id: jobsTable.id })
        .from(jobsTable)
        .where(and(eq(jobsTable.id, job.id), isNull(jobsTable.antiBypassSentAt)))
        .limit(1);
      if (!freshCheck) continue;

      const publicUrl = await getPublicUrl();
      const lang = (request.preferredLanguage as "en" | "es") ?? "en";
      const antiBypassUrl = `${publicUrl}/anti-bypass/${job.antiBypassToken}`;
      const html = antiBypassQuestionEmail(lang, request.requestNumber, antiBypassUrl);

      await sendEmail({
        to: request.email,
        subject: lang === "es"
          ? `Pregunta sobre su experiencia — ${request.requestNumber}`
          : `A question about your experience — ${request.requestNumber}`,
        html,
      });

      const sentAt = new Date();
      await db.update(jobsTable)
        .set({ antiBypassSentAt: sentAt })
        .where(and(eq(jobsTable.id, job.id), isNull(jobsTable.antiBypassSentAt)));

      // Upsert response row — may already exist if partial failure on initial trigger
      const [existing] = await db.select({ id: antiBypassResponsesTable.id })
        .from(antiBypassResponsesTable).where(eq(antiBypassResponsesTable.jobId, job.id)).limit(1);
      if (!existing) {
        await db.insert(antiBypassResponsesTable).values({ id: generateId(), jobId: job.id, sentAt });
      }
      logger.info({ jobId: job.id }, "Anti-bypass initial send completed (retry)");
    } catch (err) {
      logger.error({ err, jobId: job.id }, "Failed to retry anti-bypass initial send");
    }
  }
}

// ─── Anti-bypass reminder ─────────────────────────────────────────────────────

/**
 * Send one 24-hour reminder for customers who haven't responded to the anti-bypass
 * question.  Delivery state is recorded AFTER sendEmail resolves.
 */
export async function sendAntiBypassReminders(): Promise<void> {
  const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const jobs = await db
    .select({ id: jobsTable.id, requestId: jobsTable.requestId, antiBypassToken: jobsTable.antiBypassToken })
    .from(jobsTable)
    .where(and(
      isNotNull(jobsTable.antiBypassToken),
      isNotNull(jobsTable.antiBypassSentAt),
      lt(jobsTable.antiBypassSentAt, cutoff),
      isNull(jobsTable.antiBypassReminderSentAt),
    ));

  for (const job of jobs) {
    try {
      if (!job.antiBypassToken) continue;

      // Skip if already responded
      const [responded] = await db.select({ response: antiBypassResponsesTable.response })
        .from(antiBypassResponsesTable)
        .where(and(eq(antiBypassResponsesTable.jobId, job.id), isNotNull(antiBypassResponsesTable.response)))
        .limit(1);
      if (responded) continue;

      const [request] = await db.select().from(customerRequestsTable)
        .where(eq(customerRequestsTable.id, job.requestId)).limit(1);
      if (!request?.email) continue;

      // Re-check: skip if claimed concurrently
      const [freshCheck] = await db.select({ id: jobsTable.id })
        .from(jobsTable)
        .where(and(eq(jobsTable.id, job.id), isNull(jobsTable.antiBypassReminderSentAt)))
        .limit(1);
      if (!freshCheck) continue;

      const publicUrl = await getPublicUrl();
      const lang = (request.preferredLanguage as "en" | "es") ?? "en";
      const antiBypassUrl = `${publicUrl}/anti-bypass/${job.antiBypassToken}`;
      const html = antiBypassQuestionEmail(lang, request.requestNumber, antiBypassUrl);

      // Send FIRST — sendEmail always resolves (durable outbox fallback)
      await sendEmail({
        to: request.email,
        subject: lang === "es"
          ? `Pregunta sobre su experiencia — ${request.requestNumber}`
          : `A question about your experience — ${request.requestNumber}`,
        html,
      });

      // Record delivery AFTER the email is durably accepted
      await db.update(jobsTable)
        .set({ antiBypassReminderSentAt: new Date() })
        .where(and(eq(jobsTable.id, job.id), isNull(jobsTable.antiBypassReminderSentAt)));
      logger.info({ jobId: job.id }, "Anti-bypass reminder sent");
    } catch (err) {
      logger.error({ err, jobId: job.id }, "Failed to send anti-bypass reminder");
    }
  }
}

/** Start all background jobs (call once on server startup). */
export function startBackgroundJobs(): void {
  const run = async () => {
    await sendCompletionReminders().catch(err =>
      logger.error({ err }, "Completion reminder job failed"),
    );
    await retryPendingAntiBypassInitialSends().catch(err =>
      logger.error({ err }, "Anti-bypass initial-send retry job failed"),
    );
    await sendAntiBypassReminders().catch(err =>
      logger.error({ err }, "Anti-bypass reminder job failed"),
    );
  };
  run();
  setInterval(run, 5 * 60 * 1000);
}
