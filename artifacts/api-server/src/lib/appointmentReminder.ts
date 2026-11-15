/**
 * Appointment reminder job.
 * Runs every hour. Finds confirmed appointments within the next 25 hours
 * that haven't had a reminder sent yet, and sends email + push to both parties.
 */
import { providerFacingName } from "./customerPrivacy";
import { db, jobsTable, customerRequestsTable, providerAccountsTable, providerProfilesTable, platformSettingsTable } from "@workspace/db";
import { and, isNotNull, isNull, gte, lt, eq } from "drizzle-orm";
import { sendEmail, appointmentReminderEmail } from "./email";
import { notify, notifyCustomersByRequest } from "./notify";
import { logger } from "./logger";

// All appointment times are stored as UTC; display in Aruba local time (UTC-4, no DST).
const ARUBA_TZ = "America/Aruba";
function fmtDate(d: Date): string {
  return d.toLocaleDateString("en", { weekday: "short", month: "short", day: "numeric", timeZone: ARUBA_TZ });
}
function fmtTime(d: Date): string {
  return d.toLocaleTimeString("en", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: ARUBA_TZ });
}

export function startAppointmentReminderJob(): void {
  const runReminders = async () => {
    const now = new Date();
    const in25h = new Date(now.getTime() + 25 * 60 * 60 * 1000);

    const upcomingJobs = await db
      .select()
      .from(jobsTable)
      .where(and(
        isNotNull(jobsTable.appointmentConfirmedAt),
        isNotNull(jobsTable.proposedAppointmentAt),
        gte(jobsTable.proposedAppointmentAt, now),
        lt(jobsTable.proposedAppointmentAt, in25h),
        isNull(jobsTable.appointmentReminderSentAt),
      ));

    if (upcomingJobs.length === 0) return;

    const [settingsRow] = await db.select().from(platformSettingsTable).where(eq(platformSettingsTable.id, "singleton")).limit(1).catch(() => [null]);
    const publicUrl = (settingsRow as any)?.hasiPublicUrl ?? "https://hasiaruba.com";

    for (const job of upcomingJobs) {
      try {
        // Fetch request and provider profile first
        const [request, providerProfile] = await Promise.all([
          db.select().from(customerRequestsTable).where(eq(customerRequestsTable.id, job.requestId)).limit(1).then(r => r[0] ?? null),
          db.select({ displayName: providerProfilesTable.displayName, accountId: providerProfilesTable.accountId }).from(providerProfilesTable).where(eq(providerProfilesTable.id, job.providerId)).limit(1).then(r => r[0] ?? null),
        ]);
        // Provider email via profile.accountId → accounts.id
        const providerAccount = providerProfile?.accountId
          ? await db.select({ email: providerAccountsTable.email }).from(providerAccountsTable).where(eq(providerAccountsTable.id, providerProfile.accountId)).limit(1).then(r => r[0] ?? null)
          : null;

        if (!request || !job.proposedAppointmentAt) continue;

        const lang = (request.preferredLanguage === "es" ? "es" : "en") as "en" | "es";
        const providerName = providerProfile?.displayName ?? "Your provider";
        const startsAt = job.proposedAppointmentAt;
        const endsAt = job.appointmentWindowEndAt ?? null;
        const statusUrl = `${publicUrl}/status/${request.statusToken}`;

        // Email to customer
        if (request.email) {
          const html = appointmentReminderEmail(lang, "customer", request.requestNumber, providerName, startsAt, endsAt, statusUrl);
          const subject = lang === "es"
            ? `Recordatorio: visita mañana — ${request.requestNumber}`
            : `Reminder: visit tomorrow — ${request.requestNumber}`;
          sendEmail({ to: request.email, subject, html }).catch(() => {});
        }

        // Email to provider
        if (providerAccount?.email) {
          const html = appointmentReminderEmail("en", "provider", request.requestNumber, providerFacingName(request.fullName), startsAt, endsAt, null);
          sendEmail({
            to: providerAccount.email,
            subject: `Reminder: appointment tomorrow — ${request.requestNumber}`,
            html,
          }).catch(() => {});
        }

        // Push to customer
        notifyCustomersByRequest(request.id, {
          eventKey: `appointment:reminder:${job.id}`,
          title: "Visit reminder",
          body: `Your visit with ${providerName} is tomorrow at ${fmtTime(startsAt)}`,
        }).catch(() => {});

        // In-app + push to provider
        notify({
          recipientType: "provider",
          recipientId: job.providerId,
          eventKey: `appointment:reminder:provider:${job.id}`,
          title: "Appointment tomorrow",
          body: `Reminder: visit for ${request.requestNumber} is tomorrow — ${fmtDate(startsAt)} at ${fmtTime(startsAt)}`,
          linkPath: `/provider/jobs/${job.id}`,
        }).catch(() => {});

        // Mark reminder sent
        await db.update(jobsTable)
          .set({ appointmentReminderSentAt: new Date() })
          .where(eq(jobsTable.id, job.id));

        logger.info({ jobId: job.id, requestNumber: request.requestNumber }, "Appointment reminder sent");
      } catch (err) {
        logger.error({ err, jobId: job.id }, "Failed to send appointment reminder for job");
      }
    }
  };

  logger.info("Appointment reminder job started (1h interval)");
  setInterval(
    () => runReminders().catch(err => logger.error({ err }, "Appointment reminder job failed")),
    60 * 60 * 1000,
  );
  runReminders().catch(err => logger.error({ err }, "Appointment reminder startup run failed"));
}
