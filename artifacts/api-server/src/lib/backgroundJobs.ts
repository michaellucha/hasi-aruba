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
  antiBypassResponsesTable, platformSettingsTable, providerResponsesTable,
  jobConversationsTable,
} from "@workspace/db";
import { eq, and, isNull, isNotNull, lt, gt, sql, or } from "drizzle-orm";
import { generateId } from "./tokens";
import { sendEmail, completionReminderEmail, antiBypassQuestionEmail, newOptionAvailableEmail } from "./email";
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

      // Atomically record delivery state + response row AFTER durable acceptance
      const sentAt = new Date();
      await db.transaction(async (tx) => {
        await tx.update(jobsTable)
          .set({ antiBypassSentAt: sentAt })
          .where(and(eq(jobsTable.id, job.id), isNull(jobsTable.antiBypassSentAt)));
        await tx.insert(antiBypassResponsesTable)
          .values({ id: generateId(), jobId: job.id, sentAt })
          .onConflictDoNothing();
      });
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

// ─── Grouped option notifications ────────────────────────────────────────────

/**
 * Every 2 minutes, find requests that have new approved responses since the last
 * grouped notification email was sent, and send a `newOptionAvailableEmail` to the
 * customer.  Rate-limited to one notification per request per 30 minutes to avoid
 * spamming customers when multiple providers submit at the same time.
 *
 * Only fires after the first "options available" email was sent (firstQuoteNotifiedAt
 * or firstInspectionNotifiedAt is set), so it never competes with autoPublish.
 */
export async function sendGroupedOptionNotifications(): Promise<void> {
  const [settings] = await db.select().from(platformSettingsTable)
    .where(eq(platformSettingsTable.id, "singleton")).limit(1).catch(() => [null]);
  const publicUrl = (settings as any)?.hasiPublicUrl ?? "https://hasiaruba.com";

  // Find requests that have had at least one "options available" notification
  // and whose comparisonToken is set (required to build the URL)
  const candidates = await db
    .select({
      id: customerRequestsTable.id,
      email: customerRequestsTable.email,
      fullName: customerRequestsTable.fullName,
      requestNumber: customerRequestsTable.requestNumber,
      comparisonToken: customerRequestsTable.comparisonToken,
      preferredLanguage: customerRequestsTable.preferredLanguage,
      firstQuoteNotifiedAt: customerRequestsTable.firstQuoteNotifiedAt,
      firstInspectionNotifiedAt: customerRequestsTable.firstInspectionNotifiedAt,
      lastOptionNotifiedAt: customerRequestsTable.lastOptionNotifiedAt,
    })
    .from(customerRequestsTable)
    .where(and(
      isNotNull(customerRequestsTable.comparisonToken),
      // At least one "first" notification was sent
      sql`(${customerRequestsTable.firstQuoteNotifiedAt} IS NOT NULL OR ${customerRequestsTable.firstInspectionNotifiedAt} IS NOT NULL)`,
      // Request is still in a state where new options are relevant
      sql`${customerRequestsTable.status} IN ('options_available', 'providers_contacted', 'responses_received')`,
    ));

  const thirtyMinAgo = new Date(Date.now() - 30 * 60 * 1000);

  for (const req of candidates) {
    try {
      if (!req.email || !req.comparisonToken) continue;

      // Skip if we sent a notification within the last 30 min (rate limit)
      if (req.lastOptionNotifiedAt && new Date(req.lastOptionNotifiedAt) > thirtyMinAgo) continue;

      // Determine the cursor: the latest of firstQuoteNotifiedAt, firstInspectionNotifiedAt, lastOptionNotifiedAt
      const cursor = [
        req.firstQuoteNotifiedAt,
        req.firstInspectionNotifiedAt,
        req.lastOptionNotifiedAt,
      ].filter(Boolean).map(d => new Date(d!)).reduce((max, d) => d > max ? d : max, new Date(0));

      // Check if there are new approved responses since the cursor
      const [newRow] = await db.select({ cnt: sql<number>`count(*)::int` })
        .from(providerResponsesTable)
        .where(and(
          eq(providerResponsesTable.requestId, req.id),
          sql`${providerResponsesTable.status} IN ('approved', 'selected')`,
          gt(providerResponsesTable.createdAt, cursor),
        ));

      if (Number(newRow?.cnt ?? 0) === 0) continue;

      // Re-check to avoid concurrent sends
      const [freshReq] = await db.select({ lastOptionNotifiedAt: customerRequestsTable.lastOptionNotifiedAt })
        .from(customerRequestsTable)
        .where(eq(customerRequestsTable.id, req.id))
        .limit(1);
      if (freshReq?.lastOptionNotifiedAt && new Date(freshReq.lastOptionNotifiedAt) > thirtyMinAgo) continue;

      const lang = (req.preferredLanguage as "en" | "es") ?? "en";
      const comparisonUrl = `${publicUrl}/comparison/${req.comparisonToken}`;
      const html = newOptionAvailableEmail(lang, req.fullName, req.requestNumber, comparisonUrl);

      await sendEmail({
        to: req.email,
        subject: lang === "es"
          ? `Nueva opción disponible — ${req.requestNumber}`
          : `New option available — ${req.requestNumber}`,
        html,
      });

      // Record notification time AFTER send (atomic claim to avoid double-send)
      await db.update(customerRequestsTable)
        .set({ lastOptionNotifiedAt: new Date() })
        .where(and(
          eq(customerRequestsTable.id, req.id),
          or(
            isNull(customerRequestsTable.lastOptionNotifiedAt),
            lt(customerRequestsTable.lastOptionNotifiedAt, thirtyMinAgo),
          ),
        ));

      logger.info({ requestId: req.id }, "Grouped option notification sent");
    } catch (err) {
      logger.error({ err, requestId: req.id }, "Failed to send grouped option notification");
    }
  }
}

// ─── Conversation follow-up period expiry ─────────────────────────────────────

/**
 * Mark conversations as read_only when the job has been completed and the
 * configurable follow-up period (default 7 days) has elapsed.
 */
export async function expireCompletedConversations(): Promise<void> {
  try {
    // Marketplace: mark read_only when the request's completion status history entry
    // is older than 7 days (using request_status_history.created_at as the
    // completion timestamp — the most accurate signal available).
    await db.execute(sql`
      UPDATE job_conversations jc
      SET conversation_status = 'read_only',
          read_only_at = NOW()
      WHERE jc.conversation_status = 'active'
        AND jc.job_type = 'marketplace'
        AND EXISTS (
          SELECT 1
          FROM request_status_history rsh
          WHERE rsh.request_id = jc.request_id
            AND rsh.status = 'completed'
            AND rsh.created_at < NOW() - INTERVAL '7 days'
        )
    `);

    // Direct: mark read_only when the assignment reached a terminal billing state
    // (admin_approved / ready_for_invoice / invoiced) more than 7 days ago.
    // Uses admin_approved_at as the most reliable completion timestamp.
    await db.execute(sql`
      UPDATE job_conversations jc
      SET conversation_status = 'read_only',
          read_only_at = NOW()
      WHERE jc.conversation_status = 'active'
        AND jc.job_type = 'direct'
        AND EXISTS (
          SELECT 1
          FROM direct_assignments da
          WHERE da.id = jc.direct_assignment_id
            AND da.status IN ('admin_approved', 'ready_for_invoice', 'invoiced')
            AND da.admin_approved_at < NOW() - INTERVAL '7 days'
        )
    `);
  } catch (err) {
    logger.error({ err }, "expireCompletedConversations failed");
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
    await sendGroupedOptionNotifications().catch(err =>
      logger.error({ err }, "Grouped option notifications job failed"),
    );
    await expireCompletedConversations().catch(err =>
      logger.error({ err }, "Conversation expiry job failed"),
    );
  };
  run();
  setInterval(run, 5 * 60 * 1000);
}
