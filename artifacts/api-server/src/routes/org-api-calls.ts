/**
 * Lucha ↔ Hasi server API, calls (contract hasi-lucha-v1, tag Calls; slice E):
 *   POST /cases/:caseId/call-target                          the provider's verified number for one staff → provider
 *                                                            call (120 s, single use, 10 per case per hour)
 *   POST /cases/:caseId/calls/:callId/outcome                outcome of a bridged call (Lucha's call id)
 *   POST /cases/:caseId/dispatch-calls/:attemptId/outcome    keypad result of one night dispatch call
 *
 * Mounted inside routes/org-api.ts (auth, signature, replay and Idempotency-Key already applied). The
 * call-target answer carries a phone number, so the idempotency store does not keep it (a retry with the
 * same key gets the same target from lib/orgCalls while it is valid). Never in an event or a log line: a number.
 */
import { Router, type Request, type Response } from "express";
import { and, eq } from "drizzle-orm";
import { db, directCasesTable, type DirectCase } from "@workspace/db";
import { orgApiError, type OrgApiRequest } from "../lib/orgApi";
import { apiActorOf, checkStaffActor } from "../lib/orgCases";
import { issueCallTarget, recordCallOutcome, type CallOutcomeInput } from "../lib/orgCalls";
import { DISPATCH_RESULTS, recordDispatchOutcome, type DispatchOutcomeInput } from "../lib/orgNightDispatch";

const router = Router();

const orgOf = (req: Request) => (req as OrgApiRequest).orgApi.orgId;
const bad = (res: Response, message: string, details?: unknown) => orgApiError(res, 400, "invalid", message, details);
const ID_RE = /^[A-Za-z0-9_.:-]{1,200}$/;

async function orgCase(req: Request): Promise<DirectCase | null> {
  const [c] = await db.select().from(directCasesTable)
    .where(and(eq(directCasesTable.id, String(req.params.caseId)), eq(directCasesTable.orgId, orgOf(req)))).limit(1);
  return c ?? null;
}

/** Contract Money: two decimals, AWG or USD (USD only for call costs). */
function moneyOf(v: unknown): { amount: number; currency: "AWG" | "USD" } | null | "invalid" {
  if (v === undefined || v === null) return null;
  const m = v as { amount?: unknown; currency?: unknown };
  const amount = Number(m.amount);
  if (typeof m.amount !== "number" || !Number.isFinite(amount) || amount < 0 || Math.abs(amount * 100 - Math.round(amount * 100)) > 1e-6) return "invalid";
  if (m.currency !== "USD" && m.currency !== "AWG") return "invalid";
  return { amount: Math.round(amount * 100) / 100, currency: m.currency };
}
const seconds = (v: unknown) => v === undefined || v === null || (Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 86_400);

// ─── POST /cases/:caseId/call-target ─────────────────────────────────────────

router.post("/cases/:caseId/call-target", async (req, res) => {
  const orgId = orgOf(req);
  const b = (req.body ?? {}) as Record<string, any>;
  const actor = apiActorOf(b.actor);
  if (!actor) return bad(res, "actor needs luchaUserId and displayName.");
  const c = await orgCase(req);
  if (!c) return orgApiError(res, 404, "not_found", "No such case.");
  // Actor checks: a property or operations manager, or an agent, with this home in scope.
  if (!(await checkStaffActor(orgId, actor.luchaUserId, c.externalPropertyId, { roles: ["property_manager", "operations_manager", "agent"] }))) {
    return orgApiError(res, 403, "forbidden", "This person may not call the provider of this home.");
  }
  const r = await issueCallTarget(c, actor, String(req.headers["idempotency-key"] ?? "").trim());
  if (!r.ok) {
    if (r.retryAfter) res.setHeader("Retry-After", String(r.retryAfter));
    return orgApiError(res, r.status, r.error, r.message);
  }
  // The number is not kept by the idempotency store (Privacy: never stored).
  res.locals.orgIdempotencyNoStore = true;
  res.json(r.body);
});

// ─── POST /cases/:caseId/calls/:callId/outcome ───────────────────────────────

router.post("/cases/:caseId/calls/:callId/outcome", async (req, res) => {
  const callId = String(req.params.callId ?? "");
  if (!ID_RE.test(callId)) return bad(res, "callId is not valid.");
  const b = (req.body ?? {}) as Record<string, any>;
  if (!["staff_to_provider", "provider_to_lucha"].includes(b.direction)) return bad(res, "direction must be staff_to_provider or provider_to_lucha.");
  if (typeof b.answered !== "boolean") return bad(res, "answered must be true or false.");
  if (b.answeredBy !== undefined && b.answeredBy !== null && (typeof b.answeredBy !== "string" || b.answeredBy.length > 100)) return bad(res, "answeredBy: a luchaUserId.");
  if (!seconds(b.durationSeconds)) return bad(res, "durationSeconds must be a whole number ≥ 0.");
  const cost = moneyOf(b.cost);
  if (cost === "invalid") return bad(res, "cost must be { amount (two decimals, ≥ 0), currency USD or AWG }.");
  const c = await orgCase(req);
  if (!c) return orgApiError(res, 404, "not_found", "No such case.");
  const o: CallOutcomeInput = {
    direction: b.direction, answered: b.answered,
    ...(typeof b.answeredBy === "string" && b.answeredBy.trim() ? { answeredBy: b.answeredBy.trim() } : {}),
    ...(b.durationSeconds !== undefined && b.durationSeconds !== null ? { durationSeconds: b.durationSeconds } : {}),
    ...(cost ? { cost } : {}),
  };
  const r = await recordCallOutcome(c, callId, o);
  if (!r.ok) return orgApiError(res, r.status, r.error, r.message);
  res.status(204).json(null);
});

// ─── POST /cases/:caseId/dispatch-calls/:attemptId/outcome ───────────────────

router.post("/cases/:caseId/dispatch-calls/:attemptId/outcome", async (req, res) => {
  const startedAt = Date.now();
  const attemptId = String(req.params.attemptId ?? "");
  if (!ID_RE.test(attemptId)) return orgApiError(res, 404, "not_found", "No such dispatch call on this case.");
  const b = (req.body ?? {}) as Record<string, any>;
  if (b.result !== undefined && b.result !== null && !DISPATCH_RESULTS.includes(b.result)) return bad(res, `result must be one of ${DISPATCH_RESULTS.join(", ")}.`);
  if (!seconds(b.durationSeconds)) return bad(res, "durationSeconds must be a whole number ≥ 0.");
  const cost = moneyOf(b.cost);
  if (cost === "invalid") return bad(res, "cost must be { amount (two decimals, ≥ 0), currency USD or AWG }.");
  if (!b.result && !cost && (b.durationSeconds === undefined || b.durationSeconds === null)) return bad(res, "Send a result (or a later cost).");
  const c = await orgCase(req);
  if (!c) return orgApiError(res, 404, "not_found", "No such case.");
  const o: DispatchOutcomeInput = {
    ...(b.result ? { result: b.result } : {}),
    ...(b.durationSeconds !== undefined && b.durationSeconds !== null ? { durationSeconds: b.durationSeconds } : {}),
    ...(cost ? { cost } : {}),
  };
  const r = await recordDispatchOutcome(c, attemptId, o, startedAt);
  if (r.status >= 400) return orgApiError(res, r.status, String(r.body.error), String(r.body.message));
  res.status(r.status).json(r.body);
});

export default router;
