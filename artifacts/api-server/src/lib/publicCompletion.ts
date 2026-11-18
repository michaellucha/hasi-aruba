/**
 * Hasi Public: the customer's "Not yet" and "Issue" no longer end in a dead end (autonomy round, Michael
 * 17 Nov 2026, audit A8 — only the part that touches no money).
 *
 *  - "Not yet" (outcome not_completed): the job goes back to the provider at once (work_in_progress, the
 *    request too); the provider is asked to finish and mark it done again, which restarts the customer's
 *    confirmation (a new link, the reminder again). No admin is involved.
 *  - "Issue": Hasi admins get a bell at once (with the customer's words, contact details hidden) and the
 *    provider is asked to answer in the job chat. The job stays in dispute until an admin resolves it.
 *  - The admin's resolve action (POST /api/admin/jobs/:id/resolve-issue) has two outcomes, neither of which
 *    changes an amount, a fee or an invoice: `back_to_provider` (as "Not yet": the provider fixes it and marks
 *    it done again) or `confirm_again` (the issue is settled: the customer is asked to confirm the work again
 *    with a new link; the customer's own confirmation then records the fee exactly as before). Completing with
 *    the fee or cancelling stay the existing manual paths.
 */
import { and, count, eq } from "drizzle-orm";
import {
  db, completionConfirmationsTable, customerRequestsTable, jobStatusHistoryTable, jobsTable, platformSettingsTable, providerProfilesTable,
  requestStatusHistoryTable,
} from "@workspace/db";
import { completionConfirmationEmail, sendEmail } from "./email";
import { notify, notifyAdmin, notifyCustomersByRequest } from "./notify";
import { publishJobEvent } from "./chatService";
import { masked, publicName } from "./customerPrivacy";
import { generateId, generateSecureToken } from "./tokens";
import { logger } from "./logger";

type Job = typeof jobsTable.$inferSelect;
type Req = typeof customerRequestsTable.$inferSelect;

/**
 * How many times the customer already answered the completion check for this job. Event keys of a later
 * round carry it, so the second "please confirm" is not swallowed as a repeat of the first.
 */
export async function completionRound(jobId: string): Promise<number> {
  const [r] = await db.select({ n: count() }).from(completionConfirmationsTable).where(eq(completionConfirmationsTable.jobId, jobId));
  return Number(r?.n ?? 0);
}
export const roundSuffix = (round: number) => (round > 0 ? `:r${round}` : "");

async function publicUrl(): Promise<string> {
  const [s] = await db.select({ url: platformSettingsTable.hasiPublicUrl }).from(platformSettingsTable).where(eq(platformSettingsTable.id, "singleton")).limit(1).catch(() => []);
  return s?.url ?? "https://hasiaruba.com";
}

/** The provider is asked to finish (after "Not yet", or an admin sending an issue back). Bell + WhatsApp. */
export async function askProviderToFinish(job: Pick<Job, "id" | "providerId">, request: Pick<Req, "requestNumber">, why: "not_yet" | "issue_back", round: number): Promise<void> {
  await notify({
    recipientType: "provider", recipientId: job.providerId,
    eventKey: `public-completion:${why}:${job.id}${roundSuffix(round)}`,
    title: "The customer says the work is not finished",
    body: why === "not_yet"
      ? `The customer of ${request.requestNumber} says the work is not finished yet. Please finish it and mark the job done again; the customer is then asked to confirm.`
      : `Hasi looked at the issue on ${request.requestNumber}: please fix it and mark the job done again; the customer is then asked to confirm.`,
    linkPath: `/provider/jobs/${job.id}`, type: "quote",
  });
}

/**
 * Back to the provider: the job and the request return to work_in_progress (only from `from`), the
 * completion clock and its reminder are reset. Nothing about money changes. Returns false when the job was
 * not in `from` any more (someone else acted first).
 */
export async function reopenForProvider(job: Job, request: Req, from: string, changedBy: string, note: string): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [u] = await tx.update(jobsTable)
      .set({ status: "work_in_progress", completionPendingAt: null, confirmationReminderSentAt: null })
      .where(and(eq(jobsTable.id, job.id), eq(jobsTable.status, from))).returning({ id: jobsTable.id });
    if (!u) return false;
    await tx.update(customerRequestsTable).set({ status: "work_in_progress" }).where(eq(customerRequestsTable.id, request.id));
    await tx.insert(requestStatusHistoryTable).values({ id: generateId(), requestId: request.id, status: "work_in_progress", changedBy, notes: note });
    await tx.insert(jobStatusHistoryTable).values({ id: generateId(), jobId: job.id, status: "work_in_progress", changedBy, notes: note });
    return true;
  });
}

/** The customer reported an issue: a bell for Hasi admins at once, with the customer's words (contact details hidden). */
export async function alertIssue(job: Pick<Job, "id">, request: Pick<Req, "id" | "requestNumber">, issue: string, round: number): Promise<void> {
  await notifyAdmin({
    eventKey: `public-completion:issue:${job.id}${roundSuffix(round)}`,
    title: "Customer reported an issue with the work",
    body: `${request.requestNumber}: "${(masked(issue.trim()) ?? "").slice(0, 300)}". The provider was asked to answer in the job chat. Resolve it on the request: send it back to the provider, or ask the customer to confirm again (no amount or fee changes).`,
    linkPath: `/admin/requests/${request.id}`, type: "quote",
  });
}

export type ResolveAction = "back_to_provider" | "confirm_again";

/**
 * The admin's resolve action for a job in dispute. Changes no amount, fee or invoice. Returns the new job
 * status, or an error for the caller.
 */
export async function resolveIssue(jobId: string, action: ResolveAction, actor: string, note: string | null): Promise<{ ok: true; status: string } | { ok: false; status: number; error: string }> {
  const [job] = await db.select().from(jobsTable).where(eq(jobsTable.id, jobId)).limit(1);
  if (!job) return { ok: false, status: 404, error: "Job not found" };
  if (job.status !== "dispute") return { ok: false, status: 409, error: "Only a job with a reported issue can be resolved here" };
  const [request] = await db.select().from(customerRequestsTable).where(eq(customerRequestsTable.id, job.requestId)).limit(1);
  if (!request) return { ok: false, status: 404, error: "Request not found" };
  const round = await completionRound(job.id);
  const why = `Issue resolved by Hasi (${action === "back_to_provider" ? "sent back to the provider" : "customer asked to confirm again"})${note ? `: ${note}` : ""}`;

  if (action === "back_to_provider") {
    if (!(await reopenForProvider(job, request, "dispute", actor, why))) return { ok: false, status: 409, error: "The job changed meanwhile" };
    await askProviderToFinish(job, request, "issue_back", round);
    publishJobEvent({
      requestId: request.id, providerId: job.providerId, side: "both", eventKey: `public-completion:issue-back:${job.id}${roundSuffix(round)}`,
      body: "Hasi asked your provider to fix the issue. You'll be asked to confirm again when they mark the work done.",
      providerBody: "Hasi asked you to fix the issue the customer reported. Mark the job done again when it is fixed.",
      notificationLevel: "normal",
    }).catch(() => {});
    return { ok: true, status: "work_in_progress" };
  }

  // confirm_again: a new confirmation link, as when the provider marks the work done (amount unchanged).
  const confirmationToken = generateSecureToken();
  const moved = await db.transaction(async (tx) => {
    const [u] = await tx.update(jobsTable)
      .set({ status: "completion_pending", completionPendingAt: new Date(), confirmationReminderSentAt: null })
      .where(and(eq(jobsTable.id, job.id), eq(jobsTable.status, "dispute"))).returning({ id: jobsTable.id });
    if (!u) return false;
    await tx.update(customerRequestsTable).set({ status: "completion_pending", confirmationToken }).where(eq(customerRequestsTable.id, request.id));
    await tx.insert(requestStatusHistoryTable).values({ id: generateId(), requestId: request.id, status: "completion_pending", changedBy: actor, notes: why });
    await tx.insert(jobStatusHistoryTable).values({ id: generateId(), jobId: job.id, status: "completion_pending", changedBy: actor, notes: why });
    return true;
  });
  if (!moved) return { ok: false, status: 409, error: "The job changed meanwhile" };
  await askCustomerToConfirm(job, request, confirmationToken, round);
  return { ok: true, status: "completion_pending" };
}

/** The customer's "please confirm" (email in their language, push, WhatsApp completion card), for a later round. */
async function askCustomerToConfirm(job: Job, request: Req, confirmationToken: string, round: number): Promise<void> {
  try {
    const [p] = await db.select({ displayName: providerProfilesTable.displayName }).from(providerProfilesTable).where(eq(providerProfilesTable.id, job.providerId)).limit(1);
    const lang = request.preferredLanguage === "es" ? "es" : "en";
    const confirmUrl = `${await publicUrl()}/confirm/${confirmationToken}`;
    if (request.email?.includes("@")) {
      await sendEmail({
        to: request.email, subject: lang === "es" ? "Confirma que el trabajo fue completado" : "Confirm work completion",
        html: completionConfirmationEmail(lang, request.requestNumber, p?.displayName ?? "Provider", job.finalPrice ?? 0, confirmUrl),
        idempotencyKey: `public-completion:confirm-again:${job.id}${roundSuffix(round)}`,
      });
    }
    // The key ends in :completion_pending, so a WhatsApp customer gets the completion card (customerNotify).
    await notifyCustomersByRequest(request.id, {
      eventKey: `customer:${request.id}${roundSuffix(round)}:completion_pending`, title: "Please confirm work completion",
      body: `${publicName(p?.displayName, "Your provider")} has marked the job as complete. Please review and confirm.`,
    });
    publishJobEvent({
      requestId: request.id, providerId: job.providerId, side: "both", eventKey: `completion_pending:${job.id}${roundSuffix(round)}`,
      body: "Hasi looked at the issue with you and your provider. Please confirm the work again (check your email or WhatsApp).",
      providerBody: "Hasi settled the issue; the customer is asked to confirm the work again.",
      notificationLevel: "normal",
    }).catch(() => {});
  } catch (err) {
    logger.warn({ err: String(err), jobId: job.id }, "confirm-again message failed");
  }
}
