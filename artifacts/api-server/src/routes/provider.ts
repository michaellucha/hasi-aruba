import { Router } from "express";
import { db, providerProfilesTable, providerServicesTable, providerAreasTable, requestProviderInvitesTable, providerResponsesTable, customerRequestsTable, jobsTable, jobStatusHistoryTable, reviewsTable, invoicesTable, invoiceSequenceTable, monthlyStatementsTable, statementItemsTable, providerFeeEntriesTable, requestStatusHistoryTable, platformSettingsTable, pricingTiersTable, serviceCategoriesTable, arubaAreasTable, requestMediaTable, providerWorkPhotosTable, mediaUploadTokensTable, providerAgreementsTable, antiBypassResponsesTable } from "@workspace/db";
import { AGREEMENT_VERSION } from "../lib/agreement";
import { eq, and, desc, sql, avg, count, sum, isNull, gt, or } from "drizzle-orm";
import { requireAuth, type AuthenticatedRequest } from "../lib/auth";
import { generateId, generateSecureToken } from "../lib/tokens";
import { calculatePricingBreakdown } from "../lib/pricing";
import { autoPublishResponse } from "../lib/autoPublish";
import { triggerGeneralRelease } from "../lib/autoRelease";
import { sendEmail, completionConfirmationEmail, antiBypassQuestionEmail, inspectionCompletedEmail } from "../lib/email";
import { logAudit } from "../lib/audit";
import { notify, notifyAdmin, notifyCustomersByRequest } from "../lib/notify";

const router = Router();

// All provider routes require provider auth
router.use(requireAuth("provider"));

function providerId(req: Express.Request): string {
  return (req as AuthenticatedRequest).auth.providerId ?? "";
}

// GET /api/provider/dashboard/overview — dashboard stats (used by provider dashboard page)
router.get("/dashboard/overview", async (req, res) => {
  const pid = providerId(req);
  const [profile] = await db.select().from(providerProfilesTable).where(eq(providerProfilesTable.id, pid)).limit(1);
  if (!profile) { res.status(404).json({ error: "Provider not found" }); return; }

  const [ratingRow, jobRow, inviteTotal, inviteResponded, newInvitesRow, unbilledRow] = await Promise.all([
    db.select({ avg: avg(reviewsTable.overallRating), cnt: count() })
      .from(reviewsTable).where(and(eq(reviewsTable.providerId, pid), eq(reviewsTable.isHidden, false))),
    db.select({ total: count(), completed: sql<number>`count(*) filter (where status = 'completed')` })
      .from(jobsTable).where(eq(jobsTable.providerId, pid)),
    db.select({ cnt: count() }).from(requestProviderInvitesTable).where(eq(requestProviderInvitesTable.providerId, pid)),
    db.select({ cnt: count() }).from(providerResponsesTable).where(eq(providerResponsesTable.providerId, pid)),
    db.select({ cnt: count() }).from(requestProviderInvitesTable)
      .where(and(eq(requestProviderInvitesTable.providerId, pid), eq(requestProviderInvitesTable.status, "pending"))),
    db.select({ total: sql<number>`COALESCE(SUM(amount_awg), 0)` })
      .from(providerFeeEntriesTable).where(and(eq(providerFeeEntriesTable.providerId, pid), eq(providerFeeEntriesTable.isBilled, false))),
  ]);

  const totalInvites = inviteTotal[0]?.cnt ?? 0;
  const responded = inviteResponded[0]?.cnt ?? 0;
  const responseRate = totalInvites > 0 ? Math.round((responded / totalInvites) * 100) : 0;

  // Next statement = 1st of next month
  const now = new Date();
  const nextStatement = new Date(now.getFullYear(), now.getMonth() + 1, 1);
  const nextStatementDate = nextStatement.toISOString().slice(0, 10);

  res.json({
    requestsReceived: totalInvites,
    responseRate,
    jobsSelected: jobRow[0]?.total ?? 0,
    completedJobs: jobRow[0]?.completed ?? 0,
    averageRating: ratingRow[0]?.avg ? parseFloat(Number(ratingRow[0].avg).toFixed(2)) : null,
    pendingBalanceAwg: Math.round(Number(unbilledRow[0]?.total ?? 0) * 100) / 100,
    nextStatementDate,
    newInvites: newInvitesRow[0]?.cnt ?? 0,
  });
});

// GET /api/provider/me — profile + summary
router.get("/me", async (req, res) => {
  const pid = providerId(req);
  const [profile] = await db.select().from(providerProfilesTable).where(eq(providerProfilesTable.id, pid)).limit(1);
  if (!profile) { res.status(404).json({ error: "Provider not found" }); return; }

  const [stats] = await db.select({ avg: avg(reviewsTable.overallRating), count: count() })
    .from(reviewsTable).where(and(eq(reviewsTable.providerId, pid), eq(reviewsTable.isHidden, false)));
  const [jobStats] = await db.select({ total: count(), completed: sql<number>`count(*) filter (where status = 'completed')` }).from(jobsTable).where(eq(jobsTable.providerId, pid));
  const newInvites = await db.select({ count: count() }).from(requestProviderInvitesTable).where(and(eq(requestProviderInvitesTable.providerId, pid), eq(requestProviderInvitesTable.status, "pending")));

  res.json({
    id: profile.id,
    displayName: profile.displayName,
    status: profile.status,
    badges: {
      emailVerified: profile.badgeEmailVerified,
      phoneVerified: profile.badgePhoneVerified,
      identityVerified: profile.badgeIdentityVerified,
      businessRegVerified: profile.badgeBusinessRegVerified,
      certificationVerified: profile.badgeCertificationVerified,
      hasiPreferred: profile.badgeHasiPreferred,
    },
    isFoundingProvider: profile.isFoundingProvider,
    foundingJobsRemaining: Math.max(0, 2 - profile.foundingJobsUsed),
    averageRating: stats?.avg ? parseFloat(Number(stats.avg).toFixed(2)) : null,
    reviewCount: stats?.count ?? 0,
    requestsReceived: jobStats?.total ?? 0,
    jobsSelected: jobStats?.total ?? 0,
    completedJobs: jobStats?.completed ?? 0,
    newInvites: newInvites[0]?.count ?? 0,
  });
});

// GET /api/provider/me/profile
router.get("/me/profile", async (req, res) => {
  const pid = providerId(req);
  const [profile] = await db.select().from(providerProfilesTable).where(eq(providerProfilesTable.id, pid)).limit(1);
  if (!profile) { res.status(404).json({ error: "Profile not found" }); return; }
  const services = await db.select().from(providerServicesTable).where(eq(providerServicesTable.providerId, pid));
  const areas = await db.select().from(providerAreasTable).where(eq(providerAreasTable.providerId, pid));
  res.json({ ...profile, categoriesServed: services.map(s => s.categoryId), areasServed: areas.map(a => a.areaId) });
});

// PATCH /api/provider/me/profile
router.patch("/me/profile", async (req, res) => {
  const pid = providerId(req);
  const { categoriesServed, areasServed, ...rest } = req.body;
  const allowed = ["displayName", "bio", "logoUrl", "whatsapp", "address", "languages", "minimumCallout", "inspectionPolicy", "inspectionFee", "quotesFromPhotos", "isPaused", "isCompany", "legalName"];
  const updates: Record<string, unknown> = {};
  for (const key of allowed) { if (rest[key] !== undefined) updates[key] = rest[key]; }
  if (Object.keys(updates).length > 0) {
    await db.update(providerProfilesTable).set(updates).where(eq(providerProfilesTable.id, pid));
  }
  if (Array.isArray(categoriesServed)) {
    await db.delete(providerServicesTable).where(eq(providerServicesTable.providerId, pid));
    if (categoriesServed.length > 0) await db.insert(providerServicesTable).values(categoriesServed.map((cid: string) => ({ id: generateId(), providerId: pid, categoryId: cid })));
  }
  if (Array.isArray(areasServed)) {
    await db.delete(providerAreasTable).where(eq(providerAreasTable.providerId, pid));
    if (areasServed.length > 0) await db.insert(providerAreasTable).values(areasServed.map((aid: string) => ({ id: generateId(), providerId: pid, areaId: aid })));
    // "Anywhere in Aruba" (area-012) is the UI's wildcard selection — sync the matcher flag.
    const servesAll = (areasServed as string[]).includes("area-012");
    await db.update(providerProfilesTable).set({ servesAllAruba: servesAll }).where(eq(providerProfilesTable.id, pid));
  }
  const [updated] = await db.select().from(providerProfilesTable).where(eq(providerProfilesTable.id, pid)).limit(1);
  res.json(updated);
});

// POST /api/provider/me/upload-url — provider-authenticated presigned upload URL for work photos
router.post("/me/upload-url", async (req, res) => {
  const { ObjectStorageService } = await import("../lib/objectStorage");
  const storageSvc = new ObjectStorageService();
  const { name, size, contentType } = req.body as { name?: string; size?: number; contentType?: string };
  if (!name || !size || !contentType) {
    res.status(400).json({ error: "name, size, and contentType are required" }); return;
  }
  const ALLOWED_IMAGE_TYPES = new Set(["image/jpeg", "image/jpg", "image/png", "image/webp", "image/gif", "image/heic", "image/heif"]);
  const mimeBase = contentType.split(";")[0].trim().toLowerCase();
  if (!ALLOWED_IMAGE_TYPES.has(mimeBase)) {
    res.status(400).json({ error: "Only image files are accepted (JPEG, PNG, WebP, GIF, HEIC)" }); return;
  }
  if (!Number.isFinite(size) || size <= 0 || size > 10 * 1024 * 1024) {
    res.status(400).json({ error: "File size must be between 1 byte and 10 MB" }); return;
  }
  const uploadURL = await storageSvc.getObjectEntityUploadURL();
  const objectPath = storageSvc.normalizeObjectEntityPath(uploadURL);
  const tokenId = generateId();
  const expiresAt = new Date(Date.now() + 2 * 60 * 60 * 1000);
  await db.insert(mediaUploadTokensTable).values({ id: tokenId, objectPath, contentType: mimeBase, sizeBytes: size, expiresAt });
  res.json({ uploadURL, objectPath, uploadTokenId: tokenId });
});

// GET /api/provider/me/work-photos
router.get("/me/work-photos", async (req, res) => {
  const pid = providerId(req);
  const photos = await db.select().from(providerWorkPhotosTable)
    .where(eq(providerWorkPhotosTable.providerId, pid))
    .orderBy(providerWorkPhotosTable.createdAt);
  res.json(photos);
});

// POST /api/provider/me/work-photos — add a work photo (max 5)
router.post("/me/work-photos", async (req, res) => {
  const pid = providerId(req);
  const { url, caption, uploadTokenId } = req.body as { url?: string; caption?: string; uploadTokenId?: string };
  if (!url) { res.status(400).json({ error: "url is required" }); return; }
  if (!uploadTokenId) { res.status(400).json({ error: "uploadTokenId is required" }); return; }

  // Validate the upload token: must exist, match the submitted path, be unexpired, and not yet used
  const [token] = await db.select().from(mediaUploadTokensTable)
    .where(eq(mediaUploadTokensTable.id, uploadTokenId))
    .limit(1);
  if (!token) { res.status(400).json({ error: "Invalid upload token" }); return; }
  if (token.objectPath !== url) { res.status(400).json({ error: "Upload token does not match the submitted path" }); return; }
  if (token.usedAt) { res.status(400).json({ error: "Upload token has already been used" }); return; }
  if (new Date(token.expiresAt) < new Date()) { res.status(400).json({ error: "Upload token has expired" }); return; }

  // Fetch actual object metadata from storage — enforces image-only and size limits
  // on the real stored bytes, not just client-declared values.
  const { ObjectStorageService, ObjectNotFoundError } = await import("../lib/objectStorage");
  const storageSvc = new ObjectStorageService();
  const ALLOWED_IMAGE_TYPES = new Set(["image/jpeg", "image/jpg", "image/png", "image/webp", "image/gif", "image/heic", "image/heif"]);
  const MAX_FILE_SIZE = 10 * 1024 * 1024;

  let actualContentType: string;
  let actualSize: number;
  try {
    const meta = await storageSvc.getObjectEntityMetadata(url);
    actualContentType = meta.contentType.split(";")[0].trim().toLowerCase();
    actualSize = meta.size;
  } catch (e) {
    if (e instanceof ObjectNotFoundError) {
      res.status(400).json({ error: "Uploaded file not found in storage" }); return;
    }
    throw e;
  }
  if (!ALLOWED_IMAGE_TYPES.has(actualContentType)) {
    res.status(400).json({ error: "Stored file is not an allowed image type" }); return;
  }
  if (actualSize > MAX_FILE_SIZE) {
    res.status(400).json({ error: "Stored file exceeds the 10 MB limit" }); return;
  }

  // Atomically claim the token using SQL conditions (prevents concurrent replay)
  const claimed = await db.update(mediaUploadTokensTable)
    .set({ usedAt: new Date() })
    .where(and(
      eq(mediaUploadTokensTable.id, uploadTokenId),
      sql`${mediaUploadTokensTable.usedAt} IS NULL`,
      sql`${mediaUploadTokensTable.expiresAt} > NOW()`,
      eq(mediaUploadTokensTable.objectPath, url),
    ))
    .returning({ id: mediaUploadTokensTable.id });
  if (claimed.length === 0) {
    res.status(400).json({ error: "Upload token is invalid, expired, already used, or path mismatch" }); return;
  }

  // Enforce max photo count and insert inside a transaction to prevent races
  let photo: typeof providerWorkPhotosTable.$inferSelect;
  try {
    [photo] = await db.transaction(async (tx) => {
      const [countRow] = await tx.select({ count: count() }).from(providerWorkPhotosTable).where(eq(providerWorkPhotosTable.providerId, pid));
      if ((countRow?.count ?? 0) >= 5) throw Object.assign(new Error("Maximum 5 work photos allowed"), { httpStatus: 400 });
      return tx.insert(providerWorkPhotosTable).values({ id: generateId(), providerId: pid, url, caption: caption ?? null }).returning();
    });
  } catch (e: unknown) {
    const err = e as { httpStatus?: number; message?: string };
    if (err.httpStatus === 400) { res.status(400).json({ error: err.message }); return; }
    throw e;
  }
  res.json(photo);
});

// DELETE /api/provider/me/work-photos/:photoId
router.delete("/me/work-photos/:photoId", async (req, res) => {
  const pid = providerId(req);
  const { photoId } = req.params;
  const [photo] = await db.select().from(providerWorkPhotosTable)
    .where(and(eq(providerWorkPhotosTable.id, photoId), eq(providerWorkPhotosTable.providerId, pid))).limit(1);
  if (!photo) { res.status(404).json({ error: "Photo not found" }); return; }
  await db.delete(providerWorkPhotosTable).where(eq(providerWorkPhotosTable.id, photoId));
  res.json({ ok: true });
});

// GET /api/provider/me/agreement-status — check whether the current provider has accepted the agreement
router.get("/me/agreement-status", async (req, res) => {
  const pid = providerId(req);
  const [agreement] = await db.select()
    .from(providerAgreementsTable)
    .where(eq(providerAgreementsTable.providerId, pid))
    .orderBy(desc(providerAgreementsTable.acceptedAt))
    .limit(1);
  res.json({
    accepted: !!agreement,
    version: agreement?.agreementVersion ?? null,
    currentVersion: AGREEMENT_VERSION,
    needsUpdate: !agreement || agreement.agreementVersion !== AGREEMENT_VERSION,
  });
});

// POST /api/provider/accept-agreement — record agreement acceptance (idempotent for same version)
router.post("/accept-agreement", async (req, res) => {
  const pid = providerId(req);
  const { language } = req.body as { language?: string };
  const [existing] = await db.select({ id: providerAgreementsTable.id })
    .from(providerAgreementsTable)
    .where(and(
      eq(providerAgreementsTable.providerId, pid),
      eq(providerAgreementsTable.agreementVersion, AGREEMENT_VERSION),
    ))
    .limit(1);
  if (existing) {
    res.json({ ok: true, version: AGREEMENT_VERSION, alreadyAccepted: true });
    return;
  }
  await db.insert(providerAgreementsTable).values({
    id: generateId(),
    providerId: pid,
    agreementVersion: AGREEMENT_VERSION,
    language: language === "es" ? "es" : "en",
    ipAddress: req.ip ?? null,
  });
  res.json({ ok: true, version: AGREEMENT_VERSION });
});

// GET /api/provider/invites — enriched with request context
router.get("/invites", async (req, res) => {
  const pid = providerId(req);
  const [agrCheck] = await db.select({ id: providerAgreementsTable.id })
    .from(providerAgreementsTable)
    .where(and(eq(providerAgreementsTable.providerId, pid), eq(providerAgreementsTable.agreementVersion, AGREEMENT_VERSION)))
    .limit(1);
  if (!agrCheck) { res.status(403).json({ error: "agreement_required", currentVersion: AGREEMENT_VERSION }); return; }
  const invites = await db.select().from(requestProviderInvitesTable)
    .where(eq(requestProviderInvitesTable.providerId, pid))
    .orderBy(desc(requestProviderInvitesTable.sentAt));

  const enriched = await Promise.all(invites.map(async (inv) => {
    const [req2] = await db.select({
      requestNumber: customerRequestsTable.requestNumber,
      title: customerRequestsTable.title,
      description: customerRequestsTable.description,
      categoryId: customerRequestsTable.categoryId,
      areaId: customerRequestsTable.areaId,
      earlyAccessExpiresAt: customerRequestsTable.earlyAccessExpiresAt,
    }).from(customerRequestsTable).where(eq(customerRequestsTable.id, inv.requestId)).limit(1);

    const [catRow] = req2?.categoryId
      ? await db.select({ name: serviceCategoriesTable.name }).from(serviceCategoriesTable).where(eq(serviceCategoriesTable.id, req2.categoryId)).limit(1)
      : [null];
    const [areaRow] = req2?.areaId
      ? await db.select({ name: arubaAreasTable.name }).from(arubaAreasTable).where(eq(arubaAreasTable.id, req2.areaId)).limit(1)
      : [null];

    return {
      ...inv,
      requestNumber: req2?.requestNumber ?? null,
      title: req2?.title ?? null,
      categoryName: catRow?.name ?? null,
      areaName: areaRow?.name ?? null,
      description: req2?.description ?? null,
      earlyAccessExpiresAt: req2?.earlyAccessExpiresAt?.toISOString() ?? null,
    };
  }));

  res.json(enriched);
});

// GET /api/provider/invites/:token — enriched with category/area names and photos
router.get("/invites/:token", async (req, res) => {
  const pid = providerId(req);
  const [agrCheck2] = await db.select({ id: providerAgreementsTable.id })
    .from(providerAgreementsTable)
    .where(and(eq(providerAgreementsTable.providerId, pid), eq(providerAgreementsTable.agreementVersion, AGREEMENT_VERSION)))
    .limit(1);
  if (!agrCheck2) { res.status(403).json({ error: "agreement_required", currentVersion: AGREEMENT_VERSION }); return; }
  const [invite] = await db.select().from(requestProviderInvitesTable)
    .where(eq(requestProviderInvitesTable.inviteToken, req.params.token)).limit(1);
  if (!invite || invite.providerId !== pid) { res.status(404).json({ error: "Invite not found" }); return; }

  const [request] = await db.select().from(customerRequestsTable)
    .where(eq(customerRequestsTable.id, invite.requestId)).limit(1);

  const [categoryRows, areaRows, photos] = await Promise.all([
    request?.categoryId
      ? db.select({ name: serviceCategoriesTable.name }).from(serviceCategoriesTable).where(eq(serviceCategoriesTable.id, request.categoryId)).limit(1)
      : Promise.resolve([]),
    request?.areaId
      ? db.select({ name: arubaAreasTable.name }).from(arubaAreasTable).where(eq(arubaAreasTable.id, request.areaId)).limit(1)
      : Promise.resolve([]),
    db.select({ id: requestMediaTable.id, url: requestMediaTable.url, mediaType: requestMediaTable.mediaType })
      .from(requestMediaTable).where(eq(requestMediaTable.requestId, invite.requestId)),
  ]);

  res.json({
    ...invite,
    categoryName: categoryRows[0]?.name ?? null,
    areaName: areaRows[0]?.name ?? null,
    photos,
    request: request ? {
      requestNumber: request.requestNumber, title: request.title, description: request.description,
      categoryId: request.categoryId, areaId: request.areaId, preferredDate: request.preferredDate,
      isFlexibleDate: request.isFlexibleDate, isUrgent: request.isUrgent, hasAccess: request.hasAccess,
      inspectionAccepted: request.inspectionAccepted, budgetAwg: request.budgetAwg,
    } : null,
  });
});

// POST /api/provider/invites/:token/respond
router.post("/invites/:token/respond", async (req, res) => {
  const pid = providerId(req);
  const [agrCheck3] = await db.select({ id: providerAgreementsTable.id })
    .from(providerAgreementsTable)
    .where(and(eq(providerAgreementsTable.providerId, pid), eq(providerAgreementsTable.agreementVersion, AGREEMENT_VERSION)))
    .limit(1);
  if (!agrCheck3) { res.status(403).json({ error: "agreement_required", currentVersion: AGREEMENT_VERSION }); return; }
  const [invite] = await db.select().from(requestProviderInvitesTable).where(eq(requestProviderInvitesTable.inviteToken, req.params.token)).limit(1);
  if (!invite || invite.providerId !== pid) { res.status(404).json({ error: "Invite not found" }); return; }

  const body = req.body as Record<string, unknown>;

  // ─── Discriminated validation ──────────────────────────────────────────────
  const VALID_TYPES = ["quote", "inspection", "decline", "clarification", "interested"] as const;
  type ValidType = typeof VALID_TYPES[number];
  const responseType = body.responseType as ValidType;

  if (!VALID_TYPES.includes(responseType)) {
    res.status(400).json({ error: "Invalid responseType", allowed: VALID_TYPES }); return;
  }

  const toStr = (v: unknown): string | null => typeof v === "string" && v.trim() ? v.trim() : null;

  // Strict monetary parser — rejects negative/malformed; null/undefined/empty → null (optional)
  const strictNum = (v: unknown, field: string): number | null => {
    if (v === null || v === undefined || v === "") return null;
    const n = Number(v);
    if (!isFinite(n) || n < 0) throw Object.assign(new Error(`${field} must be a non-negative number`), { httpStatus: 400 });
    return n;
  };

  const VALID_LINE_TYPES = ["labour", "materials", "additional", "discount"] as const;

  // Validates and recomputes each line item server-side; amountAwg is derived from qty × unitPrice,
  // not trusted from the client. Returns the validated items and the authoritative quote total.
  const validateAndComputeLineItems = (
    items: unknown,
  ): { lineItems: Array<{ type: string; description: string; qty: number; unitPrice: number; amountAwg: number }>; total: number } => {
    if (!Array.isArray(items) || items.length === 0) return { lineItems: [], total: 0 };
    const lineItems = items.map((item, i) => {
      if (typeof item !== "object" || !item) throw Object.assign(new Error(`lineItemsJson[${i}]: invalid format`), { httpStatus: 400 });
      const li = item as Record<string, unknown>;
      const desc = toStr(li.description);
      if (!desc) throw Object.assign(new Error(`lineItemsJson[${i}]: description is required`), { httpStatus: 400 });
      const lineType = typeof li.type === "string" ? li.type : "additional";
      if (!VALID_LINE_TYPES.includes(lineType as typeof VALID_LINE_TYPES[number])) {
        throw Object.assign(new Error(`lineItemsJson[${i}]: type must be one of: ${VALID_LINE_TYPES.join(", ")}`), { httpStatus: 400 });
      }
      const qty = Number(li.qty);
      if (!isFinite(qty) || qty <= 0) throw Object.assign(new Error(`lineItemsJson[${i}]: qty must be a positive number`), { httpStatus: 400 });
      const unitPrice = Number(li.unitPrice);
      if (!isFinite(unitPrice) || unitPrice < 0) throw Object.assign(new Error(`lineItemsJson[${i}]: unitPrice must be a non-negative number`), { httpStatus: 400 });
      // Compute amount server-side; client-supplied amountAwg is ignored
      const amountAwg = lineType === "discount" ? -(qty * unitPrice) : qty * unitPrice;
      return { type: lineType, description: desc, qty, unitPrice, amountAwg };
    });
    const total = lineItems.reduce((s, li) => s + li.amountAwg, 0);
    return { lineItems, total };
  };

  try {
    if (responseType === "quote") {
      if (!toStr(body.quoteTitle)) { res.status(400).json({ error: "quoteTitle is required for quote responses" }); return; }
      if (!toStr(body.earliestAvailability)) { res.status(400).json({ error: "earliestAvailability is required for quote responses" }); return; }
      strictNum(body.depositRequired, "depositRequired");
      if (!Array.isArray(body.lineItemsJson) || body.lineItemsJson.length === 0) {
        res.status(400).json({ error: "Quote responses must include at least one line item" }); return;
      }
      const { total: computedTotal } = validateAndComputeLineItems(body.lineItemsJson);
      if (computedTotal <= 0) {
        throw Object.assign(new Error("Computed quote total must be positive (discounts cannot reduce the total to zero or below)"), { httpStatus: 400 });
      }
    } else if (responseType === "inspection") {
      if (!toStr(body.clarificationMessage)) { res.status(400).json({ error: "clarificationMessage is required" }); return; }
      const validInspTypes = ["free", "paid", "deducted"];
      if (body.inspectionType && !validInspTypes.includes(body.inspectionType as string)) {
        res.status(400).json({ error: "inspectionType must be one of: free, paid, deducted" }); return;
      }
      strictNum(body.inspectionFee, "inspectionFee");
    } else if (responseType === "clarification") {
      if (!toStr(body.clarificationMessage)) { res.status(400).json({ error: "clarificationMessage is required" }); return; }
    } else if (responseType === "decline") {
      if (!toStr(body.declineReason)) { res.status(400).json({ error: "declineReason is required" }); return; }
    } else if (responseType === "interested") {
      // No required fields — provider signals interest without committing to quote/inspection
    }
  } catch (e: unknown) {
    const err = e as { httpStatus?: number; message?: string };
    res.status(err.httpStatus ?? 400).json({ error: err.message ?? "Validation error" }); return;
  }

  // ─── Transaction: two lifecycle paths ────────────────────────────────────────
  //
  // "interested" is NON-TERMINAL: the invite stays "pending" so the provider can
  // later submit a full quote, inspection, clarification, or decline.  We only
  // upsert the interested-signal row without claiming the invite.
  //
  // All other types are TERMINAL: any prior "interested" signal is deleted first,
  // then the invite is claimed atomically (status → "responded") and the response
  // is inserted.  The expiry check is included in the WHERE predicate so the
  // transition is atomic even if the invite expires mid-flight.
  try {
    const responseId = generateId();

    if (responseType === "interested") {
      // ── Non-terminal path: signal interest, keep invite pending ──────────
      await db.transaction(async (tx) => {
        // Validate invite is still pending (not yet terminally responded) and not expired
        const [invCheck] = await tx.select({ status: requestProviderInvitesTable.status, expiresAt: requestProviderInvitesTable.expiresAt })
          .from(requestProviderInvitesTable).where(eq(requestProviderInvitesTable.id, invite.id)).limit(1);
        const nowExpired = invCheck?.expiresAt && new Date(invCheck.expiresAt) < new Date();
        if (nowExpired) throw Object.assign(new Error("EXPIRED"), { httpStatus: 410 });
        if (invCheck?.status !== "pending") throw Object.assign(new Error("CONFLICT"), { httpStatus: 409 });

        // Upsert: replace any existing interested row (idempotent re-submission)
        await tx.delete(providerResponsesTable)
          .where(and(
            eq(providerResponsesTable.inviteId, invite.id),
            eq(providerResponsesTable.responseType, "interested"),
          ));

        await tx.insert(providerResponsesTable).values({
          id: responseId,
          requestId: invite.requestId,
          providerId: pid,
          inviteId: invite.id,
          responseType: "interested",
          status: "submitted",
          quoteTitle: null, lineItemsJson: "[]", totalClientPrice: null,
          whatsIncluded: null, whatsExcluded: null, earliestAvailability: null,
          estimatedDuration: null, paymentTerms: null, depositRequired: null,
          warrantyInfo: null, quoteExpiresAt: null, providerNotes: null,
          inspectionType: null, inspectionFee: null, clarificationMessage: null,
          declineReason: null, appointmentOptionsJson: null,
          estimatedHasiFee: null, estimatedProviderEarnings: null, pricingSnapshotJson: null,
        });
        // Invite intentionally left as "pending" — provider can still submit later
      });

    } else {
      // ── Terminal path: claim invite + insert response ─────────────────────
      await db.transaction(async (tx) => {
        // Delete any prior "interested" signal so we don't leave stale rows
        await tx.delete(providerResponsesTable)
          .where(and(
            eq(providerResponsesTable.inviteId, invite.id),
            eq(providerResponsesTable.responseType, "interested"),
          ));

        const claimed = await tx.update(requestProviderInvitesTable)
          .set({ status: "responded" })
          .where(and(
            eq(requestProviderInvitesTable.id, invite.id),
            eq(requestProviderInvitesTable.status, "pending"),
            or(isNull(requestProviderInvitesTable.expiresAt), gt(requestProviderInvitesTable.expiresAt, new Date())),
          ))
          .returning({ id: requestProviderInvitesTable.id });

        if (claimed.length === 0) {
          // Distinguish expired vs already-responded for a useful error
          const [check] = await tx.select({ status: requestProviderInvitesTable.status, expiresAt: requestProviderInvitesTable.expiresAt })
            .from(requestProviderInvitesTable).where(eq(requestProviderInvitesTable.id, invite.id)).limit(1);
          const expired = check?.expiresAt && new Date(check.expiresAt) < new Date();
          throw Object.assign(new Error(expired ? "EXPIRED" : "CONFLICT"), { httpStatus: expired ? 410 : 409 });
        }

        const { lineItems: validLineItems, total: computedTotal } = validateAndComputeLineItems(body.lineItemsJson);

        // Calculate and snapshot the Hasi platform fee at submission time.
        let estimatedHasiFee: number | null = null;
        let estimatedProviderEarnings: number | null = null;
        let pricingSnapshotJson: string | null = null;
        if (responseType === "quote" && computedTotal > 0) {
          try {
            const [settings] = await tx.select().from(platformSettingsTable).where(eq(platformSettingsTable.id, "singleton")).limit(1).catch(() => [null]);
            const configuredTiers = await tx.select().from(pricingTiersTable).catch(() => [] as typeof pricingTiersTable.$inferSelect[]);
            const useTiers = configuredTiers.length > 0 ? (configuredTiers as import("../lib/pricing").PricingTierConfig[]) : undefined;
            const feeCap = (settings as any)?.feeCap2500 ?? 500;
            const foundingEnabled = (settings as any)?.foundingProviderEnabled ?? true;
            const foundingFreeJobs = (settings as any)?.foundingProviderFreeJobs ?? 2;
            const [prov] = await tx.select({ isFoundingProvider: providerProfilesTable.isFoundingProvider, foundingJobsUsed: providerProfilesTable.foundingJobsUsed })
              .from(providerProfilesTable).where(eq(providerProfilesTable.id, pid)).limit(1);
            const foundingCtx = {
              isFoundingProvider: prov?.isFoundingProvider ?? false,
              foundingJobsUsed: prov?.foundingJobsUsed ?? 0,
              foundingJobsAllowed: foundingFreeJobs,
              foundingProviderEnabled: foundingEnabled,
            };
            const breakdown = calculatePricingBreakdown(computedTotal, useTiers, feeCap, foundingCtx);
            estimatedHasiFee = breakdown.hasiFee;
            estimatedProviderEarnings = breakdown.providerEarnings;
            pricingSnapshotJson = JSON.stringify(breakdown);
          } catch {
            // Non-fatal: store null, snapshot can be recalculated from pricing engine
          }
        }

        await tx.insert(providerResponsesTable).values({
          id: responseId,
          requestId: invite.requestId,
          providerId: pid,
          inviteId: invite.id,
          responseType,
          status: "submitted",
          quoteTitle: toStr(body.quoteTitle),
          lineItemsJson: validLineItems.length > 0 ? JSON.stringify(validLineItems) : "[]",
          totalClientPrice: computedTotal > 0 ? computedTotal : null,
          whatsIncluded: toStr(body.whatsIncluded),
          whatsExcluded: toStr(body.whatsExcluded),
          earliestAvailability: toStr(body.earliestAvailability),
          estimatedDuration: toStr(body.estimatedDuration),
          paymentTerms: toStr(body.paymentTerms),
          depositRequired: strictNum(body.depositRequired, "depositRequired"),
          warrantyInfo: toStr(body.warrantyInfo),
          quoteExpiresAt: toStr(body.quoteExpiresAt),
          providerNotes: toStr(body.providerNotes),
          inspectionType: toStr(body.inspectionType),
          inspectionFee: strictNum(body.inspectionFee, "inspectionFee"),
          clarificationMessage: toStr(body.clarificationMessage),
          declineReason: toStr(body.declineReason),
          appointmentOptionsJson: typeof body.appointmentOptionsJson === "string" ? body.appointmentOptionsJson : null,
          estimatedHasiFee,
          estimatedProviderEarnings,
          pricingSnapshotJson,
        });
      });
    }

    res.status(201).json({ responseId, message: "Response submitted" });
    // Auto-publish valid responses immediately — fire-and-forget, non-fatal
    if (responseType === "quote" || responseType === "inspection") {
      autoPublishResponse(responseId, invite.requestId, responseType).catch(() => {});
    }
    // Early-all-decline: if every early-access invite for this request has a decline
    // response, there's no point waiting for the window to expire — release now.
    if (responseType === "decline") {
      (async () => {
        try {
          const earlyInvites = await db.select({ id: requestProviderInvitesTable.id })
            .from(requestProviderInvitesTable)
            .where(and(
              eq(requestProviderInvitesTable.requestId, invite.requestId),
              eq(requestProviderInvitesTable.isEarlyAccess, true),
            ));
          if (earlyInvites.length === 0) return;
          // Check every early-access invite has a decline response
          for (const earlyInv of earlyInvites) {
            const [decResp] = await db.select({ id: providerResponsesTable.id })
              .from(providerResponsesTable)
              .where(and(
                eq(providerResponsesTable.inviteId, earlyInv.id),
                eq(providerResponsesTable.responseType, "decline"),
              ))
              .limit(1);
            if (!decResp) return; // at least one hasn't declined yet
          }
          // All preferred providers declined — release immediately
          await triggerGeneralRelease(invite.requestId);
        } catch { /* non-fatal */ }
      })();
    }
    } catch (e: unknown) {
      const err = e as { httpStatus?: number; message?: string };
      if (err.httpStatus === 410) { res.status(410).json({ error: "This invite has expired" }); return; }
    if (err.httpStatus === 409) { res.status(409).json({ error: "Invite already responded — concurrent submission rejected" }); return; }
    throw e;
  }
});

// GET /api/provider/responses — enriched with request context
router.get("/responses", async (req, res) => {
  const pid = providerId(req);
  const responses = await db.select().from(providerResponsesTable)
    .where(eq(providerResponsesTable.providerId, pid))
    .orderBy(desc(providerResponsesTable.createdAt));

  const enriched = await Promise.all(responses.map(async (r) => {
    const [req2] = await db.select({
      requestNumber: customerRequestsTable.requestNumber,
      categoryId: customerRequestsTable.categoryId,
      areaId: customerRequestsTable.areaId,
    }).from(customerRequestsTable).where(eq(customerRequestsTable.id, r.requestId)).limit(1);

    const [catRow] = req2?.categoryId
      ? await db.select({ name: serviceCategoriesTable.name }).from(serviceCategoriesTable).where(eq(serviceCategoriesTable.id, req2.categoryId)).limit(1)
      : [null];
    const [areaRow] = req2?.areaId
      ? await db.select({ name: arubaAreasTable.name }).from(arubaAreasTable).where(eq(arubaAreasTable.id, req2.areaId)).limit(1)
      : [null];

    return {
      ...r,
      requestNumber: req2?.requestNumber ?? null,
      categoryName: catRow?.name ?? null,
      areaName: areaRow?.name ?? null,
    };
  }));

  res.json(enriched);
});

// GET /api/provider/jobs
router.get("/jobs", async (req, res) => {
  const pid = providerId(req);
  const { status } = req.query as { status?: string };
  const whereClause = status
    ? and(eq(jobsTable.providerId, pid), eq(jobsTable.status, status))
    : eq(jobsTable.providerId, pid);
  const jobs = await db.select().from(jobsTable).where(whereClause).orderBy(desc(jobsTable.createdAt));

  // Enrich with category and area names from the linked request
  const enriched = await Promise.all(jobs.map(async (job) => {
    const [request] = await db.select({
      requestNumber: customerRequestsTable.requestNumber,
      title: customerRequestsTable.title,
      categoryId: customerRequestsTable.categoryId,
      areaId: customerRequestsTable.areaId,
    }).from(customerRequestsTable).where(eq(customerRequestsTable.id, job.requestId)).limit(1);
    if (!request) return { ...job, categoryName: null, areaName: null, requestNumber: null };
    const [cat] = await db.select({ name: serviceCategoriesTable.name }).from(serviceCategoriesTable).where(eq(serviceCategoriesTable.id, request.categoryId)).limit(1);
    const [area] = await db.select({ name: arubaAreasTable.name }).from(arubaAreasTable).where(eq(arubaAreasTable.id, request.areaId)).limit(1);
    return { ...job, categoryName: cat?.name ?? null, areaName: area?.name ?? null, requestNumber: request.requestNumber, title: request.title };
  }));

  res.json(enriched);
});

// GET /api/provider/jobs/:id
router.get("/jobs/:id", async (req, res) => {
  const pid = providerId(req);
  const [job] = await db.select().from(jobsTable).where(and(eq(jobsTable.id, req.params.id), eq(jobsTable.providerId, pid))).limit(1);
  if (!job) { res.status(404).json({ error: "Job not found" }); return; }
  const [request] = await db.select().from(customerRequestsTable).where(eq(customerRequestsTable.id, job.requestId)).limit(1);
  const history = await db.select().from(jobStatusHistoryTable).where(eq(jobStatusHistoryTable.jobId, job.id)).orderBy(jobStatusHistoryTable.createdAt);
  const [cat] = request?.categoryId ? await db.select({ name: serviceCategoriesTable.name }).from(serviceCategoriesTable).where(eq(serviceCategoriesTable.id, request.categoryId)).limit(1) : [null];
  const [area] = request?.areaId ? await db.select({ name: arubaAreasTable.name }).from(arubaAreasTable).where(eq(arubaAreasTable.id, request.areaId)).limit(1) : [null];
  // Customer contact details are revealed when contactRevealedAt is set (inspection accepted / provider selected)
  const revealContact = !!job.contactRevealedAt;
  res.json({
    ...job,
    request: request ? {
      requestNumber: request.requestNumber,
      title: request.title,
      categoryId: request.categoryId,
      areaId: request.areaId,
      categoryName: cat?.name ?? null,
      areaName: area?.name ?? null,
      customerName: revealContact ? request.fullName : null,
      customerWhatsapp: revealContact ? request.whatsapp : null,
      customerEmail: revealContact ? request.email : null,
    } : null,
    statusHistory: history,
  });
});

// PATCH /api/provider/jobs/:id/status
router.patch("/jobs/:id/status", async (req, res) => {
  const pid = providerId(req);
  const { status, notes } = req.body as { status: string; notes?: string };
  const [job] = await db.select().from(jobsTable).where(and(eq(jobsTable.id, req.params.id), eq(jobsTable.providerId, pid))).limit(1);
  if (!job) { res.status(404).json({ error: "Job not found" }); return; }
  await db.update(jobsTable).set({ status }).where(eq(jobsTable.id, job.id));
  await db.insert(jobStatusHistoryTable).values({ id: generateId(), jobId: job.id, status, notes, changedBy: pid });

  // Anti-bypass question: when provider cancels a job where contact details were already revealed
  if (status === "cancelled" && job.contactRevealedAt && !job.antiBypassSentAt) {
    try {
      const antiBypassToken = generateSecureToken();
      // Claim the slot with token only — sentAt is set AFTER delivery is confirmed durable
      const claimed = await db.update(jobsTable)
        .set({ antiBypassToken })
        .where(and(eq(jobsTable.id, job.id), isNull(jobsTable.antiBypassToken)))
        .returning({ id: jobsTable.id });
      if (claimed.length > 0) {
        const [request] = await db.select().from(customerRequestsTable).where(eq(customerRequestsTable.id, job.requestId)).limit(1);
        if (request?.email) {
          const [settings] = await db.select().from(platformSettingsTable).where(eq(platformSettingsTable.id, "singleton")).limit(1).catch(() => [null]);
          const publicUrl = (settings as any)?.hasiPublicUrl ?? "https://hasiaruba.com";
          const lang = (request.preferredLanguage as "en" | "es") ?? "en";
          const antiBypassUrl = `${publicUrl}/anti-bypass/${antiBypassToken}`;
          const html = antiBypassQuestionEmail(lang, request.requestNumber, antiBypassUrl);
          // sendEmail always resolves — Resend failures go to the outbox for admin retry
          await sendEmail({
            to: request.email,
            subject: lang === "es"
              ? `Pregunta sobre su experiencia — ${request.requestNumber}`
              : `A question about your experience — ${request.requestNumber}`,
            html,
          });
          // Atomically record delivery state + response row AFTER durable acceptance
          const sentAt = new Date();
          await db.transaction(async (tx) => {
            await tx.update(jobsTable).set({ antiBypassSentAt: sentAt }).where(eq(jobsTable.id, job.id));
            await tx.insert(antiBypassResponsesTable).values({ id: generateId(), jobId: job.id, sentAt }).onConflictDoNothing();
          });
        }
      }
    } catch (err) {
      // Non-fatal — status update already succeeded
    }
  }

  res.json({ status, message: "Status updated" });
});

// POST /api/provider/jobs/:id/complete
router.post("/jobs/:id/complete", async (req, res) => {
  const pid = providerId(req);
  const body = req.body as { finalPrice?: number; completionNotes?: string; warrantyInfo?: string };
  const [job] = await db.select().from(jobsTable).where(and(eq(jobsTable.id, req.params.id), eq(jobsTable.providerId, pid))).limit(1);
  if (!job) { res.status(404).json({ error: "Job not found" }); return; }
  const [request] = await db.select().from(customerRequestsTable).where(eq(customerRequestsTable.id, job.requestId)).limit(1);
  if (!request) { res.status(404).json({ error: "Request not found" }); return; }

  // finalPrice is optional — fall back to the quoted price already on the job
  const finalPrice: number = (typeof body.finalPrice === "number" && isFinite(body.finalPrice) && body.finalPrice >= 0)
    ? body.finalPrice
    : (job.finalPrice ?? 0);

  const confirmationToken = generateSecureToken();
  await db.update(customerRequestsTable).set({ status: "completion_pending", confirmationToken }).where(eq(customerRequestsTable.id, request.id));
  await db.update(jobsTable).set({ status: "completion_pending", finalPrice, completionNotes: body.completionNotes, warrantyInfo: body.warrantyInfo, completionPendingAt: new Date() }).where(eq(jobsTable.id, job.id));
  await db.insert(requestStatusHistoryTable).values({ id: generateId(), requestId: request.id, status: "completion_pending", changedBy: pid });

  const [profile] = await db.select().from(providerProfilesTable).where(eq(providerProfilesTable.id, pid)).limit(1);
  const [settings] = await db.select().from(platformSettingsTable).where(eq(platformSettingsTable.id, "singleton")).limit(1).catch(() => [null]);
  const publicUrl = (settings as any)?.hasiPublicUrl ?? "https://hasiaruba.com";
  const lang = (request.preferredLanguage as "en" | "es") ?? "en";
  const confirmUrl = `${publicUrl}/confirm/${confirmationToken}`;
  const html = completionConfirmationEmail(lang, request.requestNumber, profile?.displayName ?? "Provider", finalPrice, confirmUrl);
  await sendEmail({ to: request.email, subject: lang === "es" ? "Confirma que el trabajo fue completado" : "Confirm work completion", html });

  // Notify customer via push: work complete, confirmation required (fire-and-forget)
  notifyCustomersByRequest(request.id, {
    eventKey: `customer:${request.id}:completion_pending`,
    title: "Please confirm work completion",
    body: `${profile?.displayName ?? "Your provider"} has marked the job as complete. Please review and confirm.`,
  }).catch(() => {});

  res.json({ message: "Completion submitted, customer notified", confirmationToken });
});

// POST /api/provider/jobs/:id/mark-inspection-complete
router.post("/jobs/:id/mark-inspection-complete", async (req, res) => {
  const pid = providerId(req);
  const [job] = await db.select().from(jobsTable)
    .where(and(eq(jobsTable.id, req.params.id), eq(jobsTable.providerId, pid))).limit(1);
  if (!job) { res.status(404).json({ error: "Job not found" }); return; }
  if (job.status !== "inspection_scheduled") {
    res.status(409).json({ error: "Inspection is not in scheduled state" }); return;
  }
  const [request] = await db.select().from(customerRequestsTable)
    .where(eq(customerRequestsTable.id, job.requestId)).limit(1);
  if (!request) { res.status(404).json({ error: "Request not found" }); return; }
  const [profile] = await db.select().from(providerProfilesTable).where(eq(providerProfilesTable.id, pid)).limit(1);

  const now = new Date();
  await db.update(jobsTable)
    .set({ status: "inspection_completed", inspectionCompletedAt: now })
    .where(eq(jobsTable.id, job.id));
  await db.insert(jobStatusHistoryTable).values({ id: generateId(), jobId: job.id, status: "inspection_completed", changedBy: pid });

  // Email customer: inspection complete, final quote coming
  const lang = (request.preferredLanguage as "en" | "es") ?? "en";
  if (request.email) {
    try {
      const html = inspectionCompletedEmail(lang, request.fullName, request.requestNumber, profile?.displayName ?? "Your provider", true);
      await sendEmail({ to: request.email, subject: lang === "es" ? `Inspección completada — ${request.requestNumber}` : `Inspection completed — ${request.requestNumber}`, html });
    } catch { /* non-fatal */ }
  }

  // Notify admin that the inspection is done (fire-and-forget)
  notifyAdmin({
    eventKey: `job:${job.id}:inspection_complete`,
    title: "Inspection completed",
    body: `${profile?.displayName ?? "A provider"} completed inspection for request ${request?.requestNumber ?? job.requestId}.`,
    linkPath: `/admin/requests`,
  }).catch(() => {});

  // Notify customer via push: inspection done, final quote coming (fire-and-forget)
  notifyCustomersByRequest(job.requestId, {
    eventKey: `customer:${job.requestId}:inspection_completed`,
    title: "Inspection completed",
    body: "Your inspection is done. A final quote will be available shortly.",
  }).catch(() => {});

  res.json({ message: "Inspection marked as completed" });
});

// GET /api/provider/reviews
router.get("/reviews", async (req, res) => {
  const pid = providerId(req);
  const reviews = await db.select().from(reviewsTable).where(eq(reviewsTable.providerId, pid)).orderBy(desc(reviewsTable.createdAt));
  res.json(reviews);
});

// POST /api/provider/reviews/:id/respond
router.post("/reviews/:id/respond", async (req, res) => {
  const pid = providerId(req);
  const { response } = req.body as { response: string };
  const [review] = await db.select().from(reviewsTable).where(and(eq(reviewsTable.id, req.params.id), eq(reviewsTable.providerId, pid))).limit(1);
  if (!review) { res.status(404).json({ error: "Review not found" }); return; }
  if (review.providerResponse) { res.status(409).json({ error: "Already responded" }); return; }
  await db.update(reviewsTable).set({ providerResponse: response, providerResponseAt: new Date() }).where(eq(reviewsTable.id, review.id));
  res.json({ message: "Response published" });
});

// GET /api/provider/invoices
router.get("/invoices", async (req, res) => {
  const pid = providerId(req);
  const invoices = await db.select().from(invoicesTable).where(eq(invoicesTable.providerId, pid)).orderBy(desc(invoicesTable.createdAt));
  res.json(invoices);
});

// POST /api/provider/invoices
router.post("/invoices", async (req, res) => {
  const pid = providerId(req);
  const body = req.body;

  // Get/increment invoice sequence for this provider
  const [seq] = await db.select().from(invoiceSequenceTable).where(eq(invoiceSequenceTable.id, pid)).limit(1);
  const nextNum = (seq?.lastNumber ?? 0) + 1;
  if (seq) { await db.update(invoiceSequenceTable).set({ lastNumber: nextNum }).where(eq(invoiceSequenceTable.id, pid)); }
  else { await db.insert(invoiceSequenceTable).values({ id: pid, lastNumber: nextNum }); }

  const [profile] = await db.select().from(providerProfilesTable).where(eq(providerProfilesTable.id, pid)).limit(1);
  const invoiceNumber = `INV-${profile?.displayName?.substring(0, 3).toUpperCase() ?? "PRV"}-${String(nextNum).padStart(4, "0")}`;
  const invoiceId = generateId();
  const items = Array.isArray(body.items) ? body.items : [];
  const subtotal = items.reduce((sum: number, i: { quantity: number; unitPrice: number }) => sum + (i.quantity * i.unitPrice), 0);
  const discount = body.discountAmount ?? 0;
  const deposit = body.depositPaid ?? 0;
  const total = subtotal - discount;
  const balance = total - deposit;

  const [invoice] = await db.insert(invoicesTable).values({
    id: invoiceId,
    providerId: pid,
    jobId: body.jobId,
    invoiceNumber,
    language: body.language ?? "en",
    invoiceDate: body.invoiceDate,
    dueDate: body.dueDate,
    serviceDate: body.serviceDate,
    customerName: body.customerName,
    customerAddress: body.customerAddress,
    customerEmail: body.customerEmail,
    customerWhatsapp: body.customerWhatsapp,
    description: body.description,
    itemsJson: JSON.stringify(items),
    subtotal,
    discountAmount: discount,
    depositPaid: deposit,
    totalAmount: total,
    balanceDue: balance,
    paymentInstructions: body.paymentInstructions,
    bankInfo: body.bankInfo,
    warrantyInfo: body.warrantyInfo,
    notes: body.notes,
    status: "draft",
  }).returning();
  res.status(201).json(invoice);
});

// GET /api/provider/invoices/:id
router.get("/invoices/:id", async (req, res) => {
  const pid = providerId(req);
  const [invoice] = await db.select().from(invoicesTable).where(and(eq(invoicesTable.id, req.params.id), eq(invoicesTable.providerId, pid))).limit(1);
  if (!invoice) { res.status(404).json({ error: "Invoice not found" }); return; }
  res.json({ ...invoice, items: JSON.parse(invoice.itemsJson ?? "[]") });
});

// PATCH /api/provider/invoices/:id
router.patch("/invoices/:id", async (req, res) => {
  const pid = providerId(req);
  const [invoice] = await db.select().from(invoicesTable).where(and(eq(invoicesTable.id, req.params.id), eq(invoicesTable.providerId, pid))).limit(1);
  if (!invoice) { res.status(404).json({ error: "Invoice not found" }); return; }
  if (invoice.status === "generated") { res.status(400).json({ error: "Cannot edit a generated invoice" }); return; }
  const body = req.body;
  const updates: Record<string, unknown> = {};
  const editableFields = ["language", "invoiceDate", "dueDate", "serviceDate", "customerName", "customerAddress", "customerEmail", "customerWhatsapp", "description", "discountAmount", "depositPaid", "paymentInstructions", "bankInfo", "warrantyInfo", "notes"];
  for (const f of editableFields) { if (body[f] !== undefined) updates[f] = body[f]; }
  if (body.items !== undefined) {
    const items = Array.isArray(body.items) ? body.items : [];
    updates["itemsJson"] = JSON.stringify(items);
    const subtotal = items.reduce((sum: number, i: { quantity: number; unitPrice: number }) => sum + (i.quantity * i.unitPrice), 0);
    updates["subtotal"] = subtotal;
    const discount = (body.discountAmount ?? invoice.discountAmount) ?? 0;
    const deposit = (body.depositPaid ?? invoice.depositPaid) ?? 0;
    updates["totalAmount"] = subtotal - discount;
    updates["balanceDue"] = subtotal - discount - deposit;
  }
  const [updated] = await db.update(invoicesTable).set(updates).where(eq(invoicesTable.id, invoice.id)).returning();
  res.json({ ...updated, items: JSON.parse((updated.itemsJson as string) ?? "[]") });
});

// POST /api/provider/invoices/:id/generate
router.post("/invoices/:id/generate", async (req, res) => {
  const pid = providerId(req);
  const [invoice] = await db.select().from(invoicesTable).where(and(eq(invoicesTable.id, req.params.id), eq(invoicesTable.providerId, pid))).limit(1);
  if (!invoice) { res.status(404).json({ error: "Invoice not found" }); return; }

  // In MVP: mark as generated, charge AWG 1 fee if not already charged
  const [settings] = await db.select().from(platformSettingsTable).where(eq(platformSettingsTable.id, "singleton")).limit(1).catch(() => [null]);
  const fee = (settings as any)?.invoiceGenerationFeeAwg ?? 1.0;
  const updates: Record<string, unknown> = { status: "generated", generatedAt: new Date() };
  if (!invoice.generationFeeCharged) {
    updates["generationFeeCharged"] = true;
    await db.insert(providerFeeEntriesTable).values({
      id: generateId(), providerId: pid, jobId: invoice.jobId, entryType: "invoice_fee",
      amountAwg: fee, description: `Invoice generation fee — ${invoice.invoiceNumber}`,
    });
  }
  const [updated] = await db.update(invoicesTable).set(updates).where(eq(invoicesTable.id, invoice.id)).returning();
  res.json({ ...updated, items: JSON.parse((updated.itemsJson as string) ?? "[]"), message: `Invoice generated. AWG ${fee.toFixed(2)} fee charged.` });
});

// GET /api/provider/balance
router.get("/balance", async (req, res) => {
  const pid = providerId(req);
  const [unbilledEntries, allEntries, completedCount] = await Promise.all([
    db.select().from(providerFeeEntriesTable)
      .where(and(eq(providerFeeEntriesTable.providerId, pid), eq(providerFeeEntriesTable.isBilled, false))),
    db.select().from(providerFeeEntriesTable)
      .where(eq(providerFeeEntriesTable.providerId, pid))
      .orderBy(desc(providerFeeEntriesTable.createdAt)),
    db.select({ count: count() }).from(jobsTable)
      .where(and(eq(jobsTable.providerId, pid), eq(jobsTable.status, "completed"))),
  ]);
  const unbilledTotal = unbilledEntries.reduce((sum, e) => sum + e.amountAwg, 0);
  const pendingBalanceAwg = Math.round(unbilledTotal * 100) / 100;
  res.json({
    pendingBalanceAwg,
    unbilledFeesAwg: pendingBalanceAwg,          // alias expected by the UI
    completedJobsCount: completedCount[0]?.count ?? 0,
    feeEntries: allEntries,
  });
});

// GET /api/provider/statements
router.get("/statements", async (req, res) => {
  const pid = providerId(req);
  const statements = await db.select().from(monthlyStatementsTable).where(eq(monthlyStatementsTable.providerId, pid)).orderBy(desc(monthlyStatementsTable.createdAt));
  res.json(statements);
});

export default router;
