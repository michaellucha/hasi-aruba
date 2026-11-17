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
import { and, eq, inArray } from "drizzle-orm";
import {
  db, directAssignmentAuditTable, directCaseStaffActionsTable, directCasesTable, directLabourPriceRequestsTable, type DirectCase,
} from "@workspace/db";
import { orgApiError, type OrgApiRequest } from "../lib/orgApi";
import {
  apiActorOf, apiActorTag, caseView, caseVisits, checkStaffActor, type ApiActor,
} from "../lib/orgCases";
import {
  reassignStaffAction, resolveOpenStaffActions, staffActionView, staffMayTake, type StaffActionKind,
} from "../lib/orgStaffActions";
import {
  PcrConflictError, PcrNotFoundError, PcrTerminalStateError, approveLabourPriceRequest, rejectLabourPriceRequest,
} from "../lib/directLabourPriceRequests";
import { masked } from "../lib/customerPrivacy";
import { notifyAdmin } from "../lib/notify";
import { generateId } from "../lib/tokens";
import { buildCaseContext } from "../lib/orgCaseContext";
import { completeStaffAction, decideHandover } from "../lib/orgStaffDecisions";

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

  const r = await completeStaffAction(orgId, c.id, sa.id, actor, note);
  if (!r.ok) return orgApiError(res, r.status, r.error, r.message, r.details);
  res.status(r.status).json(r.body);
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

router.post("/cases/:caseId/handover-decisions", async (req, res) => {
  const b0 = (req.body ?? {}) as Record<string, any>;
  if (!["released", "keep_provider"].includes(b0.decision)) return bad(res, "decision must be released or keep_provider.");
  const ok = await caseAndActor(req, res);
  if (!ok) return;
  const { c, actor, b } = ok;
  const r = await decideHandover(orgOf(req), c.id, actor, { decision: b.decision, reason: text(b.reason) });
  if (!r.ok) return orgApiError(res, r.status, r.error, r.message, r.details);
  res.status(r.status).json(r.body);
});

// ─── GET /cases/:caseId/context ──────────────────────────────────────────────
// Contract CaseContext (lib/orgCaseContext, shared with the /coordinate snapshot).

router.get("/cases/:caseId/context", async (req, res) => {
  const c = await orgCase(req);
  if (!c) return orgApiError(res, 404, "not_found", "No such case.");
  res.json(await buildCaseContext(c));
});

export default router;
