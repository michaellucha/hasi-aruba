/**
 * Lucha ↔ Hasi server API, AI coordination (contract hasi-lucha-v1, tag "Coordination (AI)"):
 *   POST /cases/:caseId/coordination          the coordinator's decision (never its conversation text):
 *                                             commitments, next action, follow-ups to cancel, proposals
 *                                             (each through Hasi's action checker). 409 stale_state when
 *                                             based on an older case state.
 *   POST /proposals/:proposalId/decision      supervised mode: a Lucha person approves, overrides or rejects
 *
 * Mounted inside routes/org-api.ts (auth, signature, replay and Idempotency-Key already applied). The work
 * is in lib/orgCoordination.ts. Money, cancellation, releasing a provider and entry are never executed for
 * the coordinator: such proposals come back `refused` with the reason.
 */
import { Router, type Request, type Response } from "express";
import { and, eq } from "drizzle-orm";
import { db, directCasesTable } from "@workspace/db";
import { orgApiError, type OrgApiRequest } from "../lib/orgApi";
import { apiActorOf } from "../lib/orgCases";
import { applyDecision, decideProposal, parseDecision, proposalView } from "../lib/orgCoordination";

const router = Router();

const orgOf = (req: Request) => (req as OrgApiRequest).orgApi.orgId;
const bad = (res: Response, message: string, details?: unknown) => orgApiError(res, 400, "invalid", message, details);

// ─── POST /cases/:caseId/coordination ────────────────────────────────────────

router.post("/cases/:caseId/coordination", async (req, res) => {
  const parsed = parseDecision(req.body);
  if (!parsed.ok) return bad(res, parsed.message);
  const [c] = await db.select().from(directCasesTable)
    .where(and(eq(directCasesTable.id, String(req.params.caseId)), eq(directCasesTable.orgId, orgOf(req)))).limit(1);
  if (!c) return orgApiError(res, 404, "not_found", "No such case.");
  const r = await applyDecision(c, parsed.value, { source: "coordination" });
  if (r.kind === "closed") return orgApiError(res, 409, "case_closed", "The case is closed or cancelled.");
  if (r.kind === "stale") {
    return orgApiError(res, 409, "stale_state", "The case changed after the snapshot this decision is based on. Read the context again and decide on the new state.",
      { basedOnSequence: parsed.value.basedOnSequence, currentSequence: r.current });
  }
  if (r.kind === "ahead") return bad(res, "basedOnSequence is newer than the case's latest event.", { currentSequence: r.current });
  res.json({ results: r.results, followUps: r.followUps, nextAction: r.nextAction, commitments: r.commitments, sequence: r.sequence });
});

// ─── POST /proposals/:proposalId/decision ────────────────────────────────────

router.post("/proposals/:proposalId/decision", async (req, res) => {
  const b = (req.body ?? {}) as Record<string, any>;
  if (!["approve", "override", "reject"].includes(b.decision)) return bad(res, "decision must be approve, override or reject.");
  const actor = apiActorOf(b.actor);
  if (!actor) return bad(res, "actor needs luchaUserId and displayName.");
  if (b.reason !== undefined && b.reason !== null && (typeof b.reason !== "string" || b.reason.length > 1000)) return bad(res, "reason: at most 1000 characters.");
  if (b.decision === "override" && (!b.override || typeof b.override !== "object" || Array.isArray(b.override))) {
    return bad(res, "override is required for an override: the same shape as the proposal's params.");
  }
  const r = await decideProposal(orgOf(req), String(req.params.proposalId), {
    decision: b.decision, override: b.override, reason: typeof b.reason === "string" && b.reason.trim() ? b.reason.trim() : null, actor,
  });
  switch (r.kind) {
    case "not_found": return orgApiError(res, 404, "not_found", "No such proposal.");
    case "forbidden": return orgApiError(res, 403, "forbidden", "This person is not on the staff list for this home.");
    case "case_closed": return orgApiError(res, 409, "case_closed", "The case is cancelled.");
    case "superseded": return orgApiError(res, 409, "stale_state", "A newer decision from the coordinator replaced this proposal.");
    case "not_waiting": return orgApiError(res, 409, "conflict", "This proposal is not waiting for a decision.", { status: r.status });
    case "rule": return orgApiError(res, 422, "rule", r.reason);
    case "failed": return orgApiError(res, 409, "conflict", `Hasi could not carry it out: ${r.reason}`);
    case "ok": return res.json(proposalView(r.proposal));
  }
});

export default router;
