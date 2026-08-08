/**
 * Org user portal — basic self-service routes.
 * Mounted at /api/org
 *
 * GET  /api/org/me              — return the authenticated org user's profile
 * GET  /api/org/assignments     — list direct assignments belonging to the org
 */
import { Router, type Request } from "express";
import { db, orgAccountsTable, directAssignmentsTable, directClientOrganizationsTable, jobConversationsTable } from "@workspace/db";
import { eq, desc, and, sql } from "drizzle-orm";
import { requireOrgAuth, type AuthenticatedRequest } from "../lib/auth";

const router = Router();

// ── GET /api/org/me ───────────────────────────────────────────────────────────

router.get("/me", requireOrgAuth(), async (req, res) => {
  const auth = (req as unknown as AuthenticatedRequest).auth;

  const [account] = await db
    .select({
      id: orgAccountsTable.id,
      orgId: orgAccountsTable.orgId,
      email: orgAccountsTable.email,
      name: orgAccountsTable.name,
      phone: orgAccountsTable.phone,
      role: orgAccountsTable.role,
      isActive: orgAccountsTable.isActive,
      createdAt: orgAccountsTable.createdAt,
    })
    .from(orgAccountsTable)
    .where(eq(orgAccountsTable.id, auth.sub))
    .limit(1);

  if (!account) {
    res.status(404).json({ error: "Account not found" });
    return;
  }

  const [org] = await db
    .select({ id: directClientOrganizationsTable.id, name: directClientOrganizationsTable.name })
    .from(directClientOrganizationsTable)
    .where(eq(directClientOrganizationsTable.id, auth.orgId!))
    .limit(1);

  res.json({ ...account, orgName: org?.name ?? null });
});

// ── GET /api/org/assignments ──────────────────────────────────────────────────
// Lists direct assignments for the authenticated user's org, newest first.
// Financial fields (labourPrice, adminApprovedAmount, etc.) are omitted so
// providers cannot reverse-engineer client billing; those will be exposed
// selectively in Task 2 (org portal backend API).

router.get("/assignments", requireOrgAuth(), async (req, res) => {
  const auth = (req as unknown as AuthenticatedRequest).auth;

  const rows = await db
    .select({
      id: directAssignmentsTable.id,
      assignmentNumber: directAssignmentsTable.assignmentNumber,
      assignmentType: directAssignmentsTable.assignmentType,
      status: directAssignmentsTable.status,
      propertyName: directAssignmentsTable.propertyName,
      title: directAssignmentsTable.title,
      description: directAssignmentsTable.description,
      priority: directAssignmentsTable.priority,
      requestedCompletionDate: directAssignmentsTable.requestedCompletionDate,
      appointmentDatetime: directAssignmentsTable.appointmentDatetime,
      createdAt: directAssignmentsTable.createdAt,
      updatedAt: directAssignmentsTable.updatedAt,
      // Expose conversation ID so org users can navigate directly to the chat
      conversationId: jobConversationsTable.id,
    })
    .from(directAssignmentsTable)
    .leftJoin(
      jobConversationsTable,
      and(
        eq(jobConversationsTable.directAssignmentId, directAssignmentsTable.id),
        sql`${jobConversationsTable.conversationStatus} <> 'cancelled'`,
      ),
    )
    .where(eq(directAssignmentsTable.clientOrgId, auth.orgId!))
    .orderBy(desc(directAssignmentsTable.createdAt));

  res.json(rows);
});

export default router;
