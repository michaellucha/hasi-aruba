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
 *     template). When nobody new could be invited the customer is not told that (nothing changed for them);
 *     Hasi admins get a bell to invite one by hand instead.
 *  3. Still nothing after 7 days: the request is closed (status cancelled, with the reason in its history;
 *     open invites expire) and the customer is told, with a "send it again" link to the request form.
 *     Hasi admins get a notice.
 *
 * Claim, then send (Hasi Check M3): each step is claimed once per request in one transaction under a
 * per-request advisory lock (request_opportunity_events auto_widened / auto_more_invited / auto_expired; for
 * step 3 the close itself, only while the request is still open and still unanswered). Only the instance
 * that made the claim sends anything, so two instances never both message the customer, and a claim that
 * fails (a provider answered meanwhile) never tells the customer it was closed. Emails also carry a fixed
 * key per request and step (the outbox and Resend never send them twice).
 *
 * Only requests made on or after FOLLOW_UP_FROM (the deploy, lead's decision D1): older unanswered requests
 * are left as they are and listed once for Hasi admins in one notice bell. A request paused by an admin or
 * for an inspection is left alone.
 */
import { and, eq, gte, inArray, lt, sql } from "drizzle-orm";
import { db, pool, customerRequestsTable, requestOpportunityEventsTable, requestProviderInvitesTable, requestStatusHistoryTable, platformSettingsTable } from "@workspace/db";
import { inviteMoreProviders } from "./autoRelease";
import { requestExpiredEmail, requestMoreProvidersEmail, sendEmail } from "./email";
import { notifyAdmin, notifyCustomersByRequest, type CustomerNotifyOptions } from "./notify";
import { generateId } from "./tokens";
import { logger } from "./logger";

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
export const WIDEN_AFTER_MS = 30 * MIN;
export const MORE_AFTER_MS = { standard: 48 * HOUR, on_call: 2 * HOUR };
export const EXPIRE_AFTER_MS = 7 * DAY;
/** Lead's decision D1 (18 Nov 2026): the follow-up applies to requests made on or after the deploy day. */
export const FOLLOW_UP_FROM = new Date("2026-11-18T00:00:00-04:00");
const OPEN = ["received", "providers_contacted", "looking_for_more_providers"];

type Req = typeof customerRequestsTable.$inferSelect;
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** How the customer is told (push + WhatsApp mirror); replaceable in tests to count the messages. */
type CustomerSender = (requestId: string, opts: CustomerNotifyOptions, o?: { closed?: boolean }) => Promise<void>;
let customerSender: CustomerSender = (requestId, opts, o) => notifyCustomersByRequest(requestId, opts, { evenIfClosed: o?.closed });
export function setFollowUpCustomerSenderForTests(fn: CustomerSender | null): void {
  customerSender = fn ?? ((requestId, opts, o) => notifyCustomersByRequest(requestId, opts, { evenIfClosed: o?.closed }));
}

async function publicUrl(): Promise<string> {
  const [s] = await db.select({ url: platformSettingsTable.hasiPublicUrl }).from(platformSettingsTable).where(eq(platformSettingsTable.id, "singleton")).limit(1).catch(() => []);
  return s?.url ?? "https://hasiaruba.com";
}

const done = async (requestId: string, step: string, executor: Pick<typeof db, "select"> = db) =>
  ((await executor.select({ id: requestOpportunityEventsTable.id }).from(requestOpportunityEventsTable)
    .where(and(eq(requestOpportunityEventsTable.requestId, requestId), eq(requestOpportunityEventsTable.eventType, step))).limit(1)).length > 0);

/** SQL: the request has no provider answer of any kind (declines and withdrawals aside). */
const NO_ANSWER = (requestId: string) => sql`NOT EXISTS (SELECT 1 FROM provider_responses WHERE request_id = ${requestId} AND status IN ('submitted', 'approved', 'selected'))
  AND NOT EXISTS (SELECT 1 FROM on_call_responses WHERE request_id = ${requestId} AND response_type <> 'declined')`;

/** True when the customer has nothing yet. */
async function unanswered(requestId: string, executor: Pick<typeof db, "execute"> = db): Promise<boolean> {
  return ((await executor.execute(sql`SELECT ${NO_ANSWER(requestId)} AS none`)).rows[0] as { none: boolean }).none === true;
}

/**
 * Claims a step for a request once, atomically: under the request's advisory lock, the step is not recorded
 * yet and the request has no answer; `extra` may claim more in the same transaction (false: no claim).
 * True only for the one caller that recorded it.
 */
async function claim(requestId: string, step: string, extra?: (tx: Tx) => Promise<boolean>): Promise<boolean> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`public-followup:${requestId}`}))`);
    if (await done(requestId, step, tx)) return false;
    if (!(await unanswered(requestId, tx))) return false;
    if (extra && !(await extra(tx))) return false;
    await tx.insert(requestOpportunityEventsTable).values({ id: generateId(), requestId, providerId: null, eventType: step });
    return true;
  });
}

const inviteCount = async (requestId: string) =>
  Number((await pool.query("SELECT count(*) AS n FROM request_provider_invites WHERE request_id = $1", [requestId])).rows[0].n);

const openReleased = () => [
  inArray(customerRequestsTable.status, OPEN),
  eq(customerRequestsTable.earlyAccessReleased, true),
  eq(customerRequestsTable.autoReleasePaused, false),
  eq(customerRequestsTable.matchingPausedForInspection, false),
];

/**
 * One pass over the open, released requests made since FOLLOW_UP_FROM (`opts.since` replaces it and
 * `opts.requestIds` limits the pass, for tests). Returns how many steps ran.
 */
export async function followUpUnansweredRequests(now = new Date(), opts: { requestIds?: string[]; since?: Date } = {}): Promise<{ widened: number; more: number; expired: number }> {
  const out = { widened: 0, more: 0, expired: 0 };
  const since = opts.since ?? FOLLOW_UP_FROM;
  await listBacklogOnce(since, opts.requestIds).catch((err) => logger.warn({ err: String(err) }, "public request follow-up: backlog notice failed"));
  const rows = await db.select().from(customerRequestsTable).where(and(
    ...openReleased(),
    gte(customerRequestsTable.createdAt, since),
    lt(customerRequestsTable.createdAt, new Date(now.getTime() - WIDEN_AFTER_MS)),
    ...(opts.requestIds ? [inArray(customerRequestsTable.id, opts.requestIds)] : []),
  )).orderBy(customerRequestsTable.createdAt).limit(500);
  for (const r of rows) {
    try {
      if (!(await unanswered(r.id))) continue;
      const age = now.getTime() - r.createdAt.getTime();
      if (age >= EXPIRE_AFTER_MS) {
        if (await expireRequest(r, now)) out.expired++;
        continue;
      }
      if (age >= MORE_AFTER_MS[r.timingType === "on_call" ? "on_call" : "standard"] && !(await done(r.id, "auto_more_invited"))) {
        if (await askMore(r)) out.more++;
        continue;
      }
      if ((await inviteCount(r.id)) === 0 && !(await done(r.id, "auto_widened"))) {
        if (await widen(r)) out.widened++;
      }
    } catch (err) {
      logger.warn({ err: String(err), requestId: r.id }, "public request follow-up failed");
    }
  }
  return out;
}

/** Step 1: nobody matched in the area: the category in any area. */
async function widen(r: Req): Promise<boolean> {
  if (!(await claim(r.id, "auto_widened"))) return false;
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
  return true;
}

/** Step 2: no answer yet: the next batch, and the customer hears that Hasi is still looking (only when someone new was asked). */
export async function askMore(r: Req): Promise<boolean> {
  if (!(await claim(r.id, "auto_more_invited"))) return false;
  let n = await inviteMoreProviders(r.id);
  if (n === 0) n = await inviteMoreProviders(r.id, { anyArea: true });
  if (n === 0) {
    // Nobody new was invited: "we sent it to more providers" would not be true, so the customer is not told
    // (Hasi Check nice-to-have 4); Hasi admins can invite someone by hand.
    await notifyAdmin({
      eventKey: `public-followup:more-none:${r.id}`,
      title: "Nobody can be invited for a request",
      body: `${r.requestNumber}: no provider has answered in 48 hours and no other active provider of the category could be invited. Invite one by hand (match suggestions on the request), or Hasi closes it after 7 days and tells the customer.`,
      linkPath: `/admin/requests/${r.id}`, type: "quote",
    });
    logger.info({ requestId: r.id }, "public request: nobody more to invite; customer not told");
    return true;
  }
  const lang = r.preferredLanguage === "es" ? "es" : "en";
  const base = await publicUrl();
  if (r.email?.includes("@") && r.statusToken) {
    const mail = requestMoreProvidersEmail(lang, r.requestNumber, `${base}/status/${r.statusToken}`);
    await sendEmail({ to: r.email, ...mail, idempotencyKey: `public-followup:more:${r.id}` });
  }
  await customerSender(r.id, {
    eventKey: `public-followup:more:${r.id}`, title: "We're asking more providers",
    body: `No provider has answered ${r.requestNumber} yet, so we sent it to more providers.`,
  });
  logger.info({ requestId: r.id, invited: n }, "public request: more providers invited");
  return true;
}

/** Step 3: seven days without an answer: closed first (the claim), then the customer told with a "send it again" link. */
export async function expireRequest(r: Req, now: Date): Promise<boolean> {
  const closed = await claim(r.id, "auto_expired", async (tx) => {
    const [u] = await tx.update(customerRequestsTable).set({ status: "cancelled", updatedAt: now })
      .where(and(eq(customerRequestsTable.id, r.id), inArray(customerRequestsTable.status, OPEN), NO_ANSWER(r.id)))
      .returning({ id: customerRequestsTable.id });
    if (!u) return false;
    await tx.insert(requestStatusHistoryTable).values({
      id: generateId(), requestId: r.id, status: "cancelled", changedBy: "system",
      notes: "Closed automatically: no provider answered within 7 days. The customer was told and can send it again.",
    });
    await tx.update(requestProviderInvitesTable).set({ status: "expired" })
      .where(and(eq(requestProviderInvitesTable.requestId, r.id), eq(requestProviderInvitesTable.status, "pending")));
    return true;
  });
  if (!closed) return false;
  const lang = r.preferredLanguage === "es" ? "es" : "en";
  const againUrl = `${await publicUrl()}/request?category=${encodeURIComponent(r.categoryId)}`;
  if (r.email?.includes("@")) {
    const mail = requestExpiredEmail(lang, r.requestNumber, againUrl);
    await sendEmail({ to: r.email, ...mail, idempotencyKey: `public-followup:expired:${r.id}` });
  }
  // The request is cancelled now; this one message still goes out (push and the WhatsApp mirror).
  await customerSender(r.id, {
    eventKey: `public-followup:expired:${r.id}`, title: "Your request was closed",
    body: `No provider answered ${r.requestNumber} within 7 days, so we closed it. Send it again: ${againUrl}`,
  }, { closed: true });
  await notifyAdmin({
    eventKey: `public-followup:expired:${r.id}`, title: "Request closed: nobody answered",
    body: `${r.requestNumber}: no provider answered within 7 days, so Hasi closed it and told the customer (with a link to send it again). Nothing to do.`,
    linkPath: `/admin/requests/${r.id}`, type: "quote",
  });
  logger.info({ requestId: r.id }, "public request closed after 7 days without an answer");
  return true;
}

const backlogListed = new Set<string>();

/**
 * D1: requests made before the cut-off are never followed up by Hasi. Those still open and unanswered are
 * listed once for Hasi admins (one notice bell), so a person decides about them.
 */
async function listBacklogOnce(since: Date, requestIds?: string[]): Promise<void> {
  const eventKey = `public-followup:backlog:${since.toISOString()}`;
  if (backlogListed.has(eventKey)) return;
  const [seen] = (await pool.query("SELECT 1 FROM notifications WHERE event_key = $1 LIMIT 1", [eventKey])).rows;
  if (seen) { backlogListed.add(eventKey); return; }
  const rows = await db.select({ id: customerRequestsTable.id, number: customerRequestsTable.requestNumber }).from(customerRequestsTable).where(and(
    ...openReleased(),
    lt(customerRequestsTable.createdAt, since),
    ...(requestIds ? [inArray(customerRequestsTable.id, requestIds)] : []),
    sql`NOT EXISTS (SELECT 1 FROM provider_responses p WHERE p.request_id = ${customerRequestsTable.id} AND p.status IN ('submitted', 'approved', 'selected'))`,
    sql`NOT EXISTS (SELECT 1 FROM on_call_responses o WHERE o.request_id = ${customerRequestsTable.id} AND o.response_type <> 'declined')`,
  )).orderBy(customerRequestsTable.createdAt).limit(1000);
  backlogListed.add(eventKey);
  if (!rows.length) return;
  const shown = rows.slice(0, 40).map((x) => x.number).join(", ");
  await notifyAdmin({
    eventKey,
    title: "Older requests without an answer",
    body: `${rows.length} open request${rows.length === 1 ? "" : "s"} from before the automatic follow-up started still ${rows.length === 1 ? "has" : "have"} no provider answer. Hasi leaves ${rows.length === 1 ? "it" : "them"} as ${rows.length === 1 ? "it is" : "they are"} (no reminder, no automatic close): ${shown}${rows.length > 40 ? ` and ${rows.length - 40} more` : ""}. Follow up or close ${rows.length === 1 ? "it" : "them"} by hand.`,
    linkPath: "/admin/requests", type: "quote",
  });
}

/** Tests: what a request's follow-up recorded. */
export async function followUpSteps(requestId: string): Promise<string[]> {
  const rows = await db.select({ t: requestOpportunityEventsTable.eventType }).from(requestOpportunityEventsTable)
    .where(and(eq(requestOpportunityEventsTable.requestId, requestId), sql`${requestOpportunityEventsTable.eventType} LIKE 'auto_%'`));
  return rows.map((x) => x.t);
}
