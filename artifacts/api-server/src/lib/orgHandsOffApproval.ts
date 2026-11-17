/**
 * Hands-off approval (Michael, 17 Nov 2026: "Hasi staff do nothing for Lucha jobs", part 2).
 *
 * Only for organizations with `direct_client_organizations.hands_off` on. As soon as the provider reports
 * the work (provider_marked_complete), Lucha's property manager is asked to verify it (staff action +
 * `verification.requested` with stage work_reported, lib/orgStaffActions `requestVerification`). When the
 * manager says "fixed", the price is settled (an agreed price with nothing added, or else Lucha's price
 * confirmation for the current total, lib/directPriceConfirm) and no charge is questioned (no charge flag) and no extra work is
 * waiting for a decision, Hasi approves the work by running the admin approve path unchanged
 * (lib/directCompletionReview `approveDirectCompletion`: eligible invoice job, fee entry, notifications and
 * emails exactly as an admin approval), with the actor "system: Lucha verification by <name>".
 *
 * Whichever comes last triggers it: the verification, the price confirmation, the cleared charge flag;
 * the 15 s case sync also tries for every verified, reported visit (a decided scope change, a missed
 * trigger). Silence never approves anything: the staff action only reminds and escalates. An approval a
 * Hasi admin took back by hand (unapprove) is not repeated: the admin decides on the job page.
 *
 * Nothing here changes an amount, a fee, an invoice or a settlement.
 */
import { and, desc, eq, gte } from "drizzle-orm";
import { db, directAssignmentAuditTable, directAssignmentsTable, directLabourPriceRequestsTable } from "@workspace/db";
import { orgPriceConfirmation, orgPriceConfirmationRequired } from "./directPriceConfirm";
import { approveDirectCompletion } from "./directCompletionReview";
import { verifiedForCurrentReport } from "./orgCases";
import { handsOffOn } from "./orgHandsOff";
import { notifyAdmin } from "./notify";
import { logger } from "./logger";

type Assignment = typeof directAssignmentsTable.$inferSelect;

/** The audit action of the property manager's "fixed" (lib/orgStaffDecisions `verifyVisit`). */
export const VERIFIED_ACTION = "org_verification:confirmed";

export type HandsOffWait = "verification" | "price_confirmation" | "charge_flag" | "scope_change" | "hasi_review";

/** What Hasi's approval of this reported visit still waits for (empty: ready). */
export async function handsOffWaitingFor(a: Assignment): Promise<HandsOffWait[]> {
  const out: HandsOffWait[] = [];
  if (!verifiedForCurrentReport(a)) out.push("verification");
  // No agreed price, or an agreed price plus materials / another total (Hasi Check M1): Lucha confirms the
  // exact total first, so the approval never invoices an amount no Lucha person saw.
  if ((await orgPriceConfirmationRequired(a)) && !(await orgPriceConfirmation(a))) out.push("price_confirmation");
  if (a.chargeFlaggedAt) out.push("charge_flag");
  const [pending] = await db.select({ id: directLabourPriceRequestsTable.id }).from(directLabourPriceRequestsTable)
    .where(and(eq(directLabourPriceRequestsTable.assignmentId, a.id), eq(directLabourPriceRequestsTable.status, "pending"))).limit(1);
  if (pending) out.push("scope_change");
  // A Hasi admin took an approval back by hand (unapprove) after the manager's "fixed": the admin decides
  // again on the job page; Hasi does not approve it again by itself.
  if (a.orgVerifiedAt) {
    const [undone] = await db.select({ id: directAssignmentAuditTable.id }).from(directAssignmentAuditTable)
      .where(and(eq(directAssignmentAuditTable.assignmentId, a.id), eq(directAssignmentAuditTable.action, "unapprove_completion"),
        gte(directAssignmentAuditTable.createdAt, a.orgVerifiedAt))).limit(1);
    if (undone) out.push("hasi_review");
  }
  return out;
}

/** The name of the manager who said "fixed" for the current report ("lucha:<id> <name>" → name). */
async function verifierName(a: Assignment): Promise<string> {
  const [row] = await db.select({ actor: directAssignmentAuditTable.actor }).from(directAssignmentAuditTable)
    .where(and(
      eq(directAssignmentAuditTable.assignmentId, a.id), eq(directAssignmentAuditTable.action, VERIFIED_ACTION),
      ...(a.completionSubmittedAt ? [gte(directAssignmentAuditTable.createdAt, a.completionSubmittedAt)] : []),
    ))
    .orderBy(desc(directAssignmentAuditTable.createdAt)).limit(1);
  return (row?.actor.replace(/^lucha:\S+\s*/, "") || "Lucha").slice(0, 80);
}

export type HandsOffApproval =
  | { approved: true; approvedAmount: number | null }
  | { approved: false; waitingFor: HandsOffWait[]; refused?: string };

/**
 * Approves the visit's reported work when everything is settled (hands-off organizations only).
 * Safe to call any time and from several places at once: the admin path locks the row and approves once.
 * Never throws (the 15 s sync tries again).
 */
export async function maybeHandsOffApprove(assignmentId: string): Promise<HandsOffApproval> {
  try {
    const [a] = await db.select().from(directAssignmentsTable).where(eq(directAssignmentsTable.id, assignmentId)).limit(1);
    if (!a || a.status !== "provider_marked_complete" || !a.caseId) return { approved: false, waitingFor: [] };
    if (!(await handsOffOn(a.clientOrgId))) return { approved: false, waitingFor: [] };
    const waitingFor = await handsOffWaitingFor(a);
    if (waitingFor.length) return { approved: false, waitingFor };

    const name = await verifierName(a);
    const r = await approveDirectCompletion(a.id, { actor: `system: Lucha verification by ${name}`, actorRole: "system", handsOffPriceCheck: true });
    if (r.status === 200) {
      logger.info({ assignmentId: a.id, caseId: a.caseId }, "hands-off: work approved after Lucha's verification");
      notifyAdmin({
        eventKey: `hands-off-approved:${a.id}:${a.completionSubmittedAt?.getTime() ?? 0}`,
        title: "Lucha job approved automatically",
        body: `${a.assignmentNumber} (${a.propertyName}): ${name} at Lucha confirmed the work is fixed, the price is settled and no charge is questioned, so Hasi approved it (hands-off). Nothing to do.`,
        linkPath: `/admin/direct/assignments/${a.id}`,
      }).catch(() => {});
      return { approved: true, approvedAmount: (r.body.approvedAmount as number | null) ?? null };
    }
    // 409: the state changed meanwhile (someone approved, a flag, a price): the next trigger or pass decides.
    // Anything else needs a person (e.g. no price at all on the job): tell Hasi admins once per report.
    const why = String(r.body.error ?? r.status);
    if (r.status !== 409) {
      notifyAdmin({
        eventKey: `hands-off-approval-refused:${a.id}:${a.completionSubmittedAt?.getTime() ?? 0}`,
        title: "Lucha job could not be approved automatically",
        body: `${a.assignmentNumber}: Lucha confirmed the work, but Hasi's approval was refused: ${why} Approve it on the job page once that is settled.`,
        linkPath: `/admin/direct/assignments/${a.id}`,
      }).catch(() => {});
    }
    return { approved: false, waitingFor: [], refused: why };
  } catch (err) {
    logger.warn({ err, assignmentId }, "hands-off approval failed; the case sync tries again");
    return { approved: false, waitingFor: [] };
  }
}

/** Tells Lucha at once (the case sync records the approval as events). Best effort. */
export async function approveAndSync(assignmentId: string): Promise<HandsOffApproval> {
  const r = await maybeHandsOffApprove(assignmentId);
  if (r.approved) {
    const { syncCaseOf } = await import("./orgChargeFlag");
    await syncCaseOf(assignmentId);
  }
  return r;
}
