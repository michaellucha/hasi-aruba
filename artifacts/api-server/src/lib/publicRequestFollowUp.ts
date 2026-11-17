/**
 * Unanswered Hasi Public requests (autonomy round, Michael 17 Nov 2026, audit A5; no money).
 *
 * A request that was released to providers but has nothing for the customer yet (no provider answer at all:
 * no quote waiting for review, approved or chosen, no on-call offer) is followed up by itself:
 *  1. Nobody matched (no invite at all, 30 minutes after it was made): widen to the category only, any area,
 *     the way the admin's match suggestions do (lib/autoRelease inviteMoreProviders anyArea). Hasi admins get
 *     a bell: a notice when providers were invited, an action when nobody in the category could be.
 *  2. Still no answer after 48 hours (on-call: 2 hours): invite the next batch (the area first, then the
 *     category in any area) and tell the customer "we're asking more providers" (email in their language,
 *     push, and WhatsApp for a number that owns the request: text inside 24 hours, else the approved update
 *     template).
 *  3. Still nothing after 7 days: the request is closed (status cancelled, with the reason in its history;
 *     open invites expire) and the customer is told, with a "send it again" link to the request form.
 *     Hasi admins get a notice.
 * Each step runs once per request (request_opportunity_events auto_widened / auto_more_invited /
 * auto_expired). A request paused by an admin or for an inspection is left alone. Emails carry a fixed key
 * per request and step (the outbox and Resend never send them twice).
 */
import { and, eq, inArray, lt, sql } from "drizzle-orm";
import { db, pool, customerRequestsTable, requestOpportunityEventsTable, requestProviderInvitesTable, requestStatusHistoryTable, platformSettingsTable } from "@workspace/db";
import { inviteMoreProviders } from "./autoRelease";
import { requestExpiredEmail, requestMoreProvidersEmail, sendEmail } from "./email";
import { notifyAdmin, notifyCustomersByRequest } from "./notify";
import { generateId } from "./tokens";
import { logger } from "./logger";

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
export const WIDEN_AFTER_MS = 30 * MIN;
export const MORE_AFTER_MS = { standard: 48 * HOUR, on_call: 2 * HOUR };
export const EXPIRE_AFTER_MS = 7 * DAY;
const OPEN = ["received", "providers_contacted", "looking_for_more_providers"];

type Req = typeof customerRequestsTable.$inferSelect;

async function publicUrl(): Promise<string> {
  const [s] = await db.select({ url: platformSettingsTable.hasiPublicUrl }).from(platformSettingsTable).where(eq(platformSettingsTable.id, "singleton")).limit(1).catch(() => []);
  return s?.url ?? "https://hasiaruba.com";
}

const done = async (requestId: string, step: string) =>
  ((await db.select({ id: requestOpportunityEventsTable.id }).from(requestOpportunityEventsTable)
    .where(and(eq(requestOpportunityEventsTable.requestId, requestId), eq(requestOpportunityEventsTable.eventType, step))).limit(1)).length > 0);
const record = (requestId: string, step: string) =>
  db.insert(requestOpportunityEventsTable).values({ id: generateId(), requestId, providerId: null, eventType: step });

/** True when the customer has nothing yet: no provider answer of any kind (declines and withdrawals aside). */
async function unanswered(requestId: string): Promise<boolean> {
  const r = await pool.query(
    `SELECT (SELECT count(*) FROM provider_responses WHERE request_id = $1 AND status IN ('submitted', 'approved', 'selected'))
          + (SELECT count(*) FROM on_call_responses WHERE request_id = $1 AND response_type <> 'declined') AS n`, [requestId]);
  return Number((r.rows[0] as { n: string | number }).n) === 0;
}

const inviteCount = async (requestId: string) =>
  Number((await pool.query("SELECT count(*) AS n FROM request_provider_invites WHERE request_id = $1", [requestId])).rows[0].n);

/** One pass over the open, released requests (`opts.requestIds` limits it, for tests). Returns how many steps ran. */
export async function followUpUnansweredRequests(now = new Date(), opts: { requestIds?: string[] } = {}): Promise<{ widened: number; more: number; expired: number }> {
  const out = { widened: 0, more: 0, expired: 0 };
  const rows = await db.select().from(customerRequestsTable).where(and(
    inArray(customerRequestsTable.status, OPEN),
    eq(customerRequestsTable.earlyAccessReleased, true),
    eq(customerRequestsTable.autoReleasePaused, false),
    eq(customerRequestsTable.matchingPausedForInspection, false),
    lt(customerRequestsTable.createdAt, new Date(now.getTime() - WIDEN_AFTER_MS)),
    ...(opts.requestIds ? [inArray(customerRequestsTable.id, opts.requestIds)] : []),
  )).orderBy(customerRequestsTable.createdAt).limit(500);
  for (const r of rows) {
    try {
      if (!(await unanswered(r.id))) continue;
      const age = now.getTime() - r.createdAt.getTime();
      if (age >= EXPIRE_AFTER_MS) {
        if (await expire(r, now)) out.expired++;
        continue;
      }
      if (age >= MORE_AFTER_MS[r.timingType === "on_call" ? "on_call" : "standard"] && !(await done(r.id, "auto_more_invited"))) {
        await askMore(r);
        out.more++;
        continue;
      }
      if ((await inviteCount(r.id)) === 0 && !(await done(r.id, "auto_widened"))) {
        await widen(r);
        out.widened++;
      }
    } catch (err) {
      logger.warn({ err: String(err), requestId: r.id }, "public request follow-up failed");
    }
  }
  return out;
}

/** Step 1: nobody matched in the area: the category in any area. */
async function widen(r: Req): Promise<void> {
  await record(r.id, "auto_widened");
  const n = await inviteMoreProviders(r.id, { anyArea: true });
  await notifyAdmin({
    eventKey: `public-followup:widened:${r.id}`,
    title: n > 0 ? "Request widened to other areas" : "Nobody can be invited for a request",
    body: n > 0
      ? `${r.requestNumber}: no provider of the category serves the request's area, so Hasi invited ${n} of the category in other areas. Nothing to do.`
      : `${r.requestNumber}: no active provider of the category could be invited, in any area. Invite one by hand (match suggestions on the request), or Hasi closes it after 7 days and tells the customer.`,
    linkPath: `/admin/requests/${r.id}`, type: "quote",
  });
  logger.info({ requestId: r.id, invited: n }, "public request widened to the category");
}

/** Step 2: no answer yet: the next batch, and the customer hears that Hasi is still looking. */
async function askMore(r: Req): Promise<void> {
  await record(r.id, "auto_more_invited");
  let n = await inviteMoreProviders(r.id);
  if (n === 0) n = await inviteMoreProviders(r.id, { anyArea: true });
  const lang = r.preferredLanguage === "es" ? "es" : "en";
  const base = await publicUrl();
  if (r.email?.includes("@") && r.statusToken) {
    const mail = requestMoreProvidersEmail(lang, r.requestNumber, `${base}/status/${r.statusToken}`);
    await sendEmail({ to: r.email, ...mail, idempotencyKey: `public-followup:more:${r.id}` });
  }
  await notifyCustomersByRequest(r.id, {
    eventKey: `public-followup:more:${r.id}`, title: "We're asking more providers",
    body: `No provider has answered ${r.requestNumber} yet, so we sent it to more providers.`,
  });
  logger.info({ requestId: r.id, invited: n }, "public request: more providers invited");
}

/** Step 3: seven days without an answer: closed, the customer told with a "send it again" link. */
async function expire(r: Req, now: Date): Promise<boolean> {
  if (await done(r.id, "auto_expired")) return false;
  const lang = r.preferredLanguage === "es" ? "es" : "en";
  const againUrl = `${await publicUrl()}/request?category=${encodeURIComponent(r.categoryId)}`;
  // Told before the status changes: customer pushes and WhatsApp skip a cancelled request.
  if (r.email?.includes("@")) {
    const mail = requestExpiredEmail(lang, r.requestNumber, againUrl);
    await sendEmail({ to: r.email, ...mail, idempotencyKey: `public-followup:expired:${r.id}` });
  }
  await notifyCustomersByRequest(r.id, {
    eventKey: `public-followup:expired:${r.id}`, title: "Your request was closed",
    body: `No provider answered ${r.requestNumber} within 7 days, so we closed it. Send it again: ${againUrl}`,
  });
  const closed = await db.transaction(async (tx) => {
    const [u] = await tx.update(customerRequestsTable).set({ status: "cancelled", updatedAt: now })
      .where(and(eq(customerRequestsTable.id, r.id), inArray(customerRequestsTable.status, OPEN))).returning({ id: customerRequestsTable.id });
    if (!u) return false;
    await tx.insert(requestStatusHistoryTable).values({
      id: generateId(), requestId: r.id, status: "cancelled", changedBy: "system",
      notes: "Closed automatically: no provider answered within 7 days. The customer was told and can send it again.",
    });
    await tx.update(requestProviderInvitesTable).set({ status: "expired" })
      .where(and(eq(requestProviderInvitesTable.requestId, r.id), eq(requestProviderInvitesTable.status, "pending")));
    await tx.insert(requestOpportunityEventsTable).values({ id: generateId(), requestId: r.id, providerId: null, eventType: "auto_expired" });
    return true;
  });
  if (!closed) return false;
  await notifyAdmin({
    eventKey: `public-followup:expired:${r.id}`, title: "Request closed: nobody answered",
    body: `${r.requestNumber}: no provider answered within 7 days, so Hasi closed it and told the customer (with a link to send it again). Nothing to do.`,
    linkPath: `/admin/requests/${r.id}`, type: "quote",
  });
  logger.info({ requestId: r.id }, "public request closed after 7 days without an answer");
  return true;
}

/** Tests: what a request's follow-up recorded. */
export async function followUpSteps(requestId: string): Promise<string[]> {
  const rows = await db.select({ t: requestOpportunityEventsTable.eventType }).from(requestOpportunityEventsTable)
    .where(and(eq(requestOpportunityEventsTable.requestId, requestId), sql`${requestOpportunityEventsTable.eventType} LIKE 'auto_%'`));
  return rows.map((x) => x.t);
}
