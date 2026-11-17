/**
 * Hands-off offers (Michael, 17 Nov 2026: "Hasi staff do nothing for Lucha jobs", part 1).
 *
 * Per organization (`direct_client_organizations.hands_off`, set by a Hasi admin). When it is on, a case
 * visit that is a draft without a live invite (a new case, a corrective visit after not_fixed, a reopened
 * case, the new visit after Lucha released a provider, or a visit whose provider declined) is offered by
 * Hasi itself to ONE provider at a time, through the same invite an admin sends (lib/directInvite: invite
 * row, draft → invited, the provider's bell, email and WhatsApp job card with Accept / Decline).
 *
 * Who and in what order: the night dispatch list and ranking (lib/orgNightDispatch `rankCandidates`)
 * without the night-call consent: the organization's enabled providers, Direct-approved, a provider
 * account, a verified WhatsApp number, not paused, not on another urgent job; the provider already on the
 * draft (e.g. the same provider for a corrective visit) first, then Lucha's preferred provider, then area,
 * past jobs of the trade, fewest open jobs. Never someone already offered this visit (declined, expired or
 * withdrawn), who declined it on a night call, or whom Lucha released from this case.
 *
 * Timeout: no answer within the urgency's time → the invite is withdrawn through the admin's remove-invite
 * path (the provider's card then answers "That job is not open for you anymore"; inside the 24-hour window
 * they are told so) and the next provider gets it. Accepting (WhatsApp, portal, night call) is the existing
 * race-safe accept and ends the sequence.
 *
 * Night (NIGHT_DISPATCH_HOURS, default 17:00–08:00): no WhatsApp offers; urgent visits go to the existing
 * night calls (which, for hands-off organizations, also take a draft from before the window), the rest
 * wait until the window ends.
 *
 * Nobody (left): `escalation.raised` {reason: dispatch_exhausted} with a `no_provider` staff action for
 * Lucha's property manager, and a notice-only bell for Hasi admins. Hasi does not offer the visit again by
 * itself after that (an offer from Lucha's coordinator still can).
 *
 * The record of an offer is its case event: `offer.sent` (uniqueKey `offer.sent:wa:<inviteId>`, data
 * providerDisplayName, channel whatsapp, visitId, providerId), closed by `offer.declined`, `offer.expired`
 * or `offer.withdrawn` (uniqueKey `offer.closed:wa:<inviteId>`). An accepted offer is followed by
 * `provider.confirmed` from the case sync as before.
 *
 * Settings (environment): HANDS_OFF_OFFER_MINUTES_URGENT (15), HANDS_OFF_OFFER_MINUTES_PRIORITY (60),
 * HANDS_OFF_OFFER_MINUTES_ROUTINE (240), HANDS_OFF_MAX_OFFERS (10 providers per visit).
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import {
  db, pool, directAssignmentAuditTable, directAssignmentInvitesTable, directAssignmentsTable, directCasesTable, providerProfilesTable,
  type DirectCase,
} from "@workspace/db";
import { appendCaseEvent, caseVisits, currentVisit } from "./orgCases";
import { isNight, nightDispatchSettings, rankCandidates } from "./orgNightDispatch";
import { inviteProvidersDb, notifyInvited, removePendingInvite } from "./directInvite";
import { requireStaffAction } from "./orgStaffActions";
import { masked } from "./customerPrivacy";
import { notifyAdmin } from "./notify";
import { generateId } from "./tokens";
import { logger } from "./logger";

type Assignment = typeof directAssignmentsTable.$inferSelect;
type Invite = typeof directAssignmentInvitesTable.$inferSelect;
const ACTOR = "system:hands_off";

// ─── Settings ────────────────────────────────────────────────────────────────

export interface HandsOffSettings { timeoutMs: { urgent: number; priority: number; routine: number }; maxOffers: number }

const minutes = (v: string | undefined, fallback: number) => {
  const n = Number(v);
  return (Number.isFinite(n) && n > 0 ? n : fallback) * 60_000;
};

export function handsOffSettings(): HandsOffSettings {
  const max = Number(process.env.HANDS_OFF_MAX_OFFERS);
  return {
    timeoutMs: {
      urgent: minutes(process.env.HANDS_OFF_OFFER_MINUTES_URGENT, 15),
      priority: minutes(process.env.HANDS_OFF_OFFER_MINUTES_PRIORITY, 60),
      routine: minutes(process.env.HANDS_OFF_OFFER_MINUTES_ROUTINE, 240),
    },
    maxOffers: Number.isInteger(max) && max > 0 ? max : 10,
  };
}

const timeoutFor = (urgency: string, s: HandsOffSettings) => s.timeoutMs[(["urgent", "priority"].includes(urgency) ? urgency : "routine") as "urgent" | "priority" | "routine"];

/** Hands-off is on for this organization (and the organization is active). */
export async function handsOffOn(orgId: string | null | undefined): Promise<boolean> {
  if (!orgId) return false;
  const r = await pool.query("SELECT hands_off, is_active FROM direct_client_organizations WHERE id = $1", [orgId]);
  const o = r.rows[0] as { hands_off?: boolean; is_active?: boolean } | undefined;
  return o?.hands_off === true && o.is_active !== false;
}

// ─── The record of offers (case events) ──────────────────────────────────────

interface Offer { inviteId: string; providerId: string | null; name: string | null; closed: boolean; invite: Invite | null }

const SENT = "offer.sent:wa:";
const closedKey = (inviteId: string) => `offer.closed:wa:${inviteId}`;

async function offersOf(caseId: string, visitId: string): Promise<Offer[]> {
  const rows = (await pool.query(
    `SELECT substr(e.unique_key, ${SENT.length + 1}) AS invite_id, e.data,
            EXISTS (SELECT 1 FROM direct_case_events x WHERE x.unique_key = 'offer.closed:wa:' || substr(e.unique_key, ${SENT.length + 1})) AS closed
       FROM direct_case_events e
      WHERE e.case_id = $1 AND e.type = 'offer.sent' AND e.unique_key LIKE '${SENT}%' AND e.data->>'visitId' = $2
      ORDER BY e.sequence`, [caseId, visitId])).rows as { invite_id: string; data: Record<string, unknown>; closed: boolean }[];
  const ids = rows.map((r) => r.invite_id);
  const invites = ids.length ? await db.select().from(directAssignmentInvitesTable).where(inArray(directAssignmentInvitesTable.id, ids)) : [];
  return rows.map((r) => ({
    inviteId: r.invite_id,
    providerId: typeof r.data.providerId === "string" ? r.data.providerId : null,
    name: typeof r.data.providerDisplayName === "string" ? r.data.providerDisplayName : null,
    closed: r.closed,
    invite: invites.find((i) => i.id === r.invite_id) ?? null,
  }));
}

async function escalated(visitId: string): Promise<boolean> {
  const r = await pool.query("SELECT 1 FROM direct_case_events WHERE unique_key = $1 LIMIT 1", [`escalation.raised:dispatch_exhausted:${visitId}`]);
  return (r.rowCount ?? 0) > 0;
}

/** Providers never offered this visit again: already offered, declined it on a night call, or released by Lucha from this case. */
async function excludedProviders(c: DirectCase, a: Assignment, offers: Offer[]): Promise<Set<string>> {
  const out = new Set<string>();
  for (const o of offers) if (o.providerId) out.add(o.providerId);
  const invited = await db.select({ p: directAssignmentInvitesTable.providerId }).from(directAssignmentInvitesTable).where(eq(directAssignmentInvitesTable.assignmentId, a.id));
  for (const i of invited) out.add(i.p);
  const night = await pool.query(
    "SELECT DISTINCT provider_id FROM direct_case_calls WHERE assignment_id = $1 AND direction = 'night_dispatch' AND result = 'decline' AND provider_id IS NOT NULL", [a.id]);
  for (const r of night.rows as { provider_id: string }[]) out.add(r.provider_id);
  const released = await pool.query(
    `SELECT DISTINCT v.assigned_provider_id FROM direct_assignments v
      WHERE v.case_id = $1 AND v.assigned_provider_id IS NOT NULL
        AND EXISTS (SELECT 1 FROM direct_assignment_audit x WHERE x.assignment_id = v.id AND x.action = 'org_provider_released')`, [c.id]);
  for (const r of released.rows as { assigned_provider_id: string }[]) out.add(r.assigned_provider_id);
  return out;
}

// ─── Closing offers ──────────────────────────────────────────────────────────

/**
 * Looks at one open offer: records a decline or a withdrawal (the invite was removed or someone else
 * took the visit), withdraws it when nobody answered in time, or reports it as still live.
 */
async function settleOffer(c: DirectCase, a: Assignment, o: Offer, now: Date, s: HandsOffSettings, manage: boolean): Promise<"live" | "expired" | "closed" | "accepted"> {
  const base = { providerDisplayName: o.name, channel: "whatsapp", visitId: a.id };
  const inv = o.invite;
  if (inv?.status === "accepted") return "accepted";
  if (inv?.status === "declined") {
    await appendCaseEvent(c.id, { type: "offer.declined", data: base, actorKind: "provider", actorId: inv.providerId, uniqueKey: closedKey(o.inviteId) });
    return "closed";
  }
  const cancelled = a.status === "cancelled" || !!c.cancelledAt;
  if (!inv || inv.status !== "invited" || cancelled) {
    const reason = cancelled ? "cancelled" : inv ? "taken" : "removed";
    await appendCaseEvent(c.id, { type: "offer.withdrawn", data: { ...base, reason }, uniqueKey: closedKey(o.inviteId) });
    return "closed";
  }
  const timeout = timeoutFor(c.urgency, s);
  if (!manage || now.getTime() - inv.invitedAt.getTime() < timeout) return "live";
  // Nobody answered in time: withdraw it the way an admin removes an invite (race-safe against an accept).
  const r = await removePendingInvite(a.id, inv.id, {
    actor: ACTOR, actorRole: "system",
    description: (pid) => `Hands-off offer to provider ${pid} withdrawn: no answer within ${Math.round(timeout / 60_000)} min`,
  });
  if (r.kind !== "ok") {
    const [again] = await db.select().from(directAssignmentInvitesTable).where(eq(directAssignmentInvitesTable.id, inv.id)).limit(1);
    return again?.status === "accepted" ? "accepted" : "live";
  }
  await appendCaseEvent(c.id, { type: "offer.expired", data: { ...base, reason: "no_answer" }, uniqueKey: closedKey(o.inviteId) });
  await tellProviderClosed(inv.providerId, a.assignmentNumber);
  logger.info({ caseId: c.id, visitId: a.id, inviteId: inv.id }, "hands-off offer expired");
  return "expired";
}

/** Inside WhatsApp's 24-hour window: "HD-0012: That job is not open for you anymore." (no paid template). */
async function tellProviderClosed(providerId: string, number: string): Promise<void> {
  try {
    const { whatsappEnabled } = await import("./whatsapp/config");
    if (!whatsappEnabled()) return;
    const { providerWaContact, verifiedProviderNumber } = await import("./orgCalls");
    const num = await verifiedProviderNumber(providerId);
    const contact = await providerWaContact(providerId, num?.digits);
    const { sendText, windowOpen } = await import("./whatsapp/cloudApi");
    if (!contact || !windowOpen(contact.lastInboundAt)) return;
    const { t } = await import("./whatsapp/bot/messages");
    await sendText(contact.waId, `${number}: ${t(contact.language, "dj.not_found")}`);
  } catch (err) {
    logger.warn({ err: String(err) }, "hands-off: WhatsApp text to the provider failed");
  }
}

// ─── Sending an offer ────────────────────────────────────────────────────────

class Skip extends Error {}
const DECLINED_NOTE = "The provider declined; the visit goes back to draft for the next provider (hands-off)";

/**
 * Offers the visit to one provider through the admin invite path, holding the visit row so two workers
 * (or a worker and an accept) never both act. A visit whose provider declined goes back to draft first.
 * Returns the invite id, or null when the visit is no longer free to offer.
 */
async function sendOffer(c: DirectCase, a: Assignment, p: { id: string; displayName: string }): Promise<string | null> {
  let inviteId: string | null = null;
  try {
    await db.transaction(async (tx) => {
      const locked = (await tx.execute(sql`SELECT status, assigned_provider_id FROM direct_assignments WHERE id = ${a.id} FOR UPDATE`)).rows as { status: string; assigned_provider_id: string | null }[];
      const row = locked[0];
      if (!row) throw new Skip();
      if (row.status === "declined") {
        await tx.update(directAssignmentsTable).set({ status: "draft", assignedProviderId: null }).where(eq(directAssignmentsTable.id, a.id));
        await tx.insert(directAssignmentAuditTable).values({
          id: generateId(), assignmentId: a.id, actor: ACTOR, actorRole: "system", action: "hands_off_reoffer", description: DECLINED_NOTE,
        });
      } else if (row.status !== "draft") {
        throw new Skip();
      } else if (row.assigned_provider_id && row.assigned_provider_id !== p.id) {
        // The provider on the draft (e.g. the same provider for a corrective visit) is not the one offered now.
        await tx.update(directAssignmentsTable).set({ assignedProviderId: null }).where(eq(directAssignmentsTable.id, a.id));
      }
      const live = await tx.select({ id: directAssignmentInvitesTable.id }).from(directAssignmentInvitesTable)
        .where(and(eq(directAssignmentInvitesTable.assignmentId, a.id), eq(directAssignmentInvitesTable.status, "invited"))).limit(1);
      if (live.length) throw new Skip();
      const r = await inviteProvidersDb(tx, a.id, [p.id], { actor: ACTOR, actorRole: "system" });
      if (r.kind !== "ok" || r.newProviders.length === 0) throw new Skip();
      const [inv] = await tx.select({ id: directAssignmentInvitesTable.id }).from(directAssignmentInvitesTable)
        .where(and(eq(directAssignmentInvitesTable.assignmentId, a.id), eq(directAssignmentInvitesTable.providerId, p.id))).limit(1);
      // The offer's record goes in before the invite commits: an offer is never left untracked.
      await appendCaseEvent(c.id, {
        type: "offer.sent", data: { providerDisplayName: masked(p.displayName), channel: "whatsapp", visitId: a.id, providerId: p.id },
        uniqueKey: `${SENT}${inv.id}`,
      });
      inviteId = inv.id;
    });
  } catch (err) {
    if (err instanceof Skip) return null;
    throw err;
  }
  if (inviteId) {
    await notifyInvited(a.id, [p.id]);
    logger.info({ caseId: c.id, visitId: a.id, inviteId }, "hands-off offer sent");
  }
  return inviteId;
}

export type OfferNext =
  | { kind: "offered"; providerId: string; inviteId: string }
  | { kind: "night" } | { kind: "waiting" } | { kind: "exhausted" } | { kind: "done" }
  | { kind: "none" } | { kind: "already_offered" } | { kind: "changed" };

/** Offers the visit to the next provider (or `providerId`). `force` (Lucha's coordinator asked): no night wait, no limit, no escalation. */
async function offerNext(c: DirectCase, a: Assignment, now: Date, s: HandsOffSettings, opts: { providerId?: string | null; force?: boolean } = {}): Promise<OfferNext> {
  if (!opts.force) {
    if (isNight(now, nightDispatchSettings())) return { kind: "night" };
    if (await escalated(a.id)) return { kind: "done" };
    const dialing = await pool.query("SELECT 1 FROM direct_case_calls WHERE assignment_id = $1 AND direction = 'night_dispatch' AND status = 'dialing' LIMIT 1", [a.id]);
    if (dialing.rowCount) return { kind: "waiting" };
  }
  const offers = await offersOf(c.id, a.id);
  const exclude = await excludedProviders(c, a, offers);
  let target: { id: string; displayName: string };
  if (opts.providerId) {
    if (exclude.has(opts.providerId)) return { kind: "already_offered" };
    const [p] = await db.select({ id: providerProfilesTable.id, displayName: providerProfilesTable.displayName }).from(providerProfilesTable)
      .where(eq(providerProfilesTable.id, opts.providerId)).limit(1);
    if (!p) return { kind: "none" };
    target = p;
  } else {
    if (!opts.force && offers.length >= s.maxOffers) return (await exhausted(c, a, offers.length), { kind: "exhausted" });
    const next = (await rankCandidates(c, a, exclude, { nightCalls: false, first: a.assignedProviderId }))[0];
    if (!next) {
      if (opts.force) return { kind: "none" };
      await exhausted(c, a, offers.length);
      return { kind: "exhausted" };
    }
    target = next;
  }
  const inviteId = await sendOffer(c, a, target);
  return inviteId ? { kind: "offered", providerId: target.id, inviteId } : { kind: "changed" };
}

/** Nobody (left): escalation for Lucha with a staff action for the property manager; a notice for Hasi admins. Once per visit. */
async function exhausted(c: DirectCase, a: Assignment, offered: number): Promise<void> {
  if (await escalated(a.id)) return;
  const text = offered === 0
    ? "No provider on Lucha's list can be offered this job (none is eligible or all were asked before)."
    : `Hasi offered this job on WhatsApp to ${offered} provider${offered === 1 ? "" : "s"} one by one and nobody accepted.`;
  const { action } = await requireStaffAction(c, { kind: "no_provider", subjectKey: `no_provider:${a.id}`, visitId: a.id, data: { text, offered } });
  const e = await appendCaseEvent(c.id, {
    type: "escalation.raised",
    data: {
      reason: "dispatch_exhausted", visitId: a.id, offered, channel: "whatsapp", staffActionId: action.id,
      ...(action.assignedLuchaUserId ? { forLuchaUserIds: [action.assignedLuchaUserId] } : {}),
    },
    uniqueKey: `escalation.raised:dispatch_exhausted:${a.id}`,
  });
  if (!e) return;
  await notifyAdmin({
    eventKey: `hands-off-exhausted:${a.id}`, title: "Nobody took a Lucha job",
    body: `${a.assignmentNumber} (${a.propertyName}): ${offered === 0 ? "no provider on Lucha's list could be offered it" : `offered to ${offered} provider${offered === 1 ? "" : "s"} on WhatsApp, nobody accepted`}. Lucha's property manager decides the next step; nothing to do here.`,
    linkPath: `/admin/direct/assignments/${a.id}`, type: "quote",
  });
}

// ─── One step for one visit ──────────────────────────────────────────────────

export type StepResult = { result: "offered" | "waiting" | "night" | "exhausted" | "manual" | "done"; expired: number };

/**
 * Moves one visit on: records declines and withdrawals of its offers, withdraws an offer nobody answered
 * in time, then offers the visit to the next provider (or raises dispatch_exhausted). With hands-off off,
 * the case closed or blocked, or the visit no longer the case's current one, it only records what
 * happened to its offers.
 */
export async function stepHandsOff(visitId: string, now = new Date(), s = handsOffSettings()): Promise<StepResult> {
  const load = async () => {
    const [a] = await db.select().from(directAssignmentsTable).where(eq(directAssignmentsTable.id, visitId)).limit(1);
    const [c] = a?.caseId ? await db.select().from(directCasesTable).where(eq(directCasesTable.id, a.caseId)).limit(1) : [];
    return { a, c };
  };
  let { a, c } = await load();
  if (!a || !c) return { result: "done", expired: 0 };
  const on = await handsOffOn(c.orgId);
  const current = currentVisit(await caseVisits(c.id))?.id === a.id;
  const manage = on && current && !c.cancelledAt && !c.blockedReason;
  let live = false, expired = 0, accepted = false;
  for (const o of (await offersOf(c.id, a.id)).filter((x) => !x.closed)) {
    const r = await settleOffer(c, a, o, now, s, manage);
    if (r === "live") live = true;
    if (r === "expired") expired++;
    if (r === "accepted") accepted = true;
  }
  if (!manage || accepted) return { result: "done", expired };
  if (live) return { result: "waiting", expired };
  ({ a, c } = await load());
  if (a.status === "invited") return { result: "manual", expired }; // a person invited someone by hand
  if (a.status !== "draft" && a.status !== "declined") return { result: "done", expired };
  if (a.status === "declined" && isNight(now, nightDispatchSettings())) {
    // Back to draft at once, so tonight's calls can take an urgent one (the offers wait for the morning).
    await db.transaction(async (tx) => {
      const [u] = await tx.update(directAssignmentsTable).set({ status: "draft", assignedProviderId: null })
        .where(and(eq(directAssignmentsTable.id, a.id), eq(directAssignmentsTable.status, "declined"))).returning({ id: directAssignmentsTable.id });
      if (u) await tx.insert(directAssignmentAuditTable).values({ id: generateId(), assignmentId: a.id, actor: ACTOR, actorRole: "system", action: "hands_off_reoffer", description: DECLINED_NOTE });
    });
    return { result: "night", expired };
  }
  const r = await offerNext(c, a, now, s);
  const result = r.kind === "offered" ? "offered" : r.kind === "night" ? "night" : r.kind === "exhausted" ? "exhausted" : r.kind === "waiting" ? "waiting" : "done";
  return { result, expired };
}

// ─── The tick (15 s case loop) ───────────────────────────────────────────────

/** Offers and follows up the visits of hands-off organizations; records what happened to open offers anywhere. */
export async function handsOffTick(now = new Date(), opts: { orgId?: string } = {}): Promise<{ offered: number; expired: number; exhausted: number }> {
  const s = handsOffSettings();
  const ids = new Set<string>();
  const org = opts.orgId ? "AND c.org_id = $1" : "";
  const params = opts.orgId ? [opts.orgId] : [];
  const ready = await pool.query(
    `SELECT a.id FROM direct_assignments a
       JOIN direct_cases c ON c.id = a.case_id
       JOIN direct_client_organizations o ON o.id = c.org_id
      WHERE o.hands_off AND o.is_active AND c.cancelled_at IS NULL AND c.blocked_reason IS NULL
        AND a.status IN ('draft', 'invited', 'declined') ${org}
      ORDER BY a.created_at LIMIT 500`, params);
  for (const r of ready.rows as { id: string }[]) ids.add(r.id);
  // Open offers (not closed, not accepted) of the last two weeks, wherever they stand now.
  const open = await pool.query(
    `SELECT DISTINCT e.data->>'visitId' AS id FROM direct_case_events e
       JOIN direct_cases c ON c.id = e.case_id
      WHERE e.type = 'offer.sent' AND e.unique_key LIKE '${SENT}%' AND e.occurred_at > now() - interval '14 days' ${org}
        AND NOT EXISTS (SELECT 1 FROM direct_case_events x WHERE x.unique_key = 'offer.closed:wa:' || substr(e.unique_key, ${SENT.length + 1}))
        AND NOT EXISTS (SELECT 1 FROM direct_assignment_invites i WHERE i.id = substr(e.unique_key, ${SENT.length + 1}) AND i.status = 'accepted')
      LIMIT 500`, params);
  for (const r of open.rows as { id: string | null }[]) if (r.id) ids.add(r.id);

  let offered = 0, expiredN = 0, exhaustedN = 0;
  for (const id of ids) {
    try {
      const r = await stepHandsOff(id, now, s);
      expiredN += r.expired;
      if (r.result === "offered") offered++;
      if (r.result === "exhausted") exhaustedN++;
    } catch (err) {
      logger.error({ err, assignmentId: id }, "hands-off step failed");
    }
  }
  return { offered, expired: expiredN, exhausted: exhaustedN };
}

// ─── Lucha's coordinator: offer_next_provider ────────────────────────────────

/**
 * The coordinator's offer_next_provider (an approved or routine proposal) on a hands-off organization:
 * Hasi sends the offer at once (the named provider, or the next one in the ranking), whatever the hour.
 */
export async function offerFromProposal(c: DirectCase, visitId: string, providerId: string | null): Promise<{ ok: true; result: Record<string, unknown> } | { ok: false; reason: string }> {
  const [a] = await db.select().from(directAssignmentsTable).where(eq(directAssignmentsTable.id, visitId)).limit(1);
  if (!a || a.status !== "draft") return { ok: false, reason: "The visit changed meanwhile." };
  const r = await offerNext(c, a, new Date(), handsOffSettings(), { providerId, force: true });
  if (r.kind === "offered") return { ok: true, result: { visitId: a.id, providerId: r.providerId, handledBy: "hasi_hands_off" } };
  if (r.kind === "already_offered") return { ok: false, reason: "That provider was already offered this visit." };
  if (r.kind === "none") return { ok: false, reason: "No other provider on Lucha's list can be offered this job now (all were offered, or none has a verified WhatsApp number)." };
  return { ok: false, reason: "The visit changed meanwhile." };
}

/** For bells: the line that replaces "send it" when Hasi offers the visit by itself. */
export const HANDS_OFF_NOTICE = "Hasi offers it to providers by itself (hands-off); nothing to do.";
