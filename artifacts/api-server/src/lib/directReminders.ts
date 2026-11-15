/**
 * Hasi Direct — invoice cutoff reminder job
 *
 * Runs daily. For each active client organization with a monthly schedule,
 * checks if today is 3 days before or on the cutoff day. Sends in-app + email
 * notifications to providers who have approved, uninvoiced jobs for that org.
 * Duplicate-safe via the direct_invoice_reminders table.
 *
 * Weekly Tuesday processing only runs when invoiceSchedule = 'weekly'.
 */
import { db, directClientOrganizationsTable, directEligibleJobsTable, providerProfilesTable, providerAccountsTable, directInvoiceRemindersTable } from "@workspace/db";
import { eq, and, isNull, sql } from "drizzle-orm";
import { generateId } from "./tokens";
import { notify } from "./notify";
import { sendEmail } from "./email";
import { logger } from "./logger";

// ─── Helpers ──────────────────────────────────────────────────────────────────

function todayDay(): number {
  return new Date().getDate();
}

function isTuesday(): boolean {
  return new Date().getDay() === 2;
}

/** True when today is dayNumber (of current month), accounting for short months */
function isCutoffDay(cutoffDay: number): boolean {
  const now = new Date();
  const lastDayOfMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  return todayDay() === Math.min(cutoffDay, lastDayOfMonth);
}

/**
 * True when today is exactly daysBeforeCutoff days before the cutoff.
 * Returns false if the computed reminder day would be non-positive
 * (e.g. cutoff on the 2nd — there is no valid day to send a 3-days-before reminder
 * in that month, so we skip it and rely only on the cutoff-day reminder).
 */
function isDaysBeforeCutoff(cutoffDay: number, daysBeforeCutoff: number): boolean {
  const now = new Date();
  const lastDayOfMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const effectiveCutoff = Math.min(cutoffDay, lastDayOfMonth);
  const reminderDay = effectiveCutoff - daysBeforeCutoff;
  // Guard: if reminderDay is non-positive there is no valid calendar day
  if (reminderDay <= 0) return false;
  return todayDay() === reminderDay;
}

/**
 * Deduplication cycle key for a given reminder type.
 *
 * Monthly types (cutoff_day, 3days_before) → YYYY-MM so each fires once per month.
 * weekly_tuesday → YYYY-Www (ISO year-week, e.g. "2026-W32") so each fires once per week
 * regardless of month boundary.
 */
function cycleKey(reminderType: string): string {
  const now = new Date();
  if (reminderType === "weekly_tuesday") {
    // ISO week number: days from the start of the ISO week year
    const jan4 = new Date(now.getFullYear(), 0, 4);
    const weekNumber = Math.ceil(((now.getTime() - jan4.getTime()) / 86400000 + jan4.getDay() + 1) / 7);
    const isoYear = now.getFullYear();
    return `${isoYear}-W${String(weekNumber).padStart(2, "0")}`;
  }
  // Monthly cycle
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

// ─── Core check ───────────────────────────────────────────────────────────────

export async function checkAndSendDirectInvoiceReminders(): Promise<void> {
  try {
    const orgs = await db.select().from(directClientOrganizationsTable)
      .where(eq(directClientOrganizationsTable.isActive, true));

    for (const org of orgs) {
      try {
        await processOrgReminders(org);
      } catch (err) {
        logger.error({ err, orgId: org.id }, "directReminders: error processing org");
      }
    }
  } catch (err) {
    logger.error({ err }, "directReminders: top-level error");
  }
}

async function processOrgReminders(
  org: typeof directClientOrganizationsTable.$inferSelect,
): Promise<void> {
  if (org.invoiceSchedule === "monthly") {
    const cutoff = org.invoiceCutoffDay ?? 25;
    if (isCutoffDay(cutoff)) {
      await sendRemindersForOrg(org, "cutoff_day");
    } else if (isDaysBeforeCutoff(cutoff, 3)) {
      await sendRemindersForOrg(org, "3days_before");
    }
  } else if (org.invoiceSchedule === "weekly") {
    // Weekly Tuesday processing: only send on Tuesdays
    if (isTuesday()) {
      await sendRemindersForOrg(org, "weekly_tuesday");
    }
  }
  // 'manual' schedule: no automated reminders
}

async function sendRemindersForOrg(
  org: typeof directClientOrganizationsTable.$inferSelect,
  reminderType: string,
): Promise<void> {
  const cycle = cycleKey(reminderType);
  // Find all providers with uninvoiced approved eligible jobs for this org
  const rows = await db.select({
    providerId: directEligibleJobsTable.providerId,
  })
    .from(directEligibleJobsTable)
    .where(and(
      eq(directEligibleJobsTable.clientOrgId, org.id),
      isNull(directEligibleJobsTable.invoicedAt),
    ));

  const providerIds = [...new Set(rows.map(r => r.providerId))];
  if (providerIds.length === 0) return;

  for (const pid of providerIds) {
    await sendReminderToProvider(pid, org, reminderType, cycle);
  }
}

async function sendReminderToProvider(
  providerId: string,
  org: typeof directClientOrganizationsTable.$inferSelect,
  reminderType: string,
  cycle: string,
): Promise<void> {
  // --- Concurrency-safe delivery with retry on failure ---
  // Strategy:
  //   1. Atomically claim delivery via INSERT ON CONFLICT DO NOTHING.
  //   2. If 0 rows returned → another instance already delivered → skip.
  //   3. If we claimed it (1 row returned), attempt notify + email.
  //   4. If delivery fails, DELETE our record so the next daily run retries.
  //      Deleting is safe because the unique index prevents a second concurrent
  //      worker from re-inserting until we explicitly release the claim.
  //
  // This ensures: (a) exactly-once delivery under concurrent instances,
  //               (b) no permanent suppression after transient email failure.
  const claimed = await db.insert(directInvoiceRemindersTable).values({
    id: generateId(),
    providerId,
    clientOrgId: org.id,
    reminderType,
    cycleKey: cycle,
  }).onConflictDoNothing().returning({ id: directInvoiceRemindersTable.id });

  // 0 rows inserted → another instance already handled this cycle → skip
  if (claimed.length === 0) return;

  const claimedId = claimed[0]!.id;

  // Helper: release the claim so the next daily run can retry
  const releaseClaim = async () => {
    await db.delete(directInvoiceRemindersTable)
      .where(eq(directInvoiceRemindersTable.id, claimedId))
      .catch(err => logger.warn({ err }, "directReminders: failed to release claim"));
  };

  // Build human-readable message based on schedule type
  const cutoff = org.invoiceCutoffDay ?? 25;
  let title: string;
  let body: string;

  if (reminderType === "cutoff_day") {
    title = "Invoice cutoff today";
    body = `Invoices for ${org.name} are due today (the ${cutoff}th). Invoices must be submitted no later than the ${cutoff}th. Payment may be processed by the 10th of the following month.`;
  } else if (reminderType === "3days_before") {
    title = "Invoice cutoff in 3 days";
    body = `You have uninvoiced approved jobs for ${org.name}. Invoices must be submitted no later than the ${cutoff}th. Payment may be processed by the 10th of the following month.`;
  } else {
    // weekly_tuesday
    title = "Weekly invoice reminder";
    body = `You have uninvoiced approved jobs for ${org.name}. Please submit your invoice via Hasi Direct.`;
  }

  // In-app notification (idempotent via eventKey)
  await notify({
    recipientType: "provider",
    recipientId: providerId,
    eventKey: `direct_invoice_reminder:${org.id}:${cycle}:${reminderType}`,
    title,
    body,
    linkPath: "/provider/direct/invoices",
  }).catch(err => logger.warn({ err, providerId }, "directReminders: notify failed"));

  // Email — release the dedup claim on failure so the next daily run can retry
  try {
    const [profile] = await db.select({ accountId: providerProfilesTable.accountId })
      .from(providerProfilesTable).where(eq(providerProfilesTable.id, providerId)).limit(1);
    if (profile?.accountId) {
      const [acct] = await db.select({ email: providerAccountsTable.email, preferredLanguage: providerAccountsTable.preferredLanguage })
        .from(providerAccountsTable).where(eq(providerAccountsTable.id, profile.accountId)).limit(1);
      if (acct?.email) {
        const lang = acct.preferredLanguage === "es" ? "es" : "en";
        const subject = lang === "es"
          ? `Recordatorio de factura — ${org.name}`
          : `Invoice reminder — ${org.name}`;
        const cutoffNote = lang === "es"
          ? `Las facturas deben enviarse a más tardar el día ${cutoff}. El pago puede procesarse para el día 10 del mes siguiente.`
          : `Invoices must be submitted no later than the ${cutoff}th. Payment may be processed by the 10th of the following month.`;
        const html = `
          <p style="font-family:sans-serif">${lang === "es" ? "Hola," : "Hello,"}</p>
          <p style="font-family:sans-serif">${lang === "es"
            ? `Tiene trabajos aprobados pendientes de facturación para <strong>${org.name}</strong>.`
            : `You have approved jobs ready to invoice for <strong>${org.name}</strong>.`
          }</p>
          <p style="font-family:sans-serif">${cutoffNote}</p>
          <p style="font-family:sans-serif">
            <a href="${process.env.HASI_PUBLIC_URL ?? "https://hasiaruba.com"}/provider/direct/invoices"
               style="background:#2563eb;color:#fff;padding:10px 20px;border-radius:6px;text-decoration:none">
              ${lang === "es" ? "Ir a Mis Facturas" : "Go to My Invoices"}
            </a>
          </p>
          <p style="font-family:sans-serif;color:#6b7280;font-size:12px">Hasi Aruba</p>
        `;
        // sendEmail reports a failure in its result instead of throwing: treat it as a failure so
        // the claim is released and a later run (same day) tries again.
        const sent = await sendEmail({ to: acct.email, subject, html });
        if (sent.status === "failed") throw new Error("email send failed");
      }
    }
  } catch (err) {
    logger.warn({ err, providerId }, "directReminders: email send failed — releasing claim for retry");
    // Release the dedup record so tomorrow's run attempts delivery again
    await releaseClaim();
    return;
  }

  logger.info({ providerId, orgId: org.id, reminderType, cycle }, "directReminders: reminder sent");
}

// ─── Job starter ──────────────────────────────────────────────────────────────

export function startDirectRemindersJob(): void {
  // Run immediately on startup to catch any missed reminders (e.g., after restart)
  checkAndSendDirectInvoiceReminders().catch(err =>
    logger.error({ err }, "directReminders: startup check error"),
  );

  // Check every hour. A reminder fires only on its day and is claimed once per cycle (unique row),
  // so running more often never sends twice; it lets a failed email be retried the same day
  // (the claim is released on failure) and catches a day the server was down at its usual time.
  setInterval(async () => {
    try {
      await checkAndSendDirectInvoiceReminders();
    } catch (err) {
      logger.error({ err }, "directReminders: hourly job error");
    }
  }, 60 * 60 * 1000);

  logger.info("Direct invoice reminders job started (1h interval, immediate startup check)");
}
