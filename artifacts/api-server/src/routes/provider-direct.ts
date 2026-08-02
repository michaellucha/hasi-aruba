/**
 * Hasi Direct — Provider routes
 * Mounted at /api/provider/direct (inside the provider router which already guards session auth)
 * Additional guard: requires hasDirectApproved = true on the provider profile.
 */
import { Router } from "express";
import { db, directAssignmentsTable, directAssignmentInvitesTable, directClientOrganizationsTable, providerProfilesTable } from "@workspace/db";
import { eq, desc, and } from "drizzle-orm";
import { requireAuth, type AuthenticatedRequest } from "../lib/auth";

const router = Router();

// All routes require provider session auth, then additionally Hasi Direct approval
router.use(requireAuth("provider"));

// ─── Hasi Direct guard ────────────────────────────────────────────────────────
// All routes below additionally require hasDirectApproved = true on the profile.

router.use(async (req, res, next) => {
  const pid = (req as unknown as AuthenticatedRequest).auth?.providerId;
  if (!pid) { res.status(401).json({ error: "Unauthorized" }); return; }
  const [profile] = await db.select({ hasDirectApproved: providerProfilesTable.hasDirectApproved })
    .from(providerProfilesTable)
    .where(eq(providerProfilesTable.id, pid))
    .limit(1);
  if (!profile?.hasDirectApproved) {
    res.status(403).json({ error: "Hasi Direct access not granted" }); return;
  }
  next();
});

function providerId(req: AuthenticatedRequest): string {
  return req.auth.providerId ?? "";
}

// GET /api/provider/direct/assignments
// Returns assignments the provider has been invited to.
router.get("/assignments", async (req, res) => {
  const pid = providerId(req as unknown as AuthenticatedRequest);
  const { status } = req.query as { status?: string };

  const rows = await db
    .select({
      invite: directAssignmentInvitesTable,
      assignment: directAssignmentsTable,
      org: { id: directClientOrganizationsTable.id, name: directClientOrganizationsTable.name },
    })
    .from(directAssignmentInvitesTable)
    .innerJoin(directAssignmentsTable, eq(directAssignmentInvitesTable.assignmentId, directAssignmentsTable.id))
    .leftJoin(directClientOrganizationsTable, eq(directAssignmentsTable.clientOrgId, directClientOrganizationsTable.id))
    .where(and(
      eq(directAssignmentInvitesTable.providerId, pid),
      ...(status ? [eq(directAssignmentInvitesTable.status, status)] : []),
    ))
    .orderBy(desc(directAssignmentsTable.createdAt));

  const result = rows.map(r => ({
    inviteId: r.invite.id,
    inviteStatus: r.invite.status,
    invitedAt: r.invite.invitedAt,
    respondedAt: r.invite.respondedAt,
    // Assignment fields — omit adminNotes
    id: r.assignment.id,
    assignmentNumber: r.assignment.assignmentNumber,
    assignmentType: r.assignment.assignmentType,
    status: r.assignment.status,
    propertyName: r.assignment.propertyName,
    title: r.assignment.title,
    description: r.assignment.description,
    priority: r.assignment.priority,
    estimatedBudget: r.assignment.estimatedBudget,
    requestedCompletionDate: r.assignment.requestedCompletionDate,
    appointmentDatetime: r.assignment.appointmentDatetime,
    // Access instructions only shown if invite accepted
    accessInstructions: ["accepted","in_progress","provider_marked_complete","admin_approved","ready_for_invoice","invoiced"].includes(r.invite.status)
      ? r.assignment.accessInstructions
      : null,
    mediaJson: r.assignment.mediaJson,
    clientOrg: { id: r.org?.id, name: r.org?.name },
    createdAt: r.assignment.createdAt,
  }));

  res.json(result);
});

// GET /api/provider/direct/assignments/:id
// Returns a single assignment the provider has been invited to.
router.get("/assignments/:id", async (req, res) => {
  const pid = providerId(req as unknown as AuthenticatedRequest);

  const [row] = await db
    .select({
      invite: directAssignmentInvitesTable,
      assignment: directAssignmentsTable,
      org: directClientOrganizationsTable,
    })
    .from(directAssignmentInvitesTable)
    .innerJoin(directAssignmentsTable, eq(directAssignmentInvitesTable.assignmentId, directAssignmentsTable.id))
    .leftJoin(directClientOrganizationsTable, eq(directAssignmentsTable.clientOrgId, directClientOrganizationsTable.id))
    .where(and(
      eq(directAssignmentInvitesTable.providerId, pid),
      eq(directAssignmentsTable.id, req.params.id),
    ))
    .limit(1);

  if (!row) { res.status(404).json({ error: "Assignment not found or not accessible" }); return; }

  const showAccess = ["accepted","in_progress","provider_marked_complete","admin_approved","ready_for_invoice","invoiced"].includes(row.invite.status);

  res.json({
    inviteId: row.invite.id,
    inviteStatus: row.invite.status,
    invitedAt: row.invite.invitedAt,
    respondedAt: row.invite.respondedAt,
    id: row.assignment.id,
    assignmentNumber: row.assignment.assignmentNumber,
    assignmentType: row.assignment.assignmentType,
    status: row.assignment.status,
    propertyName: row.assignment.propertyName,
    title: row.assignment.title,
    description: row.assignment.description,
    categoryId: row.assignment.categoryId,
    areaId: row.assignment.areaId,
    priority: row.assignment.priority,
    estimatedBudget: row.assignment.estimatedBudget,
    requestedCompletionDate: row.assignment.requestedCompletionDate,
    appointmentDatetime: row.assignment.appointmentDatetime,
    accessInstructions: showAccess ? row.assignment.accessInstructions : null,
    mediaJson: row.assignment.mediaJson,
    clientOrg: { id: row.org?.id, name: row.org?.name },
    createdAt: row.assignment.createdAt,
    updatedAt: row.assignment.updatedAt,
  });
});

export default router;
