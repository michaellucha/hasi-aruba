/**
 * Hasi Direct — Admin routes
 * Mounted at /api/admin/direct (inside the admin router which already guards admin/staff)
 */
import { Router } from "express";
import { db, directClientOrganizationsTable, directAssignmentsTable, directAssignmentInvitesTable, directAssignmentAuditTable, directAssignmentSequenceTable, providerProfilesTable, providerAccountsTable } from "@workspace/db";
import { eq, desc, and, inArray, sql } from "drizzle-orm";
import { generateId } from "../lib/tokens";
import { logAudit } from "../lib/audit";
import { requireAuth } from "../lib/auth";
import type { Request } from "express";

const router = Router();

// All routes require admin or staff authentication
router.use(requireAuth("admin", "staff"));

function actorEmail(req: Request): string {
  return (req as any).user?.email ?? "admin@hasiaruba.com";
}

// ─── Sequence helper ──────────────────────────────────────────────────────────

async function nextAssignmentNumber(): Promise<string> {
  const [row] = await db
    .insert(directAssignmentSequenceTable)
    .values({ id: "singleton", lastNumber: 1 })
    .onConflictDoUpdate({ target: directAssignmentSequenceTable.id, set: { lastNumber: sql`direct_assignment_sequence.last_number + 1` } })
    .returning();
  return `HD-${String(row.lastNumber).padStart(4, "0")}`;
}

// ─── Client Organizations ─────────────────────────────────────────────────────

// GET /api/admin/direct/client-orgs
router.get("/client-orgs", async (_req, res) => {
  const orgs = await db.select().from(directClientOrganizationsTable).orderBy(directClientOrganizationsTable.name);
  res.json(orgs);
});

// POST /api/admin/direct/client-orgs
router.post("/client-orgs", async (req, res) => {
  const { name, financeEmail, generalContactEmail, contactPhone, billingAddress, defaultCurrency, preferredInvoiceLanguage, invoiceCutoffDay, invoiceSchedule, paymentProcessingNotes, invoiceRequirements, adminNotes } = req.body as Record<string, any>;
  if (!name || !financeEmail) { res.status(400).json({ error: "name and financeEmail are required" }); return; }
  const id = generateId();
  const [org] = await db.insert(directClientOrganizationsTable).values({
    id, name, financeEmail,
    generalContactEmail: generalContactEmail ?? null,
    contactPhone: contactPhone ?? null,
    billingAddress: billingAddress ?? null,
    defaultCurrency: defaultCurrency ?? "AWG",
    preferredInvoiceLanguage: preferredInvoiceLanguage ?? "en",
    invoiceCutoffDay: invoiceCutoffDay ?? 25,
    invoiceSchedule: invoiceSchedule ?? "monthly",
    paymentProcessingNotes: paymentProcessingNotes ?? null,
    invoiceRequirements: invoiceRequirements ?? null,
    adminNotes: adminNotes ?? null,
  }).returning();
  await logAudit({ actor: actorEmail(req), actorRole: "admin", action: "create_direct_client_org", entityType: "direct_client_org", entityId: id, description: `Created client org: ${name}` });
  res.status(201).json(org);
});

// GET /api/admin/direct/client-orgs/:id
router.get("/client-orgs/:id", async (req, res) => {
  const [org] = await db.select().from(directClientOrganizationsTable).where(eq(directClientOrganizationsTable.id, req.params.id)).limit(1);
  if (!org) { res.status(404).json({ error: "Not found" }); return; }
  res.json(org);
});

// PATCH /api/admin/direct/client-orgs/:id
router.patch("/client-orgs/:id", async (req, res) => {
  const allowed = ["name","financeEmail","generalContactEmail","contactPhone","billingAddress","defaultCurrency","preferredInvoiceLanguage","invoiceCutoffDay","invoiceSchedule","paymentProcessingNotes","invoiceRequirements","adminNotes","isActive"];
  const updates: Record<string, unknown> = {};
  for (const k of allowed) { if (req.body[k] !== undefined) updates[k] = req.body[k]; }
  if (Object.keys(updates).length === 0) { res.status(400).json({ error: "No fields to update" }); return; }
  const [org] = await db.update(directClientOrganizationsTable).set(updates).where(eq(directClientOrganizationsTable.id, req.params.id)).returning();
  if (!org) { res.status(404).json({ error: "Not found" }); return; }
  await logAudit({ actor: actorEmail(req), actorRole: "admin", action: "update_direct_client_org", entityType: "direct_client_org", entityId: req.params.id, description: `Updated client org: ${org.name}` });
  res.json(org);
});

// ─── Provider Direct Approval ─────────────────────────────────────────────────

// PATCH /api/admin/direct/providers/:id/approval
router.patch("/providers/:id/approval", async (req, res) => {
  const { approved } = req.body as { approved: boolean };
  const [p] = await db.update(providerProfilesTable).set({ hasDirectApproved: approved }).where(eq(providerProfilesTable.id, req.params.id)).returning();
  if (!p) { res.status(404).json({ error: "Not found" }); return; }
  await logAudit({ actor: actorEmail(req), actorRole: "admin", action: approved ? "grant_direct_access" : "revoke_direct_access", entityType: "provider", entityId: req.params.id, description: `Hasi Direct access ${approved ? "granted" : "revoked"} for ${p.displayName}` });
  res.json({ hasDirectApproved: p.hasDirectApproved });
});

// ─── Assignments ──────────────────────────────────────────────────────────────

// GET /api/admin/direct/assignments
router.get("/assignments", async (req, res) => {
  const { status, clientOrgId, page = "1", limit = "50" } = req.query as Record<string, string>;
  const pageNum = Math.max(1, parseInt(page));
  const limitNum = Math.min(100, Math.max(1, parseInt(limit)));
  const offset = (pageNum - 1) * limitNum;

  let rows = await db
    .select({
      assignment: directAssignmentsTable,
      org: { id: directClientOrganizationsTable.id, name: directClientOrganizationsTable.name },
      provider: { id: providerProfilesTable.id, displayName: providerProfilesTable.displayName },
    })
    .from(directAssignmentsTable)
    .leftJoin(directClientOrganizationsTable, eq(directAssignmentsTable.clientOrgId, directClientOrganizationsTable.id))
    .leftJoin(providerProfilesTable, eq(directAssignmentsTable.assignedProviderId, providerProfilesTable.id))
    .orderBy(desc(directAssignmentsTable.createdAt))
    .limit(limitNum)
    .offset(offset);

  if (status) rows = rows.filter(r => r.assignment.status === status);
  if (clientOrgId) rows = rows.filter(r => r.assignment.clientOrgId === clientOrgId);

  const result = rows.map(r => ({
    ...r.assignment,
    clientOrg: r.org,
    assignedProvider: r.provider?.id ? r.provider : null,
  }));
  res.json(result);
});

// POST /api/admin/direct/assignments
router.post("/assignments", async (req, res) => {
  const {
    clientOrgId, assignmentType, propertyName, title, description,
    categoryId, areaId, priority, estimatedBudget, requestedCompletionDate,
    appointmentDatetime, accessInstructions, adminNotes, mediaJson,
    providerIds, // array of provider IDs to invite
  } = req.body as Record<string, any>;

  if (!clientOrgId || !propertyName || !title || !description) {
    res.status(400).json({ error: "clientOrgId, propertyName, title, and description are required" });
    return;
  }

  const type = assignmentType ?? "direct";
  const ids = Array.isArray(providerIds) ? providerIds as string[] : [];

  const [org] = await db.select({ id: directClientOrganizationsTable.id }).from(directClientOrganizationsTable).where(eq(directClientOrganizationsTable.id, clientOrgId)).limit(1);
  if (!org) { res.status(400).json({ error: "Client org not found" }); return; }

  const assignmentNumber = await nextAssignmentNumber();
  const assignmentId = generateId();

  // For direct type, first invited provider is the assigned one
  const assignedProviderId = type === "direct" && ids.length > 0 ? ids[0] : null;
  const status = ids.length > 0 ? "invited" : "draft";

  const [assignment] = await db.insert(directAssignmentsTable).values({
    id: assignmentId,
    assignmentNumber,
    clientOrgId,
    assignmentType: type,
    status,
    propertyName,
    title,
    description,
    categoryId: categoryId ?? null,
    areaId: areaId ?? null,
    priority: priority ?? null,
    estimatedBudget: estimatedBudget ?? null,
    requestedCompletionDate: requestedCompletionDate ?? null,
    appointmentDatetime: appointmentDatetime ?? null,
    accessInstructions: accessInstructions ?? null,
    adminNotes: adminNotes ?? null,
    mediaJson: typeof mediaJson === "string" ? mediaJson : (Array.isArray(mediaJson) ? JSON.stringify(mediaJson) : "[]"),
    assignedProviderId,
    createdBy: actorEmail(req),
  }).returning();

  // Insert invite rows
  if (ids.length > 0) {
    await db.insert(directAssignmentInvitesTable).values(
      ids.map(pid => ({ id: generateId(), assignmentId, providerId: pid, status: "invited" }))
    );
  }

  // Audit
  await db.insert(directAssignmentAuditTable).values({
    id: generateId(), assignmentId, actor: actorEmail(req), actorRole: "admin", action: "create_assignment",
    description: `Created assignment ${assignmentNumber} (${type})${ids.length > 0 ? ` — invited ${ids.length} provider(s)` : " — draft"}`,
  });
  await logAudit({ actor: actorEmail(req), actorRole: "admin", action: "create_direct_assignment", entityType: "direct_assignment", entityId: assignmentId, description: `${assignmentNumber}: ${title}` });

  res.status(201).json(assignment);
});

// GET /api/admin/direct/assignments/:id
router.get("/assignments/:id", async (req, res) => {
  const [row] = await db
    .select({
      assignment: directAssignmentsTable,
      org: directClientOrganizationsTable,
      provider: { id: providerProfilesTable.id, displayName: providerProfilesTable.displayName, logoUrl: providerProfilesTable.logoUrl, email: providerProfilesTable.email },
    })
    .from(directAssignmentsTable)
    .leftJoin(directClientOrganizationsTable, eq(directAssignmentsTable.clientOrgId, directClientOrganizationsTable.id))
    .leftJoin(providerProfilesTable, eq(directAssignmentsTable.assignedProviderId, providerProfilesTable.id))
    .where(eq(directAssignmentsTable.id, req.params.id))
    .limit(1);

  if (!row) { res.status(404).json({ error: "Not found" }); return; }

  const invites = await db
    .select({
      invite: directAssignmentInvitesTable,
      provider: { id: providerProfilesTable.id, displayName: providerProfilesTable.displayName, logoUrl: providerProfilesTable.logoUrl },
    })
    .from(directAssignmentInvitesTable)
    .leftJoin(providerProfilesTable, eq(directAssignmentInvitesTable.providerId, providerProfilesTable.id))
    .where(eq(directAssignmentInvitesTable.assignmentId, req.params.id));

  const audit = await db
    .select()
    .from(directAssignmentAuditTable)
    .where(eq(directAssignmentAuditTable.assignmentId, req.params.id))
    .orderBy(desc(directAssignmentAuditTable.createdAt));

  res.json({
    ...row.assignment,
    clientOrg: row.org,
    assignedProvider: row.provider?.id ? row.provider : null,
    invites: invites.map(i => ({ ...i.invite, provider: i.provider })),
    auditTrail: audit,
  });
});

// PATCH /api/admin/direct/assignments/:id
router.patch("/assignments/:id", async (req, res) => {
  const allowed = ["status","propertyName","title","description","categoryId","areaId","priority","estimatedBudget","requestedCompletionDate","appointmentDatetime","accessInstructions","adminNotes","mediaJson","assignedProviderId"];
  const updates: Record<string, unknown> = {};
  for (const k of allowed) { if (req.body[k] !== undefined) updates[k] = req.body[k]; }

  if (Object.keys(updates).length === 0) { res.status(400).json({ error: "No fields to update" }); return; }

  const [assignment] = await db.update(directAssignmentsTable).set(updates).where(eq(directAssignmentsTable.id, req.params.id)).returning();
  if (!assignment) { res.status(404).json({ error: "Not found" }); return; }

  await db.insert(directAssignmentAuditTable).values({
    id: generateId(), assignmentId: req.params.id, actor: actorEmail(req), actorRole: "admin", action: "update_assignment",
    description: `Updated fields: ${Object.keys(updates).join(", ")}`,
  });
  res.json(assignment);
});

// POST /api/admin/direct/assignments/:id/invite — add providers to an existing assignment
router.post("/assignments/:id/invite", async (req, res) => {
  const { providerIds } = req.body as { providerIds: string[] };
  if (!Array.isArray(providerIds) || providerIds.length === 0) {
    res.status(400).json({ error: "providerIds (non-empty array) is required" }); return;
  }

  const [assignment] = await db.select().from(directAssignmentsTable).where(eq(directAssignmentsTable.id, req.params.id)).limit(1);
  if (!assignment) { res.status(404).json({ error: "Not found" }); return; }

  // Check which providers are already invited
  const existing = await db.select({ pid: directAssignmentInvitesTable.providerId })
    .from(directAssignmentInvitesTable)
    .where(and(eq(directAssignmentInvitesTable.assignmentId, req.params.id), inArray(directAssignmentInvitesTable.providerId, providerIds)));
  const existingPids = new Set(existing.map(e => e.pid));
  const newProviders = providerIds.filter(p => !existingPids.has(p));

  if (newProviders.length > 0) {
    await db.insert(directAssignmentInvitesTable).values(
      newProviders.map(pid => ({ id: generateId(), assignmentId: req.params.id, providerId: pid, status: "invited" }))
    );
  }

  // Promote draft → invited if needed
  if (assignment.status === "draft") {
    await db.update(directAssignmentsTable).set({ status: "invited" }).where(eq(directAssignmentsTable.id, req.params.id));
    // For direct assignments, set the assigned provider
    if (assignment.assignmentType === "direct" && !assignment.assignedProviderId && providerIds.length > 0) {
      await db.update(directAssignmentsTable).set({ assignedProviderId: providerIds[0] }).where(eq(directAssignmentsTable.id, req.params.id));
    }
  }

  await db.insert(directAssignmentAuditTable).values({
    id: generateId(), assignmentId: req.params.id, actor: actorEmail(req), actorRole: "admin", action: "invite_providers",
    description: `Invited ${newProviders.length} provider(s): ${newProviders.join(", ")}`,
  });

  res.json({ invited: newProviders.length, alreadyExisted: existingPids.size });
});

// GET /api/admin/direct/providers — list providers eligible for Hasi Direct
router.get("/providers", async (req, res) => {
  const { approved } = req.query as { approved?: string };
  const rows = await db
    .select({
      id: providerProfilesTable.id,
      displayName: providerProfilesTable.displayName,
      logoUrl: providerProfilesTable.logoUrl,
      status: providerProfilesTable.status,
      hasDirectApproved: providerProfilesTable.hasDirectApproved,
      email: providerAccountsTable.email,
    })
    .from(providerProfilesTable)
    .leftJoin(providerAccountsTable, eq(providerProfilesTable.accountId, providerAccountsTable.id))
    .where(eq(providerProfilesTable.status, "active"))
    .orderBy(providerProfilesTable.displayName);

  const result = approved === "true"
    ? rows.filter(r => r.hasDirectApproved)
    : approved === "false"
      ? rows.filter(r => !r.hasDirectApproved)
      : rows;

  res.json(result);
});

export default router;
