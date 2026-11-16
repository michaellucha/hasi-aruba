/**
 * Hasi Direct — Admin routes
 * Mounted at /api/admin/direct (inside the admin router which already guards admin/staff)
 */
import { Router } from "express";
import { db, directClientOrganizationsTable, directClientOrgProvidersTable, directClientOrgPropertiesTable, directAssignmentsTable, directAssignmentInvitesTable, directAssignmentAuditTable, directAssignmentSequenceTable, directAssignmentMediaTable, providerProfilesTable, providerAccountsTable, providerFeeEntriesTable, providerFeeRulesTable, pricingTiersTable, platformSettingsTable, directEligibleJobsTable, directInvoicesTable, directInvoiceJobsTable, providerInvoiceTemplatesTable, reviewsTable, directLabourPriceRequestsTable, directJobReceiptsTable, mediaUploadTokensTable, serviceCategoriesTable, directCategoriesTable, luchaPropertiesTable, jobPropertyAccessGrantsTable, directProofTokensTable, directInvoiceProofTokensTable , hostfullyPropertyLinksTable, orgApiKeysTable } from "@workspace/db";
import { eq, desc, and, or, inArray, not, sql, isNull, count, avg, sum, ne, gte, lt, lte, notInArray } from "drizzle-orm";
import { ObjectStorageService, ObjectNotFoundError } from "../lib/objectStorage";
import { generateProofOfWorkPdf, generateInvoicePdf, generateWorkReportPdf } from "../lib/directInvoicePdf";
import {
  ADMIN_DIRECT_INVOICE_REGEN_STATUSES,
  ADMIN_INVOICE_FINALIZATION_MAX_DURATION_MS,
  isAdminInvoiceFinalizationStale,
  REGENERATION_IMAGE_MAX_PIXELS,
  REGENERATION_MEDIA_TIMEOUT_MS,
  REGENERATION_SOURCE_IMAGE_MAX_BYTES,
  REGENERATION_UPLOAD_TIMEOUT_MS,
  finishInvoiceRegeneration,
  getActiveProofPageUrl,
  getStoredInvoiceFinancials,
  mapWithRegenerationConcurrency,
  startInvoiceRegeneration,
  withRegenerationTimeout,
} from "../lib/directInvoiceRegeneration";
import sharp from "sharp";
import { calculateDirectBreakdown } from "../lib/pricing";
import { calculateRuleFee } from "../lib/providerFeeSettlement";
import { generateId } from "../lib/tokens";
import { logAudit } from "../lib/audit";
import { findQuickLink, issueQuickLink, revokeQuickLink } from "../lib/direct-quick-link";
import { requireAuth, type AuthenticatedRequest } from "../lib/auth";
import { notify, notifyOrgAssignmentParticipants } from "../lib/notify";
import { needsOrgPriceConfirmation, orgPriceChanged, orgPriceConfirmation, orgPriceToConfirm } from "../lib/directPriceConfirm";
import { logger } from "../lib/logger";
import { isUniqueViolation, issueOrgKey, revokeOrgKey } from "../lib/orgApi";
import { publishJobEvent, fanOutSse } from "../lib/chatService";
import { revokeJobAccessGrants } from "../lib/propertyAccess";
import { NOT_ENABLED_ERROR, providerEnabledForOrg } from "../lib/directAccess";
import { allocateDirectInvoiceNumber, issuedDetailsSnapshot, templateForIssuedInvoice } from "../lib/directInvoiceIssue";
import { sendEmail, directAssignmentInviteEmail, directChangesRequestedEmail, directCompletionApprovedEmail, directCompletionRejectedEmail, directAssignmentCancelledEmail } from "../lib/email";
import type { Request } from "express";
import { randomBytes } from "crypto";
import { revokeLuchaProofSessions } from "../lib/lucha-proof-access";
import { listSafeHostfullyReviews } from "../lib/hostfully-reviews";
import { organizationHasPropertyAccess } from "../lib/direct-property-access";
import { autoAssignHostfullyProperties } from "../lib/hostfully";
import {
  DIRECT_INVOICE_OPEN_STATUSES,
  DIRECT_INVOICE_TERMINAL_STATUSES,
  calculateDirectInvoiceJobFinancials,
  getDirectInvoicePeriodBounds,
  isValidDirectInvoiceDateRange,
  sumDirectInvoiceFinancials,
} from "../lib/directInvoiceReconciliation";

const router = Router();

// All routes require admin or staff authentication
router.use(requireAuth("admin", "staff"));

function actorEmail(req: Request): string {
  return (req as any).user?.email ?? "admin@hasiaruba.com";
}

// Revokes all active browser sessions for a Lucha employee without changing proof
// tokens. Individual proof links remain revocable through the existing controls.
router.post("/lucha-proof-sessions/revoke", async (req, res): Promise<void> => {
  const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
  if (!/^[^\s@]+@luchaaruba\.com$/.test(email)) {
    res.status(400).json({ error: "A @luchaaruba.com email address is required" });
    return;
  }
  const auth = (req as unknown as AuthenticatedRequest).auth;
  const revokedCount = await revokeLuchaProofSessions(email, auth.email);
  await logAudit({
    actor: auth.email,
    actorRole: auth.role,
    action: "lucha_proof_sessions_revoked",
    entityType: "lucha_proof_access",
    entityId: email,
    description: "An administrator revoked active Lucha proof access sessions",
    metadata: { revokedCount },
  });
  res.json({ revokedCount });
});

// ─── Provider invitation helper ───────────────────────────────────────────────
async function notifyProviderInvited(
  pid: string,
  assignmentId: string,
  assignmentNumber: string,
  propertyName: string,
  title: string,
  orgName: string,
): Promise<void> {
  // Resolve provider email (prefer account email, fall back to profile email)
  const [pRow] = await db
    .select({ profileEmail: providerProfilesTable.email, accountEmail: providerAccountsTable.email })
    .from(providerProfilesTable)
    .leftJoin(providerAccountsTable, eq(providerProfilesTable.accountId, providerAccountsTable.id))
    .where(eq(providerProfilesTable.id, pid))
    .limit(1);
  const email = pRow?.accountEmail ?? pRow?.profileEmail;

  notify({
    recipientType: "provider",
    recipientId: pid,
    eventKey: `direct:${assignmentId}:invite:${pid}`,
    title: "New Hasi Direct Assignment",
    body: `${assignmentNumber} — new private assignment`,
    linkPath: `/provider/direct/${assignmentId}`,
  }).catch(() => {});

  if (email) {
    const html = directAssignmentInviteEmail(
      "en", assignmentNumber, propertyName, title, orgName,
      `${process.env.PUBLIC_APP_URL ?? "https://hasiaruba.com"}/provider/direct/${assignmentId}`,
    );
    sendEmail({
      to: email,
      subject: `New Hasi Direct assignment — ${assignmentNumber}`,
      html,
    }).catch(() => {});
  }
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
  const { name, financeEmail, generalContactEmail, contactPhone, billingAddress, defaultCurrency, preferredInvoiceLanguage, invoiceCutoffDay, invoiceSchedule, paymentProcessingNotes, invoiceRequirements, adminNotes, autoEnableHostfullyProperties } = req.body as Record<string, any>;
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
    autoEnableHostfullyProperties: autoEnableHostfullyProperties === true,
  }).returning();
  if (org.autoEnableHostfullyProperties) await autoAssignHostfullyProperties(db, [id]);
  await logAudit({ actor: actorEmail(req), actorRole: "admin", action: "create_direct_client_org", entityType: "direct_client_org", entityId: id, description: `Created client org: ${name}` });
  res.status(201).json(org);
});

// GET /api/admin/direct/client-orgs/:id
router.get("/client-orgs/:id", async (req, res) => {
  const [org] = await db.select().from(directClientOrganizationsTable).where(eq(directClientOrganizationsTable.id, req.params.id)).limit(1);
  if (!org) { res.status(404).json({ error: "Not found" }); return; }
  res.json(org);
});

// GET /api/admin/direct/client-orgs/:id/properties
router.get("/client-orgs/:id/properties", async (req, res) => {
  const orgId = req.params.id;
  const [org] = await db.select({ id: directClientOrganizationsTable.id }).from(directClientOrganizationsTable).where(eq(directClientOrganizationsTable.id, orgId)).limit(1);
  if (!org) { res.status(404).json({ error: "Not found" }); return; }
  const properties = await db.select({
    id: luchaPropertiesTable.id, name: luchaPropertiesTable.name, address: luchaPropertiesTable.address,
    mapLink: luchaPropertiesTable.mapLink, isActive: luchaPropertiesTable.isActive,
    relationshipId: directClientOrgPropertiesTable.id, enabled: directClientOrgPropertiesTable.enabled,
    externalPropertyId: directClientOrgPropertiesTable.externalPropertyId,
    hostfullyPropertyUid: hostfullyPropertyLinksTable.hostfullyPropertyUid,
  }).from(luchaPropertiesTable).leftJoin(directClientOrgPropertiesTable, and(
    eq(directClientOrgPropertiesTable.luchaPropertyId, luchaPropertiesTable.id),
    eq(directClientOrgPropertiesTable.clientOrgId, orgId),
  )).leftJoin(hostfullyPropertyLinksTable, eq(hostfullyPropertyLinksTable.luchaPropertyId, luchaPropertiesTable.id))
    .orderBy(luchaPropertiesTable.name);
  res.json(properties.map(({ hostfullyPropertyUid, ...property }) => ({
    ...property,
    enabled: property.enabled ?? false,
    isHostfully: hostfullyPropertyUid !== null,
  })));
});

router.patch("/client-orgs/:orgId/properties/:propertyId", async (req, res) => {
  const { orgId, propertyId } = req.params;
  const enabled = req.body?.enabled;
  // The organization's own id for this home (Lucha Portal property id) for the server API; null clears it.
  const ext = req.body?.externalPropertyId;
  if (ext !== undefined && ext !== null && (typeof ext !== "string" || !ext.trim() || ext.length > 100)) {
    res.status(400).json({ error: "externalPropertyId must be a non-empty string (max 100) or null" }); return;
  }
  if (typeof enabled !== "boolean" && ext === undefined) { res.status(400).json({ error: "enabled must be a boolean" }); return; }
  if (typeof enabled !== "boolean") {
    try {
      const rows = await db.update(directClientOrgPropertiesTable).set({ externalPropertyId: ext ? ext.trim() : null, updatedAt: new Date() })
        .where(and(eq(directClientOrgPropertiesTable.clientOrgId, orgId), eq(directClientOrgPropertiesTable.luchaPropertyId, propertyId)))
        .returning({ id: directClientOrgPropertiesTable.id });
      if (rows.length === 0) { res.status(404).json({ error: "Assign the property to the organization first" }); return; }
    } catch (err) {
      if (isUniqueViolation(err)) { res.status(409).json({ error: "Another home of this organization already has that id" }); return; }
      throw err;
    }
    await logAudit({ actor: actorEmail(req), actorRole: "admin", action: "map_org_property", entityType: "direct_client_org_property", entityId: `${orgId}:${propertyId}`, description: `Organization's id for property ${propertyId}: ${ext ? ext.trim() : "(cleared)"}` });
    res.json({ ok: true, externalPropertyId: ext ? ext.trim() : null });
    return;
  }
  const [[org], [property]] = await Promise.all([
    db.select({ id: directClientOrganizationsTable.id }).from(directClientOrganizationsTable).where(eq(directClientOrganizationsTable.id, orgId)).limit(1),
    db.select({ id: luchaPropertiesTable.id, isActive: luchaPropertiesTable.isActive }).from(luchaPropertiesTable).where(eq(luchaPropertiesTable.id, propertyId)).limit(1),
  ]);
  if (!org || !property) { res.status(404).json({ error: "Organization or property not found" }); return; }
  if (enabled && !property.isActive) { res.status(400).json({ error: "Inactive properties cannot be assigned" }); return; }
  await db.insert(directClientOrgPropertiesTable).values({ id: generateId(), clientOrgId: orgId, luchaPropertyId: propertyId, enabled })
    .onConflictDoUpdate({ target: [directClientOrgPropertiesTable.clientOrgId, directClientOrgPropertiesTable.luchaPropertyId], set: { enabled, updatedAt: new Date() } });
  await logAudit({ actor: actorEmail(req), actorRole: "admin", action: enabled ? "assign_org_property" : "remove_org_property", entityType: "direct_client_org_property", entityId: `${orgId}:${propertyId}`, description: `${enabled ? "Assigned" : "Removed"} property ${propertyId} ${enabled ? "to" : "from"} organization ${orgId}` });
  res.json({ ok: true, enabled });
});

// GET /api/admin/direct/client-orgs/:id/providers
// Lists active providers and whether they are enabled to work with this organization.
router.get("/client-orgs/:id/providers", async (req, res) => {
  const orgId = req.params.id;
  const [org] = await db.select({ id: directClientOrganizationsTable.id })
    .from(directClientOrganizationsTable)
    .where(eq(directClientOrganizationsTable.id, orgId))
    .limit(1);
  if (!org) { res.status(404).json({ error: "Not found" }); return; }

  const providers = await db.select({
    id: providerProfilesTable.id,
    companyName: providerProfilesTable.companyName,
    displayName: providerProfilesTable.displayName,
    status: providerProfilesTable.status,
    isPaused: providerProfilesTable.isPaused,
    hasDirectApproved: providerProfilesTable.hasDirectApproved,
    enabled: directClientOrgProvidersTable.enabled,
  })
    .from(providerProfilesTable)
    .leftJoin(
      directClientOrgProvidersTable,
      and(
        eq(directClientOrgProvidersTable.providerId, providerProfilesTable.id),
        eq(directClientOrgProvidersTable.clientOrgId, orgId),
      ),
    )
    .where(eq(providerProfilesTable.status, "active"))
    .orderBy(providerProfilesTable.companyName, providerProfilesTable.displayName);

  res.json(providers.map(provider => ({
    ...provider,
    enabled: provider.enabled === true,
  })));
});

// PATCH /api/admin/direct/client-orgs/:id/providers/:providerId
router.patch("/client-orgs/:id/providers/:providerId", async (req, res) => {
  const { enabled } = req.body as { enabled?: boolean };
  if (typeof enabled !== "boolean") { res.status(400).json({ error: "enabled must be a boolean" }); return; }

  const [[org], [provider]] = await Promise.all([
    db.select({ id: directClientOrganizationsTable.id, name: directClientOrganizationsTable.name })
      .from(directClientOrganizationsTable)
      .where(eq(directClientOrganizationsTable.id, req.params.id))
      .limit(1),
    db.select({
      id: providerProfilesTable.id,
      displayName: providerProfilesTable.displayName,
      status: providerProfilesTable.status,
      isPaused: providerProfilesTable.isPaused,
      hasDirectApproved: providerProfilesTable.hasDirectApproved,
    })
      .from(providerProfilesTable)
      .where(eq(providerProfilesTable.id, req.params.providerId))
      .limit(1),
  ]);
  if (!org) { res.status(404).json({ error: "Organization not found" }); return; }
  if (!provider) { res.status(404).json({ error: "Provider not found" }); return; }
  if (enabled && (provider.status !== "active" || provider.isPaused || !provider.hasDirectApproved)) {
    res.status(400).json({ error: "Provider must be active, unpaused, and approved for Hasi Direct before organization access can be enabled" });
    return;
  }

  await db.insert(directClientOrgProvidersTable).values({
    id: generateId(),
    clientOrgId: org.id,
    providerId: provider.id,
    enabled,
  }).onConflictDoUpdate({
    target: [directClientOrgProvidersTable.clientOrgId, directClientOrgProvidersTable.providerId],
    set: { enabled, updatedAt: new Date() },
  });

  await logAudit({
    actor: actorEmail(req),
    actorRole: "admin",
    action: enabled ? "grant_org_provider_access" : "revoke_org_provider_access",
    entityType: "direct_client_org",
    entityId: org.id,
    description: `${enabled ? "Enabled" : "Disabled"} ${provider.displayName} for ${org.name}`,
  });
  res.json({ enabled });
});

// ─── Quick-log links (provider + org) ─────────────────────────────────────────
// A quick link opens a one-screen "log a finished job" page for one provider and
// one organization, without a portal login. See lib/direct-quick-link.ts.

async function loadQuickLinkParties(orgId: string, providerId: string) {
  const [[org], [provider], [access]] = await Promise.all([
    db.select({ id: directClientOrganizationsTable.id, name: directClientOrganizationsTable.name })
      .from(directClientOrganizationsTable).where(eq(directClientOrganizationsTable.id, orgId)).limit(1),
    db.select({ id: providerProfilesTable.id, displayName: providerProfilesTable.displayName })
      .from(providerProfilesTable).where(eq(providerProfilesTable.id, providerId)).limit(1),
    db.select({ enabled: directClientOrgProvidersTable.enabled })
      .from(directClientOrgProvidersTable)
      .where(and(eq(directClientOrgProvidersTable.clientOrgId, orgId), eq(directClientOrgProvidersTable.providerId, providerId)))
      .limit(1),
  ]);
  return { org, provider, enabled: access?.enabled === true };
}

// GET /api/admin/direct/client-orgs/:id/providers/:providerId/quick-link
router.get("/client-orgs/:id/providers/:providerId/quick-link", async (req, res) => {
  const { org, provider } = await loadQuickLinkParties(req.params.id, req.params.providerId);
  if (!org || !provider) { res.status(404).json({ error: "Not found" }); return; }
  const link = await findQuickLink(provider.id, org.id);
  res.json(link ? { url: link.url, createdAt: link.createdAt, expiresAt: link.expiresAt } : { url: null });
});

// POST — issue (or replace) the link
router.post("/client-orgs/:id/providers/:providerId/quick-link", async (req, res) => {
  const { org, provider, enabled } = await loadQuickLinkParties(req.params.id, req.params.providerId);
  if (!org || !provider) { res.status(404).json({ error: "Not found" }); return; }
  if (!enabled) { res.status(400).json({ error: "Enable this provider for the organization before issuing a quick link" }); return; }
  const link = await issueQuickLink(provider.id, org.id, provider.displayName);
  await logAudit({
    actor: actorEmail(req), actorRole: "admin", action: "issue_direct_quick_link",
    entityType: "direct_client_org", entityId: org.id,
    description: `Issued a Hasi Direct quick-log link for ${provider.displayName} at ${org.name}`,
  });
  res.status(201).json({ url: link.url, createdAt: link.createdAt, expiresAt: link.expiresAt });
});

// DELETE — revoke the link
router.delete("/client-orgs/:id/providers/:providerId/quick-link", async (req, res) => {
  const { org, provider } = await loadQuickLinkParties(req.params.id, req.params.providerId);
  if (!org || !provider) { res.status(404).json({ error: "Not found" }); return; }
  const revoked = await revokeQuickLink(provider.id, org.id);
  if (revoked) {
    await logAudit({
      actor: actorEmail(req), actorRole: "admin", action: "revoke_direct_quick_link",
      entityType: "direct_client_org", entityId: org.id,
      description: `Revoked the Hasi Direct quick-log link for ${provider.displayName} at ${org.name}`,
    });
  }
  res.json({ revoked });
});

// PATCH /api/admin/direct/client-orgs/:id
// ─── Organization API keys (Lucha ↔ Hasi server API, contract hasi-lucha-v1) ───
// Admin only (not staff). A secret is shown once at issue; Hasi keeps a hash (API key) or an
// encrypted copy (signing secrets). Rotation keeps the old signing secret working for 7 days.
const ORG_KEY_KINDS = ["api_key", "lucha_signing", "hasi_signing"] as const;

router.get("/client-orgs/:id/api-keys", async (req, res) => {
  if ((req as unknown as AuthenticatedRequest).auth.role !== "admin") { res.status(403).json({ error: "Admins only" }); return; }
  const rows = await db.select({
    id: orgApiKeysTable.id, kind: orgApiKeysTable.kind, prefix: orgApiKeysTable.prefix, createdBy: orgApiKeysTable.createdBy,
    createdAt: orgApiKeysTable.createdAt, expiresAt: orgApiKeysTable.expiresAt, revokedAt: orgApiKeysTable.revokedAt, lastUsedAt: orgApiKeysTable.lastUsedAt,
  }).from(orgApiKeysTable).where(eq(orgApiKeysTable.orgId, req.params.id)).orderBy(desc(orgApiKeysTable.createdAt));
  res.json(rows);
});

router.post("/client-orgs/:id/api-keys", async (req, res) => {
  if ((req as unknown as AuthenticatedRequest).auth.role !== "admin") { res.status(403).json({ error: "Admins only" }); return; }
  const kind = req.body?.kind;
  const rotate = req.body?.rotate === "now" ? "now" : req.body?.rotate ? "overlap" : false;
  if (!ORG_KEY_KINDS.includes(kind)) { res.status(400).json({ error: "kind must be api_key, lucha_signing or hasi_signing" }); return; }
  const [org] = await db.select({ id: directClientOrganizationsTable.id }).from(directClientOrganizationsTable).where(eq(directClientOrganizationsTable.id, req.params.id)).limit(1);
  if (!org) { res.status(404).json({ error: "Organization not found" }); return; }
  // An API key is replaced at once (a leaked key must stop working); signing secrets overlap 7 days.
  const issued = await issueOrgKey(org.id, kind, actorEmail(req), kind === "api_key" && rotate ? "now" : rotate);
  await logAudit({ actor: actorEmail(req), actorRole: "admin", action: "issue_org_api_key", entityType: "direct_client_org", entityId: org.id, description: `Issued ${kind} ${issued.id}${rotate ? ` (rotation: ${kind === "api_key" ? "now" : rotate})` : ""}` });
  res.status(201).json({ id: issued.id, kind, prefix: issued.prefix, secret: issued.secret, shownOnce: true });
});

router.post("/client-orgs/:id/api-keys/:keyId/revoke", async (req, res) => {
  if ((req as unknown as AuthenticatedRequest).auth.role !== "admin") { res.status(403).json({ error: "Admins only" }); return; }
  const ok = await revokeOrgKey(req.params.id, req.params.keyId);
  if (!ok) { res.status(404).json({ error: "Key not found or already revoked" }); return; }
  await logAudit({ actor: actorEmail(req), actorRole: "admin", action: "revoke_org_api_key", entityType: "direct_client_org", entityId: req.params.id, description: `Revoked ${req.params.keyId}` });
  res.json({ revoked: true });
});

router.patch("/client-orgs/:id", async (req, res) => {
  const allowed = ["name","financeEmail","generalContactEmail","contactPhone","billingAddress","defaultCurrency","preferredInvoiceLanguage","invoiceCutoffDay","invoiceSchedule","paymentProcessingNotes","invoiceRequirements","adminNotes","isActive","autoEnableHostfullyProperties"];
  const updates: Record<string, unknown> = {};
  for (const k of allowed) { if (req.body[k] !== undefined) updates[k] = req.body[k]; }
  // Where case updates are sent (the organization's own system). Admins only, https only; null stops sending.
  if (req.body.integrationBaseUrl !== undefined) {
    if ((req as unknown as AuthenticatedRequest).auth.role !== "admin") { res.status(403).json({ error: "Admins only" }); return; }
    const v = req.body.integrationBaseUrl;
    if (v !== null) {
      let ok = false;
      try { const u = new URL(String(v)); ok = u.protocol === "https:" && !u.username && !u.password; } catch { ok = false; }
      if (!ok) { res.status(400).json({ error: "integrationBaseUrl must be an https address or null" }); return; }
    }
    updates.integrationBaseUrl = v === null ? null : String(v).replace(/\/+$/, "");
  }
  if (Object.keys(updates).length === 0) { res.status(400).json({ error: "No fields to update" }); return; }
  if (updates.autoEnableHostfullyProperties !== undefined && typeof updates.autoEnableHostfullyProperties !== "boolean") {
    res.status(400).json({ error: "autoEnableHostfullyProperties must be a boolean" }); return;
  }
  const [org] = await db.update(directClientOrganizationsTable).set(updates).where(eq(directClientOrganizationsTable.id, req.params.id)).returning();
  if (!org) { res.status(404).json({ error: "Not found" }); return; }
  // Switching auto-enable on takes effect immediately instead of waiting for the next Hostfully sync.
  let autoAssigned = 0;
  if (updates.autoEnableHostfullyProperties === true) autoAssigned = await autoAssignHostfullyProperties(db, [org.id]);
  await logAudit({ actor: actorEmail(req), actorRole: "admin", action: "update_direct_client_org", entityType: "direct_client_org", entityId: req.params.id, description: `Updated client org: ${org.name}${updates.autoEnableHostfullyProperties !== undefined ? ` (auto-enable Hostfully properties: ${updates.autoEnableHostfullyProperties ? "on" : "off"}, ${autoAssigned} assigned)` : ""}` });
  res.json({ ...org, autoAssigned });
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

  // Build WHERE conditions so filters are applied before pagination
  const conditions = [];
  if (status) conditions.push(eq(directAssignmentsTable.status, status));
  if (clientOrgId) conditions.push(eq(directAssignmentsTable.clientOrgId, clientOrgId));

  const rows = await db
    .select({
      assignment: directAssignmentsTable,
      org: { id: directClientOrganizationsTable.id, name: directClientOrganizationsTable.name },
      provider: { id: providerProfilesTable.id, displayName: providerProfilesTable.displayName },
      directCategoryName: directCategoriesTable.name,
      legacyCategoryName: serviceCategoriesTable.name,
    })
    .from(directAssignmentsTable)
    .leftJoin(directClientOrganizationsTable, eq(directAssignmentsTable.clientOrgId, directClientOrganizationsTable.id))
    .leftJoin(providerProfilesTable, eq(directAssignmentsTable.assignedProviderId, providerProfilesTable.id))
    .leftJoin(directCategoriesTable, eq(directAssignmentsTable.directCategoryId, directCategoriesTable.id))
    .leftJoin(serviceCategoriesTable, eq(directAssignmentsTable.categoryId, serviceCategoriesTable.id))
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(directAssignmentsTable.createdAt))
    .limit(limitNum)
    .offset(offset);

  const result = rows.map(r => ({
    ...r.assignment,
    clientOrg: r.org,
    assignedProvider: r.provider?.id ? r.provider : null,
    categoryName: r.directCategoryName ?? r.legacyCategoryName ?? null,
  }));
  res.json(result);
});

// POST /api/admin/direct/assignments
router.post("/assignments", async (req, res) => {
  const {
    clientOrgId, assignmentType, propertyName, title, description,
    categoryId, directCategoryId, areaId, priority, labourPrice, requestedCompletionDate,
    appointmentDatetime, mapLink, locationNote, adminNotes, mediaJson,
    providerIds, // array of provider IDs to invite
    sendToAll,   // broadcast to all approved Hasi Direct providers
    numAcUnits,  // AC-specific: number of units
    acDetails,   // AC-specific: brand/model info
    luchaPropertyId, // optional FK to lucha_properties
    hostfullyReviewId, // optional safe source link from Hostfully Reviews
    uploadTokenIds,  // optional: pre-uploaded media token IDs
  } = req.body as Record<string, any>;

  // Validate optional URL field
  if (mapLink && typeof mapLink === "string" && mapLink.trim()) {
    try { new URL(mapLink.trim()); } catch {
      res.status(400).json({ error: "mapLink must be a valid URL" }); return;
    }
  }
  if (locationNote && typeof locationNote === "string" && locationNote.length > 150) {
    res.status(400).json({ error: "locationNote must be 150 characters or less" }); return;
  }

  if (!clientOrgId || !propertyName || !title || !description) {
    res.status(400).json({ error: "clientOrgId, propertyName, title, and description are required" });
    return;
  }

  let resolvedDirectCategoryId: string | null = null;
  if (directCategoryId && typeof directCategoryId === "string") {
    const [directCategory] = await db.select({ id: directCategoriesTable.id })
      .from(directCategoriesTable)
      .where(and(eq(directCategoriesTable.id, directCategoryId), eq(directCategoriesTable.isActive, true)))
      .limit(1);
    if (!directCategory) {
      res.status(400).json({ error: "directCategoryId must reference an active Hasi Direct category" });
      return;
    }
    resolvedDirectCategoryId = directCategory.id;
  }

  // Validate luchaPropertyId if provided — must exist and be active
  let resolvedLuchaPropertyId: string | null = null;
  if (luchaPropertyId && typeof luchaPropertyId === "string" && luchaPropertyId.trim()) {
    const [prop] = await db
      .select({ id: luchaPropertiesTable.id, isActive: luchaPropertiesTable.isActive })
      .from(luchaPropertiesTable)
      .where(eq(luchaPropertiesTable.id, luchaPropertyId.trim()))
      .limit(1);
    if (!prop) { res.status(400).json({ error: "luchaPropertyId does not reference a known property" }); return; }
    if (!prop.isActive) { res.status(400).json({ error: "luchaPropertyId references an inactive property" }); return; }
    if (!await organizationHasPropertyAccess(String(clientOrgId), prop.id)) { res.status(400).json({ error: "Property is not assigned to this organization" }); return; }
    resolvedLuchaPropertyId = prop.id;
  }
  let resolvedHostfullyReviewId: string | null = null;
  if (hostfullyReviewId && typeof hostfullyReviewId === "string") {
    if (!resolvedLuchaPropertyId) {
      res.status(400).json({ error: "A review-based assignment must use its linked property" });
      return;
    }
    const matchingReview = (await listSafeHostfullyReviews({
      propertyId: resolvedLuchaPropertyId,
      limit: 5000,
    })).find((review) => review.id === hostfullyReviewId);
    if (!matchingReview) {
      res.status(400).json({ error: "Hostfully review does not match the selected property" });
      return;
    }
    resolvedHostfullyReviewId = matchingReview.id;
  }

  // AC-specific validation: numAcUnits is required and must be a positive integer
  if (categoryId === "cat-003") {
    if (typeof numAcUnits !== "number" || !Number.isInteger(numAcUnits) || numAcUnits < 1) {
      res.status(400).json({ error: "numAcUnits is required for Air Conditioning & Refrigeration assignments and must be a positive integer" });
      return;
    }
  }

  // sendToAll forces private_opportunity type and invites every approved provider
  const type = sendToAll ? "private_opportunity" : (assignmentType ?? "direct");
  let ids = Array.isArray(providerIds) ? providerIds as string[] : [];
  if (sendToAll) {
    // "Send to all" means all approved providers on this organization's enabled list.
    const allApproved = await db
      .select({ id: providerProfilesTable.id })
      .from(providerProfilesTable)
      .innerJoin(directClientOrgProvidersTable, and(
        eq(directClientOrgProvidersTable.providerId, providerProfilesTable.id),
        eq(directClientOrgProvidersTable.clientOrgId, String(clientOrgId)),
        eq(directClientOrgProvidersTable.enabled, true),
      ))
      .where(eq(providerProfilesTable.hasDirectApproved, true));
    ids = allApproved.map(p => p.id);
  } else if (ids.length > 0) {
    // Explicitly chosen providers must be on the organization's enabled list.
    const notEnabled: string[] = [];
    for (const p of ids) if (!(await providerEnabledForOrg(p, String(clientOrgId)))) notEnabled.push(p);
    if (notEnabled.length > 0) {
      res.status(400).json({ error: `${NOT_ENABLED_ERROR}. Enable them for the organization first.`, code: "provider_not_enabled", providerIds: notEnabled }); return;
    }
  }

  const [org] = await db.select({ id: directClientOrganizationsTable.id, name: directClientOrganizationsTable.name }).from(directClientOrganizationsTable).where(eq(directClientOrganizationsTable.id, clientOrgId)).limit(1);
  if (!org) { res.status(400).json({ error: "Client org not found" }); return; }
  // A matching active settlement rule also acts as the safe default routing
  // rule. Explicit admin selections always win, preserving override control.
  if (type === "direct" && ids.length === 0 && categoryId) {
    const today = new Date().toISOString().slice(0, 10);
    const [routeRule] = await db.select({ providerId: providerFeeRulesTable.providerId })
      .from(providerFeeRulesTable)
      .innerJoin(providerProfilesTable, eq(providerFeeRulesTable.providerId, providerProfilesTable.id))
      .where(and(
        eq(providerFeeRulesTable.clientOrgId, clientOrgId),
        eq(providerFeeRulesTable.categoryId, categoryId),
        eq(providerFeeRulesTable.isActive, true),
        eq(providerProfilesTable.hasDirectApproved, true),
        or(isNull(providerFeeRulesTable.effectiveFrom), lte(providerFeeRulesTable.effectiveFrom, today)),
        or(isNull(providerFeeRulesTable.effectiveTo), gte(providerFeeRulesTable.effectiveTo, today)),
      )).orderBy(desc(providerFeeRulesTable.createdAt)).limit(1);
    // The fee rule's provider is the default only while on the organization's enabled list.
    if (routeRule && (await providerEnabledForOrg(routeRule.providerId, clientOrgId))) ids = [routeRule.providerId];
  }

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
    directCategoryId: resolvedDirectCategoryId,
    areaId: areaId ?? null,
    priority: priority ?? null,
    labourPrice: labourPrice ?? null,
    requestedCompletionDate: requestedCompletionDate ?? null,
    appointmentDatetime: appointmentDatetime ?? null,
    mapLink: (mapLink && typeof mapLink === "string" && mapLink.trim()) ? mapLink.trim() : null,
    locationNote: (locationNote && typeof locationNote === "string" && locationNote.trim()) ? locationNote.trim() : null,
    luchaPropertyId: resolvedLuchaPropertyId,
    hostfullyReviewId: resolvedHostfullyReviewId,
    adminNotes: adminNotes ?? null,
    mediaJson: typeof mediaJson === "string" ? mediaJson : (Array.isArray(mediaJson) ? JSON.stringify(mediaJson) : "[]"),
    assignedProviderId,
    createdBy: actorEmail(req),
    numAcUnits: categoryId === "cat-003" && typeof numAcUnits === "number" && numAcUnits > 0 ? numAcUnits : null,
    acDetails: categoryId === "cat-003" && typeof acDetails === "string" && acDetails.trim() ? acDetails.trim() : null,
  }).returning();

  // Insert invite rows
  if (ids.length > 0) {
    await db.insert(directAssignmentInvitesTable).values(
      ids.map(pid => ({ id: generateId(), assignmentId, providerId: pid, status: "invited" }))
    );
  }

  // ── Register pre-built mediaJson paths (legacy / API-direct callers) ──────
  const parsedMedia: Array<{ url: string; mediaType: string }> = (() => {
    try { return Array.isArray(mediaJson) ? mediaJson : JSON.parse(typeof mediaJson === "string" ? mediaJson : "[]"); }
    catch { return []; }
  })();
  const photoMedia = parsedMedia.filter(m => m.url?.startsWith('/objects/'));
  if (photoMedia.length > 0) {
    await db.insert(directAssignmentMediaTable).values(
      photoMedia.map(m => ({ id: generateId(), assignmentId, url: m.url, mediaType: m.mediaType ?? 'photo' }))
    ).onConflictDoNothing();
  }

  // ── Process upload tokens from the admin create form ────────────────────
  const ADMIN_ALLOWED_MEDIA_TYPES = new Set([
    'image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif',
    'video/mp4', 'video/quicktime', 'video/webm', 'video/x-m4v',
  ]);
  const ADMIN_MAX_FILE_SIZE_BYTES = 100 * 1024 * 1024; // 100 MB

  if (Array.isArray(uploadTokenIds) && uploadTokenIds.length > 0) {
    const tokenIds = (uploadTokenIds as string[]).slice(0, 20);
    const now = new Date();
    const objectStorage = new ObjectStorageService();
    const claimedMedia: { url: string; mediaType: string }[] = [];

    for (const tokenId of tokenIds) {
      const [token] = await db
        .select()
        .from(mediaUploadTokensTable)
        .where(eq(mediaUploadTokensTable.id, tokenId))
        .limit(1);
      if (!token || token.expiresAt < now) continue;

      // Verify object exists in storage and check MIME / size
      let actualContentType: string;
      let actualSize: number;
      try {
        const meta = await objectStorage.getObjectEntityMetadata(token.objectPath);
        actualContentType = meta.contentType.split(';')[0].trim().toLowerCase();
        actualSize = meta.size;
      } catch (err) {
        if (err instanceof ObjectNotFoundError) continue;
        throw err;
      }
      if (!ADMIN_ALLOWED_MEDIA_TYPES.has(actualContentType)) continue;
      if (actualSize > ADMIN_MAX_FILE_SIZE_BYTES) continue;

      // Atomic claim
      const claimed = await db
        .update(mediaUploadTokensTable)
        .set({ usedAt: now })
        .where(and(
          eq(mediaUploadTokensTable.id, tokenId),
          sql`${mediaUploadTokensTable.usedAt} IS NULL`,
          sql`${mediaUploadTokensTable.expiresAt} > NOW()`,
        ))
        .returning({ objectPath: mediaUploadTokensTable.objectPath });

      if (claimed.length > 0) {
        claimedMedia.push({
          url: claimed[0].objectPath,
          mediaType: actualContentType.startsWith('video/') ? 'video' : 'photo',
        });
      }
    }

    if (claimedMedia.length > 0) {
      await db.insert(directAssignmentMediaTable).values(
        claimedMedia.map(m => ({ id: generateId(), assignmentId, url: m.url, mediaType: m.mediaType }))
      ).onConflictDoNothing();

      await db
        .update(directAssignmentsTable)
        .set({ mediaJson: JSON.stringify(claimedMedia) })
        .where(eq(directAssignmentsTable.id, assignmentId));

      (assignment as any).mediaJson = JSON.stringify(claimedMedia);
    }
  }

  // Audit
  await db.insert(directAssignmentAuditTable).values({
    id: generateId(), assignmentId, actor: actorEmail(req), actorRole: "admin", action: "create_assignment",
    description: `Created assignment ${assignmentNumber} (${type})${ids.length > 0 ? ` — invited ${ids.length} provider(s)` : " — draft"}`,
  });
  await logAudit({ actor: actorEmail(req), actorRole: "admin", action: "create_direct_assignment", entityType: "direct_assignment", entityId: assignmentId, description: `${assignmentNumber}: ${title}` });

  // Notify each invited provider (fire-and-forget)
  if (ids.length > 0) {
    for (const pid of ids) {
      notifyProviderInvited(pid, assignmentId, assignmentNumber, propertyName, title, org.name).catch(() => {});
    }
  }
  notifyOrgAssignmentParticipants(assignmentId, {
    eventKey: `direct:${assignmentId}:created`,
    title: "New Hasi Direct assignment",
    body: `${assignmentNumber} is available in Property Operations`,
    type: "quote",
  }).catch(() => {});

  res.status(201).json(assignment);
});

// GET /api/admin/direct/assignments/:id
router.get("/assignments/:id", async (req, res) => {
  const [row] = await db
    .select({
      assignment: directAssignmentsTable,
      org: directClientOrganizationsTable,
      provider: {
        id: providerProfilesTable.id,
        displayName: providerProfilesTable.displayName,
        logoUrl: providerProfilesTable.logoUrl,
        email: providerProfilesTable.email,
        isFoundingProvider: providerProfilesTable.isFoundingProvider,
        foundingJobsUsed: providerProfilesTable.foundingJobsUsed,
      },
      directCategoryName: directCategoriesTable.name,
      legacyCategoryName: serviceCategoriesTable.name,
    })
    .from(directAssignmentsTable)
    .leftJoin(directClientOrganizationsTable, eq(directAssignmentsTable.clientOrgId, directClientOrganizationsTable.id))
    .leftJoin(providerProfilesTable, eq(directAssignmentsTable.assignedProviderId, providerProfilesTable.id))
    .leftJoin(directCategoriesTable, eq(directAssignmentsTable.directCategoryId, directCategoriesTable.id))
    .leftJoin(serviceCategoriesTable, eq(directAssignmentsTable.categoryId, serviceCategoriesTable.id))
    .where(eq(directAssignmentsTable.id, req.params.id))
    .limit(1);

  if (!row) { res.status(404).json({ error: "Not found" }); return; }

  // Check whether an eligible-job record exists for this assignment
  const [eligibleJobRow] = await db
    .select({ id: directEligibleJobsTable.id })
    .from(directEligibleJobsTable)
    .where(eq(directEligibleJobsTable.assignmentId, req.params.id))
    .limit(1);

  const [invites, audit, labourPriceRequests, proofTokenRows, settingsRows] = await Promise.all([
    db
      .select({
        invite: directAssignmentInvitesTable,
        provider: { id: providerProfilesTable.id, displayName: providerProfilesTable.displayName, logoUrl: providerProfilesTable.logoUrl },
      })
      .from(directAssignmentInvitesTable)
      .leftJoin(providerProfilesTable, eq(directAssignmentInvitesTable.providerId, providerProfilesTable.id))
      .where(eq(directAssignmentInvitesTable.assignmentId, req.params.id)),
    db
      .select()
      .from(directAssignmentAuditTable)
      .where(eq(directAssignmentAuditTable.assignmentId, req.params.id))
      .orderBy(desc(directAssignmentAuditTable.createdAt)),
    // Fetch ALL price change requests (ordered newest first) so admin can see full history.
    db
      .select()
      .from(directLabourPriceRequestsTable)
      .where(eq(directLabourPriceRequestsTable.assignmentId, req.params.id))
      .orderBy(desc(directLabourPriceRequestsTable.createdAt)),
    // Fetch proof token (if any) — shown in admin detail so admin can see proof page URL and revoke
    db
      .select({
        id: directProofTokensTable.id,
        token: directProofTokensTable.token,
        revokedAt: directProofTokensTable.revokedAt,
        revokedBy: directProofTokensTable.revokedBy,
        createdAt: directProofTokensTable.createdAt,
      })
      .from(directProofTokensTable)
      .where(eq(directProofTokensTable.assignmentId, req.params.id))
      .limit(1),
    db.select({
      foundingProviderEnabled: platformSettingsTable.foundingProviderEnabled,
      foundingProviderFreeJobs: platformSettingsTable.foundingProviderFreeJobs,
    })
      .from(platformSettingsTable)
      .where(eq(platformSettingsTable.id, "singleton"))
      .limit(1),
  ]);

  const activePriceChangeRequest =
    labourPriceRequests.find(r => r.status === "pending") ??
    labourPriceRequests[0] ??
    null;

  // Fetch linked Lucha property (name only — no credentials — for admin detail view)
  let luchaProperty: { id: string; name: string; address: string; mapLink: string | null; accessInstructions: string | null } | null = null;
  if (row.assignment.luchaPropertyId) {
    const [lp] = await db
      .select({
        id: luchaPropertiesTable.id,
        name: luchaPropertiesTable.name,
        address: luchaPropertiesTable.address,
        mapLink: luchaPropertiesTable.mapLink,
        accessInstructions: luchaPropertiesTable.accessInstructions,
      })
      .from(luchaPropertiesTable)
      .where(eq(luchaPropertiesTable.id, row.assignment.luchaPropertyId))
      .limit(1);
    luchaProperty = lp ?? null;
  }

  const proofToken = proofTokenRows[0] ?? null;
  const settings = settingsRows[0];
  // Match the approval route: the agreed contract price is the default approval
  // amount. A provider's completion submission can document work, but it does not
  // silently replace the agreed labour price.
  const approvalLabourAmount =
    row.assignment.approvedLabourPrice ??
    row.assignment.labourPrice ??
    row.assignment.completionFinalAmount;
  const directFeePreview = approvalLabourAmount != null
    ? calculateDirectBreakdown(approvalLabourAmount, {
      isFoundingProvider: row.provider?.isFoundingProvider ?? false,
      foundingJobsUsed: row.provider?.foundingJobsUsed ?? 0,
      foundingJobsAllowed: settings?.foundingProviderFreeJobs ?? 2,
      foundingProviderEnabled: settings?.foundingProviderEnabled ?? true,
    })
    : null;
  const publicAppUrl = process.env.PUBLIC_APP_URL ?? "https://hasiaruba.com";
  // Price after the work: has the organization's manager confirmed the provider's price?
  const orgPrice = needsOrgPriceConfirmation(row.assignment)
    ? { needed: true, confirmation: await orgPriceConfirmation(row.assignment), toConfirm: await orgPriceToConfirm(row.assignment) }
    : { needed: false, confirmation: null, toConfirm: null };

  res.json({
    ...row.assignment,
    orgPrice,
    categoryName: row.directCategoryName ?? row.legacyCategoryName ?? null,
    clientOrg: row.org,
    assignedProvider: row.provider?.id ? row.provider : null,
    invites: invites.map(i => ({ ...i.invite, provider: i.provider })),
    auditTrail: audit,
    labourPriceRequests,
    activePriceChangeRequest,
    directFeePreview,
    luchaProperty,
    hasEligibleJob: !!eligibleJobRow,
    proofToken: proofToken ? {
      ...proofToken,
      proofPageUrl: `${publicAppUrl}/proof/${proofToken.token}`,
    } : null,
  });
});

// POST /api/admin/direct/assignments/:id/create-eligible-job
// Retroactive repair: creates the missing eligible-job record for an already-approved
// assignment that somehow ended up without one (e.g. all price fields were null at approval time).
router.post("/assignments/:id/create-eligible-job", async (req, res) => {
  const [row] = await db
    .select({
      assignment: directAssignmentsTable,
      org: { id: directClientOrganizationsTable.id, name: directClientOrganizationsTable.name },
    })
    .from(directAssignmentsTable)
    .leftJoin(directClientOrganizationsTable, eq(directAssignmentsTable.clientOrgId, directClientOrganizationsTable.id))
    .where(eq(directAssignmentsTable.id, req.params.id))
    .limit(1);

  if (!row) { res.status(404).json({ error: "Assignment not found" }); return; }

  const { assignment } = row;
  const APPROVED_STATUSES = ["admin_approved", "ready_for_invoice", "invoiced"];
  if (!APPROVED_STATUSES.includes(assignment.status)) {
    res.status(409).json({ error: "Assignment must be in admin_approved, ready_for_invoice, or invoiced status to create a missing eligible-job record" });
    return;
  }
  if (!assignment.assignedProviderId) {
    res.status(409).json({ error: "Assignment has no assigned provider" });
    return;
  }
  if (!assignment.clientOrgId) {
    res.status(409).json({ error: "Assignment has no client organisation" });
    return;
  }

  // Check if one already exists — idempotent
  const [existing] = await db
    .select({ id: directEligibleJobsTable.id })
    .from(directEligibleJobsTable)
    .where(eq(directEligibleJobsTable.assignmentId, req.params.id))
    .limit(1);
  if (existing) {
    res.json({ ok: true, eligibleJobId: existing.id, created: false, message: "Eligible job record already exists" });
    return;
  }

  // Compute amount: prefer adminApprovedAmount, fall back to labourPrice
  const approvedAmount = assignment.adminApprovedAmount ?? assignment.labourPrice;
  if (!approvedAmount || approvedAmount <= 0) {
    res.status(422).json({ error: "Cannot create eligible-job record: no approved amount or labour price is set on this assignment. Set a labour price first." });
    return;
  }

  // Derive billing period from adminApprovedAt if available, otherwise now
  const billingDate = assignment.adminApprovedAt ?? new Date();
  const billingPeriod = `${billingDate.getFullYear()}-${String(billingDate.getMonth() + 1).padStart(2, "0")}`;

  const newId = generateId();
  await db.insert(directEligibleJobsTable).values({
    id: newId,
    assignmentId: req.params.id,
    providerId: assignment.assignedProviderId,
    clientOrgId: assignment.clientOrgId,
    approvedAmount,
    billingPeriod,
    eligibleAt: billingDate,
  }).onConflictDoNothing();

  await logAudit({
    actor: actorEmail(req), actorRole: "admin",
    action: "create_eligible_job_repair",
    entityType: "direct_assignment", entityId: req.params.id,
    description: `Retroactively created missing eligible-job record (amount: ${approvedAmount}) for ${assignment.assignmentNumber ?? req.params.id}`,
  });

  res.status(201).json({ ok: true, eligibleJobId: newId, created: true, approvedAmount });
});

// POST /api/admin/direct/assignments/:id/proof-token/revoke
// Revokes the video proof token for an assignment. The proof page immediately shows "unavailable".
router.post("/assignments/:id/proof-token/revoke", async (req, res) => {
  const [tokenRow] = await db
    .select({ id: directProofTokensTable.id, revokedAt: directProofTokensTable.revokedAt })
    .from(directProofTokensTable)
    .where(eq(directProofTokensTable.assignmentId, req.params.id))
    .limit(1);

  if (!tokenRow) {
    res.status(404).json({ error: "No proof token found for this assignment" });
    return;
  }
  if (tokenRow.revokedAt) {
    res.status(409).json({ error: "Proof token is already revoked" });
    return;
  }

  const [updated] = await db
    .update(directProofTokensTable)
    .set({ revokedAt: new Date(), revokedBy: actorEmail(req) })
    .where(eq(directProofTokensTable.id, tokenRow.id))
    .returning();

  await logAudit({
    actor: actorEmail(req), actorRole: "admin",
    action: "revoke_proof_token",
    entityType: "direct_assignment", entityId: req.params.id,
    description: `Revoked video proof token for assignment ${req.params.id}`,
  });

  res.json({ ok: true, revokedAt: updated.revokedAt });
});

// POST /api/admin/direct/invoices/:id/proof-token/revoke
// Revokes only the invoice-wide proof collection. It deliberately leaves the
// invoice record, PDFs, amounts, and individual assignment proof tokens intact.
router.post("/invoices/:id/proof-token/revoke", async (req, res) => {
  const [tokenRow] = await db
    .select({ id: directInvoiceProofTokensTable.id, revokedAt: directInvoiceProofTokensTable.revokedAt })
    .from(directInvoiceProofTokensTable)
    .where(eq(directInvoiceProofTokensTable.invoiceId, req.params.id))
    .limit(1);
  if (!tokenRow) {
    res.status(404).json({ error: "No invoice proof token found" });
    return;
  }
  if (tokenRow.revokedAt) {
    res.status(409).json({ error: "Invoice proof token is already revoked" });
    return;
  }

  const [updated] = await db
    .update(directInvoiceProofTokensTable)
    .set({ revokedAt: new Date(), revokedBy: actorEmail(req) })
    .where(eq(directInvoiceProofTokensTable.id, tokenRow.id))
    .returning();
  await logAudit({
    actor: actorEmail(req), actorRole: "admin",
    action: "revoke_invoice_proof_token",
    entityType: "direct_invoice", entityId: req.params.id,
    description: `Revoked complete-work proof token for invoice ${req.params.id}`,
  });
  res.json({ ok: true, revokedAt: updated.revokedAt });
});

// GET /api/admin/direct/assignments/:id/pdf/proof
router.get("/assignments/:id/pdf/proof", async (req, res) => {
  const [row] = await db
    .select({
      assignment: directAssignmentsTable,
      org: directClientOrganizationsTable,
      provider: { id: providerProfilesTable.id, displayName: providerProfilesTable.displayName },
    })
    .from(directAssignmentsTable)
    .leftJoin(directClientOrganizationsTable, eq(directAssignmentsTable.clientOrgId, directClientOrganizationsTable.id))
    .leftJoin(providerProfilesTable, eq(directAssignmentsTable.assignedProviderId, providerProfilesTable.id))
    .where(eq(directAssignmentsTable.id, req.params.id))
    .limit(1);

  if (!row) { res.status(404).json({ error: "Not found" }); return; }

  const a = row.assignment;
  const COMPLETION_STATUSES = ["provider_marked_complete", "changes_requested", "admin_approved", "ready_for_invoice", "invoiced"];
  if (!COMPLETION_STATUSES.includes(a.status) || !a.completionDate) {
    res.status(409).json({ error: "Assignment has no completion data yet" }); return;
  }

  const proofStorage = new ObjectStorageService();
  const today = new Date().toISOString().slice(0, 10);

  const parsedImages: unknown[] = (() => { try { return JSON.parse(a.completionImagesJson ?? "[]"); } catch { return []; } })();
  // Filter out video entries. New format: {url, mediaType}[] — use persisted mediaType.
  // Legacy format: string[] — fall back to extension check (UUID paths are not video, so
  // extension check is a safe catch-all for old data that did have extensions).
  const _LEGACY_VIDEO_EXTS = new Set(['mp4', 'mov', 'webm', 'm4v', 'qt']);
  const photoUrls: string[] = parsedImages.flatMap(entry => {
    if (typeof entry === "string") {
      const ext = entry.split('?')[0].split('.').pop()?.toLowerCase() ?? '';
      return _LEGACY_VIDEO_EXTS.has(ext) ? [] : [entry];
    }
    if (entry && typeof (entry as Record<string, unknown>).url === "string") {
      const e = entry as Record<string, unknown>;
      // Use the persisted mediaType — this is reliable for UUID object paths
      if (e.mediaType === 'video') return [];
      return [e.url as string];
    }
    return [];
  });

  const photoBuffers: { buffer: Buffer; mimeType: string }[] = [];
  for (const rawUrl of photoUrls.slice(0, 6)) {
    const norm = proofStorage.normalizeObjectEntityPath(rawUrl);
    if (!norm.startsWith("/objects/")) continue;
    try {
      const [downloaded] = await (await proofStorage.getObjectEntityFile(norm)).download();
      photoBuffers.push({ buffer: await sharp(downloaded as unknown as Buffer).jpeg({ quality: 85 }).toBuffer(), mimeType: "image/jpeg" });
    } catch { /* skip */ }
  }

  let receiptPhotoBuffer: { buffer: Buffer; mimeType: string } | undefined;
  if (a.completionReceiptUrl) {
    const norm = proofStorage.normalizeObjectEntityPath(a.completionReceiptUrl);
    if (norm.startsWith("/objects/")) {
      try {
        const [downloaded] = await (await proofStorage.getObjectEntityFile(norm)).download();
        receiptPhotoBuffer = { buffer: await sharp(downloaded as unknown as Buffer).jpeg({ quality: 85 }).toBuffer(), mimeType: "image/jpeg" };
      } catch { /* skip */ }
    }
  }

  const breakdownItems: { label: string; amount: number }[] = (() => { try { return JSON.parse(a.completionBreakdownJson ?? "[]"); } catch { return []; } })();

  try {
    const pdfBuffer = await generateProofOfWorkPdf({
      providerName: row.provider?.displayName ?? "Provider",
      clientOrgName: row.org?.name ?? "Client",
      invoiceNumber: a.assignmentNumber ?? req.params.id,
      invoiceDate: today,
      currency: row.org?.defaultCurrency ?? "AWG",
      jobs: [{ assignmentNumber: a.assignmentNumber ?? "", propertyName: a.propertyName ?? "", serviceDate: a.completionDate ?? today, description: a.completionDescription ?? "", breakdownItems, completionPhotoBuffers: photoBuffers, receiptPhotoBuffer }],
    });
    const filename = `proof-${a.assignmentNumber ?? req.params.id}-${today}.pdf`;
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.send(pdfBuffer);
  } catch (err) {
    req.log?.error({ err }, "Failed to generate on-demand proof PDF");
    res.status(500).json({ error: "Failed to generate PDF" });
  }
});

// PATCH /api/admin/direct/assignments/:id
//
// Allowed via PATCH:
  //   • Metadata fields: propertyName, title, description, categoryId, directCategoryId, areaId, priority,
//     labourPrice, requestedCompletionDate, appointmentDatetime, accessInstructions,
//     adminNotes, mediaJson
//   • assignedProviderId — only when status is 'draft' or 'invited' (before any acceptance)
//   • status — only the transition draft→invited OR anything non-terminal→cancelled
//     (all other workflow transitions go through their dedicated endpoints)
router.patch("/assignments/:id", async (req, res) => {
  const assignmentId = req.params.id;

  // Read current state first so we can enforce transition rules
  const [current] = await db.select().from(directAssignmentsTable).where(eq(directAssignmentsTable.id, assignmentId)).limit(1);
  if (!current) { res.status(404).json({ error: "Not found" }); return; }

  // States that can only be reached through dedicated workflow endpoints (never via PATCH)
  const WORKFLOW_ONLY_STATES = new Set(["accepted","in_progress","provider_marked_complete","changes_requested","admin_approved","ready_for_invoice","invoiced"]);
  // States from which no further transitions are allowed
  const TERMINAL_STATES = new Set(["cancelled","invoiced"]);

  // ── Validate status transition ──────────────────────────────────────────────
  if (req.body.status !== undefined) {
    const from = current.status;
    const to = req.body.status as string;
    if (TERMINAL_STATES.has(from)) {
      res.status(409).json({ error: `Cannot change status: assignment is already ${from}` }); return;
    }
    if (WORKFLOW_ONLY_STATES.has(to)) {
      res.status(400).json({ error: `Status '${to}' can only be set through its dedicated endpoint` }); return;
    }
    if (to !== "cancelled" && !(from === "draft" && to === "invited")) {
      res.status(400).json({ error: `Status transition '${from}' → '${to}' is not allowed via PATCH` }); return;
    }
  }

  // ── Validate assignedProviderId changes ─────────────────────────────────────
  if (req.body.assignedProviderId !== undefined) {
    if (!["draft","invited"].includes(current.status)) {
      res.status(409).json({ error: "assignedProviderId cannot be changed after the assignment has been accepted" }); return;
    }
    if (req.body.assignedProviderId && !(await providerEnabledForOrg(String(req.body.assignedProviderId), current.clientOrgId))) {
      res.status(400).json({ error: `${NOT_ENABLED_ERROR}. Enable them for the organization first.`, code: "provider_not_enabled" }); return;
    }
  }

  // ── Validate labourPrice changes ─────────────────────────────────────────
  // Any presence of labourPrice in the payload (including null to clear it) counts
  // as a change attempt and must be restricted to draft/invited status.
  if (req.body.labourPrice !== undefined) {
    if (!["draft","invited"].includes(current.status)) {
      res.status(409).json({ error: "labourPrice cannot be changed after the assignment has been accepted; use the Labour Price Change Request flow instead" }); return;
    }
    // When a value (not null) is provided, it must be a finite, non-negative number literal
    if (req.body.labourPrice !== null) {
      if (typeof req.body.labourPrice !== "number" || !Number.isFinite(req.body.labourPrice) || req.body.labourPrice < 0) {
        res.status(400).json({ error: "labourPrice must be a finite, non-negative number" }); return;
      }
    }
  }

  // If the PATCH is changing categoryId to cat-003, or if categoryId is already cat-003 and numAcUnits is being set,
  // validate that numAcUnits is a positive integer.
  const patchCategoryId = req.body.categoryId ?? current.categoryId;
  if (patchCategoryId === "cat-003" && req.body.numAcUnits !== undefined) {
    if (typeof req.body.numAcUnits !== "number" || !Number.isInteger(req.body.numAcUnits) || req.body.numAcUnits < 1) {
      res.status(400).json({ error: "numAcUnits must be a positive integer for Air Conditioning & Refrigeration assignments" }); return;
    }
  }
  if (patchCategoryId === "cat-003" && req.body.categoryId === "cat-003" && req.body.numAcUnits === undefined && !current.numAcUnits) {
    // categoryId just changed to cat-003 but no numAcUnits provided and none stored — reject
    res.status(400).json({ error: "numAcUnits is required when setting categoryId to Air Conditioning & Refrigeration" }); return;
  }

  // Validate luchaPropertyId if being changed
  if (req.body.luchaPropertyId !== undefined) {
    const lpId = req.body.luchaPropertyId;
    if (lpId !== null && typeof lpId === "string" && lpId.trim()) {
      const [lp] = await db
        .select({ id: luchaPropertiesTable.id, isActive: luchaPropertiesTable.isActive })
        .from(luchaPropertiesTable)
        .where(eq(luchaPropertiesTable.id, lpId.trim()))
        .limit(1);
      if (!lp) { res.status(400).json({ error: "luchaPropertyId does not reference a known property" }); return; }
      if (!lp.isActive) { res.status(400).json({ error: "luchaPropertyId references an inactive property" }); return; }
      const targetOrgId = String(req.body.clientOrgId ?? current.clientOrgId);
      if (!await organizationHasPropertyAccess(targetOrgId, lp.id)) { res.status(400).json({ error: "Property is not assigned to this organization" }); return; }
    }
  }

  if (req.body.directCategoryId !== undefined && req.body.directCategoryId !== null && String(req.body.directCategoryId).trim()) {
    const [directCategory] = await db.select({ id: directCategoriesTable.id })
      .from(directCategoriesTable)
      .where(and(
        eq(directCategoriesTable.id, String(req.body.directCategoryId).trim()),
        eq(directCategoriesTable.isActive, true),
      ))
      .limit(1);
    if (!directCategory) {
      res.status(400).json({ error: "directCategoryId must reference an active Hasi Direct category" });
      return;
    }
  }

  const METADATA_FIELDS = ["propertyName","title","description","categoryId","directCategoryId","areaId","priority","labourPrice","requestedCompletionDate","appointmentDatetime","mapLink","locationNote","luchaPropertyId","adminNotes","mediaJson","assignedProviderId","numAcUnits","acDetails"];
  // Validate optional URL field when provided in PATCH
  if (req.body.mapLink !== undefined && req.body.mapLink && String(req.body.mapLink).trim()) {
    try { new URL(String(req.body.mapLink).trim()); } catch {
      res.status(400).json({ error: "mapLink must be a valid URL" }); return;
    }
  }
  if (req.body.locationNote !== undefined && typeof req.body.locationNote === "string" && req.body.locationNote.length > 150) {
    res.status(400).json({ error: "locationNote must be 150 characters or less" }); return;
  }
  const updates: Record<string, unknown> = {};
  for (const k of METADATA_FIELDS) { if (req.body[k] !== undefined) updates[k] = req.body[k]; }

  const isCancellation = req.body.status === "cancelled";

  if (Object.keys(updates).length === 0 && !isCancellation) {
    res.status(400).json({ error: "No valid fields to update" }); return;
  }

  let assignment: typeof current;

  if (isCancellation && ["admin_approved", "ready_for_invoice"].includes(current.status)) {
    // An approved job already has an invoiceable line and a Hasi fee entry. Undoing the approval
    // removes both correctly (only while not invoiced or billed); cancelling directly would leave them.
    res.status(409).json({ error: "This job's completion is approved. Undo the approval first (that removes its invoice line and Hasi fee), then cancel.", code: "undo_approval_first" });
    return;
  }

  if (isCancellation) {
    // ── Cancellation: single transaction (assignment-then-invites lock order) ──
    // Conditional predicate prevents racing against an accept that is in flight.
    let lockedOutInTx: Array<{ providerId: string }> = [];
    let alreadyLockedOutInTx: Array<{ providerId: string }> = [];

    const txResult = await db.transaction(async (tx) => {
      // Step 1: Conditionally transition assignment to cancelled (assignment lock first)
      const updated = await tx.update(directAssignmentsTable)
        .set({ ...updates, status: "cancelled" })
        .where(and(
          eq(directAssignmentsTable.id, assignmentId),
          // Guard: only cancel from a non-terminal, non-workflow-terminal state
          // (invoiced is terminal too; admin_approved/ready_for_invoice are near-terminal but
          // the admin may still need to cancel, so we allow it from those states)
          not(inArray(directAssignmentsTable.status, ["cancelled", "invoiced", "admin_approved", "ready_for_invoice"] as string[])),
        ))
        .returning();
      if (updated.length === 0) {
        throw Object.assign(new Error("ALREADY_CANCELLED"), { httpStatus: 409 });
      }

      // Step 2: Lock out still-invited providers (invite lock second — consistent order)
      lockedOutInTx = await tx.update(directAssignmentInvitesTable)
        .set({ status: "locked_out", respondedAt: new Date() })
        .where(and(
          eq(directAssignmentInvitesTable.assignmentId, assignmentId),
          eq(directAssignmentInvitesTable.status, "invited"),
        ))
        .returning({ providerId: directAssignmentInvitesTable.providerId });

      // Step 3: Fetch already-locked-out invitees inside the same tx for consistency
      alreadyLockedOutInTx = await tx
        .select({ providerId: directAssignmentInvitesTable.providerId })
        .from(directAssignmentInvitesTable)
        .where(and(
          eq(directAssignmentInvitesTable.assignmentId, assignmentId),
          eq(directAssignmentInvitesTable.status, "locked_out"),
        ));

      await tx.insert(directAssignmentAuditTable).values({
        id: generateId(), assignmentId, actor: actorEmail(req), actorRole: "admin", action: "cancel",
        description: "Admin cancelled the assignment",
      });

      return updated;
    }).catch((e: unknown) => {
      const err = e as { httpStatus?: number };
      if (err.httpStatus === 409) return null;
      throw e;
    });

    if (!txResult) { res.status(409).json({ error: "Assignment is already cancelled" }); return; }
    assignment = txResult[0];
    await revokeJobAccessGrants(assignmentId, "job cancelled");

    // ── Post-commit notifications (fire-and-forget, outside transaction) ──────
    const ts = Date.now();

    if (assignment.assignedProviderId) {
      notify({
        recipientType: "provider",
        recipientId: assignment.assignedProviderId,
        eventKey: `direct:${assignmentId}:cancelled:${ts}:assigned`,
        title: "Assignment Cancelled",
        body: `${assignment.assignmentNumber} — cancelled`,
        linkPath: `/provider/direct/${assignmentId}`,
      }).catch(() => {});
      const [pRow] = await db
        .select({ email: providerProfilesTable.email, accountEmail: providerAccountsTable.email })
        .from(providerProfilesTable)
        .leftJoin(providerAccountsTable, eq(providerProfilesTable.accountId, providerAccountsTable.id))
        .where(eq(providerProfilesTable.id, assignment.assignedProviderId))
        .limit(1);
      const email = pRow?.accountEmail ?? pRow?.email;
      if (email) {
        const html = directAssignmentCancelledEmail("en", assignment.assignmentNumber, assignment.propertyName);
        sendEmail({ to: email, subject: `Assignment cancelled — ${assignment.assignmentNumber}`, html }).catch(() => {});
      }
    }
    notifyOrgAssignmentParticipants(assignmentId, {
      eventKey: `direct:${assignmentId}:cancelled:${ts}`,
      title: "Assignment cancelled",
      body: `${assignment.assignmentNumber} has been cancelled`,
      type: "quote",
    }).catch(() => {});

    // Post cancellation event to the direct conversation (fire-and-forget)
    publishJobEvent({
      directAssignmentId: assignmentId,
      side: "provider",
      eventKey: `direct_cancelled:${assignmentId}`,
      body: `${assignment.assignmentNumber} has been cancelled by the HASI team.`,
      notificationLevel: "normal",
    }).catch(() => {});

    // Notify ALL locked-out invitees (newly and previously locked out), excluding the assigned provider
    const allLockedPids = new Set([
      ...lockedOutInTx.map(r => r.providerId),
      ...alreadyLockedOutInTx.map(r => r.providerId),
    ]);
    if (assignment.assignedProviderId) allLockedPids.delete(assignment.assignedProviderId);

    for (const pid of allLockedPids) {
      notify({
        recipientType: "provider",
        recipientId: pid,
        eventKey: `direct:${assignmentId}:cancelled:${ts}:${pid}`,
        title: "Assignment Cancelled",
        body: `${assignment.assignmentNumber} — cancelled`,
        linkPath: `/provider/direct/${assignmentId}`,
      }).catch(() => {});
      const [pRow] = await db
        .select({ email: providerProfilesTable.email, accountEmail: providerAccountsTable.email })
        .from(providerProfilesTable)
        .leftJoin(providerAccountsTable, eq(providerProfilesTable.accountId, providerAccountsTable.id))
        .where(eq(providerProfilesTable.id, pid))
        .limit(1);
      const email = pRow?.accountEmail ?? pRow?.email;
      if (email) {
        const html = directAssignmentCancelledEmail("en", assignment.assignmentNumber, assignment.propertyName);
        sendEmail({ to: email, subject: `Assignment cancelled — ${assignment.assignmentNumber}`, html }).catch(() => {});
      }
    }

  } else {
    // ── Metadata-only or draft→invited transition ────────────────────────────

    // Block metadata edits on terminal / near-terminal statuses where job details
    // should be frozen (admin_approved, ready_for_invoice, invoiced, cancelled).
    const NON_EDITABLE_METADATA_STATES = new Set(["admin_approved", "ready_for_invoice", "invoiced", "cancelled"]);
    if (req.body.status === undefined && NON_EDITABLE_METADATA_STATES.has(current.status)) {
      res.status(409).json({ error: `Job details cannot be edited in status '${current.status}'` }); return;
    }

    const set: Record<string, unknown> = { ...updates };
    // A new due date deserves a new reminder. The check prevents an unrelated
    // metadata save from re-enabling a reminder that was already delivered.
    if (
      updates.requestedCompletionDate !== undefined &&
      updates.requestedCompletionDate !== current.requestedCompletionDate
    ) {
      set.dueDateReminderSentAt = null;
      set.dueDateReminderClaimedAt = null;
      set.dueDateReminderGeneration = sql`${directAssignmentsTable.dueDateReminderGeneration} + 1`;
    }
    if (req.body.status !== undefined) set.status = req.body.status;

    // If the payload includes assignedProviderId or labourPrice (draft/invited-only fields),
    // make the WHERE clause conditional so a concurrent acceptance cannot sneak through
    // (avoids TOCTOU race between the pre-read status check and the UPDATE).
    const needsDraftInvitedGuard =
      req.body.assignedProviderId !== undefined || req.body.labourPrice !== undefined;
    const whereClause = needsDraftInvitedGuard
      ? and(
          eq(directAssignmentsTable.id, assignmentId),
          inArray(directAssignmentsTable.status, ["draft", "invited"] as string[]),
        )
      : eq(directAssignmentsTable.id, assignmentId);

    const [updated] = await db.update(directAssignmentsTable).set(set).where(whereClause).returning();
    if (!updated) {
      // Either not found, or the conditional predicate failed (status changed since pre-read)
      const [exists] = await db.select({ id: directAssignmentsTable.id }).from(directAssignmentsTable).where(eq(directAssignmentsTable.id, assignmentId)).limit(1);
      res.status(exists ? 409 : 404).json({
        error: exists
          ? "Assignment is no longer in draft or invited status; labour price and provider cannot be changed"
          : "Not found",
      });
      return;
    }
    assignment = updated;

    // If provider was reassigned, revoke any active property access grants for this job.
    // "System revoke" — revokedByAdminId is left null to indicate an automated action.
    // After revoking, fan out SSE so any open provider chat immediately hides credentials.
    //
    // Lifecycle note: assignedProviderId changes are only permitted while the assignment
    // is in draft or invited state (enforced above). Access cards are typically shared
    // once a provider has accepted the job, at which point reassignment is blocked.
    // This hook therefore covers the edge case where a card was shared with an invited
    // provider who is then swapped before acceptance. For accepted/in_progress jobs,
    // admin manual revocation (POST .../revoke) is the appropriate mechanism.
    if (
      updates.assignedProviderId !== undefined &&
      updates.assignedProviderId !== current.assignedProviderId
    ) {
      await revokeJobAccessGrants(assignmentId, "provider reassigned");
    }

    // Register any new/updated brief media photos so the storage auth route can serve them
    if (updates.mediaJson !== undefined) {
      const updatedMedia: Array<{ url: string; mediaType: string }> = (() => {
        try { return Array.isArray(updates.mediaJson) ? (updates.mediaJson as Array<{ url: string; mediaType: string }>) : JSON.parse(typeof updates.mediaJson === "string" ? updates.mediaJson : "[]"); }
        catch { return []; }
      })();
      const newPhotos = updatedMedia.filter((m) => m.url?.startsWith('/objects/'));
      if (newPhotos.length > 0) {
        await db.insert(directAssignmentMediaTable).values(
          newPhotos.map(m => ({ id: generateId(), assignmentId, url: m.url, mediaType: m.mediaType ?? 'photo' }))
        ).onConflictDoNothing();
      }
    }

    // Build a human-readable description of what changed
    const changedKeys = Object.keys(set).filter(k => ![
      "status",
      "dueDateReminderSentAt",
      "dueDateReminderClaimedAt",
      "dueDateReminderGeneration",
    ].includes(k));
    const FIELD_LABELS: Record<string, string> = {
      description: "description", priority: "priority", requestedCompletionDate: "due date",
      appointmentDatetime: "appointment date/time", mapLink: "map link", locationNote: "location note",
      adminNotes: "internal notes", mediaJson: "photos/documents",
      propertyName: "property name", title: "title", categoryId: "category", areaId: "area",
      assignedProviderId: "assigned provider",
    };
    const humanFields = changedKeys.map(k => FIELD_LABELS[k] ?? k).join(", ");
    const auditAction = req.body.status === undefined ? "edit_active_job" : "update_assignment";
    const auditDesc = req.body.status !== undefined
      ? `Updated fields: ${Object.keys(set).join(", ")}`
      : `Updated job details (${humanFields})`;

    await db.insert(directAssignmentAuditTable).values({
      id: generateId(), assignmentId, actor: actorEmail(req), actorRole: "admin", action: auditAction,
      description: auditDesc,
    });

    // Notify the assigned provider when active-state job details are edited
    const ACTIVE_NOTIFY_STATES = new Set(["accepted", "in_progress", "changes_requested", "provider_marked_complete"]);
    if (
      req.body.status === undefined &&
      changedKeys.length > 0 &&
      ACTIVE_NOTIFY_STATES.has(current.status) &&
      current.assignedProviderId
    ) {
      notify({
        recipientType: "provider",
        recipientId: current.assignedProviderId,
        // Include a unique id so each edit produces a new notification (no dedup)
        eventKey: `direct:${assignmentId}:details_updated:${generateId()}`,
        title: "Job details updated",
        body: `The details for ${current.assignmentNumber} have been updated by the organiser. Please review the latest information.`,
        linkPath: `/provider/direct/${assignmentId}`,
      }).catch(() => {});
    }
    if (changedKeys.length > 0 && current.clientOrgId) {
      notifyOrgAssignmentParticipants(assignmentId, {
        eventKey: `direct:${assignmentId}:details_updated:${generateId()}`,
        title: "Assignment updated",
        body: `${assignment.assignmentNumber} has been updated`,
        type: "quote",
      }).catch(() => {});
    }
  }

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

  // Only allow inviting providers when the assignment is in draft or invited state.
  // After acceptance, completion, cancellation, or invoicing, adding new invitees
  // would expose private job data to providers who can never act on the assignment.
  const INVITE_ALLOWED_STATES = ["draft", "invited"];
  if (!INVITE_ALLOWED_STATES.includes(assignment.status)) {
    res.status(409).json({ error: `Cannot add providers to an assignment in '${assignment.status}' state` }); return;
  }

  // Only providers on the organization's enabled list can be offered its jobs.
  const notEnabled: string[] = [];
  for (const p of providerIds) if (!(await providerEnabledForOrg(p, assignment.clientOrgId))) notEnabled.push(p);
  if (notEnabled.length > 0) {
    res.status(400).json({ error: `${NOT_ENABLED_ERROR}. Enable them for the organization first.`, code: "provider_not_enabled", providerIds: notEnabled }); return;
  }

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
    // For all non-competitive (non-private_opportunity) assignments, pre-assign the first invited provider
    if (assignment.assignmentType !== "private_opportunity" && !assignment.assignedProviderId && newProviders.length > 0) {
      await db.update(directAssignmentsTable).set({ assignedProviderId: newProviders[0] }).where(eq(directAssignmentsTable.id, req.params.id));
    }
  }

  await db.insert(directAssignmentAuditTable).values({
    id: generateId(), assignmentId: req.params.id, actor: actorEmail(req), actorRole: "admin", action: "invite_providers",
    description: `Invited ${newProviders.length} provider(s): ${newProviders.join(", ")}`,
  });

  // Notify each newly invited provider (fire-and-forget)
  if (newProviders.length > 0) {
    const [aRow] = await db
      .select({
        assignmentNumber: directAssignmentsTable.assignmentNumber,
        propertyName: directAssignmentsTable.propertyName,
        title: directAssignmentsTable.title,
        orgName: directClientOrganizationsTable.name,
      })
      .from(directAssignmentsTable)
      .leftJoin(directClientOrganizationsTable, eq(directAssignmentsTable.clientOrgId, directClientOrganizationsTable.id))
      .where(eq(directAssignmentsTable.id, req.params.id))
      .limit(1);
    if (aRow) {
      for (const pid of newProviders) {
        notifyProviderInvited(
          pid, req.params.id, aRow.assignmentNumber, aRow.propertyName, aRow.title, aRow.orgName ?? "",
        ).catch(() => {});
      }
    }
  }

  res.json({ invited: newProviders.length, alreadyExisted: existingPids.size });
});

// DELETE /api/admin/direct/assignments/:id/invites/:inviteId — remove a pending invite
router.delete("/assignments/:id/invites/:inviteId", async (req, res) => {
  const assignmentId = req.params.id;
  const inviteId = req.params.inviteId;
  const actor = actorEmail(req);

  // Existence pre-check outside the transaction so we can return 404 vs 409 clearly.
  // The invite status may change between here and the transaction, but that is handled
  // inside the transaction via conditional DELETE + returning().
  const [existing] = await db
    .select({ id: directAssignmentInvitesTable.id })
    .from(directAssignmentInvitesTable)
    .where(and(
      eq(directAssignmentInvitesTable.id, inviteId),
      eq(directAssignmentInvitesTable.assignmentId, assignmentId),
    ))
    .limit(1);
  if (!existing) { res.status(404).json({ error: "Invite not found" }); return; }

  try {
    await db.transaction(async (tx) => {
      // ── Step 1: Lock assignment row FIRST and enforce state guard ──────────────
      // This matches the assignment-then-invite lock order used by the provider
      // accept/decline path, preventing deadlock on concurrent operations.
      // Touching updatedAt acquires a real row lock without changing business state.
      const now = new Date();
      const [lockedAssignment] = await tx
        .update(directAssignmentsTable)
        .set({ updatedAt: now })
        .where(and(
          eq(directAssignmentsTable.id, assignmentId),
          inArray(directAssignmentsTable.status, ["draft", "invited"] as string[]),
        ))
        .returning({
          status: directAssignmentsTable.status,
          assignedProviderId: directAssignmentsTable.assignedProviderId,
        });

      if (!lockedAssignment) {
        // Assignment is in a terminal/active state where invite removal is not allowed.
        throw Object.assign(new Error("INVALID_STATE"), { httpStatus: 409 });
      }

      // ── Step 2: Conditionally delete the invite (still holding the assignment lock) ──
      // If the provider responded concurrently, the DELETE returns 0 rows → 409.
      const deleted = await tx
        .delete(directAssignmentInvitesTable)
        .where(and(
          eq(directAssignmentInvitesTable.id, inviteId),
          eq(directAssignmentInvitesTable.assignmentId, assignmentId),
          eq(directAssignmentInvitesTable.status, "invited"),
        ))
        .returning({ providerId: directAssignmentInvitesTable.providerId });

      if (deleted.length === 0) {
        throw Object.assign(new Error("ALREADY_RESPONDED"), { httpStatus: 409 });
      }

      const removedProviderId = deleted[0].providerId;

      // ── Step 3: Apply derived assignment state updates ─────────────────────────
      const [{ remaining }] = await tx
        .select({ remaining: count() })
        .from(directAssignmentInvitesTable)
        .where(eq(directAssignmentInvitesTable.assignmentId, assignmentId));

      const asgUpdates: Record<string, unknown> = {};
      if (remaining === 0 && lockedAssignment.status === "invited") asgUpdates.status = "draft";
      if (lockedAssignment.assignedProviderId === removedProviderId) asgUpdates.assignedProviderId = null;

      if (Object.keys(asgUpdates).length > 0) {
        await tx
          .update(directAssignmentsTable)
          .set(asgUpdates as Partial<typeof directAssignmentsTable.$inferInsert>)
          .where(eq(directAssignmentsTable.id, assignmentId));
      }

      // ── Step 4: Audit ──────────────────────────────────────────────────────────
      await tx.insert(directAssignmentAuditTable).values({
        id: generateId(), assignmentId, actor, actorRole: "admin",
        action: "remove_invite",
        description: `Removed invite for provider ${removedProviderId}`,
      });
    });
  } catch (err: unknown) {
    const httpStatus = (err as { httpStatus?: number }).httpStatus;
    if (httpStatus === 409) {
      const msg = (err as Error).message === "INVALID_STATE"
        ? "Cannot remove providers from an assignment in its current state"
        : "Provider has already responded to this invite and cannot be removed";
      res.status(409).json({ error: msg }); return;
    }
    throw err;
  }

  res.json({ ok: true });
});

// ─── Completion review ────────────────────────────────────────────────────────

// GET /api/admin/direct/pending-completions
router.get("/pending-completions", async (_req, res) => {
  const rows = await db
    .select({
      assignment: directAssignmentsTable,
      org: { id: directClientOrganizationsTable.id, name: directClientOrganizationsTable.name },
      provider: { id: providerProfilesTable.id, displayName: providerProfilesTable.displayName },
    })
    .from(directAssignmentsTable)
    .leftJoin(directClientOrganizationsTable, eq(directAssignmentsTable.clientOrgId, directClientOrganizationsTable.id))
    .leftJoin(providerProfilesTable, eq(directAssignmentsTable.assignedProviderId, providerProfilesTable.id))
    .where(eq(directAssignmentsTable.status, "provider_marked_complete"))
    .orderBy(directAssignmentsTable.completionSubmittedAt);

  res.json(rows.map(r => ({
    ...r.assignment,
    clientOrg: r.org,
    assignedProvider: r.provider?.id ? r.provider : null,
  })));
});

// ─── Labour Price Change Request — Admin Actions ──────────────────────────────
//
// CONCURRENCY PROTOCOL: every PCR action acquires SELECT ... FOR UPDATE on the
// assignment row at the start of its transaction. The completion-approval endpoint
// does the same. This serializes the two admin workflows on a per-assignment basis:
//
//   PCR approve:      FOR UPDATE → lifecycle check → PCR update → assignment update → audit
//   PCR reject/clarify: FOR UPDATE → lifecycle check → PCR update → audit
//   Completion approve: FOR UPDATE → status check → pending-PCR check → compute amounts → write
//
// Whichever transaction acquires the lock first commits its state change; the second
// transaction then re-reads the freshly committed row and either proceeds or fails
// with the appropriate error (409 / TerminalStateError).
//
// The DB-level partial unique index (dlpr_one_pending_per_assignment_idx) prevents
// two concurrent PCR inserts from both succeeding.

const VALID_PCR_LIFECYCLE_STATES = ["in_progress", "changes_requested", "provider_marked_complete"];

// POST /api/admin/direct/assignments/:id/price-change-request/:requestId/approve
router.post("/assignments/:id/price-change-request/:requestId/approve", async (req, res) => {
  // Pre-tx fast 404 check — only for a quick response before entering the tx.
  // Lifecycle check moves inside the tx so it is evaluated on the locked row.
  const [preCheck] = await db
    .select({ id: directAssignmentsTable.id, assignedProviderId: directAssignmentsTable.assignedProviderId, assignmentNumber: directAssignmentsTable.assignmentNumber })
    .from(directAssignmentsTable)
    .where(eq(directAssignmentsTable.id, req.params.id))
    .limit(1);
  if (!preCheck) { res.status(404).json({ error: "Assignment not found" }); return; }

  const actor = actorEmail(req);
  const now = new Date();

  class PcrConflictError extends Error {}
  class PcrNotFoundError extends Error {}
  class TerminalStateError extends Error {}

  let approvedTotal!: number;
  try {
    await db.transaction(async (tx) => {
      // 1. Lock assignment row — serializes with concurrent completion approval.
      const [current] = await tx
        .select()
        .from(directAssignmentsTable)
        .where(eq(directAssignmentsTable.id, req.params.id))
        .for("update")
        .limit(1);

      // 2. Lifecycle check on the locked row (not the pre-tx snapshot).
      if (!current || !VALID_PCR_LIFECYCLE_STATES.includes(current.status)) {
        throw new TerminalStateError();
      }

      // 3. Conditionally mark PCR pending → approved; get full row back atomically.
      const [updated] = await tx
        .update(directLabourPriceRequestsTable)
        .set({ status: "approved", resolvedByAdminEmail: actor, resolvedAt: now, updatedAt: now })
        .where(and(
          eq(directLabourPriceRequestsTable.id, req.params.requestId),
          eq(directLabourPriceRequestsTable.assignmentId, req.params.id),
          eq(directLabourPriceRequestsTable.status, "pending"),
        ))
        .returning();

      if (!updated) {
        const [exists] = await tx
          .select({ id: directLabourPriceRequestsTable.id })
          .from(directLabourPriceRequestsTable)
          .where(and(
            eq(directLabourPriceRequestsTable.id, req.params.requestId),
            eq(directLabourPriceRequestsTable.assignmentId, req.params.id),
          ))
          .limit(1);
        throw exists ? new PcrConflictError() : new PcrNotFoundError();
      }

      approvedTotal = updated.proposedTotal;

      // 4. Update assignment — originalLabourPrice frozen on first approval only.
      //    Uses current.originalLabourPrice from the locked row (not the pre-tx snapshot).
      const originalLabourPrice =
        current.originalLabourPrice ?? current.labourPrice ?? updated.currentLabourPrice;
      await tx
        .update(directAssignmentsTable)
        .set({ approvedLabourPrice: updated.proposedTotal, originalLabourPrice })
        .where(eq(directAssignmentsTable.id, req.params.id));

      // 5. Audit.
      await tx.insert(directAssignmentAuditTable).values({
        id: generateId(), assignmentId: req.params.id, actor, actorRole: "admin",
        action: "price_change_approved",
        description: `Labour price change approved. Original: ${originalLabourPrice}, Additional: ${updated.additionalAmount}, Approved total: ${updated.proposedTotal}`,
      });
    });
  } catch (e) {
    if (e instanceof PcrNotFoundError) { res.status(404).json({ error: "Price change request not found" }); return; }
    if (e instanceof PcrConflictError) { res.status(409).json({ error: "Price change request is no longer pending" }); return; }
    if (e instanceof TerminalStateError) { res.status(409).json({ error: "Labour price change requests cannot be modified after the assignment has been completed or cancelled" }); return; }
    throw e;
  }

  // Notify — best-effort, outside tx.
  if (preCheck.assignedProviderId) {
    notify({
      recipientType: "provider",
      recipientId: preCheck.assignedProviderId,
      eventKey: `direct:${req.params.id}:price-change-approved:${now.getTime()}`,
      title: "Labour Price Increase Approved",
      body: `${preCheck.assignmentNumber} — your labour price change request has been approved`,
      linkPath: `/provider/direct/${req.params.id}`,
    }).catch(() => {});
  }

  res.json({ ok: true, approvedTotal });
});

// POST /api/admin/direct/assignments/:id/price-change-request/:requestId/reject
router.post("/assignments/:id/price-change-request/:requestId/reject", async (req, res) => {
  const [preCheck] = await db
    .select({ id: directAssignmentsTable.id, assignedProviderId: directAssignmentsTable.assignedProviderId, assignmentNumber: directAssignmentsTable.assignmentNumber })
    .from(directAssignmentsTable)
    .where(eq(directAssignmentsTable.id, req.params.id))
    .limit(1);
  if (!preCheck) { res.status(404).json({ error: "Assignment not found" }); return; }

  const { adminNotes } = req.body as { adminNotes?: string };
  const actor = actorEmail(req);
  const now = new Date();

  class PcrConflictError extends Error {}
  class PcrNotFoundError extends Error {}
  class TerminalStateError extends Error {}

  let resolvedProposedTotal!: number;
  try {
    await db.transaction(async (tx) => {
      // 1. Lock assignment row.
      const [current] = await tx
        .select({ status: directAssignmentsTable.status })
        .from(directAssignmentsTable)
        .where(eq(directAssignmentsTable.id, req.params.id))
        .for("update")
        .limit(1);

      // 2. Lifecycle check on the locked row.
      if (!current || !VALID_PCR_LIFECYCLE_STATES.includes(current.status)) {
        throw new TerminalStateError();
      }

      // 3. Conditionally update PCR.
      const [updated] = await tx
        .update(directLabourPriceRequestsTable)
        .set({ status: "rejected", adminNotes: adminNotes?.trim() ?? null, resolvedByAdminEmail: actor, resolvedAt: now, updatedAt: now })
        .where(and(
          eq(directLabourPriceRequestsTable.id, req.params.requestId),
          eq(directLabourPriceRequestsTable.assignmentId, req.params.id),
          eq(directLabourPriceRequestsTable.status, "pending"),
        ))
        .returning();

      if (!updated) {
        const [exists] = await tx
          .select({ id: directLabourPriceRequestsTable.id })
          .from(directLabourPriceRequestsTable)
          .where(and(
            eq(directLabourPriceRequestsTable.id, req.params.requestId),
            eq(directLabourPriceRequestsTable.assignmentId, req.params.id),
          ))
          .limit(1);
        throw exists ? new PcrConflictError() : new PcrNotFoundError();
      }

      resolvedProposedTotal = updated.proposedTotal;

      // 4. Audit.
      await tx.insert(directAssignmentAuditTable).values({
        id: generateId(), assignmentId: req.params.id, actor, actorRole: "admin",
        action: "price_change_rejected",
        description: `Labour price change rejected. Proposed total was: ${updated.proposedTotal}${adminNotes?.trim() ? `. Notes: ${adminNotes.trim().slice(0, 200)}` : ""}`,
      });
    });
  } catch (e) {
    if (e instanceof PcrNotFoundError) { res.status(404).json({ error: "Price change request not found" }); return; }
    if (e instanceof PcrConflictError) { res.status(409).json({ error: "Price change request is no longer pending" }); return; }
    if (e instanceof TerminalStateError) { res.status(409).json({ error: "Labour price change requests cannot be modified after the assignment has been completed or cancelled" }); return; }
    throw e;
  }

  // Notify — best-effort, outside tx.
  if (preCheck.assignedProviderId) {
    notify({
      recipientType: "provider",
      recipientId: preCheck.assignedProviderId,
      eventKey: `direct:${req.params.id}:price-change-rejected:${now.getTime()}`,
      title: "Labour Price Request Declined",
      body: `${preCheck.assignmentNumber} — your labour price change request was not approved`,
      linkPath: `/provider/direct/${req.params.id}`,
    }).catch(() => {});
  }

  res.json({ ok: true });
});

// POST /api/admin/direct/assignments/:id/price-change-request/:requestId/clarify
router.post("/assignments/:id/price-change-request/:requestId/clarify", async (req, res) => {
  const [preCheck] = await db
    .select({ id: directAssignmentsTable.id, assignedProviderId: directAssignmentsTable.assignedProviderId, assignmentNumber: directAssignmentsTable.assignmentNumber })
    .from(directAssignmentsTable)
    .where(eq(directAssignmentsTable.id, req.params.id))
    .limit(1);
  if (!preCheck) { res.status(404).json({ error: "Assignment not found" }); return; }

  const { adminNotes } = req.body as { adminNotes?: string };
  if (!adminNotes?.trim()) {
    res.status(400).json({ error: "adminNotes is required to request clarification" }); return;
  }

  const actor = actorEmail(req);
  const now = new Date();

  class PcrConflictError extends Error {}
  class PcrNotFoundError extends Error {}
  class TerminalStateError extends Error {}

  try {
    await db.transaction(async (tx) => {
      // 1. Lock assignment row.
      const [current] = await tx
        .select({ status: directAssignmentsTable.status })
        .from(directAssignmentsTable)
        .where(eq(directAssignmentsTable.id, req.params.id))
        .for("update")
        .limit(1);

      // 2. Lifecycle check on the locked row.
      if (!current || !VALID_PCR_LIFECYCLE_STATES.includes(current.status)) {
        throw new TerminalStateError();
      }

      // 3. Conditionally update PCR.
      const [updated] = await tx
        .update(directLabourPriceRequestsTable)
        .set({ status: "clarification_requested", adminNotes: adminNotes.trim(), updatedAt: now })
        .where(and(
          eq(directLabourPriceRequestsTable.id, req.params.requestId),
          eq(directLabourPriceRequestsTable.assignmentId, req.params.id),
          eq(directLabourPriceRequestsTable.status, "pending"),
        ))
        .returning();

      if (!updated) {
        const [exists] = await tx
          .select({ id: directLabourPriceRequestsTable.id })
          .from(directLabourPriceRequestsTable)
          .where(and(
            eq(directLabourPriceRequestsTable.id, req.params.requestId),
            eq(directLabourPriceRequestsTable.assignmentId, req.params.id),
          ))
          .limit(1);
        throw exists ? new PcrConflictError() : new PcrNotFoundError();
      }

      // 4. Audit.
      await tx.insert(directAssignmentAuditTable).values({
        id: generateId(), assignmentId: req.params.id, actor, actorRole: "admin",
        action: "price_change_clarification_requested",
        description: `Admin requested clarification on labour price change. Question: ${adminNotes.trim().slice(0, 200)}`,
      });
    });
  } catch (e) {
    if (e instanceof PcrNotFoundError) { res.status(404).json({ error: "Price change request not found" }); return; }
    if (e instanceof PcrConflictError) { res.status(409).json({ error: "Price change request is no longer pending" }); return; }
    if (e instanceof TerminalStateError) { res.status(409).json({ error: "Labour price change requests cannot be modified after the assignment has been completed or cancelled" }); return; }
    throw e;
  }

  // Notify — best-effort, outside tx.
  if (preCheck.assignedProviderId) {
    notify({
      recipientType: "provider",
      recipientId: preCheck.assignedProviderId,
      eventKey: `direct:${req.params.id}:price-change-clarify:${now.getTime()}`,
      title: "Labour Price Request — Clarification Needed",
      body: `${preCheck.assignmentNumber} — Hasi needs more info on your price change request`,
      linkPath: `/provider/direct/${req.params.id}`,
    }).catch(() => {});
  }

  res.json({ ok: true });
});

// POST /api/admin/direct/assignments/:id/approve
router.post("/assignments/:id/approve", async (req, res) => {
  // ── Pre-transaction: existence / status guard + stable ancillary data ─────────
  // The assignment is re-read INSIDE the transaction for all financial calculations
  // so that a concurrent price-change approval cannot produce stale economics.
  // This pre-tx fetch is only used for the early 404/status guard and for
  // notification/email data (provider email, org name) after the transaction.
  const [row] = await db
    .select({ assignment: directAssignmentsTable, org: directClientOrganizationsTable, provider: providerProfilesTable })
    .from(directAssignmentsTable)
    .leftJoin(directClientOrganizationsTable, eq(directAssignmentsTable.clientOrgId, directClientOrganizationsTable.id))
    .leftJoin(providerProfilesTable, eq(directAssignmentsTable.assignedProviderId, providerProfilesTable.id))
    .where(eq(directAssignmentsTable.id, req.params.id))
    .limit(1);

  if (!row) { res.status(404).json({ error: "Not found" }); return; }
  if (row.assignment.status !== "provider_marked_complete") {
    res.status(409).json({ error: "Assignment is not awaiting completion review" }); return;
  }

  // Validate the optional admin labour override before entering the tx.
  // adjustedLabourAmount overrides the labour portion only; materials are always added on top.
  const { adjustedLabourAmount, adjustmentReason } = req.body as { adjustedLabourAmount?: number; adjustmentReason?: string };
  let parsedAdjustedLabour: number | null = null;
  if (adjustedLabourAmount !== undefined && adjustedLabourAmount !== null && String(adjustedLabourAmount).trim() !== "") {
    parsedAdjustedLabour = Number(adjustedLabourAmount);
    if (!Number.isFinite(parsedAdjustedLabour) || parsedAdjustedLabour <= 0) {
      res.status(400).json({ error: "Adjusted labour amount must be a positive finite number" }); return;
    }
    if (!adjustmentReason?.trim()) {
      res.status(400).json({ error: "A reason is required when adjusting the amount" }); return;
    }
  }

  // Fetch platform settings + provider founding status outside the tx.
  // These are stable over the window of a single completion approval and do not
  // need to be part of the financial-correctness guarantee from the in-tx re-read.
  const [settingsRows, provFoundingRows] = await Promise.all([
    db.select().from(platformSettingsTable).where(eq(platformSettingsTable.id, "singleton")).limit(1),
    row.assignment.assignedProviderId
      ? db.select({ isFoundingProvider: providerProfilesTable.isFoundingProvider, foundingJobsUsed: providerProfilesTable.foundingJobsUsed })
          .from(providerProfilesTable).where(eq(providerProfilesTable.id, row.assignment.assignedProviderId)).limit(1)
      : Promise.resolve([] as { isFoundingProvider: boolean | null; foundingJobsUsed: number | null }[]),
  ]);
  const s0 = settingsRows[0];
  const foundingCtx = {
    isFoundingProvider: provFoundingRows[0]?.isFoundingProvider ?? false,
    foundingJobsUsed: provFoundingRows[0]?.foundingJobsUsed ?? 0,
    foundingJobsAllowed: s0?.foundingProviderFreeJobs ?? 2,
    foundingProviderEnabled: s0?.foundingProviderEnabled !== false,
  };

  const now = new Date();
  const billingPeriod = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const assignmentId = req.params.id;
  const actor = actorEmail(req);

  // ── Atomic write: approve + audit + fee records + founding-counter ────────────
  // Sentinel error classes distinguish workflow conflicts from genuine DB errors
  // so we can return 409 without masking genuine failures.
  class ApprovalConflictError extends Error {}
  class PendingPcrConflictError extends Error {}
  class OverrideBlockedError extends Error {}
  class NoPriceDataError extends Error {}
  class OrgPriceUnconfirmedError extends Error {}
  class OrgPriceOverrideError extends Error {}

  // Declared in outer scope; assigned inside the tx callback for post-tx use.
  let finalApprovedAmount: number | null = null;

  try {
    await db.transaction(async (tx) => {
      // ── Step 0: Lock + re-read assignment (FOR UPDATE) ────────────────────────
      // SELECT ... FOR UPDATE acquires an exclusive row lock that serializes this
      // transaction against concurrent PCR approvals that also lock the same row.
      // One of the two concurrent transactions blocks here until the other commits,
      // guaranteeing that approvedLabourPrice (and all derived amounts) are computed
      // from the actual committed state — never a stale pre-lock snapshot.
      const [current] = await tx
        .select()
        .from(directAssignmentsTable)
        .where(eq(directAssignmentsTable.id, assignmentId))
        .for("update")
        .limit(1);

      if (!current || current.status !== "provider_marked_complete") {
        throw new ApprovalConflictError();
      }

      // ── Step 1a: Block labour override when an approved price change sets the contract ─
      // Once approvedLabourPrice is set, the provider and admin agreed on that amount.
      // An adjustedLabourAmount override would circumvent that agreement, so it is rejected.
      if (parsedAdjustedLabour !== null && current.approvedLabourPrice != null) {
        throw new OverrideBlockedError();
      }

      // ── Step 1b: Block while a price change request is still pending ───────────
      // Checked after re-reading the assignment so the pending-PCR check and all
      // financial computations share the same consistent READ COMMITTED snapshot.
      const [pendingPcr] = await tx
        .select({ id: directLabourPriceRequestsTable.id })
        .from(directLabourPriceRequestsTable)
        .where(and(
          eq(directLabourPriceRequestsTable.assignmentId, assignmentId),
          eq(directLabourPriceRequestsTable.status, "pending"),
        ))
        .limit(1);
      if (pendingPcr) throw new PendingPcrConflictError();

      // ── Step 1c: Price after the work — the organization's manager confirms it first ─
      // (lib/directPriceConfirm.ts). Hasi does not replace a price the organization confirms:
      // a wrong price goes back to the provider (request changes), then gets confirmed again.
      if (needsOrgPriceConfirmation(current)) {
        if (parsedAdjustedLabour !== null) throw new OrgPriceOverrideError();
        if (!(await orgPriceConfirmation(current, tx))) throw new OrgPriceUnconfirmedError();
      }

      // ── Step 2: Compute financial values from the freshly-read assignment ──────
      // Materials from the provider's completion breakdown — always added on top of labour.
      const materialBreakdown: Array<{ label: string; amount: number }> = (() => {
        try { return JSON.parse(current.completionBreakdownJson ?? "[]"); } catch { return []; }
      })();
      const materialsTotal = materialBreakdown.reduce((s, item) => s + (Number(item.amount) || 0), 0);

      // labourForFee: the Direct fee base — always labour only, never includes materials.
      let labourForFee: number | null;
      if (parsedAdjustedLabour !== null) {
        // Admin override — materials still added on top.
        labourForFee = parsedAdjustedLabour;
        finalApprovedAmount = parsedAdjustedLabour + materialsTotal;
      } else {
        // Use the approved or original contract labour amount by default. A
        // completion submission does not silently replace the agreed price;
        // admins can make a documented override through adjustedLabourAmount.
        // Final fallback supports older records created without a labour price.
        const baseLabour = current.approvedLabourPrice ?? current.labourPrice ?? current.completionFinalAmount;
        labourForFee = baseLabour ?? null;
        finalApprovedAmount = baseLabour != null || materialsTotal > 0
          ? (baseLabour ?? 0) + materialsTotal
          : null;
      }

      // Guard: if every price source is null/zero AND there are no materials, the
      // eligible-job record cannot be created and the approval is ambiguous. Surface
      // a clear error rather than silently approving with no invoiceable record.
      if (!labourForFee && materialsTotal === 0 && current.assignedProviderId) {
        throw new NoPriceDataError();
      }

      const feeBreakdown: ReturnType<typeof calculateDirectBreakdown> | null =
        labourForFee && current.assignedProviderId
          ? calculateDirectBreakdown(labourForFee, foundingCtx)
          : null;
      const today = now.toISOString().slice(0, 10);
      const [configuredFeeRule] = current.assignedProviderId && current.clientOrgId && current.categoryId
        ? await tx.select().from(providerFeeRulesTable).where(and(
            eq(providerFeeRulesTable.providerId, current.assignedProviderId),
            eq(providerFeeRulesTable.clientOrgId, current.clientOrgId),
            eq(providerFeeRulesTable.categoryId, current.categoryId),
            eq(providerFeeRulesTable.isActive, true),
            or(isNull(providerFeeRulesTable.effectiveFrom), lte(providerFeeRulesTable.effectiveFrom, today)),
            or(isNull(providerFeeRulesTable.effectiveTo), gte(providerFeeRulesTable.effectiveTo, today)),
          )).orderBy(desc(providerFeeRulesTable.createdAt)).limit(1)
        : [];
      const configuredFee = configuredFeeRule && labourForFee != null
        ? calculateRuleFee(labourForFee, Number(configuredFeeRule.percentage))
        : null;

      // ── Step 3: Approve (secondary conditional WHERE guards against races) ─────
      const approveUpdated = await tx.update(directAssignmentsTable)
        .set({
          status: "admin_approved",
          adminApprovedAmount: finalApprovedAmount,
          adminApprovedAmountReason: adjustmentReason ?? null,
          adminApprovedAt: now,
          adminApprovedBy: actor,
        })
        .where(and(
          eq(directAssignmentsTable.id, assignmentId),
          eq(directAssignmentsTable.status, "provider_marked_complete"),
        ))
        .returning({ id: directAssignmentsTable.id });

      if (approveUpdated.length === 0) throw new ApprovalConflictError();

      // ── Step 4: Audit record ───────────────────────────────────────────────────
      await tx.insert(directAssignmentAuditTable).values({
        id: generateId(), assignmentId, actor, actorRole: "admin",
        action: "approve_completion",
        description: parsedAdjustedLabour !== null
          ? `Completion approved with adjusted labour ${parsedAdjustedLabour} + materials ${materialsTotal} = ${finalApprovedAmount} (reason: ${adjustmentReason})`
          : `Completion approved. Amount: ${finalApprovedAmount}`,
      });

      // ── Step 5: Eligible invoice item ─────────────────────────────────────────
      // Created unconditionally whenever there is a positive approved total and an
      // assigned provider — covers labour-only, materials-only, and mixed completions.
      if (finalApprovedAmount && finalApprovedAmount > 0 && current.assignedProviderId && current.clientOrgId) {
        await tx.insert(directEligibleJobsTable).values({
          id: generateId(),
          assignmentId,
          providerId: current.assignedProviderId,
          clientOrgId: current.clientOrgId,
          approvedAmount: finalApprovedAmount,
          billingPeriod,
          eligibleAt: now,
        }).onConflictDoNothing();
      }

      // ── Step 6: Fee entry + founding-jobs counter (labour-based only) ──────────
      // Fee is calculated on the labour portion only. Materials-only completions
      // (labourForFee null) produce no fee entry but do produce an eligible-job record above.
      if ((configuredFee != null || feeBreakdown) && finalApprovedAmount && current.assignedProviderId) {
        await tx.insert(providerFeeEntriesTable).values({
          id: generateId(),
          providerId: current.assignedProviderId,
          directAssignmentId: assignmentId,
          entryType: "hasi_fee",
          amountAwg: configuredFee ?? feeBreakdown!.amountDueToHasi,
          description: `${configuredFeeRule?.name === "Plumbing Fee" ? "Plumbing Fee" : "Hasi Direct fee"} — ${current.assignmentNumber} (${row.org?.name ?? "direct"}) ${billingPeriod}`,
          isBilled: false,
          source: "hasi_direct",
          clientOrgId: current.clientOrgId,
          categoryId: current.categoryId,
          propertyName: current.propertyName,
          jobNumber: current.assignmentNumber,
          labourAmount: labourForFee,
          materialsAmount: materialsTotal,
          feeRate: configuredFeeRule?.percentage ?? null,
          feeBasis: configuredFeeRule?.feeBasis ?? "labor_only",
          feeRuleId: configuredFeeRule?.id ?? null,
        });

        // Increment founding-jobs counter if a founding discount was applied.
        if (!configuredFeeRule && feeBreakdown!.foundingDiscount > 0) {
          await tx.update(providerProfilesTable)
            .set({ foundingJobsUsed: sql`${providerProfilesTable.foundingJobsUsed} + 1` })
            .where(eq(providerProfilesTable.id, current.assignedProviderId));
        }
      }
    });
  } catch (e) {
    if (e instanceof OverrideBlockedError) {
      res.status(400).json({ error: "This assignment has an approved labour price change. The agreed amount is used automatically — a manual labour override is not allowed." }); return;
    }
    if (e instanceof PendingPcrConflictError) {
      res.status(409).json({ error: "There is a pending labour price change request. Resolve it (approve, decline, or request clarification) before approving completion." }); return;
    }
    if (e instanceof ApprovalConflictError) {
      res.status(409).json({ error: "Assignment is no longer awaiting completion review" }); return;
    }
    if (e instanceof OrgPriceUnconfirmedError) {
      res.status(409).json({ code: "org_price_unconfirmed", error: "This job had no agreed price. The organization's manager has to confirm the provider's price before you approve it. They were notified when the work was sent." }); return;
    }
    if (e instanceof OrgPriceOverrideError) {
      res.status(409).json({ code: "org_price_override", error: "This job had no agreed price, so the organization confirms the provider's price. To change it, request changes from the provider; the organization then confirms the new price." }); return;
    }
    if (e instanceof NoPriceDataError) {
      res.status(422).json({ error: "Cannot approve: no labour price is set on this assignment. Set a labour price before approving the completion." }); return;
    }
    throw e;
  }

  // The work is accepted: the provider no longer needs the property's codes.
  await revokeJobAccessGrants(assignmentId, "completion approved");

  // ── Notify provider (best-effort, outside transaction) ───────────────────────
  publishJobEvent({
    directAssignmentId: assignmentId,
    side: "provider",
    eventKey: `direct_approved:${assignmentId}`,
    body: `Completion for ${row.assignment.assignmentNumber} has been approved. Thank you for your work!`,
    notificationLevel: "normal",
  }).catch(() => {});
  if (row.assignment.assignedProviderId) {
    notify({
      recipientType: "provider",
      recipientId: row.assignment.assignedProviderId,
      eventKey: `direct:${assignmentId}:approved:${now.getTime()}`,
      title: "Completion Approved",
      body: `${row.assignment.assignmentNumber} — completion approved`,
      linkPath: `/provider/direct/${assignmentId}`,
    }).catch(() => {});

    if (row.provider?.email) {
      const html = directCompletionApprovedEmail(
        "en", row.assignment.assignmentNumber, row.assignment.propertyName,
        finalApprovedAmount ?? 0,
        row.org?.defaultCurrency ?? "AWG",
        `${process.env.PUBLIC_APP_URL ?? "https://hasiaruba.com"}/provider/direct/${assignmentId}`,
      );
      sendEmail({ to: row.provider.email, subject: `Completion approved — ${row.assignment.assignmentNumber}`, html }).catch(() => {});
    }
  }
  notifyOrgAssignmentParticipants(assignmentId, {
    eventKey: `direct:${assignmentId}:approved:${now.getTime()}`,
    title: "Completion approved",
    body: `${row.assignment.assignmentNumber} has been approved`,
    type: "quote",
  }).catch(() => {});

  res.json({ ok: true, approvedAmount: finalApprovedAmount });
});

// POST /api/admin/direct/assignments/:id/unapprove
// Reopens an approved completion for review. This is intentionally limited to
// uninvoiced approvals so completed financial history can never be rewritten.
router.post("/assignments/:id/unapprove", async (req, res) => {
  const assignmentId = req.params.id;
  const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";
  const actor = actorEmail(req);
  const now = new Date();

  class AssignmentNotReversibleError extends Error {}
  class InvoiceHistoryError extends Error {}
  class BilledFeeError extends Error {}

  let assignmentNumber = "";
  let providerId: string | null = null;

  try {
    await db.transaction(async (tx) => {
      const [assignment] = await tx
        .select()
        .from(directAssignmentsTable)
        .where(eq(directAssignmentsTable.id, assignmentId))
        .for("update")
        .limit(1);

      if (!assignment || assignment.status !== "admin_approved") {
        throw new AssignmentNotReversibleError();
      }

      assignmentNumber = assignment.assignmentNumber;
      providerId = assignment.assignedProviderId;

      const [eligibleJob] = await tx
        .select({
          id: directEligibleJobsTable.id,
          invoiceId: directEligibleJobsTable.invoiceId,
          invoicedAt: directEligibleJobsTable.invoicedAt,
        })
        .from(directEligibleJobsTable)
        .where(eq(directEligibleJobsTable.assignmentId, assignmentId))
        .for("update")
        .limit(1);

      // An eligible job can be connected to at most one invoice, but inspect the
      // junction table as well as the denormalized invoiceId before removing it.
      const invoiceLinks = eligibleJob
        ? await tx
          .select({
            invoiceId: directInvoicesTable.id,
            status: directInvoicesTable.status,
          })
          .from(directInvoiceJobsTable)
          .innerJoin(directInvoicesTable, eq(directInvoiceJobsTable.invoiceId, directInvoicesTable.id))
          .where(eq(directInvoiceJobsTable.eligibleJobId, eligibleJob.id))
          .for("update")
        : [];

      const linkedInvoiceIds = new Set(invoiceLinks.map(link => link.invoiceId));
      if (eligibleJob?.invoiceId) linkedInvoiceIds.add(eligibleJob.invoiceId);

      const linkedInvoices = linkedInvoiceIds.size > 0
        ? await tx
          .select({ id: directInvoicesTable.id, status: directInvoicesTable.status })
          .from(directInvoicesTable)
          .where(inArray(directInvoicesTable.id, [...linkedInvoiceIds]))
          .for("update")
        : [];

      // Drafts are editable, pre-financial workspaces. A cancellation may also
      // be unwound. Any later invoice state is financial history and must not
      // be rewritten by reopening a completion.
      const reversibleInvoiceStatuses = new Set(["draft", "cancelled"]);
      if (
        eligibleJob?.invoicedAt ||
        linkedInvoices.length !== linkedInvoiceIds.size ||
        linkedInvoices.some(invoice => !reversibleInvoiceStatuses.has(invoice.status))
      ) {
        throw new InvoiceHistoryError();
      }
      const draftInvoiceIds = linkedInvoices
        .filter(invoice => invoice.status === "draft")
        .map(invoice => invoice.id);

      const feeEntries = await tx
        .select({
          id: providerFeeEntriesTable.id,
          amountAwg: providerFeeEntriesTable.amountAwg,
          isBilled: providerFeeEntriesTable.isBilled,
        })
        .from(providerFeeEntriesTable)
        .where(eq(providerFeeEntriesTable.directAssignmentId, assignmentId))
        .for("update");

      if (feeEntries.some(entry => entry.isBilled)) {
        throw new BilledFeeError();
      }

      // Cancelled invoice rows are retained for audit, but their job links are
      // obsolete once the completion is returned to review.
      if (eligibleJob) {
        await tx.delete(directInvoiceJobsTable)
          .where(eq(directInvoiceJobsTable.eligibleJobId, eligibleJob.id));
        await tx.delete(directEligibleJobsTable)
          .where(eq(directEligibleJobsTable.id, eligibleJob.id));
      }

      // Draft invoices have no locked financial history. Once this job is
      // removed, keep their displayed total accurate for the remaining jobs.
      for (const invoiceId of draftInvoiceIds) {
        const [draftTotal] = await tx
          .select({
            subtotal: sql<number>`COALESCE(SUM(${directInvoiceJobsTable.approvedAmount}), 0)`,
          })
          .from(directInvoiceJobsTable)
          .where(eq(directInvoiceJobsTable.invoiceId, invoiceId));
        const subtotal = Number(draftTotal?.subtotal ?? 0);
        await tx.update(directInvoicesTable)
          .set({ subtotal, taxAmount: 0, totalAmount: subtotal })
          .where(and(
            eq(directInvoicesTable.id, invoiceId),
            eq(directInvoicesTable.status, "draft"),
          ));
      }

      if (linkedInvoiceIds.size > 0) {
        await tx.update(directJobReceiptsTable)
          .set({ invoiceId: null })
          .where(and(
            eq(directJobReceiptsTable.assignmentId, assignmentId),
            inArray(directJobReceiptsTable.invoiceId, [...linkedInvoiceIds]),
          ));

        // A cancelled invoice can still have a stale combined proof page. It must
        // not continue exposing a completion whose approval has been reopened.
        await tx.update(directInvoiceProofTokensTable)
          .set({ revokedAt: now, revokedBy: actor })
          .where(and(
            inArray(directInvoiceProofTokensTable.invoiceId, [...linkedInvoiceIds]),
            isNull(directInvoiceProofTokensTable.revokedAt),
          ));
      }

      if (feeEntries.length > 0) {
        await tx.delete(providerFeeEntriesTable)
          .where(eq(providerFeeEntriesTable.directAssignmentId, assignmentId));

        // A zero-value Direct fee represents the founding-provider waiver used by
        // the approval flow. Return that one slot when its approval is reopened.
        if (providerId && feeEntries.some(entry => entry.amountAwg === 0)) {
          await tx.update(providerProfilesTable)
            .set({ foundingJobsUsed: sql`GREATEST(0, ${providerProfilesTable.foundingJobsUsed} - 1)` })
            .where(eq(providerProfilesTable.id, providerId));
        }
      }

      // A review only represents a completed, approved job. Preserve it for audit
      // but hide it until the completion is approved again and reviewed anew.
      await tx.update(reviewsTable)
        .set({
          isHidden: true,
          hiddenReason: "Completion approval reopened",
          hiddenBy: actor,
          hiddenAt: now,
        })
        .where(and(
          eq(reviewsTable.directAssignmentId, assignmentId),
          eq(reviewsTable.reviewType, "admin_direct"),
          eq(reviewsTable.isHidden, false),
        ));

      await tx.update(directProofTokensTable)
        .set({ revokedAt: now, revokedBy: actor })
        .where(and(
          eq(directProofTokensTable.assignmentId, assignmentId),
          isNull(directProofTokensTable.revokedAt),
        ));

      const [reopened] = await tx.update(directAssignmentsTable)
        .set({
          status: "provider_marked_complete",
          adminApprovedAmount: null,
          adminApprovedAmountReason: null,
          adminApprovedAt: null,
          adminApprovedBy: null,
        })
        .where(and(
          eq(directAssignmentsTable.id, assignmentId),
          eq(directAssignmentsTable.status, "admin_approved"),
        ))
        .returning({ id: directAssignmentsTable.id });

      if (!reopened) throw new AssignmentNotReversibleError();

      await tx.insert(directAssignmentAuditTable).values({
        id: generateId(),
        assignmentId,
        actor,
        actorRole: "admin",
        action: "unapprove_completion",
        description: `Completion approval reopened and returned to review${reason ? `: ${reason.slice(0, 300)}` : ""}`,
      });
    });
  } catch (error) {
    if (error instanceof AssignmentNotReversibleError) {
      res.status(409).json({ error: "Only an approved, uninvoiced completion can be returned to review" });
      return;
    }
    if (error instanceof InvoiceHistoryError) {
      res.status(409).json({ error: "This completion is attached to an invoice that is being finalized, finalized, sent, corrected, or paid and cannot be unapproved" });
      return;
    }
    if (error instanceof BilledFeeError) {
      res.status(409).json({ error: "The Hasi fee for this completion has already been billed and cannot be reversed automatically" });
      return;
    }
    throw error;
  }

  if (providerId) {
    publishJobEvent({
      directAssignmentId: assignmentId,
      side: "provider",
      eventKey: `direct_unapproved:${assignmentId}:${now.getTime()}`,
      body: `The completion approval for ${assignmentNumber} has been reopened and is awaiting review.`,
      notificationLevel: "normal",
    }).catch(() => {});
    notify({
      recipientType: "provider",
      recipientId: providerId,
      eventKey: `direct:${assignmentId}:unapproved:${now.getTime()}`,
      title: "Completion Review Reopened",
      body: `${assignmentNumber} — completion approval reopened and returned to review`,
      linkPath: `/provider/direct/${assignmentId}`,
    }).catch(() => {});
  }

  res.json({ ok: true, status: "provider_marked_complete" });
});

// POST /api/admin/direct/assignments/:id/request-changes
router.post("/assignments/:id/request-changes", async (req, res) => {
  const [row] = await db
    .select({ assignment: directAssignmentsTable, provider: providerProfilesTable })
    .from(directAssignmentsTable)
    .leftJoin(providerProfilesTable, eq(directAssignmentsTable.assignedProviderId, providerProfilesTable.id))
    .where(eq(directAssignmentsTable.id, req.params.id))
    .limit(1);

  if (!row) { res.status(404).json({ error: "Not found" }); return; }
  const REQUESTABLE_STATUSES = ["provider_marked_complete", "completion_rejected"];
  if (!REQUESTABLE_STATUSES.includes(row.assignment.status)) {
    res.status(409).json({ error: "Assignment is not awaiting completion review" }); return;
  }

  const { notes } = req.body as { notes?: string };
  if (!notes?.trim()) { res.status(400).json({ error: "Notes are required when requesting changes" }); return; }

  const now = new Date();
  const changesUpdated = await db.update(directAssignmentsTable)
    .set({ status: "changes_requested", changesRequestedNotes: notes.trim(), changesRequestedAt: now })
    .where(and(
      eq(directAssignmentsTable.id, req.params.id),
      inArray(directAssignmentsTable.status, REQUESTABLE_STATUSES),
    ))
    .returning({ id: directAssignmentsTable.id });

  if (changesUpdated.length === 0) {
    res.status(409).json({ error: "Assignment is no longer in a state that allows requesting changes" }); return;
  }

  await db.insert(directAssignmentAuditTable).values({
    id: generateId(), assignmentId: req.params.id, actor: actorEmail(req), actorRole: "admin",
    action: "request_changes",
    description: `Changes requested: "${notes.trim().slice(0, 120)}${notes.trim().length > 120 ? "…" : ""}"`,
  });

  publishJobEvent({
    directAssignmentId: req.params.id,
    side: "provider",
    eventKey: `direct_changes_requested:${req.params.id}:${now.getTime()}`,
    body: `The HASI team has requested changes to the completion submission for ${row.assignment.assignmentNumber}. Please review and resubmit.`,
    notificationLevel: "normal",
  }).catch(() => {});
  if (row.assignment.assignedProviderId) {
    notify({
      recipientType: "provider",
      recipientId: row.assignment.assignedProviderId,
      eventKey: `direct:${req.params.id}:changes_requested:${now.getTime()}`,
      title: "Changes Requested",
      body: `${row.assignment.assignmentNumber}: the Hasi team has requested changes to your completion submission`,
      linkPath: `/provider/direct/${req.params.id}`,
    }).catch(() => {});

    if (row.provider?.email) {
      const html = directChangesRequestedEmail(
        "en", row.assignment.assignmentNumber, row.assignment.propertyName,
        notes.trim(),
        `${process.env.PUBLIC_APP_URL ?? "https://hasiaruba.com"}/provider/direct/${req.params.id}`,
      );
      sendEmail({ to: row.provider.email, subject: `Changes requested — ${row.assignment.assignmentNumber}`, html }).catch(() => {});
    }
  }
  notifyOrgAssignmentParticipants(req.params.id, {
    eventKey: `direct:${req.params.id}:changes_requested:${now.getTime()}`,
    title: "Completion changes requested",
    body: `${row.assignment.assignmentNumber} requires completion updates`,
    type: "quote",
  }).catch(() => {});

  res.json({ ok: true });
});

// POST /api/admin/direct/assignments/:id/reject
router.post("/assignments/:id/reject", async (req, res) => {
  const [row] = await db
    .select({ assignment: directAssignmentsTable, provider: providerProfilesTable })
    .from(directAssignmentsTable)
    .leftJoin(providerProfilesTable, eq(directAssignmentsTable.assignedProviderId, providerProfilesTable.id))
    .where(eq(directAssignmentsTable.id, req.params.id))
    .limit(1);

  if (!row) { res.status(404).json({ error: "Not found" }); return; }
  if (row.assignment.status !== "provider_marked_complete") {
    res.status(409).json({ error: "Assignment is not awaiting completion review" }); return;
  }

  const { reason } = req.body as { reason?: string };
  if (!reason?.trim()) { res.status(400).json({ error: "A reason is required to reject a completion" }); return; }

  const now = new Date();
  const rejectUpdated = await db.update(directAssignmentsTable)
    .set({ status: "completion_rejected", rejectionNotes: reason.trim(), rejectionAt: now })
    .where(and(
      eq(directAssignmentsTable.id, req.params.id),
      eq(directAssignmentsTable.status, "provider_marked_complete"),
    ))
    .returning({ id: directAssignmentsTable.id });

  if (rejectUpdated.length === 0) {
    res.status(409).json({ error: "Assignment is no longer awaiting completion review" }); return;
  }

  await db.insert(directAssignmentAuditTable).values({
    id: generateId(), assignmentId: req.params.id, actor: actorEmail(req), actorRole: "admin",
    action: "reject_completion",
    description: `Completion rejected: "${reason.trim().slice(0, 120)}${reason.trim().length > 120 ? "…" : ""}"`,
  });

  publishJobEvent({
    directAssignmentId: req.params.id,
    side: "provider",
    eventKey: `direct_rejected:${req.params.id}:${now.getTime()}`,
    body: `The completion submission for ${row.assignment.assignmentNumber} has been rejected. Please review the feedback and resubmit.`,
    notificationLevel: "normal",
  }).catch(() => {});
  if (row.assignment.assignedProviderId) {
    notify({
      recipientType: "provider",
      recipientId: row.assignment.assignedProviderId,
      eventKey: `direct:${req.params.id}:rejected:${now.getTime()}`,
      title: "Completion Rejected",
      body: `${row.assignment.assignmentNumber}: your completion submission has been rejected`,
      linkPath: `/provider/direct/${req.params.id}`,
    }).catch(() => {});

    if (row.provider?.email) {
      const html = directCompletionRejectedEmail(
        "en", row.assignment.assignmentNumber, row.assignment.propertyName,
        reason.trim(),
        `${process.env.PUBLIC_APP_URL ?? "https://hasiaruba.com"}/provider/direct/${req.params.id}`,
      );
      sendEmail({ to: row.provider.email, subject: `Completion rejected — ${row.assignment.assignmentNumber}`, html }).catch(() => {});
    }
  }
  notifyOrgAssignmentParticipants(req.params.id, {
    eventKey: `direct:${req.params.id}:rejected:${now.getTime()}`,
    title: "Completion rejected",
    body: `${row.assignment.assignmentNumber} requires a new completion submission`,
    type: "quote",
  }).catch(() => {});

  res.json({ ok: true });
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

// ─── Admin: Direct Invoices ───────────────────────────────────────────────────

const adminObjectStorage = new ObjectStorageService();

// ── Proof token helpers (mirrored from provider-direct) ───────────────────────
async function adminEnsureProofToken(assignmentId: string): Promise<string> {
  const [existing] = await db
    .select({ token: directProofTokensTable.token })
    .from(directProofTokensTable)
    .where(and(
      eq(directProofTokensTable.assignmentId, assignmentId),
      isNull(directProofTokensTable.revokedAt),
    ))
    .limit(1);
  if (existing) return existing.token;
  const newToken = randomBytes(32).toString("hex");
  const newId = randomBytes(8).toString("hex");
  await db.execute(sql`
    INSERT INTO direct_proof_tokens (id, assignment_id, token, created_at)
    VALUES (${newId}, ${assignmentId}, ${newToken}, NOW())
    ON CONFLICT (assignment_id) DO UPDATE
    SET id = ${newId}, token = ${newToken}, revoked_at = NULL, revoked_by = NULL, created_at = NOW()
  `);
  return newToken;
}

/**
 * Regeneration may re-render a document, but must never create or reactivate
 * public proof access. Finalization uses the ensure helper above; regeneration
 * only uses this read-only lookup.
 */
async function adminGetActiveProofToken(assignmentId: string): Promise<string | null> {
  const [existing] = await db
    .select({ token: directProofTokensTable.token })
    .from(directProofTokensTable)
    .where(and(
      eq(directProofTokensTable.assignmentId, assignmentId),
      isNull(directProofTokensTable.revokedAt),
    ))
    .limit(1);
  return existing?.token ?? null;
}

async function adminEnsureInvoiceProofToken(invoiceId: string): Promise<string | null> {
  const invoiceAssignments = await db
    .select({ luchaPropertyId: directAssignmentsTable.luchaPropertyId })
    .from(directInvoiceJobsTable)
    .innerJoin(directAssignmentsTable, eq(directInvoiceJobsTable.assignmentId, directAssignmentsTable.id))
    .where(eq(directInvoiceJobsTable.invoiceId, invoiceId));
  const luchaCount = invoiceAssignments.filter(row => row.luchaPropertyId).length;
  if (luchaCount > 0 && luchaCount < invoiceAssignments.length) {
    await db.update(directInvoiceProofTokensTable)
      .set({ revokedAt: new Date(), revokedBy: "system:mixed_lucha_invoice" })
      .where(and(
        eq(directInvoiceProofTokensTable.invoiceId, invoiceId),
        isNull(directInvoiceProofTokensTable.revokedAt),
      ));
    return null;
  }
  const [existing] = await db
    .select({ token: directInvoiceProofTokensTable.token })
    .from(directInvoiceProofTokensTable)
    .where(eq(directInvoiceProofTokensTable.invoiceId, invoiceId))
    .limit(1);
  if (existing) return existing.token;

  const token = randomBytes(32).toString("hex");
  const id = randomBytes(8).toString("hex");
  await db.execute(sql`
    INSERT INTO direct_invoice_proof_tokens (id, invoice_id, token, created_at)
    VALUES (${id}, ${invoiceId}, ${token}, NOW())
    ON CONFLICT (invoice_id) DO NOTHING
  `);
  const [stored] = await db
    .select({ token: directInvoiceProofTokensTable.token })
    .from(directInvoiceProofTokensTable)
    .where(eq(directInvoiceProofTokensTable.invoiceId, invoiceId))
    .limit(1);
  if (!stored) throw new Error("Unable to create invoice proof token");
  return stored.token;
}

async function adminGetActiveInvoiceProofToken(invoiceId: string): Promise<string | null> {
  const [existing] = await db
    .select({ token: directInvoiceProofTokensTable.token })
    .from(directInvoiceProofTokensTable)
    .where(and(
      eq(directInvoiceProofTokensTable.invoiceId, invoiceId),
      isNull(directInvoiceProofTokensTable.revokedAt),
    ))
    .limit(1);
  return existing?.token ?? null;
}

function adminCountVideosInJson(jsonStr: string | null | undefined): number {
  const parsed: unknown[] = (() => { try { return JSON.parse(jsonStr ?? "[]"); } catch { return []; } })();
  return parsed.filter(entry =>
    entry && typeof entry === "object" && (entry as Record<string, unknown>).mediaType === "video"
  ).length;
}

const AC_CATEGORY_ID = "cat-003";

// GET /api/admin/direct/invoices  — list all finalized direct invoices
router.get("/invoices", async (req, res) => {
  const rows = await db.select({
    invoice: directInvoicesTable,
    providerName: providerProfilesTable.displayName,
    orgName: directClientOrganizationsTable.name,
  })
    .from(directInvoicesTable)
    .leftJoin(providerProfilesTable, eq(directInvoicesTable.providerId, providerProfilesTable.id))
    .leftJoin(directClientOrganizationsTable, eq(directInvoicesTable.clientOrgId, directClientOrganizationsTable.id))
    .orderBy(desc(directInvoicesTable.createdAt));

  res.json(rows.map(r => ({
    ...r.invoice,
    providerName: r.providerName,
    clientOrgName: r.orgName,
  })));
});

// POST /api/admin/direct/invoices  — admin creates a draft invoice on behalf of a provider
// Accepts: providerId, clientOrgId, and optional fromDate, toDate (YYYY-MM-DD, used only as
//          billing period label), invoiceDate, billingPeriod, language.
// All uninvoiced eligible jobs for the provider + org are included regardless of date.
router.post("/invoices", async (req, res) => {
  const { providerId, clientOrgId, fromDate, toDate, invoiceDate, billingPeriod, language, replaceInvoiceId } = req.body ?? {};

  if (!providerId) { res.status(400).json({ error: "providerId is required" }); return; }
  if (!clientOrgId) { res.status(400).json({ error: "clientOrgId is required" }); return; }

  const resolvedInvoiceType: string = "general_maintenance";
  if ((fromDate != null || toDate != null)
    && !isValidDirectInvoiceDateRange(fromDate, toDate)) {
    res.status(400).json({ error: "fromDate and toDate must be valid YYYY-MM-DD values with fromDate on or before toDate" });
    return;
  }

  // Verify provider exists and has Direct approval
  const [provider] = await db.select({ id: providerProfilesTable.id, hasDirectApproved: providerProfilesTable.hasDirectApproved })
    .from(providerProfilesTable).where(eq(providerProfilesTable.id, providerId)).limit(1);
  if (!provider) { res.status(404).json({ error: "Provider not found" }); return; }
  if (!provider.hasDirectApproved) { res.status(400).json({ error: "Provider does not have Hasi Direct access" }); return; }

  // Replace the invoices this new draft supersedes. Only invoices that never became a
  // document are absorbed automatically — a finalized, downloaded or sent invoice is one
  // the client already has, and cancelling it as a side effect would delete its job links
  // and return already-billed work to the unbilled pool. To rebuild one of those, pass its
  // id as replaceInvoiceId. Drafts are deleted entirely; an explicitly replaced invoice is
  // cancelled, preserving its PDF and audit history.
  const UNISSUED_STATUSES = ["draft", "finalizing"];
  const openInvoiceRows = await db
    .select({ id: directInvoicesTable.id, status: directInvoicesTable.status })
    .from(directInvoicesTable)
    .where(and(
      eq(directInvoicesTable.providerId, providerId),
      eq(directInvoicesTable.clientOrgId, clientOrgId),
      inArray(directInvoicesTable.status, [...DIRECT_INVOICE_OPEN_STATUSES]),
    ));
  const openInvoices = openInvoiceRows.filter(invoice =>
    UNISSUED_STATUSES.includes(invoice.status)
    || (replaceInvoiceId && invoice.id === String(replaceInvoiceId)));

  if (openInvoices.length > 0) {
    const draftIds = openInvoices.filter(i => i.status === "draft").map(i => i.id);
    const nonDraftOpenIds = openInvoices.filter(i => i.status !== "draft").map(i => i.id);

    await db.transaction(async tx => {
      const allCancelledIds = [...draftIds, ...nonDraftOpenIds];

      // Collect eligible-job IDs being freed BEFORE deleting junction rows
      const freedEjRows = await tx
        .select({ ejId: directInvoiceJobsTable.eligibleJobId })
        .from(directInvoiceJobsTable)
        .where(inArray(directInvoiceJobsTable.invoiceId, allCancelledIds));
      const freedEjIds = freedEjRows.map(r => r.ejId);

      // Delete draft invoices entirely (no PDF to preserve)
      if (draftIds.length > 0) {
        await tx.delete(directInvoiceJobsTable).where(inArray(directInvoiceJobsTable.invoiceId, draftIds));
        await tx.delete(directInvoicesTable).where(inArray(directInvoicesTable.id, draftIds));
      }
      // Cancel non-draft open invoices: free their jobs but preserve the invoice row + PDF
      if (nonDraftOpenIds.length > 0) {
        await tx.delete(directInvoiceJobsTable).where(inArray(directInvoiceJobsTable.invoiceId, nonDraftOpenIds));
        await tx.update(directInvoicesTable)
          .set({ status: "cancelled" })
          .where(inArray(directInvoicesTable.id, nonDraftOpenIds));
      }

      // Clear invoiced_at on freed eligible-jobs so they re-enter the eligible pool,
      // and reset assignment status from "invoiced" back to "admin_approved".
      if (freedEjIds.length > 0) {
        await tx.update(directEligibleJobsTable)
          .set({ invoicedAt: null })
          .where(inArray(directEligibleJobsTable.id, freedEjIds));

        const freedAssignmentRows = await tx
          .select({ assignmentId: directEligibleJobsTable.assignmentId })
          .from(directEligibleJobsTable)
          .where(inArray(directEligibleJobsTable.id, freedEjIds));
        const freedAssignmentIds = freedAssignmentRows.map(r => r.assignmentId);

        if (freedAssignmentIds.length > 0) {
          await tx.update(directAssignmentsTable)
            .set({ status: "admin_approved" })
            .where(and(
              inArray(directAssignmentsTable.id, freedAssignmentIds),
              eq(directAssignmentsTable.status, "invoiced"),
            ));
        }
      }
    });

    // Audit each cancelled non-draft invoice
    for (const inv of openInvoices.filter(i => i.status !== "draft")) {
      await logAudit({ actor: actorEmail(req), actorRole: "admin", action: "cancel_direct_invoice", entityType: "direct_invoice", entityId: inv.id, description: `Invoice consolidated into new draft for provider ${providerId}, org ${clientOrgId}` });
    }
  }

  // Find job IDs already claimed by any OPEN (unpaid) invoice so we can exclude them.
  const OPEN_INVOICE_STATUSES_ADMIN = [...DIRECT_INVOICE_OPEN_STATUSES];
  const ownedRows = await db
    .select({ eligibleJobId: directInvoiceJobsTable.eligibleJobId })
    .from(directInvoiceJobsTable)
    .innerJoin(directInvoicesTable, eq(directInvoiceJobsTable.invoiceId, directInvoicesTable.id))
    .where(inArray(directInvoicesTable.status, OPEN_INVOICE_STATUSES_ADMIN));
  const ownedIds = ownedRows.map(r => r.eligibleJobId);

  // Paid/corrected invoices are terminal. Their job links must remain attached to
  // the paid invoice so the payment history stays auditable, and those jobs must
  // never be included in a later draft.
  const PAID_INVOICE_STATUSES_ADMIN = [...DIRECT_INVOICE_TERMINAL_STATUSES];
  const paidInvoiceJobRows = await db
    .select({
      eligibleJobId: directInvoiceJobsTable.eligibleJobId,
      completionDate: directAssignmentsTable.completionDate,
    })
    .from(directInvoiceJobsTable)
    .innerJoin(directInvoicesTable, eq(directInvoiceJobsTable.invoiceId, directInvoicesTable.id))
    .innerJoin(directEligibleJobsTable, eq(directInvoiceJobsTable.eligibleJobId, directEligibleJobsTable.id))
    .leftJoin(directAssignmentsTable, eq(directEligibleJobsTable.assignmentId, directAssignmentsTable.id))
    .where(and(
      eq(directInvoicesTable.providerId, providerId),
      eq(directInvoicesTable.clientOrgId, clientOrgId),
      inArray(directInvoicesTable.status, PAID_INVOICE_STATUSES_ADMIN),
    ));

  // Older invoices created before the paid-job safeguard may no longer have
  // their junction rows. The eligible job still points to its last finalized
  // invoice, so use that pointer as a legacy payment-history source as well.
  const legacyPaidPointerRows = await db
    .select({
      eligibleJobId: directEligibleJobsTable.id,
      completionDate: directAssignmentsTable.completionDate,
    })
    .from(directEligibleJobsTable)
    .innerJoin(directInvoicesTable, eq(directEligibleJobsTable.invoiceId, directInvoicesTable.id))
    .leftJoin(directAssignmentsTable, eq(directEligibleJobsTable.assignmentId, directAssignmentsTable.id))
    .where(and(
      eq(directEligibleJobsTable.providerId, providerId),
      eq(directEligibleJobsTable.clientOrgId, clientOrgId),
      inArray(directInvoicesTable.status, PAID_INVOICE_STATUSES_ADMIN),
    ));

  const paidRows = Array.from(
    new Map(
      [...paidInvoiceJobRows, ...legacyPaidPointerRows].map(row => [row.eligibleJobId, row]),
    ).values(),
  );
  const paidJobIds = paidRows.map(r => r.eligibleJobId);
  const skippedPaidJobCount = paidRows.filter(r =>
    !fromDate || !toDate ||
    (!!r.completionDate && r.completionDate >= fromDate && r.completionDate <= toDate)
  ).length;

  // Build eligible-job conditions. When a range is supplied, completion dates are
  // inclusive. With no range, the legacy all-period admin action remains available.
  // We do not filter isNull(invoicedAt): open-invoice ownership and paid-history
  // ownership are the authoritative safeguards against double billing.
  const conditions: ReturnType<typeof eq>[] = [
    eq(directEligibleJobsTable.providerId, providerId) as any,
    eq(directEligibleJobsTable.clientOrgId, clientOrgId) as any,
    ...(ownedIds.length > 0 ? [notInArray(directEligibleJobsTable.id, ownedIds) as any] : []),
    ...(paidJobIds.length > 0 ? [notInArray(directEligibleJobsTable.id, paidJobIds) as any] : []),
  ];
  if (fromDate && toDate) {
    // Filter by the assignment's completion date (the service date shown on the invoice),
    // not the eligibleAt approval timestamp. eligibleAt is a UTC timestamp set when admin
    // approves completion — in Aruba (UTC-4) this can roll into the next UTC day for
    // evening approvals, causing jobs to appear in the wrong date bucket.
    // completionDate is stored as "YYYY-MM-DD" so string comparison is correct and timezone-safe.
    conditions.push(gte(directAssignmentsTable.completionDate, fromDate as string) as any);
    conditions.push(lte(directAssignmentsTable.completionDate, toDate as string) as any);
  }

  const jobs = await db
    .select({
      eligibleJob: directEligibleJobsTable,
      categoryId: directAssignmentsTable.categoryId,
      completionBreakdownJson: directAssignmentsTable.completionBreakdownJson,
    })
    .from(directEligibleJobsTable)
    .leftJoin(directAssignmentsTable, eq(directEligibleJobsTable.assignmentId, directAssignmentsTable.id))
    .where(and(...conditions));

  if (jobs.length === 0) {
    res.status(400).json({
      error: skippedPaidJobCount > 0
        ? `No unpaid jobs found. ${skippedPaidJobCount} job${skippedPaidJobCount === 1 ? "" : "s"} already paid and excluded.`
        : "No uninvoiced jobs found for this provider and organisation.",
    });
    return;
  }

  const [template] = await db.select().from(providerInvoiceTemplatesTable)
    .where(eq(providerInvoiceTemplatesTable.providerId, providerId)).limit(1);
  const currency = template?.defaultCurrency ?? "AWG";

  const assignmentIdsForTotals = jobs.map(r => r.eligibleJob.assignmentId);
  const receiptRowsForTotals = assignmentIdsForTotals.length > 0
    ? await db.select({
        assignmentId: directJobReceiptsTable.assignmentId,
        amountLocal: directJobReceiptsTable.amountLocal,
        supplier: directJobReceiptsTable.supplier,
        description: directJobReceiptsTable.description,
      })
      .from(directJobReceiptsTable)
      .where(inArray(directJobReceiptsTable.assignmentId, assignmentIdsForTotals))
    : [];
  const receiptsByAssignmentForTotals = new Map<string, typeof receiptRowsForTotals>();
  for (const receipt of receiptRowsForTotals) {
    const rows = receiptsByAssignmentForTotals.get(receipt.assignmentId) ?? [];
    rows.push(receipt);
    receiptsByAssignmentForTotals.set(receipt.assignmentId, rows);
  }
  const jobFinancials = jobs.map(job => calculateDirectInvoiceJobFinancials({
    approvedAmount: job.eligibleJob.approvedAmount,
    completionBreakdownJson: job.completionBreakdownJson,
    receipts: receiptsByAssignmentForTotals.get(job.eligibleJob.assignmentId),
  }));
  const financialTotals = sumDirectInvoiceFinancials(jobFinancials);
  const subtotal = financialTotals.totalAmount;
  const taxAmount = 0;
  const totalAmount = subtotal + taxAmount;
  const eligibleIds = jobs.map(r => r.eligibleJob.id);
  const resolvedBillingPeriod = billingPeriod ?? (fromDate ? (fromDate as string).slice(0, 7) : null);

  let invoice: typeof directInvoicesTable.$inferSelect;
  try {
    const invoiceId = generateId();
    const result = await db.transaction(async (tx) => {
      const [inv] = await tx.insert(directInvoicesTable).values({
        id: invoiceId,
        providerId,
        clientOrgId,
        billingPeriod: resolvedBillingPeriod ?? null,
         periodStartDate: fromDate ?? null,
         periodEndDate: toDate ?? null,
        invoiceDate: invoiceDate ?? null,
        status: "draft",
        language: language ?? "en",
        subtotal,
        taxAmount,
        totalAmount,
        currency,
        invoiceType: resolvedInvoiceType,
      }).returning();
      await tx.insert(directInvoiceJobsTable).values(
        jobs.map(r => ({
          id: generateId(),
          invoiceId,
          eligibleJobId: r.eligibleJob.id,
          assignmentId: r.eligibleJob.assignmentId,
          approvedAmount: r.eligibleJob.approvedAmount,
        }))
      );
      return inv;
    });
    invoice = result;
  } catch (err: any) {
    const pgCode = err?.code ?? err?.cause?.code ?? err?.cause?.cause?.code;
    const pgConstraint = err?.constraint ?? err?.cause?.constraint ?? (err?.message ?? "");
    if (pgCode === "23505" && String(pgConstraint).includes("eligible_job_id")) {
      res.status(409).json({ error: "One or more jobs are already included in another invoice" }); return;
    }
    throw err;
  }

  await logAudit({ actor: actorEmail(req), actorRole: "admin", action: "create_direct_invoice", entityType: "direct_invoice", entityId: invoice.id, description: `Admin created draft invoice for provider ${providerId}, org ${clientOrgId}, period ${resolvedBillingPeriod ?? fromDate}–${toDate}` });
  res.status(201).json({
    ...invoice,
    skippedPaidJobCount,
    reconciliation: {
      approvedAmount: financialTotals.approvedAmount,
      labourAmount: financialTotals.labourAmount,
      materialsAmount: financialTotals.materialsAmount,
      receiptsAmount: financialTotals.receiptsAmount,
      totalAmount: financialTotals.totalAmount,
    },
  });
});

// GET /api/admin/direct/invoices/:id  — invoice detail with jobs + receipts per job
router.get("/invoices/:id", async (req, res) => {
  let [inv] = await db.select().from(directInvoicesTable)
    .where(eq(directInvoicesTable.id, req.params.id)).limit(1);
  if (!inv) { res.status(404).json({ error: "Invoice not found" }); return; }
  inv = await recoverStaleAdminInvoiceFinalization(inv);

  const jobs = await db.select({
    job: directInvoiceJobsTable,
    assignmentNumber: directAssignmentsTable.assignmentNumber,
    propertyName: directAssignmentsTable.propertyName,
    completionDate: directAssignmentsTable.completionDate,
    completionDescription: directAssignmentsTable.completionDescription,
  })
    .from(directInvoiceJobsTable)
    .leftJoin(directAssignmentsTable, eq(directInvoiceJobsTable.assignmentId, directAssignmentsTable.id))
    .where(eq(directInvoiceJobsTable.invoiceId, inv.id));

  const [provider] = await db.select({ displayName: providerProfilesTable.displayName })
    .from(providerProfilesTable).where(eq(providerProfilesTable.id, inv.providerId)).limit(1);
  const [org] = await db.select().from(directClientOrganizationsTable)
    .where(eq(directClientOrganizationsTable.id, inv.clientOrgId)).limit(1);

  // Fetch receipts for each job's assignmentId
  const jobsWithReceipts = await Promise.all(jobs.map(async r => {
    const receipts = await db.select()
      .from(directJobReceiptsTable)
      .where(eq(directJobReceiptsTable.assignmentId, r.job.assignmentId))
      .orderBy(directJobReceiptsTable.createdAt);
    return {
      ...r.job,
      assignmentNumber: r.assignmentNumber,
      propertyName: r.propertyName,
      completionDate: r.completionDate,
      receipts,
    };
  }));

  res.json({
    ...inv,
    providerName: provider?.displayName,
    clientOrg: org ?? null,
    jobs: jobsWithReceipts,
  });
});

// GET /api/admin/direct/invoices/:id/coverage
// Read-only reconciliation view for reviewing the selected work before finalization.
router.get("/invoices/:id/coverage", async (req, res) => {
  const [inv] = await db.select().from(directInvoicesTable)
    .where(eq(directInvoicesTable.id, req.params.id)).limit(1);
  if (!inv) { res.status(404).json({ error: "Invoice not found" }); return; }

  const includedRows = await db.select({
    job: directInvoiceJobsTable,
    assignmentNumber: directAssignmentsTable.assignmentNumber,
    propertyName: directAssignmentsTable.propertyName,
    completionDate: directAssignmentsTable.completionDate,
    completionBreakdownJson: directAssignmentsTable.completionBreakdownJson,
    assignmentStatus: directAssignmentsTable.status,
  })
    .from(directInvoiceJobsTable)
    .leftJoin(directAssignmentsTable, eq(directInvoiceJobsTable.assignmentId, directAssignmentsTable.id))
    .where(eq(directInvoiceJobsTable.invoiceId, inv.id))
    .orderBy(directInvoiceJobsTable.createdAt);

  const candidateRows = await db.select({
    eligibleJob: directEligibleJobsTable,
    assignmentNumber: directAssignmentsTable.assignmentNumber,
    propertyName: directAssignmentsTable.propertyName,
    completionDate: directAssignmentsTable.completionDate,
    completionBreakdownJson: directAssignmentsTable.completionBreakdownJson,
    assignmentStatus: directAssignmentsTable.status,
  })
    .from(directEligibleJobsTable)
    .leftJoin(directAssignmentsTable, eq(directEligibleJobsTable.assignmentId, directAssignmentsTable.id))
    .where(and(
      eq(directEligibleJobsTable.providerId, inv.providerId),
      eq(directEligibleJobsTable.clientOrgId, inv.clientOrgId),
    ));

  const assignmentIds = [...new Set([
    ...includedRows.map(row => row.job.assignmentId),
    ...candidateRows.map(row => row.eligibleJob.assignmentId),
  ])];
  const receiptRows = assignmentIds.length > 0
    ? await db.select({
        assignmentId: directJobReceiptsTable.assignmentId,
        amountLocal: directJobReceiptsTable.amountLocal,
        supplier: directJobReceiptsTable.supplier,
        description: directJobReceiptsTable.description,
      })
      .from(directJobReceiptsTable)
      .where(inArray(directJobReceiptsTable.assignmentId, assignmentIds))
    : [];
  const receiptsByAssignment = new Map<string, typeof receiptRows>();
  for (const receipt of receiptRows) {
    const rows = receiptsByAssignment.get(receipt.assignmentId) ?? [];
    rows.push(receipt);
    receiptsByAssignment.set(receipt.assignmentId, rows);
  }

  const candidateIds = candidateRows.map(row => row.eligibleJob.id);
  const claimRows = candidateIds.length > 0
    ? await db.select({
        eligibleJobId: directInvoiceJobsTable.eligibleJobId,
        invoiceId: directInvoicesTable.id,
        invoiceStatus: directInvoicesTable.status,
      })
      .from(directInvoiceJobsTable)
      .innerJoin(directInvoicesTable, eq(directInvoiceJobsTable.invoiceId, directInvoicesTable.id))
      .where(inArray(directInvoiceJobsTable.eligibleJobId, candidateIds))
    : [];
  const legacyClaimRows = candidateIds.length > 0
    ? await db.select({
        eligibleJobId: directEligibleJobsTable.id,
        invoiceId: directInvoicesTable.id,
        invoiceStatus: directInvoicesTable.status,
      })
      .from(directEligibleJobsTable)
      .innerJoin(directInvoicesTable, eq(directEligibleJobsTable.invoiceId, directInvoicesTable.id))
      .where(inArray(directEligibleJobsTable.id, candidateIds))
    : [];
  const claimsByEligibleJob = new Map<string, Array<typeof claimRows[number]>>();
  for (const claim of [...claimRows, ...legacyClaimRows]) {
    const claims = claimsByEligibleJob.get(claim.eligibleJobId) ?? [];
    claims.push(claim);
    claimsByEligibleJob.set(claim.eligibleJobId, claims);
  }

  const includedEligibleIds = new Set(includedRows.map(row => row.job.eligibleJobId));
  const period = getDirectInvoicePeriodBounds(
    inv.periodStartDate,
    inv.periodEndDate,
    inv.billingPeriod,
  );
  const toFinancialSummary = (
    approvedAmount: number,
    completionBreakdownJson: string | null,
    assignmentId: string,
  ) => calculateDirectInvoiceJobFinancials({
    approvedAmount,
    completionBreakdownJson,
    receipts: receiptsByAssignment.get(assignmentId),
  });

  const included = includedRows.map(row => {
    const financials = toFinancialSummary(
      row.job.approvedAmount,
      row.completionBreakdownJson,
      row.job.assignmentId,
    );
    return {
      eligibleJobId: row.job.eligibleJobId,
      assignmentId: row.job.assignmentId,
      assignmentNumber: row.assignmentNumber,
      propertyName: row.propertyName,
      completionDate: row.completionDate,
      assignmentStatus: row.assignmentStatus,
      ...financials,
    };
  });

  const excluded = candidateRows
    .filter(row => !includedEligibleIds.has(row.eligibleJob.id))
    .map(row => {
      const financials = toFinancialSummary(
        row.eligibleJob.approvedAmount,
        row.completionBreakdownJson,
        row.eligibleJob.assignmentId,
      );
      const claims = claimsByEligibleJob.get(row.eligibleJob.id) ?? [];
      const terminalClaim = claims.find(claim =>
        DIRECT_INVOICE_TERMINAL_STATUSES.includes(claim.invoiceStatus as typeof DIRECT_INVOICE_TERMINAL_STATUSES[number]),
      );
      const openClaim = claims.find(claim =>
        claim.invoiceId !== inv.id
        && DIRECT_INVOICE_OPEN_STATUSES.includes(claim.invoiceStatus as typeof DIRECT_INVOICE_OPEN_STATUSES[number]),
      );
      const outsidePeriod = !!period.fromDate
        && !!period.toDate
        && !!row.completionDate
        && (row.completionDate < period.fromDate
          || row.completionDate > period.toDate);
      const reason = terminalClaim
        ? "Already invoiced in paid or corrected history"
        : openClaim
          ? "Included in another open invoice"
          : outsidePeriod
            ? "Outside the selected service-date period"
            : !row.completionDate
              ? "Missing completion date"
              : !["admin_approved", "invoiced"].includes(row.assignmentStatus ?? "")
                ? "Job is no longer eligible for invoicing"
                : "Not selected in this invoice";

      return {
        eligibleJobId: row.eligibleJob.id,
        assignmentId: row.eligibleJob.assignmentId,
        assignmentNumber: row.assignmentNumber,
        propertyName: row.propertyName,
        completionDate: row.completionDate,
        assignmentStatus: row.assignmentStatus,
        reason,
        ...financials,
      };
    });

  const includedTotals = sumDirectInvoiceFinancials(included);
  const excludedTotals = sumDirectInvoiceFinancials(excluded);
  res.json({
    invoiceId: inv.id,
    period,
    included,
    excluded,
    totals: {
      included: includedTotals,
      excluded: excludedTotals,
    },
  });
});

async function refreshAdminDraftInvoiceTotal(invoiceId: string): Promise<void> {
  const jobs = await db.select({
    job: directInvoiceJobsTable,
    completionBreakdownJson: directAssignmentsTable.completionBreakdownJson,
  })
    .from(directInvoiceJobsTable)
    .leftJoin(directAssignmentsTable, eq(directInvoiceJobsTable.assignmentId, directAssignmentsTable.id))
    .where(eq(directInvoiceJobsTable.invoiceId, invoiceId));
  const assignmentIds = jobs.map(row => row.job.assignmentId);
  const receipts = assignmentIds.length > 0
    ? await db.select({
        assignmentId: directJobReceiptsTable.assignmentId,
        amountLocal: directJobReceiptsTable.amountLocal,
        supplier: directJobReceiptsTable.supplier,
        description: directJobReceiptsTable.description,
      })
      .from(directJobReceiptsTable)
      .where(inArray(directJobReceiptsTable.assignmentId, assignmentIds))
    : [];
  const receiptsByAssignment = new Map<string, typeof receipts>();
  for (const receipt of receipts) {
    const rows = receiptsByAssignment.get(receipt.assignmentId) ?? [];
    rows.push(receipt);
    receiptsByAssignment.set(receipt.assignmentId, rows);
  }
  const totals = sumDirectInvoiceFinancials(jobs.map(job => calculateDirectInvoiceJobFinancials({
    approvedAmount: job.job.approvedAmount,
    completionBreakdownJson: job.completionBreakdownJson,
    receipts: receiptsByAssignment.get(job.job.assignmentId),
  })));
  await db.update(directInvoicesTable)
    .set({ subtotal: totals.totalAmount, taxAmount: 0, totalAmount: totals.totalAmount })
    .where(and(eq(directInvoicesTable.id, invoiceId), eq(directInvoicesTable.status, "draft")));
}

// GET /api/admin/direct/assignments/:assignmentId/receipts
// Returns { receipts, locked } — locked indicates the job is past the editable stage.
router.get("/assignments/:assignmentId/receipts", async (req, res) => {
  const [assignment] = await db.select({ id: directAssignmentsTable.id, status: directAssignmentsTable.status })
    .from(directAssignmentsTable)
    .where(eq(directAssignmentsTable.id, req.params.assignmentId))
    .limit(1);
  if (!assignment) { res.status(404).json({ error: "Assignment not found" }); return; }
  const receipts = await db.select()
    .from(directJobReceiptsTable)
    .where(eq(directJobReceiptsTable.assignmentId, req.params.assignmentId))
    .orderBy(directJobReceiptsTable.createdAt);
  const locked = ADMIN_RECEIPT_LOCKED_STATUSES.includes(assignment.status);
  res.json({ receipts, locked });
});

// GET /api/admin/direct/receipts/:id/download-url
router.get("/receipts/:id/download-url", async (req, res) => {
  const [receipt] = await db.select()
    .from(directJobReceiptsTable)
    .where(eq(directJobReceiptsTable.id, req.params.id))
    .limit(1);
  if (!receipt) { res.status(404).json({ error: "Receipt not found" }); return; }
  try {
    const url = await adminObjectStorage.getSignedDownloadURL(receipt.storageKey, 600);
    res.json({ url });
  } catch {
    res.status(500).json({ error: "Failed to generate download URL" });
  }
});

// Helper: load job snapshot for an invoice (mirrors provider-side getInvoiceJobs)
async function getAdminInvoiceJobs(invoiceId: string) {
  return db.select({
    job: directInvoiceJobsTable,
    assignmentNumber: directAssignmentsTable.assignmentNumber,
    propertyName: directAssignmentsTable.propertyName,
    completionDate: directAssignmentsTable.completionDate,
    completionDescription: directAssignmentsTable.completionDescription,
    completionImagesJson: directAssignmentsTable.completionImagesJson,
    completionBreakdownJson: directAssignmentsTable.completionBreakdownJson,
    completionReceiptUrl: directAssignmentsTable.completionReceiptUrl,
    mediaJson: directAssignmentsTable.mediaJson,
    progressNotesJson: directAssignmentsTable.progressNotesJson,
    categoryName: sql<string | null>`coalesce(${directCategoriesTable.name}, ${serviceCategoriesTable.name})`,
  })
    .from(directInvoiceJobsTable)
    .leftJoin(directAssignmentsTable, eq(directInvoiceJobsTable.assignmentId, directAssignmentsTable.id))
    .leftJoin(directCategoriesTable, eq(directAssignmentsTable.directCategoryId, directCategoriesTable.id))
    .leftJoin(serviceCategoriesTable, eq(directAssignmentsTable.categoryId, serviceCategoriesTable.id))
    .where(eq(directInvoiceJobsTable.invoiceId, invoiceId))
    .orderBy(directInvoiceJobsTable.createdAt);
}

function parseFinalizationPdfStorageKeys(raw: string | null): string[] {
  try {
    const parsed = JSON.parse(raw ?? "[]");
    return Array.isArray(parsed)
      ? parsed.filter((value): value is string => typeof value === "string" && value.startsWith("/objects/"))
      : [];
  } catch {
    return [];
  }
}

async function deleteTrackedAdminFinalizationPdfs(
  invoiceId: string,
  rawKeys: string | null,
): Promise<void> {
  const keys = parseFinalizationPdfStorageKeys(rawKeys);
  await Promise.all(keys.map(async (key) => {
    try {
      const file = await adminObjectStorage.getObjectEntityFile(key);
      await file.delete();
    } catch (err) {
      logger.warn({ err, invoiceId, key }, "Could not clean up pending admin Direct invoice PDF");
    }
  }));
}

async function recoverStaleAdminInvoiceFinalization(
  invoice: typeof directInvoicesTable.$inferSelect,
): Promise<typeof directInvoicesTable.$inferSelect> {
  if (
    invoice.status !== "finalizing"
    // Provider-originated finalizations use the legacy lifecycle. They are not
    // owned by this admin worker and must never be recovered from this route.
    || !invoice.finalizationAttemptId
    || !isAdminInvoiceFinalizationStale(invoice.finalizationStartedAt)
  ) {
    return invoice;
  }

  const [recovered] = await db.update(directInvoicesTable)
    .set({
      status: "draft",
      finalizationError: "The previous finalization was interrupted before the PDFs were completed. You can retry safely.",
    })
    .where(and(
      eq(directInvoicesTable.id, invoice.id),
      eq(directInvoicesTable.status, "finalizing"),
      invoice.finalizationAttemptId
        ? eq(directInvoicesTable.finalizationAttemptId, invoice.finalizationAttemptId)
        : isNull(directInvoicesTable.finalizationAttemptId),
    ))
    .returning();

  if (recovered) {
    await deleteTrackedAdminFinalizationPdfs(invoice.id, recovered.finalizationPdfStorageKeysJson);
    const [cleared] = await db.update(directInvoicesTable)
      .set({
        finalizationAttemptId: null,
        finalizationPdfStorageKeysJson: null,
      })
      .where(and(
        eq(directInvoicesTable.id, invoice.id),
        eq(directInvoicesTable.status, "draft"),
        invoice.finalizationAttemptId
          ? eq(directInvoicesTable.finalizationAttemptId, invoice.finalizationAttemptId)
          : isNull(directInvoicesTable.finalizationAttemptId),
      ))
      .returning();
    logger.warn({ invoiceId: invoice.id }, "Recovered stale admin Direct invoice finalization");
    return cleared ?? recovered;
  }
  return invoice;
}

// GET /api/admin/direct/invoices/:id/pdf/invoice  — streams invoice PDF bytes
router.get("/invoices/:id/pdf/invoice", async (req, res) => {
  const [inv] = await db.select().from(directInvoicesTable)
    .where(eq(directInvoicesTable.id, req.params.id)).limit(1);
  if (!inv) { res.status(404).json({ error: "Invoice not found" }); return; }
  if (!inv.pdfStorageKey) { res.status(404).json({ error: "PDF not available" }); return; }
  try {
    const file = await adminObjectStorage.getObjectEntityFile(inv.pdfStorageKey);
    const [buffer] = await file.download();
    const invoiceNum = inv.invoiceNumber ?? req.params.id;
    const today = new Date().toISOString().slice(0, 10);
    const filename = `invoice-${invoiceNum}-${today}.pdf`;
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.send(buffer);
  } catch {
    res.status(500).json({ error: "Failed to download invoice PDF" });
  }
});

// GET /api/admin/direct/invoices/:id/pdf/proof  — streams proof-of-work PDF bytes
router.get("/invoices/:id/pdf/proof", async (req, res) => {
  const [inv] = await db.select().from(directInvoicesTable)
    .where(eq(directInvoicesTable.id, req.params.id)).limit(1);
  if (!inv) { res.status(404).json({ error: "Invoice not found" }); return; }
  if (!inv.proofOfWorkPdfStorageKey) { res.status(404).json({ error: "PDF not available" }); return; }
  try {
    const file = await adminObjectStorage.getObjectEntityFile(inv.proofOfWorkPdfStorageKey);
    const [buffer] = await file.download();
    const invoiceNum = inv.invoiceNumber ?? req.params.id;
    const today = new Date().toISOString().slice(0, 10);
    const filename = `proof-${invoiceNum}-${today}.pdf`;
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.send(buffer);
  } catch {
    res.status(500).json({ error: "Failed to download proof of work PDF" });
  }
});

// POST /api/admin/direct/invoices/:id/regenerate-pdf
// Rebuilds both the invoice PDF and proof-of-work PDF using the provider's current template.
// Allowed for: finalized, downloaded, provider_marked_sent, paid.
// Does NOT change amounts, line items, invoice number, or status.
// POST /api/admin/direct/invoices/:id/finalize  — finalize a draft invoice on behalf of the provider
router.post("/invoices/:id/finalize", async (req, res) => {
  let [inv] = await db.select().from(directInvoicesTable)
    .where(eq(directInvoicesTable.id, req.params.id)).limit(1);
  if (!inv) { res.status(404).json({ error: "Invoice not found" }); return; }
  inv = await recoverStaleAdminInvoiceFinalization(inv);
  if (inv.status === "finalizing") {
    res.status(202).json({ id: inv.id, status: inv.status, alreadyInProgress: true });
    return;
  }
  if (inv.status !== "draft") {
    res.status(400).json({ error: `Cannot finalize an invoice with status '${inv.status}'` });
    return;
  }

  const [template] = await db.select().from(providerInvoiceTemplatesTable)
    .where(eq(providerInvoiceTemplatesTable.providerId, inv.providerId)).limit(1);
  // Same requirements as the provider's own finalize: an invoice needs the provider's legal id and bank.
  if (!template || (!template.kvkNumber && !template.persoonsnummer)) {
    res.status(422).json({ error: "The provider's invoice details are incomplete: add a KVK number or Persoonsnummer before finalizing." });
    return;
  }
  if (!template.bankAccountNumber || !template.accountHolderName) {
    res.status(422).json({ error: "The provider's invoice details are missing bank account details." });
    return;
  }

  const [org] = await db.select().from(directClientOrganizationsTable)
    .where(eq(directClientOrganizationsTable.id, inv.clientOrgId)).limit(1);
  if (!org) { res.status(422).json({ error: "Client organization not found" }); return; }

  const [profile] = await db.select({
    displayName: providerProfilesTable.displayName,
    companyName: providerProfilesTable.companyName,
    legalFirstName: providerProfilesTable.legalFirstName,
    legalLastName: providerProfilesTable.legalLastName,
  }).from(providerProfilesTable).where(eq(providerProfilesTable.id, inv.providerId)).limit(1);

  const finalizationStartedAt = new Date();
  const finalizationAttemptId = generateId();
  const finalizationDeadline = finalizationStartedAt.getTime() + ADMIN_INVOICE_FINALIZATION_MAX_DURATION_MS;
  const remainingFinalizationTime = (operationName: string): number => {
    const remaining = finalizationDeadline - Date.now();
    if (remaining <= 0) throw new Error(`${operationName} timed out`);
    return remaining;
  };

  // ── Lock draft→finalizing and snapshot jobs ────────────────────────────────
  let jobSnapshot: Awaited<ReturnType<typeof getAdminInvoiceJobs>>;
  try {
    jobSnapshot = await db.transaction(async tx => {
      const [locked] = await tx.update(directInvoicesTable)
        .set({
          status: "finalizing",
          finalizationStartedAt,
          finalizationAttemptId,
          finalizationPdfStorageKeysJson: null,
          finalizationError: null,
        })
        .where(and(eq(directInvoicesTable.id, inv.id), eq(directInvoicesTable.status, "draft")))
        .returning({ id: directInvoicesTable.id });
      if (!locked) throw Object.assign(new Error("LOCK_FAILED"), { code: "LOCK_FAILED" });
      const snapshot = await getAdminInvoiceJobs(inv.id);
      const assignmentIds = snapshot.map(row => row.job.assignmentId).filter(Boolean) as string[];
      if (assignmentIds.length > 0) {
        await tx.select({ id: directJobReceiptsTable.id })
          .from(directJobReceiptsTable)
          .where(inArray(directJobReceiptsTable.assignmentId, assignmentIds))
          .for("update");
      }
      return snapshot;
    });
  } catch (err: any) {
    if (err?.code === "LOCK_FAILED") {
      res.status(409).json({ error: "Invoice is no longer in draft state. Refresh and try again." });
    } else {
      req.log.error({ err, invoiceId: inv.id }, "Admin Direct invoice finalization lock failed");
      res.status(500).json({ error: "Failed to begin finalization. Please try again." });
    }
    return;
  }

  if (jobSnapshot.length === 0) {
    await db.update(directInvoicesTable)
      .set({
        status: "draft",
        finalizationAttemptId: null,
        finalizationPdfStorageKeysJson: null,
      })
      .where(and(
        eq(directInvoicesTable.id, inv.id),
        eq(directInvoicesTable.status, "finalizing"),
        eq(directInvoicesTable.finalizationAttemptId, finalizationAttemptId),
      ))
      .catch(() => null);
    res.status(422).json({ error: "Invoice has no jobs" });
    return;
  }

  const finalizedAt = new Date();
  const invoiceDate = inv.invoiceDate ?? finalizedAt.toISOString().slice(0, 10);
  const prefix = template?.invoicePrefix ?? "INV";
  const eligibleIds = jobSnapshot.map(r => r.job.eligibleJobId);
  const assignmentIds = jobSnapshot.map(r => r.job.assignmentId);

  const failFinalization = async (message: string, err?: unknown): Promise<void> => {
    req.log.error({ err, invoiceId: inv.id }, "Admin Direct invoice finalization failed");
    const [failed] = await db.update(directInvoicesTable)
      .set({
        status: "draft",
        finalizationError: message,
      })
      .where(and(
        eq(directInvoicesTable.id, inv.id),
        eq(directInvoicesTable.status, "finalizing"),
        eq(directInvoicesTable.finalizationAttemptId, finalizationAttemptId),
      ))
      .returning()
      .catch((updateError) => {
        logger.error({ err: updateError, invoiceId: inv.id }, "Could not record failed admin Direct invoice finalization");
        return [];
      });
    if (!failed) return;

    await deleteTrackedAdminFinalizationPdfs(inv.id, failed.finalizationPdfStorageKeysJson);
    await db.update(directInvoicesTable)
      .set({
        finalizationAttemptId: null,
        finalizationPdfStorageKeysJson: null,
      })
      .where(and(
        eq(directInvoicesTable.id, inv.id),
        eq(directInvoicesTable.status, "draft"),
        eq(directInvoicesTable.finalizationAttemptId, finalizationAttemptId),
      ));
  };

  // PDF generation and private object-storage operations can be slow. Return
  // after the invoice is safely locked; the detail page polls this persisted
  // state until finalization succeeds or becomes retryable.
  res.status(202).json({
    id: inv.id,
    status: "finalizing",
    finalizationStartedAt: finalizationStartedAt.toISOString(),
  });

  // ── Allocate invoice number ────────────────────────────────────────────────
  let invoiceNumber: string;
  try {
    // The provider's own counter (shared with the provider's finalize), so numbers never collide.
    invoiceNumber = await db.transaction(tx => allocateDirectInvoiceNumber(tx, inv.providerId, prefix));
  } catch (err) {
    await failFinalization("Could not allocate an invoice number. Please retry.", err);
    return;
  }

  // ── Generate PDFs ──────────────────────────────────────────────────────────
  const kvkDisplay = template?.kvkNumber
    ? `KVK: ${template.kvkNumber}`
    : template?.persoonsnummer
      ? `Persoonsnummer: ${template.persoonsnummer}`
      : undefined;
  let adminFinalizeTotalAmount = 0;
  let invoicePdfBuffer: Buffer | null = null;
  let proofPdfBuffer: Buffer | null = null;

  try {
  // Batch-fetch receipts for all jobs so their amounts appear in the materials column
  // and the invoice total. Receipts are stored in directJobReceiptsTable and were
  // previously shown only as proof attachments, not included in financial totals.
  const adminFinalizeAssignmentIds = jobSnapshot.map(r => r.job.assignmentId).filter(Boolean) as string[];
  const adminFinalizeReceiptRows = adminFinalizeAssignmentIds.length > 0
    ? await db.select({ assignmentId: directJobReceiptsTable.assignmentId, amountLocal: directJobReceiptsTable.amountLocal, supplier: directJobReceiptsTable.supplier, description: directJobReceiptsTable.description })
        .from(directJobReceiptsTable)
        .where(inArray(directJobReceiptsTable.assignmentId, adminFinalizeAssignmentIds))
    : [];
  const adminFinalizeReceiptsByAssignment = new Map<string, Array<{ label: string; amount: number }>>();
  for (const row of adminFinalizeReceiptRows) {
    if (row.assignmentId) {
      const existing = adminFinalizeReceiptsByAssignment.get(row.assignmentId) ?? [];
      const label = row.supplier?.trim() || row.description?.trim() || "Receipt";
      existing.push({ label, amount: row.amountLocal ?? 0 });
      adminFinalizeReceiptsByAssignment.set(row.assignmentId, existing);
    }
  }

  const adminFinalizeInvoiceProofToken = await adminEnsureInvoiceProofToken(inv.id);
  const adminFinalizeInvoiceProofPageUrl = adminFinalizeInvoiceProofToken
    ? `${process.env.PUBLIC_APP_URL ?? "https://hasiaruba.com"}/proof/invoice/${adminFinalizeInvoiceProofToken}`
    : undefined;
   const adminFinalizeLineItems = await Promise.all(jobSnapshot.map(async r => {
     const financials = calculateDirectInvoiceJobFinancials({
       approvedAmount: r.job.approvedAmount,
       completionBreakdownJson: r.completionBreakdownJson,
       receipts: adminFinalizeReceiptsByAssignment.get(r.job.assignmentId ?? ""),
     });
    const proofToken = await adminEnsureProofToken(r.job.assignmentId);
     const allMaterials = [...financials.breakdownMaterials, ...financials.receiptItems];
    return {
      assignmentNumber: r.assignmentNumber ?? "",
      propertyName: r.propertyName ?? "",
      serviceDate: r.completionDate ?? invoiceDate,
      serviceCategory: r.categoryName ?? undefined,
      description: r.completionDescription ?? "",
      proofPageUrl: getActiveProofPageUrl(
        process.env.PUBLIC_APP_URL ?? "https://hasiaruba.com",
        "assignment",
        proofToken,
      ),
       labourAmount: financials.labourAmount,
       materialsAmount: financials.materialsAmount,
       amount: financials.totalAmount,
      materials: allMaterials.length > 0 ? allMaterials : undefined,
    };
  }));
  const adminFinalizeLabourSubtotal = adminFinalizeLineItems.reduce((s, l) => s + l.labourAmount, 0);
  const adminFinalizeMaterialsSubtotal = adminFinalizeLineItems.reduce((s, l) => s + l.materialsAmount, 0);
   adminFinalizeTotalAmount = adminFinalizeLabourSubtotal + adminFinalizeMaterialsSubtotal;

    async function adminFinalizePrepareImage(
      rawPath: string,
      operationName: string,
      flatten = false,
    ): Promise<Buffer> {
      const downloadTimeoutMs = Math.min(
        REGENERATION_MEDIA_TIMEOUT_MS,
        remainingFinalizationTime(`${operationName} download`),
      );
      const normalizedPath = adminObjectStorage.normalizeObjectEntityPath(rawPath);
      if (!normalizedPath.startsWith("/objects/")) throw new Error("Image is not stored in private object storage");
      const file = await adminObjectStorage.getObjectEntityFile(normalizedPath, false);
      const downloaded = await adminObjectStorage.downloadFileToBuffer(file, {
        maxBytes: REGENERATION_SOURCE_IMAGE_MAX_BYTES,
        timeoutMs: downloadTimeoutMs,
      });
      const image = sharp(downloaded, { limitInputPixels: REGENERATION_IMAGE_MAX_PIXELS })
        .rotate()
        .resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true });
      if (flatten) image.flatten({ background: { r: 255, g: 255, b: 255 } });
      return withRegenerationTimeout(
        image.jpeg({ quality: flatten ? 80 : 75, progressive: true }).toBuffer(),
        Math.min(
          REGENERATION_MEDIA_TIMEOUT_MS,
          remainingFinalizationTime(`${operationName} processing`),
        ),
        `${operationName} processing`,
        () => image.destroy(),
      );
    }

    async function adminFinalizeFetchPhotos(urls: string[], max = 6): Promise<{ buffer: Buffer; mimeType: string }[]> {
      const out: { buffer: Buffer; mimeType: string }[] = [];
      for (const u of urls.slice(0, max)) {
        const norm = adminObjectStorage.normalizeObjectEntityPath(u);
        if (!norm.startsWith("/objects/")) continue;
        try {
          out.push({ buffer: await adminFinalizePrepareImage(norm, "Proof photo"), mimeType: "image/jpeg" });
        } catch { /* skip */ }
      }
      return out;
    }
    function adminFinalizeExtractUrls(json: string | null | undefined): string[] {
      const parsed: unknown[] = (() => { try { return JSON.parse(json ?? "[]"); } catch { return []; } })();
      return parsed.flatMap((e): string[] => typeof e === "string" ? [e] : (e && typeof (e as Record<string, unknown>).url === "string" ? [(e as Record<string, unknown>).url as string] : []));
    }

    const proofJobs = await mapWithRegenerationConcurrency(jobSnapshot, 1, async r => {
      remainingFinalizationTime("Proof media preparation");
      const breakdownRaw = calculateDirectInvoiceJobFinancials({
        approvedAmount: r.job.approvedAmount,
        completionBreakdownJson: r.completionBreakdownJson,
      }).breakdownMaterials;
      const beforeUrls = adminFinalizeExtractUrls(r.mediaJson).filter(u => !u.includes("document"));
      const progressNotes: Array<{ imagesJson?: Array<{ url: string; mediaType?: string } | string> }> = (() => { try { return JSON.parse(r.progressNotesJson ?? "[]"); } catch { return []; } })();
      const progressUrls = progressNotes.flatMap(n => (n.imagesJson ?? []).flatMap(e => typeof e === "string" ? [e] : e.mediaType === "video" ? [] : [e.url]));
      const completionRaw: unknown[] = (() => { try { return JSON.parse(r.completionImagesJson ?? "[]"); } catch { return []; } })();
      const completionUrls = completionRaw.flatMap((e): string[] => {
        if (typeof e === "string") return [e];
        if (e && typeof (e as Record<string, unknown>).url === "string" && (e as Record<string, unknown>).mediaType !== "video") return [(e as Record<string, unknown>).url as string];
        return [];
      });

      const beforePhotoBuffers = await adminFinalizeFetchPhotos(beforeUrls, 3);
      const progressPhotoBuffers = await adminFinalizeFetchPhotos(progressUrls, 3);
      const completionPhotoBuffers = await adminFinalizeFetchPhotos(completionUrls, 3);

      let receiptPhotoBuffer: { buffer: Buffer; mimeType: string } | undefined;
      if (r.completionReceiptUrl) {
        const norm = adminObjectStorage.normalizeObjectEntityPath(r.completionReceiptUrl);
        if (norm.startsWith("/objects/")) {
          try {
            receiptPhotoBuffer = { buffer: await adminFinalizePrepareImage(norm, "Completion receipt"), mimeType: "image/jpeg" };
          } catch { /* skip */ }
        }
      }

      const dbReceipts = await db.select().from(directJobReceiptsTable)
        .where(eq(directJobReceiptsTable.assignmentId, r.job.assignmentId))
        .orderBy(directJobReceiptsTable.createdAt);
      const jobReceiptBuffers: { buffer: Buffer; mimeType: string; filename: string }[] = [];
      for (const receipt of dbReceipts.slice(0, 3)) {
        if (receipt.mimeType.startsWith("image/")) {
          const norm = adminObjectStorage.normalizeObjectEntityPath(receipt.storageKey);
          if (norm.startsWith("/objects/")) {
            try {
              jobReceiptBuffers.push({ buffer: await adminFinalizePrepareImage(norm, "Material receipt"), mimeType: "image/jpeg", filename: receipt.supplier ? `${receipt.supplier} receipt` : `Receipt ${jobReceiptBuffers.length + 1}` });
            } catch { /* skip */ }
          }
        } else {
          jobReceiptBuffers.push({ buffer: Buffer.alloc(0), mimeType: "application/pdf", filename: receipt.supplier ? `${receipt.supplier} (PDF)` : `Receipt ${jobReceiptBuffers.length + 1} (PDF)` });
        }
      }

       const videoCount = adminCountVideosInJson(r.completionImagesJson);
       const tok = await adminEnsureProofToken(r.job.assignmentId);
       const proofPageUrl = `${process.env.PUBLIC_APP_URL ?? "https://hasiaruba.com"}/proof/${tok}`;

      return {
        assignmentNumber: r.assignmentNumber ?? "",
        propertyName: r.propertyName ?? "",
        serviceDate: r.completionDate ?? invoiceDate,
        serviceCategory: r.categoryName ?? undefined,
        description: r.completionDescription ?? "",
        breakdownItems: breakdownRaw,
        beforePhotoBuffers,
        progressPhotoBuffers,
        completionPhotoBuffers,
        receiptPhotoBuffer,
        jobReceiptBuffers: jobReceiptBuffers.length > 0 ? jobReceiptBuffers : undefined,
        videoCount: videoCount > 0 ? videoCount : undefined,
        proofPageUrl,
      };
    });

    let logoBuffer: Buffer | undefined;
    const rawLogoUrl = (template as unknown as { logoUrl?: string | null })?.logoUrl;
    if (rawLogoUrl) {
      try {
        logoBuffer = await adminFinalizePrepareImage(rawLogoUrl, "Invoice logo", true);
      } catch { /* non-fatal */ }
    }

    const companyName = profile?.companyName || profile?.displayName || "Provider";
    const legalName = profile?.legalFirstName ? [profile.legalFirstName, profile.legalLastName].filter(Boolean).join(" ") : undefined;
    const proofJobsWithProvider = proofJobs.map(pj => ({ ...pj, providerCompanyName: companyName, providerLegalName: legalName }));

    proofPdfBuffer = await withRegenerationTimeout(generateWorkReportPdf({
      invoiceType: inv.invoiceType,
      providerCompanyName: companyName,
      providerLegalName: legalName,
      clientOrgName: org.name,
      invoiceNumber,
      invoiceDate,
      currency: inv.currency,
      jobs: proofJobsWithProvider,
    }), remainingFinalizationTime("Proof PDF generation"), "Proof PDF generation");
    invoicePdfBuffer = await withRegenerationTimeout(generateInvoicePdf({
        invoiceType: inv.invoiceType,
        companyName,
        contactPerson: legalName,
        kvkOrPersoonsnummer: kvkDisplay,
        businessAddress: template?.businessAddress ?? undefined,
        invoiceEmail: template?.invoiceEmail ?? undefined,
        invoicePhone: template?.invoicePhone ?? undefined,
        accountHolderName: template?.accountHolderName ?? undefined,
        bankName: template?.bankName ?? undefined,
        bankAccountNumber: template?.bankAccountNumber ?? undefined,
        paymentInstructions: template?.paymentInstructions ?? undefined,
        invoiceNotes: template?.invoiceNotes ?? undefined,
        invoiceColor: (template as unknown as { invoiceColor?: string })?.invoiceColor ?? "#1a56db",
        logoBuffer,
        invoiceNumber,
        invoiceDate,
        billingPeriod: inv.billingPeriod ?? undefined,
        currency: inv.currency,
        language: inv.language,
        clientOrgName: org.name,
        clientOrgAddress: org.billingAddress ?? undefined,
        clientFinanceEmail: org.financeEmail,
        lineItems: adminFinalizeLineItems,
         invoiceProofPageUrl: adminFinalizeInvoiceProofPageUrl,
        labourSubtotal: adminFinalizeLabourSubtotal,
        materialsSubtotal: adminFinalizeMaterialsSubtotal,
        subtotal: adminFinalizeTotalAmount,
        taxAmount: 0,
        taxDescription: undefined,
        totalAmount: adminFinalizeTotalAmount,
      }), remainingFinalizationTime("Invoice PDF generation"), "Invoice PDF generation");
  } catch (err) {
    await failFinalization("Could not generate the invoice PDFs. Please retry.", err);
    return;
  }

  // ── Upload PDFs ────────────────────────────────────────────────────────────
  if (!invoicePdfBuffer || !proofPdfBuffer) {
    await failFinalization("Invoice PDF generation did not complete. Please retry.");
    return;
  }
  let invoicePdfKey: string;
  let proofPdfKey: string;
  const uploadedPdfKeys: string[] = [];
  const trackUploadedPdf = async (key: string): Promise<void> => {
    uploadedPdfKeys.push(key);
    const [tracked] = await db.update(directInvoicesTable)
      .set({ finalizationPdfStorageKeysJson: JSON.stringify(uploadedPdfKeys) })
      .where(and(
        eq(directInvoicesTable.id, inv.id),
        eq(directInvoicesTable.status, "finalizing"),
        eq(directInvoicesTable.finalizationAttemptId, finalizationAttemptId),
      ))
      .returning({ id: directInvoicesTable.id });
    if (!tracked) {
      await deleteTrackedAdminFinalizationPdfs(inv.id, JSON.stringify([key]));
      throw Object.assign(new Error("LOCK_LOST"), { code: "LOCK_LOST" });
    }
  };
  try {
    const uuid1 = generateId();
    const uuid2 = generateId();
    invoicePdfKey = await adminObjectStorage.saveBufferAsPrivateObject(
      invoicePdfBuffer,
      `direct-invoices/${inv.id}/${uuid1}-invoice.pdf`,
      "application/pdf",
      Math.min(REGENERATION_UPLOAD_TIMEOUT_MS, remainingFinalizationTime("Invoice PDF upload")),
    );
    await trackUploadedPdf(invoicePdfKey);
    proofPdfKey = await adminObjectStorage.saveBufferAsPrivateObject(
      proofPdfBuffer,
      `direct-invoices/${inv.id}/${uuid2}-proof.pdf`,
      "application/pdf",
      Math.min(REGENERATION_UPLOAD_TIMEOUT_MS, remainingFinalizationTime("Proof PDF upload")),
    );
    await trackUploadedPdf(proofPdfKey);
  } catch (err) {
    await failFinalization("Could not store the invoice PDFs. Please retry.", err);
    return;
  }

  // ── Commit: stamp eligible jobs, mark assignments invoiced, finalize record ─
  let finalized: typeof directInvoicesTable.$inferSelect;
  try {
    finalized = await db.transaction(async tx => {
      if (eligibleIds.length > 0) {
        await tx.execute(
          sql`SELECT id FROM direct_eligible_jobs WHERE id = ANY(ARRAY[${sql.raw(eligibleIds.map(id => `'${id.replace(/'/g, "''")}'`).join(","))}]::text[]) FOR UPDATE NOWAIT`
        );
      }
      // Reject only if a job is currently locked in a DIFFERENT open (unpaid) invoice.
      // invoiced_at IS NOT NULL is not the right guard — it blocks jobs from cancelled invoices.
      // Paid invoices do not block re-finalization of the same jobs in a new draft.
       const OPEN_INVOICE_STATUSES_ADMIN_FINALIZE = [...DIRECT_INVOICE_OPEN_STATUSES];
      const alreadyInvoiced = await tx
        .select({ ejId: directInvoiceJobsTable.eligibleJobId })
        .from(directInvoiceJobsTable)
        .innerJoin(directInvoicesTable, eq(directInvoiceJobsTable.invoiceId, directInvoicesTable.id))
        .where(and(
          inArray(directInvoiceJobsTable.eligibleJobId, eligibleIds),
          ne(directInvoicesTable.id, inv.id),
          inArray(directInvoicesTable.status, OPEN_INVOICE_STATUSES_ADMIN_FINALIZE),
        ));
      if (alreadyInvoiced.length > 0) throw Object.assign(new Error("ALREADY_INVOICED"), { code: "ALREADY_INVOICED" });
       const terminalHistory = await tx
         .select({ ejId: directInvoiceJobsTable.eligibleJobId })
         .from(directInvoiceJobsTable)
         .innerJoin(directInvoicesTable, eq(directInvoiceJobsTable.invoiceId, directInvoicesTable.id))
         .where(and(
           inArray(directInvoiceJobsTable.eligibleJobId, eligibleIds),
           ne(directInvoicesTable.id, inv.id),
           inArray(directInvoicesTable.status, [...DIRECT_INVOICE_TERMINAL_STATUSES]),
         ));
       if (terminalHistory.length > 0) throw Object.assign(new Error("PAID_HISTORY"), { code: "PAID_HISTORY" });
       const terminalLegacyHistory = await tx
         .select({ ejId: directEligibleJobsTable.id })
         .from(directEligibleJobsTable)
         .innerJoin(directInvoicesTable, eq(directEligibleJobsTable.invoiceId, directInvoicesTable.id))
         .where(and(
           inArray(directEligibleJobsTable.id, eligibleIds),
           ne(directInvoicesTable.id, inv.id),
           inArray(directInvoicesTable.status, [...DIRECT_INVOICE_TERMINAL_STATUSES]),
         ));
       if (terminalLegacyHistory.length > 0) throw Object.assign(new Error("PAID_HISTORY"), { code: "PAID_HISTORY" });

      await tx.update(directEligibleJobsTable)
        .set({ invoicedAt: finalizedAt, invoiceId: inv.id })
        .where(inArray(directEligibleJobsTable.id, eligibleIds));

      await tx.update(directAssignmentsTable)
        .set({ status: "invoiced" })
        .where(inArray(directAssignmentsTable.id, assignmentIds));

      if (assignmentIds.length > 0) {
        await tx.update(directJobReceiptsTable)
          .set({ invoiceId: inv.id })
          .where(inArray(directJobReceiptsTable.assignmentId, assignmentIds));
      }

      const snapshotCompanyName = profile?.companyName || profile?.displayName || null;
      const [result] = await tx.update(directInvoicesTable).set({
        invoiceNumber,
        invoiceDate,
        status: "finalized",
        finalizationError: null,
        finalizationAttemptId: null,
        finalizationPdfStorageKeysJson: null,
        finalizedAt,
        pdfStorageKey: invoicePdfKey,
        proofOfWorkPdfStorageKey: proofPdfKey,
        snapshotCompanyName,
        snapshotLegalFirstName: profile?.legalFirstName || null,
        snapshotLegalLastName: profile?.legalLastName || null,
        snapshotInvoiceDetailsJson: issuedDetailsSnapshot(template as unknown as Record<string, unknown>),
        taxAmount: 0,
        subtotal: adminFinalizeTotalAmount,
        totalAmount: adminFinalizeTotalAmount,
      }).where(and(
        eq(directInvoicesTable.id, inv.id),
        eq(directInvoicesTable.status, "finalizing"),
        eq(directInvoicesTable.finalizationAttemptId, finalizationAttemptId),
      )).returning();

      if (!result) throw Object.assign(new Error("LOCK_LOST"), { code: "LOCK_LOST" });
      return result;
    });
  } catch (err: any) {
    const message = err?.code === "ALREADY_INVOICED"
      ? "One or more jobs were invoiced elsewhere before this invoice could be finalized. Refresh and review the invoice."
      : err?.code === "PAID_HISTORY"
        ? "One or more jobs are already part of paid or corrected invoice history. Refresh and review the invoice."
        : err?.code === "LOCK_LOST"
          ? "The finalization state changed unexpectedly. Please retry."
          : "Could not finalize the invoice. Please retry.";
    await failFinalization(message, err);
    return;
  }

  try {
    await logAudit({ actor: actorEmail(req), actorRole: "admin", action: "finalize_direct_invoice", entityType: "direct_invoice", entityId: inv.id, description: `Admin finalized invoice ${invoiceNumber} for provider ${inv.providerId}` });
  } catch (err) {
    // The invoice and PDFs are already committed. Audit availability must not turn
    // a successful finalization into a failed browser response.
    logger.error({ err, invoiceId: inv.id }, "Admin direct invoice finalized but audit logging failed");
  }
  req.log.info({
    invoiceId: finalized.id,
    invoiceNumber: finalized.invoiceNumber,
  }, "Admin Direct invoice finalization completed");
});

router.post("/invoices/:id/regenerate-pdf", async (req, res) => {
  const [inv] = await db.select().from(directInvoicesTable)
    .where(eq(directInvoicesTable.id, req.params.id)).limit(1);
  if (!inv) { res.status(404).json({ error: "Invoice not found" }); return; }

  if (!startInvoiceRegeneration(inv.id)) {
    res.status(409).json({ error: "PDF regeneration is already in progress for this invoice. Please wait for it to finish." });
    return;
  }
  const regenerationStartedAt = Date.now();
  const releaseRegeneration = () => finishInvoiceRegeneration(inv.id);
  res.once("finish", () => {
    logger.info({
      invoiceId: inv.id,
      statusCode: res.statusCode,
      durationMs: Date.now() - regenerationStartedAt,
    }, "Admin Direct invoice PDF regeneration finished");
  });
  logger.info({ invoiceId: inv.id }, "Admin Direct invoice PDF regeneration started");

  try {
  if (!ADMIN_DIRECT_INVOICE_REGEN_STATUSES.includes(inv.status as typeof ADMIN_DIRECT_INVOICE_REGEN_STATUSES[number])) {
    res.status(400).json({ error: `Cannot regenerate PDF for an invoice with status '${inv.status}'` });
    return;
  }

  // Issued invoices print the details saved when they were issued; older ones use the current template.
  const [currentTemplate] = await db.select().from(providerInvoiceTemplatesTable)
    .where(eq(providerInvoiceTemplatesTable.providerId, inv.providerId)).limit(1);
  const template = templateForIssuedInvoice(inv.snapshotInvoiceDetailsJson, currentTemplate);
  if (!template || (!template.kvkNumber && !template.persoonsnummer)) {
    res.status(422).json({ error: "Invoice template is incomplete — provider must add KVK number or Persoonsnummer before regenerating." });
    return;
  }
  if (!template.bankAccountNumber || !template.accountHolderName) {
    res.status(422).json({ error: "Invoice template is missing bank account details." });
    return;
  }

  const [org] = await db.select().from(directClientOrganizationsTable)
    .where(eq(directClientOrganizationsTable.id, inv.clientOrgId)).limit(1);
  if (!org) { res.status(422).json({ error: "Client organization not found" }); return; }

  const [profile] = await db.select({
    displayName: providerProfilesTable.displayName,
    companyName: providerProfilesTable.companyName,
    legalFirstName: providerProfilesTable.legalFirstName,
    legalLastName: providerProfilesTable.legalLastName,
  }).from(providerProfilesTable).where(eq(providerProfilesTable.id, inv.providerId)).limit(1);

  const jobSnapshot = await getAdminInvoiceJobs(inv.id);
  if (jobSnapshot.length === 0) {
    res.status(422).json({ error: "Invoice has no jobs" });
    return;
  }

  const invoiceNumber = inv.invoiceNumber ?? "";
  const invoiceDate = inv.invoiceDate ?? new Date().toISOString().slice(0, 10);
  const storedFinancials = getStoredInvoiceFinancials(inv);

  const kvkDisplay = template.kvkNumber
    ? `KVK: ${template.kvkNumber}`
    : template.persoonsnummer
      ? `Persoonsnummer: ${template.persoonsnummer}`
      : undefined;

  // Build line items — batch-fetch receipts so their amounts are included in totals
  const regenAssignmentIds = jobSnapshot.map(r => r.job.assignmentId).filter(Boolean) as string[];
  const regenReceiptRows = regenAssignmentIds.length > 0
    ? await db.select({ assignmentId: directJobReceiptsTable.assignmentId, amountLocal: directJobReceiptsTable.amountLocal, supplier: directJobReceiptsTable.supplier, description: directJobReceiptsTable.description })
        .from(directJobReceiptsTable)
        .where(inArray(directJobReceiptsTable.assignmentId, regenAssignmentIds))
    : [];
  const regenReceiptsByAssignment = new Map<string, Array<{ label: string; amount: number }>>();
  for (const row of regenReceiptRows) {
    if (row.assignmentId) {
      const existing = regenReceiptsByAssignment.get(row.assignmentId) ?? [];
      const label = row.supplier?.trim() || row.description?.trim() || "Receipt";
      existing.push({ label, amount: row.amountLocal ?? 0 });
      regenReceiptsByAssignment.set(row.assignmentId, existing);
    }
  }

  const lineItems = await Promise.all(jobSnapshot.map(async r => {
    const financials = calculateDirectInvoiceJobFinancials({
      approvedAmount: r.job.approvedAmount,
      completionBreakdownJson: r.completionBreakdownJson,
      receipts: regenReceiptsByAssignment.get(r.job.assignmentId ?? ""),
    });
    const proofToken = await adminGetActiveProofToken(r.job.assignmentId);
    const allMaterials = [...financials.breakdownMaterials, ...financials.receiptItems];
    return {
      assignmentNumber: r.assignmentNumber ?? "",
      propertyName: r.propertyName ?? "",
      serviceDate: r.completionDate ?? invoiceDate,
      serviceCategory: r.categoryName ?? undefined,
      description: r.completionDescription ?? "",
      proofPageUrl: getActiveProofPageUrl(
        process.env.PUBLIC_APP_URL ?? "https://hasiaruba.com",
        "assignment",
        proofToken,
      ),
      labourAmount: financials.labourAmount,
      materialsAmount: financials.materialsAmount,
      amount: financials.totalAmount,
      materials: allMaterials.length > 0 ? allMaterials : undefined,
    };
  }));
  const adminRegenInvoiceProofToken = await adminGetActiveInvoiceProofToken(inv.id);
  const adminRegenInvoiceProofPageUrl = getActiveProofPageUrl(
    process.env.PUBLIC_APP_URL ?? "https://hasiaruba.com",
    "invoice",
    adminRegenInvoiceProofToken,
  );
  const regenLabourSubtotal = lineItems.reduce((s, l) => s + l.labourAmount, 0);
  const regenMaterialsSubtotal = lineItems.reduce((s, l) => s + l.materialsAmount, 0);

  // Generate PDFs
  let invoicePdfBuffer: Buffer;
  let proofPdfBuffer: Buffer;
  try {
    async function adminRegenPrepareImage(
      rawPath: string,
      operationName: string,
      flatten = false,
    ): Promise<Buffer> {
      const normalizedPath = adminObjectStorage.normalizeObjectEntityPath(rawPath);
      if (!normalizedPath.startsWith("/objects/")) throw new Error("Image is not stored in private object storage");
      const file = await adminObjectStorage.getObjectEntityFile(normalizedPath, false);
      const downloaded = await adminObjectStorage.downloadFileToBuffer(file, {
        maxBytes: REGENERATION_SOURCE_IMAGE_MAX_BYTES,
        timeoutMs: REGENERATION_MEDIA_TIMEOUT_MS,
      });
      const image = sharp(downloaded, { limitInputPixels: REGENERATION_IMAGE_MAX_PIXELS })
        .rotate()
        .resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true });
      if (flatten) image.flatten({ background: { r: 255, g: 255, b: 255 } });
      return withRegenerationTimeout(
        image.jpeg({ quality: flatten ? 80 : 75, progressive: true }).toBuffer(),
        REGENERATION_MEDIA_TIMEOUT_MS,
        `${operationName} processing`,
        () => image.destroy(),
      );
    }

    async function adminRegenFetchPhotoBuffers(urls: string[], maxPhotos = 6): Promise<{ buffer: Buffer; mimeType: string }[]> {
      const buffers: { buffer: Buffer; mimeType: string }[] = [];
      for (const rawUrl of urls.slice(0, maxPhotos)) {
        const normalizedUrl = adminObjectStorage.normalizeObjectEntityPath(rawUrl);
        if (!normalizedUrl.startsWith("/objects/")) continue;
        try {
          const jpegBuffer = await adminRegenPrepareImage(normalizedUrl, "Proof photo");
          buffers.push({ buffer: jpegBuffer, mimeType: "image/jpeg" });
        } catch { /* skip */ }
      }
      return buffers;
    }
    function adminRegenExtractUrls(jsonStr: string | null | undefined): string[] {
      const parsed: unknown[] = (() => { try { return JSON.parse(jsonStr ?? "[]"); } catch { return []; } })();
      return parsed.flatMap(entry => {
        if (typeof entry === "string") return [entry];
        if (entry && typeof (entry as Record<string, unknown>).url === "string")
          return [(entry as Record<string, unknown>).url as string];
        return [];
      });
    }

    const proofJobs = await mapWithRegenerationConcurrency(jobSnapshot, 1, async r => {
      const breakdownRaw = calculateDirectInvoiceJobFinancials({
        approvedAmount: r.job.approvedAmount,
        completionBreakdownJson: r.completionBreakdownJson,
      }).breakdownMaterials;
      const beforeUrls = adminRegenExtractUrls(r.mediaJson).filter(u => !u.includes("document"));
      const progressNotesRegen: Array<{ imagesJson?: Array<{ url: string; mediaType?: string } | string> }> = (() => {
        try { return JSON.parse(r.progressNotesJson ?? "[]"); } catch { return []; }
      })();
      const progressUrls: string[] = progressNotesRegen.flatMap(n => (n.imagesJson ?? []).flatMap(entry => {
        if (typeof entry === "string") return [entry];
        if (entry.mediaType === "video") return [];
        return [entry.url];
      }));
      const completionRawRegen: unknown[] = (() => { try { return JSON.parse(r.completionImagesJson ?? "[]"); } catch { return []; } })();
      const completionUrls: string[] = completionRawRegen.flatMap(entry => {
        if (typeof entry === "string") return [entry];
        if (entry && typeof (entry as Record<string, unknown>).url === "string") {
          const e = entry as Record<string, unknown>;
          if (e.mediaType === "video") return [];
          return [e.url as string];
        }
        return [];
      });

      const beforePhotoBuffers = await adminRegenFetchPhotoBuffers(beforeUrls, 3);
      const progressPhotoBuffers = await adminRegenFetchPhotoBuffers(progressUrls, 3);
      const completionPhotoBuffers = await adminRegenFetchPhotoBuffers(completionUrls, 3);

      let receiptPhotoBuffer: { buffer: Buffer; mimeType: string } | undefined;
      const receiptUrl = r.completionReceiptUrl;
      if (receiptUrl) {
        const normalizedReceiptUrl = adminObjectStorage.normalizeObjectEntityPath(receiptUrl);
        if (normalizedReceiptUrl.startsWith("/objects/")) {
          try {
            receiptPhotoBuffer = {
              buffer: await adminRegenPrepareImage(normalizedReceiptUrl, "Completion receipt"),
              mimeType: "image/jpeg",
            };
          } catch { /* skip */ }
        }
      }

      const dbReceipts = await db.select()
        .from(directJobReceiptsTable)
        .where(eq(directJobReceiptsTable.assignmentId, r.job.assignmentId))
        .orderBy(directJobReceiptsTable.createdAt);

      const jobReceiptBuffers: { buffer: Buffer; mimeType: string; filename: string }[] = [];
      for (const receipt of dbReceipts.slice(0, 3)) {
        if (receipt.mimeType.startsWith("image/")) {
          const norm = adminObjectStorage.normalizeObjectEntityPath(receipt.storageKey);
          if (norm.startsWith("/objects/")) {
            try {
              const jpegBuffer = await adminRegenPrepareImage(norm, "Material receipt");
              jobReceiptBuffers.push({ buffer: jpegBuffer, mimeType: "image/jpeg", filename: receipt.supplier ? `${receipt.supplier} receipt` : `Receipt ${jobReceiptBuffers.length + 1}` });
            } catch { /* skip */ }
          }
        } else {
          const fname = receipt.supplier ? `${receipt.supplier} (PDF)` : `Receipt ${jobReceiptBuffers.length + 1} (PDF)`;
          jobReceiptBuffers.push({ buffer: Buffer.alloc(0), mimeType: "application/pdf", filename: fname });
        }
      }

      const adminRegenVideoCount = adminCountVideosInJson(r.completionImagesJson);
      const adminRegenToken = await adminGetActiveProofToken(r.job.assignmentId);
      const adminRegenProofPageUrl = getActiveProofPageUrl(
        process.env.PUBLIC_APP_URL ?? "https://hasiaruba.com",
        "assignment",
        adminRegenToken,
      );

      return {
        assignmentNumber: r.assignmentNumber ?? "",
        propertyName: r.propertyName ?? "",
        serviceDate: r.completionDate ?? invoiceDate,
        serviceCategory: r.categoryName ?? undefined,
        description: r.completionDescription ?? "",
        breakdownItems: breakdownRaw,
        beforePhotoBuffers,
        progressPhotoBuffers,
        completionPhotoBuffers,
        receiptPhotoBuffer,
        jobReceiptBuffers: jobReceiptBuffers.length > 0 ? jobReceiptBuffers : undefined,
        videoCount: adminRegenVideoCount > 0 ? adminRegenVideoCount : undefined,
        proofPageUrl: adminRegenProofPageUrl,
      };
    });

    let logoBuffer: Buffer | undefined;
    const rawLogoUrl = (template as unknown as { logoUrl?: string | null }).logoUrl;
    if (rawLogoUrl) {
      try {
        logoBuffer = await adminRegenPrepareImage(rawLogoUrl, "Invoice logo", true);
      } catch { /* non-fatal */ }
    }

    const regenCompanyName = inv.snapshotCompanyName || profile?.companyName || profile?.displayName || "Provider";
    const regenLegalFirst = inv.snapshotLegalFirstName || profile?.legalFirstName || "";
    const regenLegalLast = inv.snapshotLegalLastName || profile?.legalLastName || "";
    const regenContactPerson = regenLegalFirst
      ? [regenLegalFirst, regenLegalLast].filter(Boolean).join(" ")
      : undefined;

    const proofJobsWithProvider = proofJobs.map(pj => ({
      ...pj,
      providerCompanyName: regenCompanyName,
      providerLegalName: regenContactPerson,
    }));

    proofPdfBuffer = await generateWorkReportPdf({
        invoiceType: inv.invoiceType,
        providerCompanyName: regenCompanyName,
        providerLegalName: regenContactPerson,
        clientOrgName: org.name,
        invoiceNumber,
        invoiceDate,
        currency: inv.currency,
        jobs: proofJobsWithProvider,
      });
    invoicePdfBuffer = await generateInvoicePdf({
        invoiceType: inv.invoiceType,
        companyName: regenCompanyName,
        contactPerson: regenContactPerson,
        kvkOrPersoonsnummer: kvkDisplay,
        businessAddress: template.businessAddress ?? undefined,
        invoiceEmail: template.invoiceEmail ?? undefined,
        invoicePhone: template.invoicePhone ?? undefined,
        accountHolderName: template.accountHolderName ?? undefined,
        bankName: template.bankName ?? undefined,
        bankAccountNumber: template.bankAccountNumber ?? undefined,
        paymentInstructions: template.paymentInstructions ?? undefined,
        invoiceNotes: template.invoiceNotes ?? undefined,
        invoiceColor: (template as unknown as { invoiceColor?: string }).invoiceColor ?? "#1a56db",
        logoBuffer,
        invoiceNumber,
        invoiceDate,
        billingPeriod: inv.billingPeriod ?? undefined,
        currency: inv.currency,
        language: inv.language,
        clientOrgName: org.name,
        clientOrgAddress: org.billingAddress ?? undefined,
        clientFinanceEmail: org.financeEmail,
        lineItems,
        invoiceProofPageUrl: adminRegenInvoiceProofPageUrl,
        labourSubtotal: regenLabourSubtotal,
        materialsSubtotal: regenMaterialsSubtotal,
        subtotal: storedFinancials.subtotal,
        taxAmount: storedFinancials.taxAmount,
        taxDescription: undefined,
        totalAmount: storedFinancials.totalAmount,
      });
  } catch (err) {
    console.error("Admin direct invoice: PDF regeneration failed", err);
    res.status(500).json({ error: "Failed to regenerate invoice PDFs. Please try again." });
    return;
  }

  // Upload both replacements before changing the invoice record. If either
  // upload fails, remove the successful partial upload and retain both existing
  // document pointers.
  let invoicePdfKey: string | undefined;
  let proofPdfKey: string | undefined;
  const invoicePdfPath = `direct-invoices/${inv.id}/${generateId()}-invoice.pdf`;
  const proofPdfPath = `direct-invoices/${inv.id}/${generateId()}-proof.pdf`;
  try {
    invoicePdfKey = await adminObjectStorage.saveBufferAsPrivateObject(
      invoicePdfBuffer, invoicePdfPath, "application/pdf", REGENERATION_UPLOAD_TIMEOUT_MS,
    );
    proofPdfKey = await adminObjectStorage.saveBufferAsPrivateObject(
      proofPdfBuffer, proofPdfPath, "application/pdf", REGENERATION_UPLOAD_TIMEOUT_MS,
    );
  } catch (err) {
    const uploadedFiles = await Promise.all([
      adminObjectStorage.getObjectEntityFile(`/objects/${invoicePdfPath}`).catch(() => null),
      adminObjectStorage.getObjectEntityFile(`/objects/${proofPdfPath}`).catch(() => null),
    ]);
    await Promise.all(uploadedFiles.map(file => file?.delete().catch(() => null)));
    console.error("Admin direct invoice: PDF upload failed during regeneration", err);
    res.status(500).json({ error: "Failed to store regenerated PDFs. Please try again." });
    return;
  }
  if (!invoicePdfKey || !proofPdfKey) {
    res.status(500).json({ error: "Failed to store regenerated PDFs. Please try again." });
    return;
  }

  // Conditionally update both pointers in one statement. The issued financial
  // record is deliberately untouched during document regeneration.
  const [updated] = await db.update(directInvoicesTable)
    .set({
      pdfStorageKey: invoicePdfKey,
      proofOfWorkPdfStorageKey: proofPdfKey,
    })
    .where(and(
      eq(directInvoicesTable.id, inv.id),
      inArray(directInvoicesTable.status, ADMIN_DIRECT_INVOICE_REGEN_STATUSES),
    ))
    .returning();

  if (!updated) {
    try {
      const [f1, f2] = await Promise.all([
        adminObjectStorage.getObjectEntityFile(invoicePdfKey).catch(() => null),
        adminObjectStorage.getObjectEntityFile(proofPdfKey).catch(() => null),
      ]);
      await Promise.all([f1?.delete().catch(() => null), f2?.delete().catch(() => null)]);
    } catch { /* best-effort */ }
    res.status(409).json({ error: "Invoice status changed while PDFs were being regenerated. Please refresh and try again." });
    return;
  }

  await logAudit({ actor: actorEmail(req), actorRole: "admin", action: "regenerate_invoice_pdf", entityType: "direct_invoice", entityId: inv.id, description: `Regenerated PDFs for invoice ${inv.invoiceNumber ?? inv.id}` });
  res.json({ ok: true });
  } finally {
    releaseRegeneration();
  }
});

// POST /api/admin/direct/invoices/:id/mark-paid
// Admin confirms the invoice has been paid. Valid from any non-draft, non-cancelled status.
router.post("/invoices/:id/mark-paid", async (req, res) => {
  const [inv] = await db.select().from(directInvoicesTable)
    .where(eq(directInvoicesTable.id, req.params.id)).limit(1);
  if (!inv) { res.status(404).json({ error: "Invoice not found" }); return; }
  const FORBIDDEN = ["draft", "finalizing", "cancelled"];
  if (FORBIDDEN.includes(inv.status)) {
    res.status(400).json({ error: `Cannot mark as paid from status '${inv.status}'` });
    return;
  }
  if (inv.status === "paid") {
    res.json(inv); // idempotent
    return;
  }
  const adminEmail = actorEmail(req);
  const [updated] = await db.update(directInvoicesTable)
    .set({ status: "paid", paidAt: new Date(), paidBy: adminEmail })
    .where(eq(directInvoicesTable.id, inv.id))
    .returning();
  await logAudit({ actor: adminEmail, actorRole: "admin", action: "mark_invoice_paid", entityType: "direct_invoice", entityId: inv.id, description: `Invoice ${inv.invoiceNumber ?? inv.id} marked paid` });
  res.json(updated);
});

// GET /api/admin/direct/cutoff-dashboard
// Returns:
//   - providersNearCutoff: providers with uninvoiced approved jobs for monthly-schedule orgs
//     whose cutoff is within the next 5 days (or is today/overdue this month)
//   - providersMissingTemplate: active direct-approved providers missing KVK or bank details
router.get("/cutoff-dashboard", async (req, res) => {
  const now = new Date();
  const todayDay = now.getDate();
  const todayMonth = now.getMonth(); // 0-based
  const todayYear = now.getFullYear();

  // ── Providers near cutoff ──────────────────────────────────────────────────
  // Find monthly-schedule orgs whose cutoff falls within today to today+5
  const orgs = await db.select().from(directClientOrganizationsTable)
    .where(and(
      eq(directClientOrganizationsTable.isActive, true),
      eq(directClientOrganizationsTable.invoiceSchedule, "monthly"),
    ));

  const nearCutoffOrgIds: string[] = [];
  for (const org of orgs) {
    const cutoff = org.invoiceCutoffDay ?? 25;
    const lastDay = new Date(todayYear, todayMonth + 1, 0).getDate();
    const effectiveCutoff = Math.min(cutoff, lastDay);
    // Include if cutoff is today or in the next 5 days (or if we're past cutoff this month — already overdue)
    const daysUntil = effectiveCutoff - todayDay;
    if (daysUntil >= 0 && daysUntil <= 5) {
      nearCutoffOrgIds.push(org.id);
    }
  }

  let providersNearCutoff: Array<{
    providerId: string; providerName: string | null;
    orgId: string; orgName: string; cutoffDay: number; jobCount: number; totalAmount: number;
  }> = [];

  if (nearCutoffOrgIds.length > 0) {
    const eligibleRows = await db.select({
      providerId: directEligibleJobsTable.providerId,
      clientOrgId: directEligibleJobsTable.clientOrgId,
      approvedAmount: directEligibleJobsTable.approvedAmount,
    })
      .from(directEligibleJobsTable)
      .where(and(
        isNull(directEligibleJobsTable.invoicedAt),
        inArray(directEligibleJobsTable.clientOrgId, nearCutoffOrgIds),
      ));

    // Group by provider + org
    const grouped = new Map<string, { providerId: string; orgId: string; count: number; total: number }>();
    for (const row of eligibleRows) {
      const key = `${row.providerId}::${row.clientOrgId}`;
      const existing = grouped.get(key);
      if (existing) {
        existing.count++;
        existing.total += row.approvedAmount;
      } else {
        grouped.set(key, { providerId: row.providerId, orgId: row.clientOrgId, count: 1, total: row.approvedAmount });
      }
    }

    for (const entry of grouped.values()) {
      const [profile] = await db.select({ displayName: providerProfilesTable.displayName })
        .from(providerProfilesTable).where(eq(providerProfilesTable.id, entry.providerId)).limit(1);
      const org = orgs.find(o => o.id === entry.orgId);
      providersNearCutoff.push({
        providerId: entry.providerId,
        providerName: profile?.displayName ?? null,
        orgId: entry.orgId,
        orgName: org?.name ?? entry.orgId,
        cutoffDay: org?.invoiceCutoffDay ?? 25,
        jobCount: entry.count,
        totalAmount: Math.round(entry.total * 100) / 100,
      });
    }
  }

  // ── Providers missing template ─────────────────────────────────────────────
  // Active providers with Hasi Direct approval who haven't completed their invoice template
  const directProviders = await db.select({ id: providerProfilesTable.id, displayName: providerProfilesTable.displayName })
    .from(providerProfilesTable)
    .where(and(
      eq(providerProfilesTable.status, "active"),
      eq(providerProfilesTable.hasDirectApproved, true),
    ));

  const providersMissingTemplate: Array<{ providerId: string; providerName: string | null; missingFields: string[] }> = [];
  for (const p of directProviders) {
    const [tmpl] = await db.select().from(providerInvoiceTemplatesTable)
      .where(eq(providerInvoiceTemplatesTable.providerId, p.id)).limit(1);
    const missing: string[] = [];
    if (!tmpl) {
      missing.push("invoice_template");
    } else {
      if (!tmpl.kvkNumber && !tmpl.persoonsnummer) missing.push("kvk_or_persoonsnummer");
      if (!tmpl.bankAccountNumber) missing.push("bank_account");
      if (!tmpl.accountHolderName) missing.push("account_holder");
    }
    if (missing.length > 0) {
      providersMissingTemplate.push({ providerId: p.id, providerName: p.displayName, missingFields: missing });
    }
  }

  res.json({ providersNearCutoff, providersMissingTemplate });
});

// ── Admin review of a completed Hasi Direct assignment ───────────────────────

// GET /api/admin/direct/assignments/:id/review — fetch existing review (if any)
router.get("/assignments/:id/review", async (req, res) => {
  const [review] = await db.select().from(reviewsTable)
    .where(eq(reviewsTable.directAssignmentId, req.params.id)).limit(1);
  if (!review) { res.json(null); return; }
  res.json(review);
});

// POST /api/admin/direct/assignments/:id/review — submit or update admin review
// Allowed when status is admin_approved, ready_for_invoice, or invoiced.
router.post("/assignments/:id/review", async (req, res) => {
  const { id: assignmentId } = req.params;
  const body = req.body as {
    overallRating: number;
    reviewText?: string;
    qualityRating?: number;
    communicationRating?: number;
    punctualityRating?: number;
    professionalismRating?: number;
  };

  // Validate rating
  const overall = Number(body.overallRating);
  if (!overall || overall < 1 || overall > 5) {
    res.status(400).json({ error: "overallRating must be 1–5" }); return;
  }

  // Load assignment — must be in a reviewable state
  const [row] = await db.select({
    id: directAssignmentsTable.id,
    status: directAssignmentsTable.status,
    assignedProviderId: directAssignmentsTable.assignedProviderId,
  }).from(directAssignmentsTable).where(eq(directAssignmentsTable.id, assignmentId)).limit(1);

  if (!row) { res.status(404).json({ error: "Assignment not found" }); return; }
  const reviewableStatuses = ["admin_approved", "ready_for_invoice", "invoiced"];
  if (!reviewableStatuses.includes(row.status)) {
    res.status(409).json({ error: "Assignment must be approved before a review can be submitted" }); return;
  }
  if (!row.assignedProviderId) {
    res.status(409).json({ error: "Assignment has no assigned provider" }); return;
  }

  const actor = actorEmail(req);
  const now = new Date();

  // Check for existing review
  const [existing] = await db.select().from(reviewsTable)
    .where(eq(reviewsTable.directAssignmentId, assignmentId)).limit(1);

  if (existing) {
    // Update — preserve edit history
    let editHistory: unknown[] = [];
    try { editHistory = JSON.parse(existing.editHistoryJson ?? "[]"); } catch { /**/ }
    editHistory.push({
      editedAt: now.toISOString(),
      editedBy: actor,
      previousText: existing.reviewText ?? null,
      previousOverallRating: existing.overallRating,
    });
    const [updated] = await db.update(reviewsTable).set({
      overallRating: overall,
      reviewText: body.reviewText ?? null,
      qualityRating: body.qualityRating ?? null,
      communicationRating: body.communicationRating ?? null,
      punctualityRating: body.punctualityRating ?? null,
      professionalismRating: body.professionalismRating ?? null,
      reviewerAdminEmail: actor,
      editHistoryJson: JSON.stringify(editHistory),
      isHidden: false,
      hiddenReason: null,
      hiddenBy: null,
      hiddenAt: null,
    }).where(eq(reviewsTable.id, existing.id)).returning();
    await db.insert(directAssignmentAuditTable).values({
      id: generateId(), assignmentId, actor, actorRole: "admin",
      action: "edit_review",
      description: `Admin review updated — overall: ${overall}/5`,
    });
    res.json(updated);
    return;
  }

  // Insert new review
  const reviewId = generateId();
  const [created] = await db.insert(reviewsTable).values({
    id: reviewId,
    directAssignmentId: assignmentId,
    reviewType: "admin_direct",
    providerId: row.assignedProviderId,
    overallRating: overall,
    reviewText: body.reviewText ?? null,
    qualityRating: body.qualityRating ?? null,
    communicationRating: body.communicationRating ?? null,
    punctualityRating: body.punctualityRating ?? null,
    professionalismRating: body.professionalismRating ?? null,
    reviewerAdminEmail: actor,
    isVerified: true,
    isHidden: false,
    allowFirstName: false,
    allowWorkPhotos: false,
  }).returning();

  await db.insert(directAssignmentAuditTable).values({
    id: generateId(), assignmentId, actor, actorRole: "admin",
    action: "submit_review",
    description: `Admin review submitted — overall: ${overall}/5`,
  });

  res.status(201).json(created);
});

// ── Provider Hasi Direct performance stats ────────────────────────────────────

// GET /api/admin/direct/providers/:providerId/performance
router.get("/providers/:providerId/performance", async (req, res) => {
  const { providerId } = req.params;

  // Assignments received (any invite for this provider that is not just "invited")
  const [received] = await db.select({ cnt: count() })
    .from(directAssignmentInvitesTable)
    .where(eq(directAssignmentInvitesTable.providerId, providerId));

  const [accepted] = await db.select({ cnt: count() })
    .from(directAssignmentInvitesTable)
    .where(and(
      eq(directAssignmentInvitesTable.providerId, providerId),
      eq(directAssignmentInvitesTable.status, "accepted"),
    ));

  const [declined] = await db.select({ cnt: count() })
    .from(directAssignmentInvitesTable)
    .where(and(
      eq(directAssignmentInvitesTable.providerId, providerId),
      eq(directAssignmentInvitesTable.status, "declined"),
    ));

  // Completed (admin_approved or further)
  const completedStatuses = ["admin_approved", "ready_for_invoice", "invoiced"];
  const [completed] = await db.select({ cnt: count() })
    .from(directAssignmentsTable)
    .where(and(
      eq(directAssignmentsTable.assignedProviderId, providerId),
      inArray(directAssignmentsTable.status, completedStatuses),
    ));

  // Total approved value
  const [valueRow] = await db.select({ total: sum(directAssignmentsTable.adminApprovedAmount) })
    .from(directAssignmentsTable)
    .where(and(
      eq(directAssignmentsTable.assignedProviderId, providerId),
      inArray(directAssignmentsTable.status, completedStatuses),
    ));

  // Reviews: average overall + per-category
  const reviewRows = await db.select({
    overallRating: reviewsTable.overallRating,
    qualityRating: reviewsTable.qualityRating,
    communicationRating: reviewsTable.communicationRating,
    punctualityRating: reviewsTable.punctualityRating,
    professionalismRating: reviewsTable.professionalismRating,
  }).from(reviewsTable).where(and(
    eq(reviewsTable.providerId, providerId),
    eq(reviewsTable.reviewType, "admin_direct"),
    eq(reviewsTable.isHidden, false),
  ));

  const reviewCount = reviewRows.length;
  const avgOf = (vals: (number | null | undefined)[]) => {
    const valid = vals.filter((v): v is number => v != null);
    return valid.length ? parseFloat((valid.reduce((a, b) => a + b, 0) / valid.length).toFixed(2)) : null;
  };

  // Outstanding fees
  const [feesRow] = await db.select({ total: sum(providerFeeEntriesTable.amountAwg) })
    .from(providerFeeEntriesTable)
    .where(and(
      eq(providerFeeEntriesTable.providerId, providerId),
      eq(providerFeeEntriesTable.isBilled, false),
    ));

  res.json({
    received: received.cnt,
    accepted: accepted.cnt,
    declined: declined.cnt,
    completed: completed.cnt,
    totalApprovedValue: valueRow.total ? parseFloat(String(valueRow.total)) : 0,
    reviewCount,
    avgOverallRating: avgOf(reviewRows.map(r => r.overallRating)),
    avgQualityRating: avgOf(reviewRows.map(r => r.qualityRating)),
    avgCommunicationRating: avgOf(reviewRows.map(r => r.communicationRating)),
    avgPunctualityRating: avgOf(reviewRows.map(r => r.punctualityRating)),
    avgProfessionalismRating: avgOf(reviewRows.map(r => r.professionalismRating)),
    outstandingFeesAwg: feesRow?.total ? parseFloat(String(feesRow.total)) : 0,
  });
});

// ─── Direct WhatsApp Queue ────────────────────────────────────────────────────

// GET /api/admin/direct/whatsapp-queue
// Returns all directAssignmentInvites with status='invited' and whatsappSentAt IS NULL
router.get("/whatsapp-queue", async (_req, res) => {
  const rows = await db
    .select({
      invite: directAssignmentInvitesTable,
      assignment: {
        id: directAssignmentsTable.id,
        assignmentNumber: directAssignmentsTable.assignmentNumber,
        title: directAssignmentsTable.title,
        assignmentType: directAssignmentsTable.assignmentType,
      },
      provider: {
        id: providerProfilesTable.id,
        displayName: providerProfilesTable.displayName,
        whatsapp: providerProfilesTable.whatsapp,
      },
    })
    .from(directAssignmentInvitesTable)
    .leftJoin(directAssignmentsTable, eq(directAssignmentInvitesTable.assignmentId, directAssignmentsTable.id))
    .leftJoin(providerProfilesTable, eq(directAssignmentInvitesTable.providerId, providerProfilesTable.id))
    .where(and(
      eq(directAssignmentInvitesTable.status, "invited"),
      isNull(directAssignmentInvitesTable.whatsappSentAt),
    ))
    .orderBy(desc(directAssignmentInvitesTable.invitedAt));

  const appUrl = process.env.PUBLIC_APP_URL ?? "https://hasiaruba.com";

  const result = rows.map(r => {
    const providerName = r.provider?.displayName ?? "Provider";
    const assignmentNumber = r.assignment?.assignmentNumber ?? "";
    const title = r.assignment?.title ?? "";
    const assignmentId = r.assignment?.id ?? "";
    const assignmentType = r.assignment?.assignmentType ?? "direct";
    const link = `${appUrl}/provider/direct/${assignmentId}`;

    const whatsappMessage = assignmentType === "private_opportunity"
      ? `Hi ${providerName}, there is a new Hasi Direct job available — ${title} (${assignmentNumber}). View and apply here: ${link}`
      : `Hi ${providerName}, you have a new Hasi Direct assignment ${assignmentNumber} — ${title}. View and accept here: ${link}`;

    return {
      id: r.invite.id,
      providerId: r.invite.providerId,
      providerName,
      providerWhatsapp: r.provider?.whatsapp ?? null,
      assignmentId,
      assignmentNumber,
      title,
      assignmentType,
      whatsappMessage,
      invitedAt: r.invite.invitedAt,
    };
  });

  res.json(result);
});

// PATCH /api/admin/direct/whatsapp-queue/:id/mark-sent
router.patch("/whatsapp-queue/:id/mark-sent", async (req, res) => {
  const [updated] = await db
    .update(directAssignmentInvitesTable)
    .set({ whatsappSentAt: new Date() })
    .where(eq(directAssignmentInvitesTable.id, req.params.id))
    .returning();
  if (!updated) { res.status(404).json({ error: "Not found" }); return; }
  res.json({ ok: true, whatsappSentAt: updated.whatsappSentAt });
});

// ─── Admin editing capabilities (progress notes, completion, receipts) ─────────
// These mirror the equivalent provider routes but are accessible to admins on any
// assignment they manage (no provider-specific ownership check required).

const adminObjectStorageService = new ObjectStorageService();

const ADMIN_RECEIPT_ALLOWED_MIME_TYPES = new Set([
  "image/jpeg", "image/jpg", "image/png", "image/webp", "image/gif", "image/heic", "image/heif",
  "application/pdf",
]);
const ADMIN_RECEIPT_LOCKED_STATUSES = ["admin_approved", "ready_for_invoice", "invoiced"];
const ADMIN_RECEIPT_MAX_BYTES = 10 * 1024 * 1024; // 10 MB

// POST /api/admin/direct/assignments/:id/progress
// Add a progress note on an in-progress / changes-requested / under-review assignment.
router.post("/assignments/:id/progress", async (req, res) => {
  const assignmentId = req.params.id;
  const [current] = await db.select({ status: directAssignmentsTable.status })
    .from(directAssignmentsTable)
    .where(eq(directAssignmentsTable.id, assignmentId)).limit(1);
  if (!current) { res.status(404).json({ error: "Not found" }); return; }

  const PROGRESS_ALLOWED = ["in_progress", "changes_requested", "provider_marked_complete"];
  if (!PROGRESS_ALLOWED.includes(current.status)) {
    res.status(409).json({ error: "Progress notes can only be added when the assignment is in_progress, changes_requested, or provider_marked_complete" }); return;
  }

  const { text, imageUrls } = req.body as { text?: string; imageUrls?: string[] };
  if (!text?.trim()) { res.status(400).json({ error: "Progress note text is required" }); return; }

  // Look up actual MIME types from upload tokens (pre-transaction read — UUIDs have no extension)
  const progressMimeByPathAdmin = new Map<string, string>();
  if (imageUrls && imageUrls.length > 0) {
    const tokenRecords = await db.select({
      objectPath: mediaUploadTokensTable.objectPath,
      contentType: mediaUploadTokensTable.contentType,
    }).from(mediaUploadTokensTable)
      .where(inArray(mediaUploadTokensTable.objectPath, imageUrls));
    for (const t of tokenRecords) progressMimeByPathAdmin.set(t.objectPath, t.contentType);
  }
  const progressInferMediaTypeAdmin = (url: string): 'photo' | 'video' | 'document' =>
    (progressMimeByPathAdmin.get(url) ?? '').startsWith('video/') ? 'video' : 'photo';

  const actor = actorEmail(req);
  let savedNote: { id: string; text: string; imagesJson: string[]; createdAt: string } | null = null;

  try {
    await db.transaction(async (tx) => {
      const [locked] = await tx.select({ progressNotesJson: directAssignmentsTable.progressNotesJson })
        .from(directAssignmentsTable)
        .where(and(
          eq(directAssignmentsTable.id, assignmentId),
          inArray(directAssignmentsTable.status, PROGRESS_ALLOWED),
        ))
        .for("update")
        .limit(1);

      if (!locked) throw Object.assign(new Error("STATUS_CHANGED"), { httpStatus: 409 });

      let notes: Array<{ id: string; text: string; imagesJson: string[]; createdAt: string }> = [];
      try { notes = JSON.parse(locked.progressNotesJson ?? "[]"); } catch { notes = []; }

      savedNote = {
        id: generateId(), text: text!.trim(),
        imagesJson: (imageUrls ?? []).map(url => ({ url, mediaType: progressInferMediaTypeAdmin(url) })) as unknown as string[],
        createdAt: new Date().toISOString(),
      };
      notes.push(savedNote);

      await tx.update(directAssignmentsTable)
        .set({ progressNotesJson: JSON.stringify(notes) })
        .where(eq(directAssignmentsTable.id, assignmentId));

      await tx.insert(directAssignmentAuditTable).values({
        id: generateId(), assignmentId, actor, actorRole: "admin",
        action: "progress_note",
        description: `Admin added progress note: "${text!.trim().slice(0, 80)}${text!.trim().length > 80 ? "…" : ""}"`,
      });

      if (imageUrls && imageUrls.length > 0) {
        await tx.insert(directAssignmentMediaTable).values(
          imageUrls.map(url => ({ id: generateId(), assignmentId, url, mediaType: progressInferMediaTypeAdmin(url) }))
        ).onConflictDoNothing();
      }
    });
  } catch (e: unknown) {
    const err = e as { httpStatus?: number };
    if (err.httpStatus === 409) { res.status(409).json({ error: "Assignment status has changed" }); return; }
    throw e;
  }

  res.json({ ok: true, note: savedNote });
});

// POST /api/admin/direct/assignments/:id/complete
// Admin submits or edits completion details. Advances status to provider_marked_complete
// so the existing approval flow can proceed normally.
router.post("/assignments/:id/complete", async (req, res) => {
  const assignmentId = req.params.id;

  const COMPLETE_ALLOWED = ["in_progress", "changes_requested", "completion_rejected", "provider_marked_complete"];

  const { finalAmount, completionDate, description, imageUrls, imageUploadTokenIds, breakdown, receiptUrl } =
    req.body as {
      finalAmount?: number;
      completionDate?: string;
      description?: string;
      imageUrls?: string[];
      imageUploadTokenIds?: string[]; // server-issued token IDs for newly uploaded completion media
      breakdown?: Array<{ label: string; amount: number }>;
      receiptUrl?: string;
    };

  const parsedFinalAmount = Number(finalAmount);
  if (!Number.isFinite(parsedFinalAmount) || parsedFinalAmount <= 0) {
    res.status(400).json({ error: "A valid positive final amount is required" }); return;
  }
  if (!completionDate) {
    res.status(400).json({ error: "Completion date is required" }); return;
  }
  if (!description?.trim()) {
    res.status(400).json({ error: "A description of the work done is required" }); return;
  }
  if (!imageUrls || imageUrls.length === 0) {
    res.status(400).json({ error: "At least one completion photo is required" }); return;
  }

  const normalizedReceiptUrl = receiptUrl?.trim()
    ? adminObjectStorageService.normalizeObjectEntityPath(receiptUrl.trim())
    : null;

  // ── Completion image token validation (admin) ─────────────────────────────
  // For newly uploaded images: validate each provided uploadTokenId, verify its
  // objectPath is in imageUrls, then claim atomically in transaction.
  // For pre-existing images (resubmission): no token needed; they're already registered.
  const validatedAdminImageTokens: Array<{ id: string; objectPath: string; contentType: string }> = [];
  if (imageUploadTokenIds && imageUploadTokenIds.length > 0) {
    const tokenRows = await db.select({
      id: mediaUploadTokensTable.id,
      objectPath: mediaUploadTokensTable.objectPath,
      contentType: mediaUploadTokensTable.contentType,
    }).from(mediaUploadTokensTable)
      .where(and(
        inArray(mediaUploadTokensTable.id, imageUploadTokenIds),
        sql`${mediaUploadTokensTable.usedAt} IS NULL`,
        sql`${mediaUploadTokensTable.expiresAt} > NOW()`,
      ));
    if (tokenRows.length !== imageUploadTokenIds.length) {
      res.status(400).json({ error: "One or more image upload tokens are invalid or expired" }); return;
    }
    for (const t of tokenRows) {
      if (!imageUrls.includes(t.objectPath)) {
        res.status(400).json({ error: "Image upload token does not match a submitted image URL" }); return;
      }
      validatedAdminImageTokens.push(t);
    }
  }

  // Build MIME map from validated token records; resolve remaining paths from DB.
  const adminCompletionMimeByPath = new Map<string, string>();
  for (const t of validatedAdminImageTokens) adminCompletionMimeByPath.set(t.objectPath, t.contentType);
  {
    const adminTokenPaths = new Set(validatedAdminImageTokens.map(t => t.objectPath));
    const unresolved = [
      ...imageUrls.filter(url => !adminTokenPaths.has(url)),
      ...(normalizedReceiptUrl && !adminCompletionMimeByPath.has(normalizedReceiptUrl) ? [normalizedReceiptUrl] : []),
    ];
    if (unresolved.length > 0) {
      const extra = await db.select({
        objectPath: mediaUploadTokensTable.objectPath,
        contentType: mediaUploadTokensTable.contentType,
      }).from(mediaUploadTokensTable)
        .where(inArray(mediaUploadTokensTable.objectPath, unresolved));
      for (const t of extra) adminCompletionMimeByPath.set(t.objectPath, t.contentType);
    }
  }
  const adminInferMediaType = (url: string): 'photo' | 'video' | 'document' =>
    (adminCompletionMimeByPath.get(url) ?? '').startsWith('video/') ? 'video' : 'photo';

  const actor = actorEmail(req);
  const now = new Date();

  try {
    await db.transaction(async (tx) => {
      const [locked] = await tx.select({ status: directAssignmentsTable.status })
        .from(directAssignmentsTable)
        .where(eq(directAssignmentsTable.id, assignmentId))
        .for("update")
        .limit(1);

      if (!locked) throw Object.assign(new Error("NOT_FOUND"), { httpStatus: 404 });
      if (!COMPLETE_ALLOWED.includes(locked.status)) {
        throw Object.assign(new Error("STATUS_CONFLICT"), { httpStatus: 409 });
      }

      // Atomically claim image upload tokens inside the transaction.
      if (validatedAdminImageTokens.length > 0) {
        const adminImageTokenIds = validatedAdminImageTokens.map(t => t.id);
        const claimed = await tx.update(mediaUploadTokensTable)
          .set({ usedAt: now })
          .where(and(
            inArray(mediaUploadTokensTable.id, adminImageTokenIds),
            sql`${mediaUploadTokensTable.usedAt} IS NULL`,
          ))
          .returning({ id: mediaUploadTokensTable.id });
        if (claimed.length !== adminImageTokenIds.length) {
          throw Object.assign(new Error("IMAGE_TOKEN_CONFLICT"), { httpStatus: 409 });
        }
      }

      await tx.update(directAssignmentsTable)
        .set({
          status: "provider_marked_complete",
          completionFinalAmount: parsedFinalAmount,
          completionDate,
          completionDescription: description.trim(),
          completionImagesJson: JSON.stringify(imageUrls.map(url => ({ url, mediaType: adminInferMediaType(url) }))),
          completionBreakdownJson: JSON.stringify(breakdown ?? []),
          completionReceiptUrl: normalizedReceiptUrl,
          completionSubmittedAt: now,
          changesRequestedNotes: null,
          changesRequestedAt: null,
          rejectionNotes: null,
          rejectionAt: null,
        })
        .where(and(
          eq(directAssignmentsTable.id, assignmentId),
          inArray(directAssignmentsTable.status, COMPLETE_ALLOWED),
        ));

      const mediaRows: { id: string; assignmentId: string; url: string; mediaType: 'photo' | 'video' | 'document' }[] = [
        ...imageUrls.map(url => ({ id: generateId(), assignmentId, url, mediaType: adminInferMediaType(url) })),
        ...(normalizedReceiptUrl ? [{ id: generateId(), assignmentId, url: normalizedReceiptUrl, mediaType: adminInferMediaType(normalizedReceiptUrl) }] : []),
      ];
      if (mediaRows.length > 0) {
        await tx.insert(directAssignmentMediaTable).values(mediaRows).onConflictDoNothing();
      }

      await tx.insert(directAssignmentAuditTable).values({
        id: generateId(), assignmentId, actor, actorRole: "admin",
        action: "admin_submit_completion",
        description: `Admin submitted completion. Amount: ${parsedFinalAmount}. Photos: ${imageUrls.length}${normalizedReceiptUrl ? ". Receipt: yes" : ""}`,
      });
    });
  } catch (e: unknown) {
    const err = e as { httpStatus?: number };
    if (err.httpStatus === 404) { res.status(404).json({ error: "Assignment not found" }); return; }
    if (err.httpStatus === 409) { res.status(409).json({ error: "Assignment is not in a state that allows completion submission" }); return; }
    throw e;
  }

  res.json({ ok: true });
});

// POST /api/admin/direct/receipts/parse
// Analyze an uploaded receipt image with AI to extract supplier, amount, date, description.
// Always responds 200 — returns nulls on failure so the form still opens normally.
router.post("/receipts/parse", async (req, res) => {
  const { uploadTokenId } = req.body as { uploadTokenId?: string };
  const empty = { supplier: null, amountLocal: null, currency: null, receiptDate: null, description: null };
  if (!uploadTokenId?.trim()) { res.json(empty); return; }

  const [token] = await db.select()
    .from(mediaUploadTokensTable)
    .where(eq(mediaUploadTokensTable.id, uploadTokenId.trim()))
    .limit(1);

  if (!token || !token.contentType.startsWith("image/")) {
    res.json(empty); return;
  }

  try {
    const normalized = adminObjectStorage.normalizeObjectEntityPath(token.objectPath);
    const file = await adminObjectStorage.getObjectEntityFile(normalized);
    const [rawBuffer] = await file.download();
    const b64 = (rawBuffer as Buffer).toString("base64");
    const dataUrl = `data:${token.contentType};base64,${b64}`;

    const { default: OpenAI } = await import("openai");
    const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

    const response = await client.chat.completions.create({
      model: "gpt-5.6-luna",
      max_completion_tokens: 256,
      messages: [{
        role: "user",
        content: [
          {
            type: "text",
            text: `Extract receipt details and respond ONLY with a JSON object — no markdown, no explanation.\nFields:\n- supplier: store or vendor name (string or null)\n- amountLocal: total amount as a number like 26.30 (number or null)\n- currency: currency code like AWG or USD (string or null)\n- receiptDate: date as YYYY-MM-DD (string or null)\n- description: brief description of what was purchased, max 100 chars (string or null)\nExample: {"supplier":"Home Depot","amountLocal":45.99,"currency":"AWG","receiptDate":"2026-08-12","description":"Plumbing supplies"}`,
          },
          { type: "image_url", image_url: { url: dataUrl, detail: "low" } },
        ],
      }],
    });

    const raw = response.choices[0]?.message?.content ?? "{}";
    const parsed = JSON.parse(raw.replace(/```json\n?|\n?```/g, "").trim());
    res.json({
      supplier:    typeof parsed.supplier    === "string" ? parsed.supplier.slice(0, 255)   : null,
      amountLocal: typeof parsed.amountLocal === "number" ? parsed.amountLocal               : null,
      currency:    typeof parsed.currency    === "string" ? parsed.currency.slice(0, 10)     : null,
      receiptDate: typeof parsed.receiptDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(parsed.receiptDate) ? parsed.receiptDate : null,
      description: typeof parsed.description === "string" ? parsed.description.slice(0, 100) : null,
    });
  } catch (err) {
    console.warn("Admin receipt parse: AI extraction failed", err);
    res.json(empty);
  }
});

// POST /api/admin/direct/receipts/upload-url
// Returns a presigned PUT URL + token for a receipt file (image or PDF).
router.post("/receipts/upload-url", async (req, res) => {
  const { name, size, contentType } = req.body as { name?: string; size?: number; contentType?: string };
  if (!name || !size || !contentType) {
    res.status(400).json({ error: "name, size, and contentType are required" }); return;
  }
  const mimeBase = (contentType as string).split(";")[0].trim().toLowerCase();
  if (!ADMIN_RECEIPT_ALLOWED_MIME_TYPES.has(mimeBase)) {
    res.status(400).json({ error: "Receipt must be an image (JPEG, PNG, WebP, GIF, HEIC) or PDF" }); return;
  }
  if (size > ADMIN_RECEIPT_MAX_BYTES) {
    res.status(400).json({ error: "Receipt file must be 10 MB or smaller" }); return;
  }
  const uploadURL = await adminObjectStorageService.getObjectEntityUploadURL();
  const objectPath = adminObjectStorageService.normalizeObjectEntityPath(uploadURL);
  const tokenId = generateId();
  const expiresAt = new Date(Date.now() + 2 * 60 * 60 * 1000);
  await db.insert(mediaUploadTokensTable).values({
    id: tokenId, objectPath, contentType: mimeBase, sizeBytes: size, expiresAt,
  });
  res.json({ uploadURL, objectPath, uploadTokenId: tokenId });
});

// POST /api/admin/direct/jobs/:assignmentId/receipts
router.post("/jobs/:assignmentId/receipts", async (req, res) => {
  const [assignment] = await db.select({ status: directAssignmentsTable.status })
    .from(directAssignmentsTable)
    .where(eq(directAssignmentsTable.id, req.params.assignmentId)).limit(1);
  if (!assignment) { res.status(404).json({ error: "Assignment not found" }); return; }
  if (ADMIN_RECEIPT_LOCKED_STATUSES.includes(assignment.status)) {
    res.status(409).json({ error: "Receipts cannot be added after the job is approved or invoiced" }); return;
  }

  const { uploadTokenId, supplier, receiptDate, amountLocal, currency, description } =
    req.body as { uploadTokenId?: string; supplier?: string; receiptDate?: string; amountLocal?: number; currency?: string; description?: string; };
  if (!uploadTokenId?.trim()) { res.status(400).json({ error: "uploadTokenId is required" }); return; }

  const [tokenRow] = await db.select()
    .from(mediaUploadTokensTable)
    .where(and(
      eq(mediaUploadTokensTable.id, uploadTokenId.trim()),
      sql`${mediaUploadTokensTable.usedAt} IS NULL`,
      sql`${mediaUploadTokensTable.expiresAt} > NOW()`,
    ))
    .limit(1);
  if (!tokenRow) { res.status(400).json({ error: "Invalid or expired upload token" }); return; }

  const { ObjectNotFoundError } = await import("../lib/objectStorage");
  try {
    const meta = await adminObjectStorageService.getObjectEntityMetadata(tokenRow.objectPath);
    const actualMime = meta.contentType.split(";")[0].trim().toLowerCase();
    if (!ADMIN_RECEIPT_ALLOWED_MIME_TYPES.has(actualMime)) {
      res.status(400).json({ error: "Receipt must be an image or PDF" }); return;
    }
    if (meta.size > ADMIN_RECEIPT_MAX_BYTES) {
      res.status(400).json({ error: "Receipt file must be 10 MB or smaller" }); return;
    }
  } catch (e) {
    if (e instanceof ObjectNotFoundError) {
      res.status(400).json({ error: "Receipt file not found in storage — please re-upload" }); return;
    }
    throw e;
  }

  const supplierClean = supplier?.trim() ?? null;
  const receiptDateClean = receiptDate?.trim() ?? null;
  const currencyClean = currency?.trim() ?? null;
  const descriptionClean = description?.trim() ?? null;

  if (supplierClean && supplierClean.length > 255) { res.status(400).json({ error: "Supplier name must be 255 characters or fewer" }); return; }
  if (currencyClean && currencyClean.length > 10) { res.status(400).json({ error: "Currency code must be 10 characters or fewer" }); return; }
  if (descriptionClean && descriptionClean.length > 1000) { res.status(400).json({ error: "Description must be 1000 characters or fewer" }); return; }
  if (receiptDateClean && !/^\d{4}-\d{2}-\d{2}$/.test(receiptDateClean)) { res.status(400).json({ error: "receiptDate must be in YYYY-MM-DD format" }); return; }

  let amountLocalClean: number | null = null;
  if (amountLocal != null) {
    const parsed = Number(amountLocal);
    if (!Number.isFinite(parsed) || parsed < 0) { res.status(400).json({ error: "amountLocal must be a finite non-negative number" }); return; }
    amountLocalClean = parsed;
  }

  const receiptId = generateId();
  const now = new Date();
  let receipt;
  try {
    [receipt] = await db.transaction(async tx => {
      const claimed = await tx.update(mediaUploadTokensTable)
        .set({ usedAt: now })
        .where(and(
          eq(mediaUploadTokensTable.id, uploadTokenId.trim()),
          sql`${mediaUploadTokensTable.usedAt} IS NULL`,
        ))
        .returning({ id: mediaUploadTokensTable.id });
      if (claimed.length === 0) throw Object.assign(new Error("TOKEN_ALREADY_USED"), { httpStatus: 400 });
      return tx.insert(directJobReceiptsTable).values({
        id: receiptId,
        assignmentId: req.params.assignmentId,
        storageKey: tokenRow.objectPath,
        mimeType: tokenRow.contentType,
        supplier: supplierClean,
        receiptDate: receiptDateClean,
        amountLocal: amountLocalClean,
        currency: currencyClean,
        description: descriptionClean,
      }).returning();
    });
  } catch (e: unknown) {
    const err = e as { httpStatus?: number };
    if (err.httpStatus === 400) { res.status(400).json({ error: "Upload token was already used" }); return; }
    throw e;
  }
  await orgPriceChanged(req.params.assignmentId);
  res.status(201).json(receipt);
});

// GET /api/admin/direct/jobs/:assignmentId/receipts
router.get("/jobs/:assignmentId/receipts", async (req, res) => {
  const [assignment] = await db.select({ status: directAssignmentsTable.status })
    .from(directAssignmentsTable)
    .where(eq(directAssignmentsTable.id, req.params.assignmentId)).limit(1);
  if (!assignment) { res.status(404).json({ error: "Assignment not found" }); return; }
  const receiptRows = await db.select({
    receipt: directJobReceiptsTable,
    invoiceStatus: directInvoicesTable.status,
  })
    .from(directJobReceiptsTable)
    .leftJoin(directInvoicesTable, eq(directJobReceiptsTable.invoiceId, directInvoicesTable.id))
    .where(eq(directJobReceiptsTable.assignmentId, req.params.assignmentId))
    .orderBy(directJobReceiptsTable.createdAt);
  const locked = ADMIN_RECEIPT_LOCKED_STATUSES.includes(assignment.status);
  const [finalizingInvoice] = await db.select({ id: directInvoicesTable.id })
    .from(directInvoiceJobsTable)
    .innerJoin(directInvoicesTable, eq(directInvoiceJobsTable.invoiceId, directInvoicesTable.id))
    .where(and(
      eq(directInvoiceJobsTable.assignmentId, req.params.assignmentId),
      eq(directInvoicesTable.status, "finalizing"),
    ))
    .limit(1);
  const amountLocked = Boolean(finalizingInvoice);
  const receipts = receiptRows.map(({ receipt, invoiceStatus }) => {
    const amountEditable = !amountLocked && (
      !receipt.invoiceId || invoiceStatus === "cancelled"
    );
    const amountEditLockReason = amountEditable
      ? null
      : amountLocked
        ? "Invoice finalization is in progress."
        : receipt.invoiceId
          ? `Amount locked to ${invoiceStatus ?? "an unavailable"} invoice.`
          : "Receipt amount is not available for editing.";
    return { ...receipt, invoiceStatus, amountEditable, amountEditLockReason };
  });
  res.json({ receipts, locked, amountLocked });
});

// PATCH /api/admin/direct/receipts/:id
// Update the receipt amount until invoice finalization begins.
// This intentionally only edits the amount so the receipt file and identity remain
// unchanged when correcting an OCR/manual-entry mistake.
router.patch("/receipts/:id", async (req, res) => {
  const amountLocal = Number((req.body as { amountLocal?: unknown })?.amountLocal);
  if (!Number.isFinite(amountLocal) || amountLocal < 0) {
    res.status(400).json({ error: "amountLocal must be a finite non-negative number" });
    return;
  }
  const roundedAmount = Math.round(amountLocal * 100) / 100;

  let result: {
    updated: typeof directJobReceiptsTable.$inferSelect;
    previousAmount: number | null;
    assignmentId: string;
  };
  try {
    result = await db.transaction(async tx => {
      const [receipt] = await tx.select()
        .from(directJobReceiptsTable)
        .where(eq(directJobReceiptsTable.id, req.params.id))
        .for("update")
        .limit(1);
      if (!receipt) throw Object.assign(new Error("Receipt not found"), { httpStatus: 404 });

      const [assignment] = await tx.select({ status: directAssignmentsTable.status })
        .from(directAssignmentsTable)
        .where(eq(directAssignmentsTable.id, receipt.assignmentId))
        .for("update")
        .limit(1);
      if (!assignment) throw Object.assign(new Error("Assignment not found"), { httpStatus: 404 });
      if (receipt.invoiceId) {
        const [linkedInvoice] = await tx.select({ status: directInvoicesTable.status })
          .from(directInvoicesTable)
          .where(eq(directInvoicesTable.id, receipt.invoiceId))
          .for("update")
          .limit(1);
        if (!linkedInvoice) {
          throw Object.assign(new Error("Receipt amount cannot be changed because its linked invoice could not be verified"), { httpStatus: 409 });
        }
        if (linkedInvoice.status !== "cancelled") {
          throw Object.assign(new Error("Receipt amount cannot be changed after the invoice is finalized or active"), { httpStatus: 409 });
        }
      }
      const [finalizingInvoice] = await tx.select({ id: directInvoicesTable.id })
        .from(directInvoiceJobsTable)
        .innerJoin(directInvoicesTable, eq(directInvoiceJobsTable.invoiceId, directInvoicesTable.id))
        .where(and(
          eq(directInvoiceJobsTable.assignmentId, receipt.assignmentId),
          eq(directInvoicesTable.status, "finalizing"),
        ))
        .limit(1);
      if (finalizingInvoice) {
        throw Object.assign(new Error("Receipt amount cannot be changed while the invoice is being finalized"), { httpStatus: 409 });
      }

      const [updated] = await tx.update(directJobReceiptsTable)
        .set({ amountLocal: roundedAmount })
        .where(eq(directJobReceiptsTable.id, receipt.id))
        .returning();
      if (!updated) throw Object.assign(new Error("Receipt is no longer editable"), { httpStatus: 409 });
      return { updated, previousAmount: receipt.amountLocal, assignmentId: receipt.assignmentId };
    });
  } catch (e: unknown) {
    const err = e as { httpStatus?: number; message?: string };
    if (err.httpStatus === 404 || err.httpStatus === 409) {
      res.status(err.httpStatus).json({ error: err.message });
      return;
    }
    throw e;
  }

  await logAudit({
    actor: actorEmail(req),
    actorRole: "admin",
    action: "update_direct_receipt_amount",
    entityType: "direct_job_receipt",
    entityId: req.params.id,
    description: `Updated receipt amount from ${result.previousAmount ?? "blank"} to ${roundedAmount}`,
    metadata: { assignmentId: result.assignmentId, previousAmount: result.previousAmount, newAmount: roundedAmount },
  });
  const draftInvoiceRows = await db.select({ invoiceId: directInvoicesTable.id })
    .from(directInvoiceJobsTable)
    .innerJoin(directInvoicesTable, eq(directInvoiceJobsTable.invoiceId, directInvoicesTable.id))
    .where(and(
      eq(directInvoiceJobsTable.assignmentId, result.assignmentId),
      eq(directInvoicesTable.status, "draft"),
    ));
  await Promise.all(draftInvoiceRows.map(row => refreshAdminDraftInvoiceTotal(row.invoiceId)));
  await orgPriceChanged(result.assignmentId);
  res.json(result.updated);
});

// DELETE /api/admin/direct/receipts/:id
router.delete("/receipts/:id", async (req, res) => {
  const [receipt] = await db.select()
    .from(directJobReceiptsTable)
    .where(eq(directJobReceiptsTable.id, req.params.id))
    .limit(1);
  if (!receipt) { res.status(404).json({ error: "Receipt not found" }); return; }
  if (receipt.invoiceId) {
    res.status(409).json({ error: "Receipt cannot be deleted after the invoice is finalized" }); return;
  }
  const [assignment] = await db.select({ status: directAssignmentsTable.status })
    .from(directAssignmentsTable)
    .where(eq(directAssignmentsTable.id, receipt.assignmentId)).limit(1);
  if (ADMIN_RECEIPT_LOCKED_STATUSES.includes(assignment?.status ?? "")) {
    res.status(409).json({ error: "Receipt cannot be deleted after the job is approved or invoiced" }); return;
  }
  await db.delete(directJobReceiptsTable).where(eq(directJobReceiptsTable.id, req.params.id));
  await orgPriceChanged(receipt.assignmentId);
  res.json({ ok: true });
});

// Note: GET /receipts/:id/download-url is handled by the earlier route registered above
// (around the invoice PDF routes). It uses the same adminObjectStorage singleton and
// is already accessible to all admin receipt IDs without a separate registration here.

// ─── Org link ─────────────────────────────────────────────────────────────────

/**
 * POST /api/admin/direct/assignments/:id/link-org
 * Associate an existing manually-created assignment with a client org.
 * Body: { clientOrgId: string }
 * Useful when an assignment was created without a clientOrgId or needs to be
 * moved to a different org (admin-only action).
 */
router.post("/assignments/:id/link-org", async (req, res) => {
  const assignmentId = req.params.id;
  const { clientOrgId } = req.body as { clientOrgId?: string };

  if (!clientOrgId) {
    res.status(400).json({ error: "clientOrgId is required" });
    return;
  }

  // Verify the assignment exists
  const [assignment] = await db
    .select()
    .from(directAssignmentsTable)
    .where(eq(directAssignmentsTable.id, assignmentId))
    .limit(1);

  if (!assignment) {
    res.status(404).json({ error: "Assignment not found" });
    return;
  }

  // Verify the target org exists
  const [org] = await db
    .select({ id: directClientOrganizationsTable.id, name: directClientOrganizationsTable.name })
    .from(directClientOrganizationsTable)
    .where(eq(directClientOrganizationsTable.id, clientOrgId))
    .limit(1);

  if (!org) {
    res.status(400).json({ error: "Client org not found" });
    return;
  }

  const [updated] = await db
    .update(directAssignmentsTable)
    .set({ clientOrgId })
    .where(eq(directAssignmentsTable.id, assignmentId))
    .returning();

  await db.insert(directAssignmentAuditTable).values({
    id: generateId(),
    assignmentId,
    actor: actorEmail(req),
    actorRole: "admin",
    action: "link_org",
    description: `Linked assignment to org: ${org.name} (${clientOrgId})${assignment.clientOrgId !== clientOrgId ? ` (was: ${assignment.clientOrgId})` : ""}`,
  });

  await logAudit({
    actor: actorEmail(req),
    actorRole: "admin",
    action: "link_assignment_to_org",
    entityType: "direct_assignment",
    entityId: assignmentId,
    description: `${assignment.assignmentNumber} linked to org ${org.name}`,
  });

  res.json(updated);
});

export default router;
