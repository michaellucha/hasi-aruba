/**
 * Property access grants (door, lockbox and gate codes shared with a Direct job's provider) end
 * with the job: on reassignment, when the work is approved, and when the job is cancelled. Codes are
 * fetched live per view while a grant is active, so revoking stops further views; a code the
 * provider has already seen can only be retired by changing it at the property.
 */
import { and, eq, isNull } from "drizzle-orm";
import { db, jobPropertyAccessGrantsTable } from "@workspace/db";
import { fanOutSse } from "./chatService";
import { logger } from "./logger";

/** Revoke every active grant on the job. Never throws; returns how many were revoked. */
export async function revokeJobAccessGrants(assignmentId: string, why: string): Promise<number> {
  try {
    const revoked = await db.update(jobPropertyAccessGrantsTable)
      .set({ revokedAt: new Date() })
      .where(and(eq(jobPropertyAccessGrantsTable.jobId, assignmentId), isNull(jobPropertyAccessGrantsTable.revokedAt)))
      .returning({ id: jobPropertyAccessGrantsTable.id, conversationId: jobPropertyAccessGrantsTable.conversationId });
    // Open chat sessions clear the codes at once.
    for (const g of revoked) fanOutSse(g.conversationId, "property_access_revoked", { grantId: g.id });
    return revoked.length;
  } catch (err) {
    logger.warn({ err: String(err), assignmentId, why }, "Failed to revoke property access grants");
    return 0;
  }
}
