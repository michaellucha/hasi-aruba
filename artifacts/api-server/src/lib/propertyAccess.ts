/**
 * Property access grants (door, lockbox and gate codes shared with a Direct job's provider) end
 * with the job: on reassignment, when the work is approved, and when the job is cancelled. Codes are
 * fetched live per view while a grant is active, so revoking stops further views; a code the
 * provider has already seen can only be retired by changing it at the property. Entry approvals'
 * access (lib/entryApprovals) ends with them.
 */
import { and, eq, isNull } from "drizzle-orm";
import { db, jobPropertyAccessGrantsTable } from "@workspace/db";
import { fanOutSse } from "./chatService";
import { logger } from "./logger";

/** Job statuses in which the provider no longer needs the property's codes. */
export const ACCESS_ENDED_STATUSES = ["declined", "cancelled", "admin_approved", "ready_for_invoice", "invoiced"];

/**
 * Revoke the job's active grants (only those shared with `providerId` when given). Never throws;
 * returns how many were revoked.
 */
export async function revokeJobAccessGrants(assignmentId: string, why: string, providerId?: string): Promise<number> {
  try {
    const revoked = await db.update(jobPropertyAccessGrantsTable)
      .set({ revokedAt: new Date() })
      .where(and(
        eq(jobPropertyAccessGrantsTable.jobId, assignmentId),
        isNull(jobPropertyAccessGrantsTable.revokedAt),
        providerId ? eq(jobPropertyAccessGrantsTable.assignedProviderId, providerId) : undefined,
      ))
      .returning({ id: jobPropertyAccessGrantsTable.id, conversationId: jobPropertyAccessGrantsTable.conversationId });
    // Open chat sessions clear the codes at once.
    for (const g of revoked) fanOutSse(g.conversationId, "property_access_revoked", { grantId: g.id });
    // Access the organization gave with an entry approval (Lucha API) is dropped at the same moments.
    await import("./entryApprovals").then((m) => m.endEntryApprovalsForJob(assignmentId, why, providerId));
    return revoked.length;
  } catch (err) {
    logger.warn({ err: String(err), assignmentId, why }, "Failed to revoke property access grants");
    return 0;
  }
}
