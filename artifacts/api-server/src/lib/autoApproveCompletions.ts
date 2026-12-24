/**
 * Automatic approval of reported work (Michael, 24 Dec 2026: "make submitted jobs automatically approved all").
 *
 * Every Hasi Direct job a provider reports as done (provider_marked_complete) is approved by Hasi on its own,
 * for every organization: no Hasi admin and no organization verification step before the approval. It runs
 * the admin approve path itself (lib/directCompletionReview `approveDirectCompletion`), so the approval is
 * exactly an admin approval: same amount (agreed labour + materials), eligible invoice job, Hasi fee entry,
 * founding counter, access revocation, provider email and notifications. Only the actor differs
 * ("system: auto-approved").
 *
 * The approve path's own refusals stay, because a Hasi admin could not approve those either: a labour price
 * change still waiting for a decision, a job with no agreed price whose price the organization has not
 * confirmed yet, a charge the organization questioned, a job with no price at all. Such a job stays reported
 * and is approved on the first pass after the blocker is settled. A job whose approval a Hasi admin took back
 * by hand (unapprove) after the current report is left to the admin.
 *
 * Called from the 15 s case loop (lib/backgroundJobs), before the case sync, so an organization case hears
 * about the approval in the same pass. Several server instances are safe: the approve path locks the row and
 * approves once. Never throws.
 */
import { and, eq, gte, inArray, isNotNull, sql } from "drizzle-orm";
import { db, directAssignmentAuditTable, directAssignmentsTable } from "@workspace/db";
import { approveDirectCompletion } from "./directCompletionReview";
import { notifyAdmin } from "./notify";
import { logger } from "./logger";

export const AUTO_APPROVE_ACTOR = "system: auto-approved";

/** Refusals that clear on their own (price confirmed, flag cleared, price change decided): tried again quietly. */
const WAITING_CODES = new Set(["org_price_unconfirmed", "charge_flagged"]);

export type AutoApproveResult = { approved: string[]; waiting: string[]; refused: string[] };

/** Approves one reported job if the approve path allows it. */
export async function autoApproveCompletion(assignmentId: string): Promise<"approved" | "waiting" | "refused" | "skipped"> {
  const [a] = await db.select().from(directAssignmentsTable).where(eq(directAssignmentsTable.id, assignmentId)).limit(1);
  if (!a || a.status !== "provider_marked_complete") return "skipped";
  // A Hasi admin took an approval back by hand after this report: the admin decides again.
  if (a.completionSubmittedAt) {
    const [undone] = await db.select({ id: directAssignmentAuditTable.id }).from(directAssignmentAuditTable)
      .where(and(
        eq(directAssignmentAuditTable.assignmentId, a.id),
        eq(directAssignmentAuditTable.action, "unapprove_completion"),
        gte(directAssignmentAuditTable.createdAt, a.completionSubmittedAt),
      )).limit(1);
    if (undone) return "skipped";
  }

  const r = await approveDirectCompletion(a.id, { actor: AUTO_APPROVE_ACTOR, actorRole: "system" });
  if (r.status === 200) {
    logger.info({ assignmentId: a.id }, "work approved automatically");
    return "approved";
  }
  const code = typeof r.body.code === "string" ? r.body.code : "";
  // 409 without a code: the state changed meanwhile (an admin approved, a pending price change). Next pass decides.
  if (r.status === 409 && (WAITING_CODES.has(code) || !code)) return "waiting";
  // Anything else needs a person (e.g. no price at all on the job): tell Hasi admins once per report.
  notifyAdmin({
    eventKey: `auto-approve-refused:${a.id}:${a.completionSubmittedAt?.getTime() ?? 0}`,
    title: "Job could not be approved automatically",
    body: `${a.assignmentNumber} (${a.propertyName}): ${String(r.body.error ?? r.status)} Approve it on the job page once that is settled.`,
    linkPath: `/admin/direct/assignments/${a.id}`,
  }).catch(() => {});
  return "refused";
}

/** One pass over every reported job, oldest report first (`clientOrgIds` narrows it, for tests). */
export async function autoApproveReportedWork(opts: { limit?: number; clientOrgIds?: string[] } = {}): Promise<AutoApproveResult> {
  const out: AutoApproveResult = { approved: [], waiting: [], refused: [] };
  const rows = await db.select({ id: directAssignmentsTable.id }).from(directAssignmentsTable)
    .where(and(
      eq(directAssignmentsTable.status, "provider_marked_complete"),
      isNotNull(directAssignmentsTable.assignedProviderId),
      ...(opts.clientOrgIds ? [inArray(directAssignmentsTable.clientOrgId, opts.clientOrgIds)] : []),
    ))
    .orderBy(sql`${directAssignmentsTable.completionSubmittedAt} ASC NULLS FIRST`)
    .limit(opts.limit ?? 50);
  for (const { id } of rows) {
    try {
      const r = await autoApproveCompletion(id);
      if (r === "approved") out.approved.push(id);
      else if (r === "waiting") out.waiting.push(id);
      else if (r === "refused") out.refused.push(id);
    } catch (err) {
      logger.warn({ err, assignmentId: id }, "automatic approval failed; the next pass tries again");
    }
  }
  return out;
}
