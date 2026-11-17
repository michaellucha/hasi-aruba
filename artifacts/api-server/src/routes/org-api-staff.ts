/**
 * Lucha ↔ Hasi server API, staff actions, decisions and context (contract hasi-lucha-v1, tags Staff,
 * Decisions and Coordination):
 *   POST /cases/:caseId/staff-actions/:actionId      complete or reassign a staff action (lib/orgStaffActions)
 *   POST /cases/:caseId/scope-decisions/:scopeId     approve / decline extra work a provider asked for
 *                                                    (scopeId = the labour price change request; the admin path)
 *   POST /cases/:caseId/handover-decisions           keep the provider, or release them (visit cancelled
 *                                                    through the admin cancel path, a new draft visit for a new offer)
 *   GET  /cases/:caseId/context                      everything Lucha's coordinator may see for the case
 *
 * Mounted inside routes/org-api.ts (auth, signature, replay and Idempotency-Key already applied).
 * Never in a response: a provider's phone or email, Hasi's fee, the provider's earnings, access codes
 * or guest data.
 */
import { Router, type Request, type Response } from "express";
import { and, asc, desc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import {
  db, directAssignmentAuditTable, directAssignmentsTable, directCaseStaffActionsTable, directCasesTable, directEntryApprovalsTable,
  directJobReceiptsTable, directLabourPriceRequestsTable, jobConversationsTable, jobMessageAttachmentsTable, jobMessagesTable,
  orgAccountsTable, providerProfilesTable, type DirectCase,
} from "@workspace/db";
import { orgApiError, type OrgApiRequest } from "../lib/orgApi";
import {
  apiActorOf, apiActorTag, appendCaseEvent, caseView, caseVisits, checkStaffActor, currentVisit, insertCaseVisit, parseMedia, shortLink, stageFor,
  type ApiActor,
} from "../lib/orgCases";
import { stateOf, syncCase } from "../lib/orgCaseSync";
import {
  openStaffActions, reassignStaffAction, resolveOpenStaffActions, resolveStaffAction, staffActionSettled, staffActionView, staffMayTake,
  type StaffActionKind,
} from "../lib/orgStaffActions";
import {
  PcrConflictError, PcrNotFoundError, PcrTerminalStateError, approveLabourPriceRequest, rejectLabourPriceRequest,
} from "../lib/directLabourPriceRequests";
import { cancelDirectAssignment } from "../lib/directCancel";
import { appointmentInstant } from "../lib/orgOccupancy";
import { masked } from "../lib/customerPrivacy";
import { publishJobEvent } from "../lib/chatService";
import { notifyAdmin } from "../lib/notify";
import { generateId } from "../lib/tokens";

const router = Router();

const orgOf = (req: Request) => (req as OrgApiRequest).orgApi.orgId;
const bad = (res: Response, message: string, details?: unknown) => orgApiError(res, 400, "invalid", message, details);
const str = (v: unknown, max: number): v is string => typeof v === "string" && v.trim().length > 0 && v.length <= max;
const optText = (v: unknown, max: number) => v === undefined || v === null || (typeof v === "string" && v.length <= max);
const text = (v: unknown) => (typeof v === "string" && v.trim() ? masked(v.trim())! : null);

async function orgCase(req: Request): Promise<DirectCase | null> {
  const [c] = await db.select().from(directCasesTable)
    .where(and(eq(directCasesTable.id, String(req.params.caseId)), eq(directCasesTable.orgId, orgOf(req)))).limit(1);
  return c ?? null;
}
const fresh = async (caseId: string) => (await db.select().from(directCasesTable).where(eq(directCasesTable.id, caseId)).limit(1))[0];

/** Actor + case + home scope, shared by the three writes. Sends the error and returns null when refused. */
async function caseAndActor(req: Request, res: Response): Promise<{ c: DirectCase; actor: ApiActor; b: Record<string, any> } | null> {
  const b = (req.body ?? {}) as Record<string, any>;
  const actor = apiActorOf(b.actor);
  if (!actor) { bad(res, "actor needs luchaUserId and displayName."); return null; }
  if (!optText(b.reason, 1000)) { bad(res, "reason: at most 1000 characters."); return null; }
  if (!optText(b.note, 1000)) { bad(res, "note: at most 1000 characters."); return null; }
  const c = await orgCase(req);
  if (!c) { orgApiError(res, 404, "not_found", "No such case."); return null; }
  if (!(await checkStaffActor(orgOf(req), actor.luchaUserId, c.externalPropertyId))) {
    orgApiError(res, 403, "forbidden", "This person is not on the staff list for this home.");
    return null;
  }
  return { c, actor, b };
}

// ─── POST /cases/:caseId/staff-actions/:actionId ─────────────────────────────
// completed: for a decision Hasi can see (price, verification, scope, handover) only once it was taken
// (409 otherwise, with the endpoint that takes it: silence or a tick never decides); entry requests and
// code changes are closed by the person (entry closed without an approval is told to Hasi admins).
// reassigned: to a listed person with the home and the permission the decision needs.

const DECIDED_ELSEWHERE: Partial<Record<StaffActionKind, (caseId: string, visitId: string | null, refId: string | null) => string>> = {
  price_confirmation: (_c, v) => `The price is not confirmed yet. Confirm it with POST /api/v1/org/visits/${v}/price-confirmation.`,
  verification: (_c, v) => `The work is not verified yet. Verify it with POST /api/v1/org/visits/${v}/verification.`,
  scope_change: (c, _v, r) => `The extra work is not decided yet. Decide it with POST /api/v1/org/cases/${c}/scope-decisions/${r}.`,
  handover: (c) => `The handover is not decided yet. Decide it with POST /api/v1/org/cases/${c}/handover-decisions.`,
};

router.post("/cases/:caseId/staff-actions/:actionId", async (req, res) => {
  const orgId = orgOf(req);
  const b0 = (req.body ?? {}) as Record<string, any>;
  if (!["completed", "reassigned"].includes(b0.result)) return bad(res, "result must be completed or reassigned.");
  if (b0.result === "reassigned" && !str(b0.toLuchaUserId, 100)) return bad(res, "toLuchaUserId is required to reassign.");
  const ok = await caseAndActor(req, res);
  if (!ok) return;
  const { c, actor, b } = ok;
  const [sa] = await db.select().from(directCaseStaffActionsTable)
    .where(and(eq(directCaseStaffActionsTable.id, String(req.params.actionId)), eq(directCaseStaffActionsTable.caseId, c.id))).limit(1);
  if (!sa) return orgApiError(res, 404, "not_found", "No such staff action.");
  if (sa.status !== "open") return orgApiError(res, 409, "conflict", "This staff action is already resolved.", { outcome: sa.outcome });
  const note = text(b.note);
  const kind = sa.kind as StaffActionKind;

  if (b.result === "reassigned") {
    const to = String(b.toLuchaUserId).trim();
    if (to === sa.assignedLuchaUserId) return orgApiError(res, 409, "conflict", "The staff action is already with this person.");
    if (!(await staffMayTake(orgId, c.externalPropertyId, kind, (sa.data ?? {}) as Record<string, unknown>, to))) {
      return orgApiError(res, 403, "forbidden", "The new person is not on the staff list with this home and the permission this decision needs.", { field: "toLuchaUserId" });
    }
    const row = await reassignStaffAction(sa, to, actor, note);
    if (!row) return orgApiError(res, 409, "conflict", "The staff action changed meanwhile; read the case and try again.");
    return res.json({ result: "reassigned", staffAction: staffActionView(row) });
  }

  const [v] = sa.assignmentId ? await db.select().from(directAssignmentsTable).where(eq(directAssignmentsTable.id, sa.assignmentId)).limit(1) : [];
  const elsewhere = DECIDED_ELSEWHERE[kind];
  if (elsewhere) {
    const settled = await staffActionSettled(sa, c, v);
    if (!settled) return orgApiError(res, 409, "conflict", elsewhere(c.id, sa.assignmentId, sa.refId));
    await resolveStaffAction(sa, settled);
  } else {
    if (!(await resolveStaffAction(sa, { outcome: "completed", by: actor.displayName, luchaUserId: actor.luchaUserId, note }))) {
      return orgApiError(res, 409, "conflict", "This staff action is already resolved.");
    }
    await db.insert(directAssignmentAuditTable).values(sa.assignmentId ? [{
      id: generateId(), assignmentId: sa.assignmentId, actor: apiActorTag(actor), actorRole: "org_api", action: `org_staff_action_completed:${kind}`,
      description: `Organization marked done: ${kind.replace(/_/g, " ")}${note ? ` (${note})` : ""}`,
    }] : []).catch(() => {});
    if (kind === "entry_approval") {
      const [approved] = sa.assignmentId ? await db.select({ id: directEntryApprovalsTable.id }).from(directEntryApprovalsTable)
        .where(and(eq(directEntryApprovalsTable.assignmentId, sa.assignmentId), isNull(directEntryApprovalsTable.endedAt))).limit(1) : [];
      if (!approved) {
        notifyAdmin({
          eventKey: `org-api:entry-closed:${sa.id}`,
          title: "Lucha closed an entry request without approving entry",
          body: `Case ${c.id}${v ? ` (${v.assignmentNumber})` : ""}: ${note ?? "no note"}. Entry is not approved; agree another time with Lucha and the provider.`,
          linkPath: sa.assignmentId ? `/admin/direct/assignments/${sa.assignmentId}` : "/admin/direct",
        }).catch(() => {});
      }
    }
  }
  const [after] = await db.select().from(directCaseStaffActionsTable).where(eq(directCaseStaffActionsTable.id, sa.id)).limit(1);
  res.json({ result: "completed", staffAction: staffActionView(after) });
});

// ─── POST /cases/:caseId/scope-decisions/:scopeId ────────────────────────────
// scopeId = the provider's labour price change request on one of the case's visits. Lucha's decision
// runs the admin approve / reject path unchanged (lib/directLabourPriceRequests): approve sets the
// visit's approved labour price to the requested total, as an admin approval does. Approving raises
// what Lucha pays, so it needs canConfirmPrice; declining needs the home in scope.

router.post("/cases/:caseId/scope-decisions/:scopeId", async (req, res) => {
  const orgId = orgOf(req);
  const b0 = (req.body ?? {}) as Record<string, any>;
  if (!["approve", "decline"].includes(b0.decision)) return bad(res, "decision must be approve or decline.");
  const ok = await caseAndActor(req, res);
  if (!ok) return;
  const { c, actor, b } = ok;
  const visits = await caseVisits(c.id);
  const [pcr] = visits.length ? await db.select().from(directLabourPriceRequestsTable)
    .where(and(eq(directLabourPriceRequestsTable.id, String(req.params.scopeId)), inArray(directLabourPriceRequestsTable.assignmentId, visits.map((x) => x.id)))).limit(1) : [];
  if (!pcr) return orgApiError(res, 404, "not_found", "No such scope change on this case.");
  if (b.decision === "approve" && !(await checkStaffActor(orgId, actor.luchaUserId, c.externalPropertyId, { permission: "canConfirmPrice" }))) {
    return orgApiError(res, 403, "forbidden", "Approving extra work changes the price; only staff with canConfirmPrice for this home may approve it.");
  }
  if (c.cancelledAt) return orgApiError(res, 409, "case_closed", "The case is cancelled.");
  if (pcr.status !== "pending") return orgApiError(res, 409, "stale_state", "This scope change is already decided or waiting for the provider's answer.", { status: pcr.status === "rejected" ? "declined" : pcr.status });
  const reason = text(b.reason);
  const by = apiActorTag(actor);
  try {
    const done = b.decision === "approve"
      ? await approveLabourPriceRequest({ assignmentId: pcr.assignmentId, requestId: pcr.id, actor: by, actorRole: "org_api" })
      : await rejectLabourPriceRequest({ assignmentId: pcr.assignmentId, requestId: pcr.id, actor: by, actorRole: "org_api", adminNotes: reason ?? undefined });
    if (!done) return orgApiError(res, 404, "not_found", "No such scope change on this case.");
  } catch (e) {
    if (e instanceof PcrNotFoundError) return orgApiError(res, 404, "not_found", "No such scope change on this case.");
    if (e instanceof PcrConflictError) return orgApiError(res, 409, "stale_state", "This scope change was decided meanwhile.");
    if (e instanceof PcrTerminalStateError) return orgApiError(res, 409, "stale_state", "The visit's work is approved or cancelled; its scope can no longer change.");
    throw e;
  }
  if (reason && b.decision === "approve") {
    await db.insert(directAssignmentAuditTable).values({
      id: generateId(), assignmentId: pcr.assignmentId, actor: by, actorRole: "org_api", action: "org_scope_approved", description: `Organization approved the extra work: ${reason}`,
    });
  }
  const outcome = b.decision === "approve" ? "approved" : "declined";
  await resolveOpenStaffActions(c.id, { kind: "scope_change", refId: pcr.id }, { outcome, by: actor.displayName, luchaUserId: actor.luchaUserId, note: reason });
  const v = visits.find((x) => x.id === pcr.assignmentId);
  notifyAdmin({
    eventKey: `org-api:scope-${outcome}:${pcr.id}`,
    title: b.decision === "approve" ? "Lucha approved extra work" : "Lucha declined extra work",
    body: `${v?.assignmentNumber ?? pcr.assignmentId}: ${masked(pcr.extraWorkDescription)}${reason ? `. ${reason}` : ""}`,
    linkPath: `/admin/direct/assignments/${pcr.assignmentId}`,
  }).catch(() => {});
  res.json({ scopeId: pcr.id, decision: b.decision, status: outcome, case: await caseView(await fresh(c.id)) });
});

// ─── POST /cases/:caseId/handover-decisions ──────────────────────────────────
// keep_provider: recorded; the provider is asked in the job chat to confirm the arrival time.
// released (provider confirmed, work not started): the visit is cancelled through the admin cancel
// path (provider told, access dropped) and a new draft visit with the same agreed price waits for a
// Hasi admin to offer it to another provider; the case is back to received. Started work is a
// controlled handover by a Hasi admin (422 rule): the first provider's report, evidence and charge stay.

const PROVIDER_ON_CASE = ["accepted", "in_progress", "changes_requested", "completion_rejected"];

router.post("/cases/:caseId/handover-decisions", async (req, res) => {
  const b0 = (req.body ?? {}) as Record<string, any>;
  if (!["released", "keep_provider"].includes(b0.decision)) return bad(res, "decision must be released or keep_provider.");
  const ok = await caseAndActor(req, res);
  if (!ok) return;
  const { c, actor, b } = ok;
  if (c.cancelledAt) return orgApiError(res, 409, "case_closed", "The case is cancelled.");
  const visits = await caseVisits(c.id);
  const cur = currentVisit(visits);
  if (!cur || !cur.assignedProviderId || !PROVIDER_ON_CASE.includes(cur.status)) {
    return orgApiError(res, 409, "conflict", "No provider is confirmed on this case now.");
  }
  const reason = text(b.reason);
  const by = apiActorTag(actor);

  if (b.decision === "keep_provider") {
    await db.insert(directAssignmentAuditTable).values({
      id: generateId(), assignmentId: cur.id, actor: by, actorRole: "org_api", action: "org_handover_keep",
      description: `Organization keeps the provider${reason ? `: ${reason}` : ""}`,
    });
    await resolveOpenStaffActions(c.id, { kind: "handover", visitId: cur.id }, { outcome: "keep_provider", by: actor.displayName, luchaUserId: actor.luchaUserId, note: reason });
    if (cur.status === "accepted") {
      publishJobEvent({
        directAssignmentId: cur.id, side: "provider", eventKey: `lucha_keep_provider:${cur.id}:${Date.now()}`,
        body: "Lucha keeps you on this job. Please confirm in this chat when you will arrive.", notificationLevel: "normal",
      }).catch(() => {});
    }
    return res.json({ caseId: c.id, decision: "keep_provider", case: await caseView(await fresh(c.id)) });
  }

  if (cur.status !== "accepted") {
    notifyAdmin({
      eventKey: `org-api:handover-started:${cur.id}:${Date.now()}`,
      title: "Lucha wants to release a provider who started",
      body: `${cur.assignmentNumber}: ${reason ?? "no reason given"}. The work has started: hand it over by hand (ask the provider for a visit report; their evidence and charge stay).`,
      linkPath: `/admin/direct/assignments/${cur.id}`,
    }).catch(() => {});
    return orgApiError(res, 422, "rule", "The provider has started the work: only a Hasi admin can hand it over (their report, evidence and charge are kept). Hasi has been told.");
  }
  await syncCase(c);
  const stage = stageFor(c, cur);
  const releasedProvider = cur.assignedProviderId;
  const done = await cancelDirectAssignment(cur.id, {
    actor: by, actorRole: "org_api", description: `Organization released the provider${reason ? `: ${reason}` : ""}`,
    chatBody: (n) => `Lucha released you from ${n}. Please do not go to the home. Thank you.`,
  });
  if (!done) return orgApiError(res, 409, "conflict", "The visit changed meanwhile; read the case and try again.");
  const made = await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT id FROM direct_cases WHERE id = ${c.id} FOR UPDATE`);
    const visit = await insertCaseVisit(tx, {
      caseId: c.id, orgId: c.orgId, from: cur, kind: cur.visitKind === "corrective" ? "corrective" : "normal",
      followsAssignmentId: cur.followsAssignmentId ?? null, title: cur.title,
      description: `${cur.description}\n\nThe previous provider was released by Lucha${reason ? `: ${reason}` : ""}.`,
      // The agreed price (if any) stays; nothing about money changes.
      labourPrice: cur.labourPrice, assignedProviderId: null, createdBy: `Lucha Portal (${actor.displayName})`, auditActor: by,
      auditDescription: (n) => `${n} created when Lucha released the provider of ${cur.assignmentNumber} (case ${c.id})`,
    });
    await tx.insert(directAssignmentAuditTable).values({
      id: generateId(), assignmentId: cur.id, actor: by, actorRole: "org_api", action: "org_provider_released",
      description: `Organization released the provider${reason ? `: ${reason}` : ""}. New visit ${visit.number} for another provider.`,
    });
    return visit;
  });
  await resolveOpenStaffActions(c.id, { kind: "handover", visitId: cur.id }, { outcome: "released", by: actor.displayName, luchaUserId: actor.luchaUserId, note: reason });
  const [p] = await db.select({ displayName: providerProfilesTable.displayName }).from(providerProfilesTable).where(eq(providerProfilesTable.id, releasedProvider)).limit(1);
  await appendCaseEvent(c.id, {
    type: "provider.released",
    data: { visitId: cur.id, providerId: releasedProvider, providerDisplayName: masked(p?.displayName ?? null), ...(reason ? { reason } : {}), by: actor.displayName, newVisitId: made.id },
    actorKind: "staff", actorId: actor.luchaUserId,
  });
  // The stage event with its reason, marked as told so the 15 s sync does not send a reason-less one.
  const after = await caseView(await fresh(c.id));
  await appendCaseEvent(c.id, {
    type: "case.stage_changed", stateKind: "stage", data: { from: stage, to: after.stage, reason: "provider_released" }, actorKind: "staff", actorId: actor.luchaUserId,
  });
  const view = await caseView(await fresh(c.id));
  await db.update(directCasesTable).set({ syncState: stateOf(view), syncedAt: new Date() }).where(eq(directCasesTable.id, c.id));
  notifyAdmin({
    eventKey: `org-api:provider-released:${cur.id}`,
    title: "Lucha released the provider",
    body: `${cur.assignmentNumber}: ${reason ?? "no reason given"}. Visit ${made.number} is a draft; offer it to another provider.`,
    linkPath: `/admin/direct/assignments/${made.id}`,
  }).catch(() => {});
  res.json({ caseId: c.id, decision: "released", visitId: made.id, case: view });
});

// ─── GET /cases/:caseId/context ──────────────────────────────────────────────
// Contract CaseContext. Built only from what Lucha may see: the Case view, the visit time and due date,
// the job chat with the provider (Hasi's internal notes and access cards left out, contact details
// hidden), completion media and receipts (short links), approvals and open staff actions.

const MESSAGE_LIMIT = 30;
const ACTIVE_STATUSES = ["accepted", "in_progress", "changes_requested", "completion_rejected", "provider_marked_complete"];
const APPROVED = ["admin_approved", "ready_for_invoice", "invoiced"];
const nameOf = (tagged: string | null | undefined) => (tagged?.startsWith("lucha:") ? tagged.replace(/^lucha:\S+\s*/, "") || "Lucha" : "Hasi");

router.get("/cases/:caseId/context", async (req, res) => {
  const c = await orgCase(req);
  if (!c) return orgApiError(res, 404, "not_found", "No such case.");
  const visits = await caseVisits(c.id);
  const view = await caseView(c, visits);
  const cur = currentVisit(visits);
  const ids = visits.map((v) => v.id);

  // Commitments: the provider's visit time and the requested completion date (end of that day, Aruba).
  const arrival = cur && ACTIVE_STATUSES.includes(cur.status) ? appointmentInstant(cur.appointmentDatetime) : null;
  const due = cur?.requestedCompletionDate && /^\d{4}-\d{2}-\d{2}$/.test(cur.requestedCompletionDate.slice(0, 10))
    ? new Date(`${cur.requestedCompletionDate.slice(0, 10)}T23:59:00-04:00`) : null;
  const commitments = {
    ...(arrival ? { arrivalBy: arrival.toISOString() } : {}),
    ...(due && !Number.isNaN(due.getTime()) && cur && !APPROVED.includes(cur.status) && cur.status !== "cancelled" ? { completeBy: due.toISOString() } : {}),
  };

  // Messages: the newest of the case's job chats (oldest first), never internal notes or access cards.
  const convs = ids.length ? await db.select({ id: jobConversationsTable.id, visitId: jobConversationsTable.directAssignmentId }).from(jobConversationsTable)
    .where(and(inArray(jobConversationsTable.directAssignmentId, ids), eq(jobConversationsTable.jobType, "direct"))) : [];
  const msgs = convs.length ? (await db.select().from(jobMessagesTable)
    .where(and(inArray(jobMessagesTable.conversationId, convs.map((x) => x.id)), ne(jobMessagesTable.messageType, "internal_note"),
      ne(jobMessagesTable.messageType, "property_access"), isNull(jobMessagesTable.removedAt)))
    .orderBy(desc(jobMessagesTable.createdAt)).limit(MESSAGE_LIMIT)).reverse() : [];
  const atts = msgs.length ? await db.select().from(jobMessageAttachmentsTable).where(inArray(jobMessageAttachmentsTable.messageId, msgs.map((m) => m.id))) : [];
  const providerIds = [...new Set(visits.map((v) => v.assignedProviderId).filter((x): x is string => Boolean(x)))];
  const providerNames = new Map((providerIds.length ? await db.select({ id: providerProfilesTable.id, displayName: providerProfilesTable.displayName })
    .from(providerProfilesTable).where(inArray(providerProfilesTable.id, providerIds)) : []).map((p) => [p.id, masked(p.displayName)]));
  const orgUserIds = [...new Set(msgs.filter((m) => m.senderType === "org_user" && m.senderUserId).map((m) => m.senderUserId!))];
  const orgNames = new Map((orgUserIds.length ? await db.select({ id: orgAccountsTable.id, name: orgAccountsTable.name }).from(orgAccountsTable)
    .where(inArray(orgAccountsTable.id, orgUserIds)) : []).map((u) => [u.id, masked(u.name)]));
  const messages = await Promise.all(msgs.map(async (m) => {
    const kind = m.senderType === "provider" ? "provider" : m.senderType === "org_user" ? "staff" : "hasi_system";
    const displayName = kind === "provider" ? (providerNames.get(m.senderUserId ?? "") ?? "Provider") : kind === "staff" ? (orgNames.get(m.senderUserId ?? "") ?? "Lucha") : "Hasi";
    return {
      messageId: m.id, author: { kind, displayName }, text: masked(m.body) ?? "",
      attachments: (await Promise.all(atts.filter((x) => x.messageId === m.id).map(async (x) => ({ url: await shortLink(x.storageKey), mediaType: x.mediaType }))))
        .filter((x) => Boolean(x.url)),
      createdAt: m.createdAt.toISOString(), delivery: "delivered",
    };
  }));

  // Evidence: the provider's completion photos, note and receipts per visit.
  const receipts = ids.length ? await db.select().from(directJobReceiptsTable).where(inArray(directJobReceiptsTable.assignmentId, ids)).orderBy(asc(directJobReceiptsTable.createdAt)) : [];
  const evidence: { visitId: string; kind: string; url?: string; note?: string; addedAt: string }[] = [];
  for (const v of visits) {
    if (!v.completionSubmittedAt) continue;
    const at = v.completionSubmittedAt.toISOString();
    for (const m of parseMedia(v.completionImagesJson)) {
      const url = await shortLink(m.url);
      if (url) evidence.push({ visitId: v.id, kind: m.mediaType === "video" ? "video" : "photo", url, addedAt: at });
    }
    if (v.completionDescription?.trim()) evidence.push({ visitId: v.id, kind: "note", note: masked(v.completionDescription.trim())!, addedAt: at });
  }
  for (const r of receipts) {
    const url = r.storageKey ? await shortLink(r.storageKey) : null;
    evidence.push({ visitId: r.assignmentId, kind: "receipt", ...(url ? { url } : {}), note: masked(r.supplier?.trim() || r.description?.trim() || "Receipt")!, addedAt: r.createdAt.toISOString() });
  }

  // Approvals: entry, scope (labour price change requests), price, verification.
  const approvals: { kind: string; visitId: string; status: string; by?: string; at?: string }[] = [];
  const entries = ids.length ? await db.select().from(directEntryApprovalsTable).where(inArray(directEntryApprovalsTable.assignmentId, ids)).orderBy(asc(directEntryApprovalsTable.createdAt)) : [];
  for (const e of entries) {
    approvals.push({ kind: "entry", visitId: e.assignmentId, status: e.endReason === "revoked" || e.endReason === "revoked_by_hasi" ? "revoked" : "approved", by: e.approvedByName, at: e.createdAt.toISOString() });
  }
  const open = await openStaffActions(c.id);
  for (const sa of open.filter((x) => x.kind === "entry_approval" && x.assignmentId)) approvals.push({ kind: "entry", visitId: sa.assignmentId!, status: "pending", at: sa.createdAt.toISOString() });
  const pcrs = ids.length ? await db.select().from(directLabourPriceRequestsTable).where(inArray(directLabourPriceRequestsTable.assignmentId, ids)).orderBy(asc(directLabourPriceRequestsTable.createdAt)) : [];
  for (const p of pcrs) {
    const status = p.status === "approved" ? "approved" : p.status === "rejected" ? "declined" : "pending";
    approvals.push({ kind: "scope", visitId: p.assignmentId, status, ...(status !== "pending" ? { by: nameOf(p.resolvedByAdminEmail) } : {}), at: (p.resolvedAt ?? p.createdAt).toISOString() });
  }
  if (cur && view.priceToConfirm) {
    approvals.push({ kind: "price", visitId: cur.id, status: view.priceToConfirm.confirmedAt ? "approved" : "pending",
      ...(view.priceToConfirm.confirmedBy ? { by: view.priceToConfirm.confirmedBy } : {}), ...(view.priceToConfirm.confirmedAt ? { at: view.priceToConfirm.confirmedAt } : {}) });
  }
  for (const v of visits.filter((x) => APPROVED.includes(x.status))) {
    approvals.push({ kind: "verification", visitId: v.id, status: v.orgVerification === "confirmed" ? "approved" : v.orgVerification === "not_fixed" ? "declined" : "pending",
      ...(v.orgVerifiedAt ? { at: v.orgVerifiedAt.toISOString() } : {}) });
  }

  // Next action: Lucha's (coordination) if set; else the earliest open staff action; else what the stage waits for.
  const first = open[0];
  const nextAction = view.nextAction ?? (first
    ? { kind: first.kind, who: "lucha_staff", dueAt: first.dueAt.toISOString(), text: staffActionView(first).subject }
    : stageNextAction(view.stage, commitments.arrivalBy));

  res.json({
    case: { ...view, nextAction },
    commitments,
    messages,
    evidence,
    approvals,
    openFollowUps: open.map((sa) => {
      const s = staffActionView(sa);
      return { staffActionId: s.staffActionId, kind: s.kind, visitId: s.visitId, subject: s.subject, dueAt: s.dueAt, forLuchaUserId: s.forLuchaUserId };
    }),
    occupancy: c.occupancy ?? null,
    sequence: view.sequence,
  });
});

function stageNextAction(stage: string, arrivalBy?: string) {
  switch (stage) {
    case "received": return { kind: "offer_provider", who: "hasi", text: "Hasi offers the job to a provider." };
    case "offered": return { kind: "provider_acceptance", who: "provider", text: "Waiting for a provider to accept." };
    case "assigned": return { kind: "provider_schedule", who: "provider", text: "Waiting for the provider to set the visit time." };
    case "scheduled": return { kind: "provider_arrival", who: "provider", ...(arrivalBy ? { dueAt: arrivalBy } : {}), text: "The provider arrives at the visit time." };
    case "in_progress": return { kind: "provider_completion", who: "provider", text: "The provider finishes the work and reports it." };
    case "work_reported": return { kind: "hasi_review", who: "hasi", text: "Hasi reviews the reported work." };
    case "verifying": return { kind: "verification", who: "lucha_staff", text: "The property manager checks the work and confirms it is fixed." };
    case "blocked": return { kind: "unblock", who: "hasi", text: "Hasi needs a person to move the case on." };
    default: return null;
  }
}

export default router;
