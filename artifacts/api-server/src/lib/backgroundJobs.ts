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
  jobConversationsTable, providerAccountsTable, adminAccountsTable,
  directAssignmentsTable,
} from "@workspace/db";
import { eq, and, isNull, isNotNull, lt, gt, lte, inArray, sql, or } from "drizzle-orm";
import { generateId } from "./tokens";
import {
  sendEmail, completionReminderEmail, antiBypassQuestionEmail, newOptionAvailableEmail,
  chatMessageFallbackEmail, directAssignmentDueDateReminderEmail,
} from "./email";
import { logger } from "./logger";
import { notify } from "./notify";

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

// ─── Hasi Direct due-date reminders ───────────────────────────────────────────

const DIRECT_DUE_DATE_REMINDER_STATUSES = [
  "accepted",
  "in_progress",
  "changes_requested",
  "completion_rejected",
];
const DIRECT_DUE_DATE_REMINDER_CLAIM_MS = 15 * 60 * 1000;

/** Return a date-only value in Aruba's calendar, matching Direct due-date storage. */
function arubaDateString(date: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Aruba",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find(part => part.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/**
 * Send one reminder when an accepted Hasi Direct job is due within a day or overdue.
 * Due dates are date-only values, so the scan includes today's and tomorrow's Aruba
 * calendar dates, plus any older uncompleted jobs. A changed due date clears its
 * delivery marker in the admin edit route and allows one new reminder.
 */
export async function sendDirectAssignmentDueDateReminders(): Promise<void> {
  const tomorrowInAruba = arubaDateString(new Date(Date.now() + 24 * 60 * 60 * 1000));
  const candidates = await db
    .select({
      id: directAssignmentsTable.id,
      assignmentNumber: directAssignmentsTable.assignmentNumber,
      propertyName: directAssignmentsTable.propertyName,
      dueDate: directAssignmentsTable.requestedCompletionDate,
      dueDateGeneration: directAssignmentsTable.dueDateReminderGeneration,
      providerId: directAssignmentsTable.assignedProviderId,
      profileEmail: providerProfilesTable.email,
      accountEmail: providerAccountsTable.email,
      preferredLanguage: providerAccountsTable.preferredLanguage,
    })
    .from(directAssignmentsTable)
    .innerJoin(providerProfilesTable, eq(directAssignmentsTable.assignedProviderId, providerProfilesTable.id))
    .leftJoin(providerAccountsTable, eq(providerProfilesTable.accountId, providerAccountsTable.id))
    .where(and(
      inArray(directAssignmentsTable.status, DIRECT_DUE_DATE_REMINDER_STATUSES),
      isNotNull(directAssignmentsTable.requestedCompletionDate),
      isNull(directAssignmentsTable.dueDateReminderSentAt),
      or(
        isNull(directAssignmentsTable.dueDateReminderClaimedAt),
        lt(
          directAssignmentsTable.dueDateReminderClaimedAt,
          new Date(Date.now() - DIRECT_DUE_DATE_REMINDER_CLAIM_MS),
        ),
      ),
      lte(directAssignmentsTable.requestedCompletionDate, tomorrowInAruba),
    ));

  if (candidates.length === 0) return;
  const publicUrl = await getPublicUrl();

  for (const assignment of candidates) {
    let claimedAt: Date | null = null;
    let dueDate: string | null = null;
    try {
      dueDate = assignment.dueDate;
      if (!assignment.providerId || !dueDate) continue;

      // Atomically claim this exact assignment + due-date version before any side
      // effects. This blocks concurrent scheduler runs from delivering duplicates.
      // A stale claim is reclaimable in case the server stops mid-dispatch.
      claimedAt = new Date();
      const reclaimBefore = new Date(claimedAt.getTime() - DIRECT_DUE_DATE_REMINDER_CLAIM_MS);
      const [claim] = await db
        .update(directAssignmentsTable)
        .set({ dueDateReminderClaimedAt: claimedAt })
        .where(and(
          eq(directAssignmentsTable.id, assignment.id),
          eq(directAssignmentsTable.requestedCompletionDate, dueDate),
          eq(directAssignmentsTable.dueDateReminderGeneration, assignment.dueDateGeneration),
          inArray(directAssignmentsTable.status, DIRECT_DUE_DATE_REMINDER_STATUSES),
          isNull(directAssignmentsTable.dueDateReminderSentAt),
          or(
            isNull(directAssignmentsTable.dueDateReminderClaimedAt),
            lt(directAssignmentsTable.dueDateReminderClaimedAt, reclaimBefore),
          ),
        ))
        .returning({ id: directAssignmentsTable.id });
      if (!claim) continue;

      const lang = assignment.preferredLanguage === "es" ? "es" : "en";
      const assignmentUrl = `${publicUrl}/provider/direct/${assignment.id}`;
      const email = assignment.accountEmail ?? assignment.profileEmail;
      if (!email) {
        throw new Error("Assigned provider has no email address");
      }
      const html = directAssignmentDueDateReminderEmail(
        lang,
        assignment.assignmentNumber,
        assignment.propertyName,
        dueDate,
        assignmentUrl,
      );
      const emailResult = await sendEmail({
        to: email,
        subject: lang === "es"
          ? `Recordatorio: fecha límite próxima — ${assignment.assignmentNumber}`
          : `Reminder: due date approaching — ${assignment.assignmentNumber}`,
        html,
        // A reclaimed delivery lease must produce the same external message, not
        // a second email. Resend and the local outbox both deduplicate this key.
        idempotencyKey: `direct-due-date:${assignment.id}:${dueDate}:${assignment.dueDateGeneration}`,
      });
      if (emailResult.status === "failed") {
        throw new Error(`Email delivery failed: ${emailResult.errorMessage ?? "unknown error"}`);
      }

      // Do not notify or mark sent if the due date was changed, the job was
      // completed, or this run lost its lease while the email was being delivered.
      const [stillCurrent] = await db
        .select({ id: directAssignmentsTable.id })
        .from(directAssignmentsTable)
        .where(and(
          eq(directAssignmentsTable.id, assignment.id),
          eq(directAssignmentsTable.requestedCompletionDate, dueDate),
          eq(directAssignmentsTable.dueDateReminderGeneration, assignment.dueDateGeneration),
          eq(directAssignmentsTable.dueDateReminderClaimedAt, claimedAt),
          inArray(directAssignmentsTable.status, DIRECT_DUE_DATE_REMINDER_STATUSES),
          isNull(directAssignmentsTable.dueDateReminderSentAt),
        ))
        .limit(1);
      if (!stillCurrent) continue;

      // Property names may identify an address, so the push-safe notification
      // contains only the assignment reference and due date. The secure email and
      // linked assignment view contain the property details.
      await notify({
        recipientType: "provider",
        recipientId: assignment.providerId,
        eventKey: `direct:due-date-reminder:${assignment.id}:${dueDate}:${assignment.dueDateGeneration}`,
        title: lang === "es" ? "Fecha límite próxima" : "Due date approaching",
        body: lang === "es"
          ? `${assignment.assignmentNumber} vence el ${dueDate}. Completa el trabajo antes de la fecha límite.`
          : `${assignment.assignmentNumber} is due ${dueDate}. Complete the work before the due date.`,
        linkPath: `/provider/direct/${assignment.id}`,
        type: "quote",
      });

      // Record delivery after email is accepted by the durable outbox and the
      // in-app/push notification has been requested. The conditional update is
      // the final deduplication guard under overlapping scheduler runs.
      const [markedSent] = await db
        .update(directAssignmentsTable)
        .set({ dueDateReminderSentAt: new Date(), dueDateReminderClaimedAt: null })
        .where(and(
          eq(directAssignmentsTable.id, assignment.id),
          eq(directAssignmentsTable.requestedCompletionDate, dueDate),
          eq(directAssignmentsTable.dueDateReminderGeneration, assignment.dueDateGeneration),
          eq(directAssignmentsTable.dueDateReminderClaimedAt, claimedAt),
          isNull(directAssignmentsTable.dueDateReminderSentAt),
        ))
        .returning({ id: directAssignmentsTable.id });
      if (!markedSent) continue;
      logger.info(
        { assignmentId: assignment.id, assignmentNumber: assignment.assignmentNumber },
        "Direct assignment due-date reminder sent",
      );
    } catch (err) {
      // Release our date-specific claim so a later scheduler run can retry a
      // missing email or another transient delivery failure. If an admin changed
      // the date in the meantime, this predicate deliberately leaves the new
      // date's fresh reminder state untouched.
      if (claimedAt && dueDate) {
        await db
          .update(directAssignmentsTable)
          .set({ dueDateReminderClaimedAt: null })
          .where(and(
            eq(directAssignmentsTable.id, assignment.id),
            eq(directAssignmentsTable.requestedCompletionDate, dueDate),
            eq(directAssignmentsTable.dueDateReminderGeneration, assignment.dueDateGeneration),
            eq(directAssignmentsTable.dueDateReminderClaimedAt, claimedAt),
            isNull(directAssignmentsTable.dueDateReminderSentAt),
          ))
          .catch(releaseErr => logger.warn(
            { err: releaseErr, assignmentId: assignment.id },
            "Failed to release Direct due-date reminder delivery claim",
          ));
      }
      logger.error(
        { err, assignmentId: assignment.id },
        "Failed to send Direct assignment due-date reminder",
      );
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

// ─── Chat message email fallback ──────────────────────────────────────────────

/**
 * Chat fallback email thresholds (all in milliseconds).
 * Configurable via environment variables for easier testing/tuning.
 *
 * Org users (property managers) receive at most one reminder per 24 hours per
 * conversation — they are passive observers who may not visit the portal daily,
 * so the standard 60-minute cooldown would produce dozens of emails per day.
 */
const CHAT_FALLBACK_UNREAD_THRESHOLD_MS =
  parseInt(process.env.CHAT_FALLBACK_UNREAD_THRESHOLD_MINUTES ?? "12", 10) * 60 * 1000;
const CHAT_FALLBACK_COOLDOWN_MS =
  parseInt(process.env.CHAT_FALLBACK_COOLDOWN_MINUTES ?? "60", 10) * 60 * 1000;
const CHAT_FALLBACK_ORG_COOLDOWN_MS =
  parseInt(process.env.CHAT_FALLBACK_ORG_COOLDOWN_HOURS ?? "24", 10) * 60 * 60 * 1000;

interface FallbackParticipantRow extends Record<string, unknown> {
  participantId: string;
  participantType: string;
  userId: string | null;
  conversationId: string;
  requestId: string | null;
  directAssignmentId: string | null;
  jobType: string;
}

/**
 * Every background run: find participants with unread chat messages older than
 * the threshold and send a single privacy-safe fallback email per participant
 * per conversation (rate-limited by the cooldown).
 *
 * Privacy contract: emails contain only the job reference number and a CTA link.
 * No message body, customer name, address, or contact info is included.
 */
export async function sendChatFallbackEmails(): Promise<void> {
  const publicUrl = await getPublicUrl();
  const thresholdAgo = new Date(Date.now() - CHAT_FALLBACK_UNREAD_THRESHOLD_MS);
  const cooldownAgo = new Date(Date.now() - CHAT_FALLBACK_COOLDOWN_MS);
  const orgCooldownAgo = new Date(Date.now() - CHAT_FALLBACK_ORG_COOLDOWN_MS);

  // Find participants with stale unread messages in active conversations
  // that haven't received a fallback email within their role-specific cooldown window.
  // Org users use a 24-hour cooldown (vs the standard 60-minute cooldown for
  // providers/admins) to avoid flooding property managers who visit the portal infrequently.
  const rows = await db.execute<FallbackParticipantRow>(sql`
    SELECT
      jcp.id AS "participantId",
      jcp.participant_type AS "participantType",
      jcp.user_id AS "userId",
      jcp.conversation_id AS "conversationId",
      jc.request_id AS "requestId",
      jc.direct_assignment_id AS "directAssignmentId",
      jc.job_type AS "jobType"
    FROM job_conversation_participants jcp
    JOIN job_conversations jc ON jc.id = jcp.conversation_id
    WHERE jcp.unread_count > 0
      AND jc.conversation_status = 'active'
      AND jcp.removed_at IS NULL
      AND jcp.unread_since IS NOT NULL
      AND jcp.unread_since < ${thresholdAgo}
      AND (
        jcp.last_fallback_email_at IS NULL
        OR jcp.last_fallback_email_at < CASE
          WHEN jcp.participant_type = 'org_user' THEN CAST(${orgCooldownAgo} AS timestamptz)
          ELSE CAST(${cooldownAgo} AS timestamptz)
        END
      )
  `);

  for (const row of rows.rows) {
    try {
      // Resolve job reference number
      let jobRef = "your job";
      let lang: "en" | "es" = "en";
      if (row.requestId) {
        const [req] = await db
          .select({ requestNumber: customerRequestsTable.requestNumber, lang: customerRequestsTable.preferredLanguage })
          .from(customerRequestsTable)
          .where(eq(customerRequestsTable.id, row.requestId))
          .limit(1);
        if (req) {
          jobRef = req.requestNumber;
          lang = (req.lang as "en" | "es") ?? "en";
        }
      } else if (row.directAssignmentId) {
        const asgnResult = await db
          .execute<{ assignment_number: string }>(sql`
            SELECT assignment_number FROM direct_assignments WHERE id = ${row.directAssignmentId} LIMIT 1
          `);
        if (asgnResult.rows[0]) jobRef = asgnResult.rows[0].assignment_number;
      }

      // Resolve recipient email address based on participant type
      let recipientEmail: string | null = null;
      let viewUrl: string;

      if (row.participantType === "customer" && row.userId) {
        // userId = requestId for customers; look up email from customer_requests
        const [req] = await db
          .select({ email: customerRequestsTable.email, statusToken: customerRequestsTable.statusToken })
          .from(customerRequestsTable)
          .where(eq(customerRequestsTable.id, row.userId))
          .limit(1);
        recipientEmail = req?.email ?? null;
        viewUrl = req?.statusToken ? `${publicUrl}/status/${req.statusToken}` : publicUrl;
      } else if (row.participantType === "provider" && row.userId) {
        // userId = provider profile ID; join to provider_accounts for email
        const provAcctResult = await db.execute<{ email: string }>(sql`
          SELECT pa.email FROM provider_accounts pa
          JOIN provider_profiles pp ON pp.account_id = pa.id
          WHERE pp.id = ${row.userId}
          LIMIT 1
        `);
        recipientEmail = provAcctResult.rows[0]?.email ?? null;
        viewUrl = row.requestId
          ? `${publicUrl}/provider/jobs/${row.requestId}`
          : `${publicUrl}/provider/direct/${row.directAssignmentId}`;
      } else if (row.participantType === "admin" && row.userId) {
        // userId = admin account ID
        const [acct] = await db
          .select({ email: adminAccountsTable.email })
          .from(adminAccountsTable)
          .where(eq(adminAccountsTable.id, row.userId))
          .limit(1);
        recipientEmail = acct?.email ?? null;
        viewUrl = row.directAssignmentId
          ? `${publicUrl}/admin/direct/assignments/${row.directAssignmentId}`
          : `${publicUrl}/admin/requests`;
      } else if (row.participantType === "org_user" && row.userId) {
        // userId = org_accounts.id — look up in org_accounts, not admin_accounts
        const orgAcctResult = await db.execute<{ email: string }>(sql`
          SELECT email FROM org_accounts WHERE id = ${row.userId} LIMIT 1
        `);
        recipientEmail = orgAcctResult.rows[0]?.email ?? null;
        viewUrl = row.directAssignmentId
          ? `${publicUrl}/org/assignments/${row.directAssignmentId}`
          : `${publicUrl}/org/assignments`;
      } else {
        continue; // Unknown participant type — skip
      }

      if (!recipientEmail) continue;

      // Use role-specific cooldown for the concurrent-run guard
      const effectiveCooldownAgo =
        row.participantType === "org_user" ? orgCooldownAgo : cooldownAgo;

      // Re-check to avoid a concurrent run sending a duplicate
      const recheck = await db.execute<{ last_fallback: Date | null }>(sql`
        SELECT last_fallback_email_at AS last_fallback
        FROM job_conversation_participants
        WHERE id = ${row.participantId}
        LIMIT 1
      `);
      const lastFallback = recheck.rows[0]?.last_fallback;
      if (lastFallback && new Date(lastFallback) > effectiveCooldownAgo) continue;

      const html = chatMessageFallbackEmail(lang, jobRef, viewUrl);
      const subject =
        lang === "es"
          ? `Nuevo mensaje — ${jobRef}`
          : `New message — ${jobRef}`;

      await sendEmail({ to: recipientEmail, subject, html });

      // Record delivery time AFTER successful send
      await db.execute(sql`
        UPDATE job_conversation_participants
        SET last_fallback_email_at = NOW()
        WHERE id = ${row.participantId}
          AND (last_fallback_email_at IS NULL OR last_fallback_email_at < ${effectiveCooldownAgo})
      `);

      logger.info({ participantId: row.participantId, jobRef }, "Chat fallback email sent");
    } catch (err) {
      logger.error({ err, participantId: row.participantId }, "Failed to send chat fallback email");
    }
  }
}

/** Start all background jobs (call once on server startup). */
export function startBackgroundJobs(): void {
  const run = async () => {
    await sendCompletionReminders().catch(err =>
      logger.error({ err }, "Completion reminder job failed"),
    );
    await sendDirectAssignmentDueDateReminders().catch(err =>
      logger.error({ err }, "Direct assignment due-date reminder job failed"),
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
    await sendChatFallbackEmails().catch(err =>
      logger.error({ err }, "Chat fallback email job failed"),
    );
  };
  run();
  setInterval(run, 5 * 60 * 1000);
}
