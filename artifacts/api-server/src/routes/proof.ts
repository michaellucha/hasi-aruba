/**
 * Public proof route — no authentication required.
 * Mounted at /api/proof
 *
 * GET /api/proof/:token
 *   Returns job metadata + proxy URLs for before photos, after photos, and videos.
 *   404 if token not found; 410 if revoked.
 *
 * GET /api/proof/:token/photo/:section/:index   (section = "before" | "after")
 *   Revocation-aware photo proxy. 60 s signed URL redirect.
 *
 * GET /api/proof/:token/video/:index
 *   Revocation-aware video proxy. 60 s signed URL redirect.
 *
 * Security model
 *   All media served through this endpoint must:
 *   (a) appear in the assignment's mediaJson (before) or completionImagesJson (after/video), AND
 *   (b) exist in directAssignmentMediaTable for the same assignmentId with the
 *       correct mediaType ('photo' or 'video') — meaning they were validated via
 *       upload token at submission time.
 *   No arbitrary path can be signed — the intersection of (a) and (b) acts as an allowlist.
 */
import { Router, type Request, type Response } from "express";
import { eq, and, inArray } from "drizzle-orm";
import {
  db,
  directProofTokensTable,
  directInvoiceProofTokensTable,
  directAssignmentsTable,
  directClientOrganizationsTable,
  directClientOrgProvidersTable,
  directAssignmentMediaTable,
  providerProfilesTable,
  directInvoicesTable,
  directInvoiceJobsTable,
  directOperationalSnapshotsTable,
} from "@workspace/db";
import { ObjectStorageService } from "../lib/objectStorage";
import {
  authorizeProofAssignments,
  luchaProofAccessRouter,
} from "../lib/lucha-proof-access";

const router = Router();
const PUBLIC_INVOICE_PROOF_STATUSES = ["finalized", "downloaded", "provider_marked_sent", "paid", "corrected"];
const objectStorageService = new ObjectStorageService();
router.use("/access", luchaProofAccessRouter);

// ── helpers ──────────────────────────────────────────────────────────────────

/**
 * Parse candidate URLs from a JSON field that stores { url, mediaType } entries
 * (used for both mediaJson and completionImagesJson).
 */
function parseCandidateUrls(json: string | null | undefined): string[] {
  const parsed: unknown[] = (() => { try { return JSON.parse(json ?? "[]"); } catch { return []; } })();
  return parsed.flatMap(entry => {
    if (typeof entry === "string") return [entry];
    if (entry && typeof entry === "object") {
      const e = entry as Record<string, unknown>;
      if (typeof e.url === "string") return [e.url];
    }
    return [];
  });
}

/**
 * Resolve validated, ordered photo URLs for an assignment from a JSON field.
 * Only URLs present in directAssignmentMediaTable with mediaType='photo'
 * for this assignment are allowed through.
 */
async function resolveValidatedPhotoUrls(
  assignmentId: string,
  json: string | null | undefined,
): Promise<string[]> {
  const candidates = parseCandidateUrls(json);
  if (candidates.length === 0) return [];

  const validatedRows = await db
    .select({ url: directAssignmentMediaTable.url })
    .from(directAssignmentMediaTable)
    .where(
      and(
        eq(directAssignmentMediaTable.assignmentId, assignmentId),
        eq(directAssignmentMediaTable.mediaType, "photo"),
        inArray(directAssignmentMediaTable.url, candidates),
      ),
    );

  const validatedSet = new Set(validatedRows.map(r => r.url));
  return candidates.filter(url => validatedSet.has(url));
}

/**
 * Resolve validated, ordered video URLs for an assignment from completionImagesJson.
 * Only URLs present in directAssignmentMediaTable with mediaType='video'
 * for this assignment are allowed through.
 */
async function resolveValidatedVideoUrls(
  assignmentId: string,
  completionImagesJson: string | null | undefined,
): Promise<string[]> {
  const candidates = parseCandidateUrls(completionImagesJson);
  if (candidates.length === 0) return [];

  const validatedRows = await db
    .select({ url: directAssignmentMediaTable.url })
    .from(directAssignmentMediaTable)
    .where(
      and(
        eq(directAssignmentMediaTable.assignmentId, assignmentId),
        eq(directAssignmentMediaTable.mediaType, "video"),
        inArray(directAssignmentMediaTable.url, candidates),
      ),
    );

  const validatedSet = new Set(validatedRows.map(r => r.url));
  return candidates.filter(url => validatedSet.has(url));
}

/** Resolve and validate a proof token row. Returns null if invalid or not found. */
async function resolveToken(token: string) {
  if (!token || !/^[0-9a-f]{64}$/.test(token)) return null;
  const [row] = await db
    .select({
      assignmentId: directProofTokensTable.assignmentId,
      revokedAt: directProofTokensTable.revokedAt,
    })
    .from(directProofTokensTable)
    .where(eq(directProofTokensTable.token, token))
    .limit(1);
  return row ?? null;
}

/** Resolve and validate a public combined-invoice proof token. */
async function resolveInvoiceToken(token: string) {
  if (!token || !/^[0-9a-f]{64}$/.test(token)) return null;
  const [row] = await db
    .select({
      invoiceId: directInvoiceProofTokensTable.invoiceId,
      revokedAt: directInvoiceProofTokensTable.revokedAt,
    })
    .from(directInvoiceProofTokensTable)
    .where(eq(directInvoiceProofTokensTable.token, token))
    .limit(1);
  return row ?? null;
}

function proofMedia(token: string, section: "before" | "after" | "video", count: number) {
  const encodedToken = encodeURIComponent(token);
  return Array.from({ length: count }, (_, index) => ({
    label: `${section === "video" ? "Video" : section === "before" ? "Before" : "After"} ${index + 1}`,
    proxyUrl: section === "video"
      ? `/api/proof/${encodedToken}/video/${index}`
      : `/api/proof/${encodedToken}/photo/${section}/${index}`,
  }));
}

async function getActiveLuchaProviders(clientOrgId: string) {
  const rows = await db
    .select({
      id: providerProfilesTable.id,
      companyName: providerProfilesTable.companyName,
      providerName: providerProfilesTable.displayName,
    })
    .from(directClientOrgProvidersTable)
    .innerJoin(providerProfilesTable, eq(directClientOrgProvidersTable.providerId, providerProfilesTable.id))
    .where(and(
      eq(directClientOrgProvidersTable.clientOrgId, clientOrgId),
      eq(directClientOrgProvidersTable.enabled, true),
      eq(providerProfilesTable.status, "active"),
      eq(providerProfilesTable.isPaused, false),
      eq(providerProfilesTable.hasDirectApproved, true),
    ))
    .orderBy(providerProfilesTable.companyName, providerProfilesTable.displayName);

  return rows.map(row => ({
      companyName: row.companyName.trim() || null,
      providerName: row.providerName,
    }));
}

async function authorizeInvoiceProof(
  req: Request,
  res: Response,
  invoiceId: string,
): Promise<boolean> {
  const assignments = await db
    .select({
      luchaPropertyId: directAssignmentsTable.luchaPropertyId,
      assignedProviderId: directAssignmentsTable.assignedProviderId,
    })
    .from(directInvoiceJobsTable)
    .innerJoin(directAssignmentsTable, eq(directInvoiceJobsTable.assignmentId, directAssignmentsTable.id))
    .where(eq(directInvoiceJobsTable.invoiceId, invoiceId));
  const luchaCount = assignments.filter(assignment => assignment.luchaPropertyId).length;
  if (luchaCount > 0 && luchaCount < assignments.length) {
    res.status(403).json({
      error: "This combined proof is unavailable. Use the individual job proof links instead.",
      code: "mixed_lucha_invoice_proof_unavailable",
    });
    return false;
  }
  return !!await authorizeProofAssignments(req, res, assignments);
}

async function invoiceHasMixedLuchaAssignments(invoiceId: string): Promise<boolean> {
  const assignments = await db
    .select({ luchaPropertyId: directAssignmentsTable.luchaPropertyId })
    .from(directInvoiceJobsTable)
    .innerJoin(directAssignmentsTable, eq(directInvoiceJobsTable.assignmentId, directAssignmentsTable.id))
    .where(eq(directInvoiceJobsTable.invoiceId, invoiceId));
  const luchaCount = assignments.filter(assignment => assignment.luchaPropertyId).length;
  return luchaCount > 0 && luchaCount < assignments.length;
}

// ── GET /api/proof/invoice/:token ─────────────────────────────────────────────
// Public, revocation-aware proof page containing every job on an invoice.

router.get("/invoice/:token", async (req, res) => {
  const token = Array.isArray(req.params.token) ? req.params.token[0] : req.params.token;
  const tokenRow = await resolveInvoiceToken(token);
  if (!tokenRow) { res.status(404).json({ error: "Proof not found" }); return; }
  if (tokenRow.revokedAt) { res.status(410).json({ error: "Proof unavailable", revoked: true }); return; }
  if (!await authorizeInvoiceProof(req, res, tokenRow.invoiceId)) return;

  const [invoice] = await db
    .select({
      invoiceNumber: directInvoicesTable.invoiceNumber,
      invoiceDate: directInvoicesTable.invoiceDate,
      proofOfWorkPdfStorageKey: directInvoicesTable.proofOfWorkPdfStorageKey,
      status: directInvoicesTable.status,
      providerName: providerProfilesTable.displayName,
      providerCompanyName: providerProfilesTable.companyName,
      clientOrgName: directClientOrganizationsTable.name,
      clientOrgId: directInvoicesTable.clientOrgId,
    })
    .from(directInvoicesTable)
    .leftJoin(providerProfilesTable, eq(directInvoicesTable.providerId, providerProfilesTable.id))
    .leftJoin(directClientOrganizationsTable, eq(directInvoicesTable.clientOrgId, directClientOrganizationsTable.id))
    .where(eq(directInvoicesTable.id, tokenRow.invoiceId))
    .limit(1);
  if (!invoice || !PUBLIC_INVOICE_PROOF_STATUSES.includes(invoice.status)) { res.status(404).json({ error: "Proof not found" }); return; }
  const jobs = await db
    .select({
      assignmentId: directAssignmentsTable.id,
      assignmentNumber: directAssignmentsTable.assignmentNumber,
      propertyName: directAssignmentsTable.propertyName,
      title: directAssignmentsTable.title,
      completionDescription: directAssignmentsTable.completionDescription,
      completionDate: directAssignmentsTable.completionDate,
      mediaJson: directAssignmentsTable.mediaJson,
      completionImagesJson: directAssignmentsTable.completionImagesJson,
      providerName: providerProfilesTable.displayName,
      providerCompanyName: providerProfilesTable.companyName,
      luchaPropertyId: directAssignmentsTable.luchaPropertyId,
      assignmentProofToken: directProofTokensTable.token,
      assignmentProofRevokedAt: directProofTokensTable.revokedAt,
      operationalStatusLabel: directOperationalSnapshotsTable.statusLabel,
      operationalOccupancy: directOperationalSnapshotsTable.occupancy,
      operationalServiceWindow: directOperationalSnapshotsTable.serviceWindow,
      operationalCapturedAt: directOperationalSnapshotsTable.capturedAt,
    })
    .from(directInvoiceJobsTable)
    .innerJoin(directAssignmentsTable, eq(directInvoiceJobsTable.assignmentId, directAssignmentsTable.id))
    .leftJoin(providerProfilesTable, eq(directAssignmentsTable.assignedProviderId, providerProfilesTable.id))
    .leftJoin(directProofTokensTable, eq(directProofTokensTable.assignmentId, directAssignmentsTable.id))
    .leftJoin(directOperationalSnapshotsTable, eq(directOperationalSnapshotsTable.assignmentId, directAssignmentsTable.id))
    .where(eq(directInvoiceJobsTable.invoiceId, tokenRow.invoiceId))
    .orderBy(directInvoiceJobsTable.createdAt);
  const activeProviders = jobs.some(job => !!job.luchaPropertyId)
    ? await getActiveLuchaProviders(invoice.clientOrgId)
    : [];

  const serializedJobs = await Promise.all(jobs.map(async job => {
    const activeToken = job.assignmentProofToken && !job.assignmentProofRevokedAt
      ? job.assignmentProofToken
      : null;
    const [before, after, videos] = activeToken
      ? await Promise.all([
          resolveValidatedPhotoUrls(job.assignmentId, job.mediaJson),
          resolveValidatedPhotoUrls(job.assignmentId, job.completionImagesJson),
          resolveValidatedVideoUrls(job.assignmentId, job.completionImagesJson),
        ])
      : [[], [], []];

    return {
      assignmentNumber: job.assignmentNumber,
      propertyName: job.propertyName,
      title: job.title ?? null,
      completionDescription: job.completionDescription ?? null,
      serviceDate: job.completionDate ?? null,
      providerName: job.providerName ?? null,
      providerCompanyName: job.providerCompanyName?.trim() || job.providerName || null,
      operationalSnapshot: job.operationalStatusLabel ? {
        statusLabel: job.operationalStatusLabel,
        occupancy: job.operationalOccupancy,
        serviceWindow: job.operationalServiceWindow,
        capturedAt: job.operationalCapturedAt,
      } : null,
      proofUrl: activeToken ? `/proof/${activeToken}` : null,
      beforePhotos: activeToken ? proofMedia(activeToken, "before", before.length) : [],
      afterPhotos: activeToken ? proofMedia(activeToken, "after", after.length) : [],
      videos: activeToken ? proofMedia(activeToken, "video", videos.length) : [],
    };
  }));

  res.json({
    invoiceNumber: invoice.invoiceNumber ?? null,
    invoiceDate: invoice.invoiceDate ?? null,
    providerName: invoice.providerName ?? null,
    providerCompanyName: invoice.providerCompanyName?.trim() || invoice.providerName || null,
    clientOrgName: invoice.clientOrgName ?? null,
    activeProviders,
    pdfProxyUrl: invoice.proofOfWorkPdfStorageKey ? `/api/proof/invoice/${encodeURIComponent(token)}/pdf` : null,
    jobs: serializedJobs,
  });
});

// ── GET /api/proof/invoice/:token/pdf ─────────────────────────────────────────

router.get("/invoice/:token/pdf", async (req, res) => {
  const token = Array.isArray(req.params.token) ? req.params.token[0] : req.params.token;
  const tokenRow = await resolveInvoiceToken(token);
  if (!tokenRow) { res.status(404).json({ error: "Proof not found" }); return; }
  if (tokenRow.revokedAt) { res.status(410).json({ error: "Proof unavailable", revoked: true }); return; }
  if (!await authorizeInvoiceProof(req, res, tokenRow.invoiceId)) return;

  const [invoice] = await db
    .select({
      proofOfWorkPdfStorageKey: directInvoicesTable.proofOfWorkPdfStorageKey,
      invoiceNumber: directInvoicesTable.invoiceNumber,
      status: directInvoicesTable.status,
    })
    .from(directInvoicesTable)
    .where(eq(directInvoicesTable.id, tokenRow.invoiceId))
    .limit(1);
  if (!invoice?.proofOfWorkPdfStorageKey || !PUBLIC_INVOICE_PROOF_STATUSES.includes(invoice.status)) { res.status(404).json({ error: "Proof PDF not available" }); return; }

  try {
    const file = await objectStorageService.getObjectEntityFile(invoice.proofOfWorkPdfStorageKey);
    const [downloaded] = await file.download();
    const today = new Date().toISOString().slice(0, 10);
    const filename = invoice.invoiceNumber ? `proof-${invoice.invoiceNumber}-${today}.pdf` : `proof-${today}.pdf`;
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.send(downloaded);
  } catch {
    res.status(502).json({ error: "Unable to retrieve PDF" });
  }
});

// ── GET /api/proof/:token ─────────────────────────────────────────────────────

router.get("/:token", async (req, res) => {
  const { token } = req.params;
  const tokenRow = await resolveToken(token);

  if (!tokenRow) { res.status(404).json({ error: "Proof not found" }); return; }
  if (tokenRow.revokedAt) { res.status(410).json({ error: "Proof unavailable", revoked: true }); return; }

  const { assignmentId } = tokenRow;
  const [accessAssignment] = await db
    .select({
      luchaPropertyId: directAssignmentsTable.luchaPropertyId,
      assignedProviderId: directAssignmentsTable.assignedProviderId,
    })
    .from(directAssignmentsTable)
    .where(eq(directAssignmentsTable.id, assignmentId))
    .limit(1);
  if (!accessAssignment) { res.status(404).json({ error: "Proof not found" }); return; }
  if (!await authorizeProofAssignments(req, res, [accessAssignment])) return;

  // Load assignment + org + provider (non-sensitive fields only)
  const [row] = await db
    .select({
      assignmentNumber: directAssignmentsTable.assignmentNumber,
      propertyName: directAssignmentsTable.propertyName,
      title: directAssignmentsTable.title,
      description: directAssignmentsTable.description,
      completionDate: directAssignmentsTable.completionDate,
      completionDescription: directAssignmentsTable.completionDescription,
      mediaJson: directAssignmentsTable.mediaJson,
      completionImagesJson: directAssignmentsTable.completionImagesJson,
      orgName: directClientOrganizationsTable.name,
      providerDisplayName: providerProfilesTable.displayName,
      providerCompanyName: providerProfilesTable.companyName,
      clientOrgId: directAssignmentsTable.clientOrgId,
    })
    .from(directAssignmentsTable)
    .leftJoin(
      directClientOrganizationsTable,
      eq(directAssignmentsTable.clientOrgId, directClientOrganizationsTable.id),
    )
    .leftJoin(
      providerProfilesTable,
      eq(directAssignmentsTable.assignedProviderId, providerProfilesTable.id),
    )
    .where(eq(directAssignmentsTable.id, assignmentId))
    .limit(1);

  if (!row) { res.status(404).json({ error: "Proof not found" }); return; }
  const [operationalSnapshot] = await db.select({
    statusLabel: directOperationalSnapshotsTable.statusLabel,
    occupancy: directOperationalSnapshotsTable.occupancy,
    serviceWindow: directOperationalSnapshotsTable.serviceWindow,
    capturedAt: directOperationalSnapshotsTable.capturedAt,
  }).from(directOperationalSnapshotsTable)
    .where(eq(directOperationalSnapshotsTable.assignmentId, assignmentId))
    .limit(1);
  const activeProviders = accessAssignment.luchaPropertyId
    ? await getActiveLuchaProviders(row.clientOrgId)
    : [];

  // Check whether a proof-of-work PDF exists for this assignment's invoice.
  // Wrapped in try/catch: a query failure must never crash the proof page — the
  // PDF download button is optional and is simply hidden when unavailable.
  let hasPdf = false;
  try {
    const [invoiceRow] = await db
      .select({
        id: directInvoicesTable.id,
        proofOfWorkPdfStorageKey: directInvoicesTable.proofOfWorkPdfStorageKey,
      })
      .from(directInvoiceJobsTable)
      .innerJoin(directInvoicesTable, eq(directInvoiceJobsTable.invoiceId, directInvoicesTable.id))
      .where(eq(directInvoiceJobsTable.assignmentId, assignmentId))
      .limit(1);
    hasPdf = !!invoiceRow?.proofOfWorkPdfStorageKey
      && !await invoiceHasMixedLuchaAssignments(invoiceRow.id);
  } catch {
    hasPdf = false;
  }

  // Resolve all three media lists in parallel
  const [beforePhotoUrls, afterPhotoUrls, videoUrls] = await Promise.all([
    resolveValidatedPhotoUrls(assignmentId, row.mediaJson),
    resolveValidatedPhotoUrls(assignmentId, row.completionImagesJson),
    resolveValidatedVideoUrls(assignmentId, row.completionImagesJson),
  ]);

  const enc = (s: string) => encodeURIComponent(s);

  const beforePhotos = beforePhotoUrls.map((_, i) => ({
    label: `Before ${i + 1}`,
    proxyUrl: `/api/proof/${enc(token)}/photo/before/${i}`,
  }));

  const afterPhotos = afterPhotoUrls.map((_, i) => ({
    label: `After ${i + 1}`,
    proxyUrl: `/api/proof/${enc(token)}/photo/after/${i}`,
  }));

  const videos = videoUrls.map((_, i) => ({
    label: `Video ${i + 1}`,
    proxyUrl: `/api/proof/${enc(token)}/video/${i}`,
  }));

  res.json({
    assignmentNumber: row.assignmentNumber,
    propertyName: row.propertyName,
    title: row.title ?? null,
    description: row.description ?? null,
    completionDescription: row.completionDescription ?? null,
    serviceDate: row.completionDate ?? null,
    orgName: row.orgName ?? null,
    providerName: row.providerDisplayName ?? null,
    providerCompanyName: row.providerCompanyName?.trim() || row.providerDisplayName || null,
    activeProviders,
    operationalSnapshot: operationalSnapshot ?? null,
    pdfProxyUrl: hasPdf ? `/api/proof/${enc(token)}/pdf` : null,
    beforePhotos,
    afterPhotos,
    videos,
  });
});

// ── GET /api/proof/:token/pdf ─────────────────────────────────────────────────
// Revocation-aware proof-of-work PDF proxy.
// Validates the token, finds the finalized invoice for this assignment,
// and streams the PDF with Content-Disposition: attachment.

router.get("/:token/pdf", async (req, res) => {
  const { token } = req.params;
  const tokenRow = await resolveToken(token);

  if (!tokenRow) { res.status(404).json({ error: "Proof not found" }); return; }
  if (tokenRow.revokedAt) { res.status(410).json({ error: "Proof unavailable", revoked: true }); return; }

  const { assignmentId } = tokenRow;
  const [accessAssignment] = await db
    .select({
      luchaPropertyId: directAssignmentsTable.luchaPropertyId,
      assignedProviderId: directAssignmentsTable.assignedProviderId,
    })
    .from(directAssignmentsTable)
    .where(eq(directAssignmentsTable.id, assignmentId))
    .limit(1);
  if (!accessAssignment) { res.status(404).json({ error: "Proof not found" }); return; }
  if (!await authorizeProofAssignments(req, res, [accessAssignment])) return;

  const [invoiceRow] = await db
    .select({
      id: directInvoicesTable.id,
      proofOfWorkPdfStorageKey: directInvoicesTable.proofOfWorkPdfStorageKey,
      invoiceNumber: directInvoicesTable.invoiceNumber,
    })
    .from(directInvoiceJobsTable)
    .innerJoin(directInvoicesTable, eq(directInvoiceJobsTable.invoiceId, directInvoicesTable.id))
    .where(eq(directInvoiceJobsTable.assignmentId, assignmentId))
    .limit(1);

  if (!invoiceRow?.proofOfWorkPdfStorageKey || await invoiceHasMixedLuchaAssignments(invoiceRow.id)) {
    res.status(404).json({ error: "Proof PDF not available" }); return;
  }

  try {
    const file = await objectStorageService.getObjectEntityFile(invoiceRow.proofOfWorkPdfStorageKey);
    const [downloaded] = await file.download();
    const today = new Date().toISOString().slice(0, 10);
    const filename = invoiceRow.invoiceNumber
      ? `proof-${invoiceRow.invoiceNumber}-${today}.pdf`
      : `proof-${today}.pdf`;
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.send(downloaded);
  } catch {
    res.status(502).json({ error: "Unable to retrieve PDF" });
  }
});

// ── GET /api/proof/:token/photo/:section/:index ───────────────────────────────
// Revocation-aware photo proxy. section = "before" | "after".

router.get("/:token/photo/:section/:index", async (req, res) => {
  const { token, section, index } = req.params;

  if (section !== "before" && section !== "after") {
    res.status(400).json({ error: "Invalid section — must be 'before' or 'after'" }); return;
  }

  const tokenRow = await resolveToken(token);
  if (!tokenRow) { res.status(404).json({ error: "Proof not found" }); return; }
  if (tokenRow.revokedAt) { res.status(410).json({ error: "Proof unavailable", revoked: true }); return; }

  const { assignmentId } = tokenRow;
  const [accessAssignment] = await db
    .select({
      luchaPropertyId: directAssignmentsTable.luchaPropertyId,
      assignedProviderId: directAssignmentsTable.assignedProviderId,
    })
    .from(directAssignmentsTable)
    .where(eq(directAssignmentsTable.id, assignmentId))
    .limit(1);
  if (!accessAssignment) { res.status(404).json({ error: "Proof not found" }); return; }
  if (!await authorizeProofAssignments(req, res, [accessAssignment])) return;
  const photoIndex = parseInt(index, 10);
  if (isNaN(photoIndex) || photoIndex < 0) {
    res.status(400).json({ error: "Invalid photo index" }); return;
  }

  const [row] = await db
    .select({
      mediaJson: directAssignmentsTable.mediaJson,
      completionImagesJson: directAssignmentsTable.completionImagesJson,
    })
    .from(directAssignmentsTable)
    .where(eq(directAssignmentsTable.id, assignmentId))
    .limit(1);

  if (!row) { res.status(404).json({ error: "Assignment not found" }); return; }

  const json = section === "before" ? row.mediaJson : row.completionImagesJson;
  const photoUrls = await resolveValidatedPhotoUrls(assignmentId, json);

  if (photoIndex >= photoUrls.length) {
    res.status(404).json({ error: "Photo not found" }); return;
  }

  const storagePath = photoUrls[photoIndex];
  try {
    const signedUrl = await objectStorageService.getSignedDownloadURL(storagePath, 60);
    res.redirect(302, signedUrl);
  } catch {
    res.status(502).json({ error: "Unable to retrieve photo" });
  }
});

// ── GET /api/proof/:token/video/:index ────────────────────────────────────────
// Revocation-aware per-video proxy. Validates token + checks revocation on every
// request, then issues a 60 s signed URL redirect. This means:
//   - Revocation is immediately effective (no stored signed URL survives revocation)
//   - Only upload-token-validated, assignment-scoped video objects can be signed

router.get("/:token/video/:index", async (req, res) => {
  const { token, index } = req.params;
  const tokenRow = await resolveToken(token);

  if (!tokenRow) { res.status(404).json({ error: "Proof not found" }); return; }
  if (tokenRow.revokedAt) { res.status(410).json({ error: "Proof unavailable", revoked: true }); return; }

  const { assignmentId } = tokenRow;
  const [accessAssignment] = await db
    .select({
      luchaPropertyId: directAssignmentsTable.luchaPropertyId,
      assignedProviderId: directAssignmentsTable.assignedProviderId,
    })
    .from(directAssignmentsTable)
    .where(eq(directAssignmentsTable.id, assignmentId))
    .limit(1);
  if (!accessAssignment) { res.status(404).json({ error: "Proof not found" }); return; }
  if (!await authorizeProofAssignments(req, res, [accessAssignment])) return;
  const videoIndex = parseInt(index, 10);
  if (isNaN(videoIndex) || videoIndex < 0) {
    res.status(400).json({ error: "Invalid video index" }); return;
  }

  const [row] = await db
    .select({ completionImagesJson: directAssignmentsTable.completionImagesJson })
    .from(directAssignmentsTable)
    .where(eq(directAssignmentsTable.id, assignmentId))
    .limit(1);

  if (!row) { res.status(404).json({ error: "Assignment not found" }); return; }

  const videoUrls = await resolveValidatedVideoUrls(assignmentId, row.completionImagesJson);
  if (videoIndex >= videoUrls.length) {
    res.status(404).json({ error: "Video not found" }); return;
  }

  const storagePath = videoUrls[videoIndex];
  try {
    const signedUrl = await objectStorageService.getSignedDownloadURL(storagePath, 60);
    res.redirect(302, signedUrl);
  } catch {
    res.status(502).json({ error: "Unable to retrieve video" });
  }
});

export default router;
