import { masked, providerFacingName, publicName, withoutPrivateJobFields } from "../lib/customerPrivacy";
import { Router } from "express";
import { currentCategoryId } from "../lib/serviceCategories";
import { db, providerAccountsTable, providerProfilesTable, providerServicesTable, providerAreasTable, requestProviderInvitesTable, providerResponsesTable, customerRequestsTable, jobsTable, jobStatusHistoryTable, reviewsTable, invoicesTable, invoiceSequenceTable, monthlyStatementsTable, statementItemsTable, providerFeeEntriesTable, requestStatusHistoryTable, platformSettingsTable, pricingTiersTable, serviceCategoriesTable, directCategoriesTable, arubaAreasTable, requestMediaTable, providerWorkPhotosTable, mediaUploadTokensTable, providerAgreementsTable, antiBypassResponsesTable, providerInvoiceTemplatesTable, jobConversationParticipantsTable, onCallResponsesTable, jobConversationsTable, directAssignmentsTable, directEligibleJobsTable, directInvoicesTable, directInvoiceJobsTable } from "@workspace/db";
import { AGREEMENT_VERSION } from "../lib/agreement";
import { eq, and, desc, sql, avg, count, sum, isNull, gt, or, inArray } from "drizzle-orm";
import { requireAuth, type AuthenticatedRequest } from "../lib/auth";
import { generateId, generateSecureToken } from "../lib/tokens";
import { calculatePricingBreakdown, calculateDirectBreakdown } from "../lib/pricing";
import { autoPublishResponse } from "../lib/autoPublish";
import { triggerGeneralRelease } from "../lib/autoRelease";
import { sendEmail, completionConfirmationEmail, antiBypassQuestionEmail, inspectionCompletedEmail, onCallProviderFirstResponseEmail, onCallProviderAdditionalResponseEmail, adminOnCallResponseEmail, appointmentProposedEmail } from "../lib/email";
import { logAudit } from "../lib/audit";
import { logger } from "../lib/logger";
import { createProviderVerifyCode, providerWhatsappRequired, waDigits, whatsappVerified } from "../lib/providerWhatsapp";
import { notify, notifyAdmin, notifyCustomersByRequest } from "../lib/notify";
import { submitToIndexNow, providerProfileUrl } from "../lib/indexnow";
import { openJobConversation, publishJobEvent } from "../lib/chatService";
import { ObjectStorageService } from "../lib/objectStorage";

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

  const [ratingRow, jobRow, inviteTotal, inviteResponded, newInvitesRow, unbilledRow, unreadChatRow] = await Promise.all([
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
    db.select({ total: sql<number>`COALESCE(SUM(unread_count), 0)::int` })
      .from(jobConversationParticipantsTable)
      .where(and(
        eq(jobConversationParticipantsTable.participantType, "provider"),
        eq(jobConversationParticipantsTable.userId, pid),
        sql`${jobConversationParticipantsTable.removedAt} IS NULL`,
      )),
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
    unreadChatMessages: Number(unreadChatRow[0]?.total ?? 0),
  });
});

// GET /api/provider/fee-preview?amount=XXX&type=normal|direct
// Returns a fee breakdown preview without any DB side effects.
router.get("/fee-preview", async (req, res) => {
  const pid = providerId(req);
  const amount = parseFloat(String(req.query.amount ?? ""));
  const type = String(req.query.type ?? "normal");

  if (!isFinite(amount) || amount <= 0) {
    res.status(400).json({ error: "amount must be a positive number" });
    return;
  }
  if (type !== "normal" && type !== "direct") {
    res.status(400).json({ error: "type must be 'normal' or 'direct'" });
    return;
  }

  // Load the provider's founding context (same as in quote submission).
  const [prov] = await db
    .select({ isFoundingProvider: providerProfilesTable.isFoundingProvider, foundingJobsUsed: providerProfilesTable.foundingJobsUsed })
    .from(providerProfilesTable)
    .where(eq(providerProfilesTable.id, pid))
    .limit(1);

  // Load platform settings to get founding-provider config (same as quote submission).
  const [settings] = await db.select().from(platformSettingsTable).where(eq(platformSettingsTable.id, "singleton")).limit(1).catch(() => [null]);
  const foundingEnabled = (settings as any)?.foundingProviderEnabled ?? true;
  const foundingFreeJobs = (settings as any)?.foundingProviderFreeJobs ?? 2;

  const foundingCtx = {
    isFoundingProvider: prov?.isFoundingProvider ?? false,
    foundingJobsUsed: prov?.foundingJobsUsed ?? 0,
    foundingJobsAllowed: foundingFreeJobs,
    foundingProviderEnabled: foundingEnabled,
  };

  let breakdown;
  if (type === "direct") {
    breakdown = calculateDirectBreakdown(amount, foundingCtx);
  } else {
    // Normal: load DB-configured tiers and fee cap (mirrors quote submission logic).
    const [settings] = await db.select().from(platformSettingsTable).where(eq(platformSettingsTable.id, "singleton")).limit(1).catch(() => [null]);
    const configuredTiers = await db.select().from(pricingTiersTable).catch(() => [] as typeof pricingTiersTable.$inferSelect[]);
    const useTiers = configuredTiers.length > 0 ? (configuredTiers as import("../lib/pricing").PricingTierConfig[]) : undefined;
    const feeCap = (settings as any)?.feeCap2500 ?? 500;
    breakdown = calculatePricingBreakdown(amount, useTiers, feeCap, foundingCtx);
  }

  res.json({
    laborAmount: breakdown.clientPrice,
    hasiFee: breakdown.hasiFee,
    providerReceives: breakdown.providerEarnings,
    foundingDiscount: breakdown.foundingDiscount,
    isFoundingProvider: breakdown.isFoundingProvider,
    tierLabel: breakdown.tierLabel,
    foundingJobsRemaining: breakdown.foundingJobsRemaining,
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
  // Email/password sign-ups only store the email on the account row, not the profile.
  const [account] = !profile.email && profile.accountId
    ? await db.select({ email: providerAccountsTable.email }).from(providerAccountsTable).where(eq(providerAccountsTable.id, profile.accountId)).limit(1)
    : [];

  res.json({
    id: profile.id,
    displayName: profile.displayName,
    // Editable profile fields — the provider profile page reads and pre-fills its
    // edit form from this endpoint, so these must reflect what PATCH /me/profile saved.
    profileSlug: profile.profileSlug,
    isCompany: profile.isCompany,
    companyName: profile.companyName,
    legalFirstName: profile.legalFirstName,
    legalLastName: profile.legalLastName,
    bio: profile.bio,
    logoUrl: profile.logoUrl,
    whatsapp: profile.whatsapp,
    whatsappVerified: whatsappVerified(profile),
    whatsappRequired: providerWhatsappRequired(),
    email: profile.email ?? account?.email ?? null,
    minimumCallout: profile.minimumCallout,
    quotesFromPhotos: profile.quotesFromPhotos,
    status: profile.status,
    hasDirectApproved: profile.hasDirectApproved,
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
  const legalFullName = [profile.legalFirstName, profile.legalLastName].filter(Boolean).join(" ") || null;
  res.json({
    ...profile, legalFullName, whatsappVerified: whatsappVerified(profile), whatsappRequired: providerWhatsappRequired(),
    categoriesServed: services.map(s => s.categoryId), areasServed: areas.map(a => a.areaId),
  });
});

// POST /api/provider/me/whatsapp/verify-code
// A one-time code (15 minutes) the provider sends from their WhatsApp to prove the number on their
// profile is theirs: the portal login proves the account, Meta proves the sender's number.
router.post("/me/whatsapp/verify-code", async (req, res) => {
  const pid = providerId(req);
  const [profile] = await db.select({ whatsapp: providerProfilesTable.whatsapp }).from(providerProfilesTable)
    .where(eq(providerProfilesTable.id, pid)).limit(1);
  if (!profile) { res.status(404).json({ error: "Profile not found" }); return; }
  if (!waDigits(profile.whatsapp)) { res.status(400).json({ error: "Add your WhatsApp number to your profile first" }); return; }
  const code = await createProviderVerifyCode(pid);
  const [s] = await db.select({ n: platformSettingsTable.hasiWhatsappNumber }).from(platformSettingsTable)
    .where(eq(platformSettingsTable.id, "singleton")).limit(1);
  const sendTo = (s?.n ?? "").replace(/\D/g, "") || null;
  const message = `Hasi: verify ${code}`;
  res.json({
    code, message, expiresInMinutes: 15, sendTo,
    waLink: sendTo ? `https://wa.me/${sendTo}?text=${encodeURIComponent(message)}` : null,
  });
});

// PATCH /api/provider/me/profile
router.patch("/me/profile", async (req, res) => {
  const pid = providerId(req);
  const { categoriesServed, areasServed, ...rest } = req.body;
  const allowed = ["displayName", "bio", "logoUrl", "whatsapp", "address", "languages", "minimumCallout", "inspectionPolicy", "inspectionFee", "quotesFromPhotos", "isPaused", "isCompany", "legalName", "companyName", "legalFirstName", "legalLastName"];

  // Read the current profile first so we can:
  // (a) audit identity field changes
  // (b) merge omitted identity fields with persisted values when validating
  const [beforeUpdate] = await db.select({
    companyName: providerProfilesTable.companyName,
    legalFirstName: providerProfilesTable.legalFirstName,
    legalLastName: providerProfilesTable.legalLastName,
    whatsapp: providerProfilesTable.whatsapp,
  }).from(providerProfilesTable).where(eq(providerProfilesTable.id, pid)).limit(1);

  // Validate required identity fields when any of them are being updated.
  // Omitted fields fall back to the persisted value so callers can update a single field at a time.
  if (rest.companyName !== undefined || rest.legalFirstName !== undefined || rest.legalLastName !== undefined) {
    const effectiveCompanyName = String(rest.companyName ?? beforeUpdate?.companyName ?? "").trim();
    const effectiveLegalFirstName = String(rest.legalFirstName ?? beforeUpdate?.legalFirstName ?? "").trim();
    const effectiveLegalLastName = String(rest.legalLastName ?? beforeUpdate?.legalLastName ?? "").trim();
    if (!effectiveCompanyName) { res.status(400).json({ error: "companyName is required" }); return; }
    if (!effectiveLegalFirstName) { res.status(400).json({ error: "legalFirstName is required" }); return; }
    if (!effectiveLegalLastName) { res.status(400).json({ error: "legalLastName is required" }); return; }
  }

  const updates: Record<string, unknown> = {};
  for (const key of allowed) { if (rest[key] !== undefined) updates[key] = rest[key]; }
  // Customers and the public read these: no phone numbers or emails in them (they talk through Hasi).
  for (const key of ["displayName", "bio"]) if (typeof updates[key] === "string") updates[key] = masked(updates[key] as string);
  if (Object.keys(updates).length > 0) {
    await db.update(providerProfilesTable).set(updates).where(eq(providerProfilesTable.id, pid));
  }

  // Audit log identity field changes
  if (beforeUpdate) {
    const identityChanges: string[] = [];
    if (updates.companyName !== undefined && updates.companyName !== beforeUpdate.companyName) {
      identityChanges.push(`companyName: "${beforeUpdate.companyName}" → "${updates.companyName}"`);
    }
    if (updates.legalFirstName !== undefined && updates.legalFirstName !== beforeUpdate.legalFirstName) {
      identityChanges.push(`legalFirstName: "${beforeUpdate.legalFirstName}" → "${updates.legalFirstName}"`);
    }
    if (updates.legalLastName !== undefined && updates.legalLastName !== beforeUpdate.legalLastName) {
      identityChanges.push(`legalLastName: "${beforeUpdate.legalLastName}" → "${updates.legalLastName}"`);
    }
    if (identityChanges.length > 0) {
      logAudit({ actor: pid, actorRole: "provider", action: "update_provider_identity", entityType: "provider", entityId: pid, description: identityChanges.join("; ") }).catch(() => {});
    }
    // The WhatsApp number decides who acts as this provider on WhatsApp: log every change (last
    // digits only). A changed number is no longer the verified one until it is verified again.
    if (updates.whatsapp !== undefined && waDigits(updates.whatsapp as string) !== waDigits(beforeUpdate.whatsapp)) {
      // The old number is no longer theirs to hold: free it, so its next owner can verify it.
      await db.update(providerProfilesTable).set({ whatsappVerifiedNumber: null, whatsappVerifiedAt: null })
        .where(eq(providerProfilesTable.id, pid));
      const tail = (n: string | null | undefined) => (waDigits(n) ? `…${waDigits(n).slice(-4)}` : "none");
      logAudit({
        actor: pid, actorRole: "provider", action: "update_provider_whatsapp", entityType: "provider", entityId: pid,
        description: `WhatsApp number changed: ${tail(beforeUpdate.whatsapp)} → ${tail(updates.whatsapp as string)}`,
      }).catch(() => {});
    }
  }
  if (Array.isArray(categoriesServed)) {
    await db.delete(providerServicesTable).where(eq(providerServicesTable.providerId, pid));
    // A profile page opened before the category merge may still send a merged (old) id.
    const served = [...new Set(await Promise.all((categoriesServed as string[]).map((c) => currentCategoryId(c))))];
    if (served.length > 0) await db.insert(providerServicesTable).values(served.map((cid) => ({ id: generateId(), providerId: pid, categoryId: cid })));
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

  // Notify IndexNow when a publicly-visible provider updates their profile
  if (updated && (updated.status === "active" || updated.status === "active_paused")) {
    void submitToIndexNow([providerProfileUrl({ id: updated.id, profileSlug: updated.profileSlug })]);
  }
});

// POST /api/provider/me/upload-url — provider-authenticated presigned upload URL for work photos
router.post("/me/upload-url", async (req, res) => {
  const { ObjectStorageService } = await import("../lib/objectStorage");
  const storageSvc = new ObjectStorageService();
  const { name, size, contentType } = req.body as { name?: string; size?: number; contentType?: string };
  if (!name || !size || !contentType) {
    res.status(400).json({ error: "name, size, and contentType are required" }); return;
  }
  const ALLOWED_MEDIA_TYPES_PROVIDER = new Set(["image/jpeg", "image/jpg", "image/png", "image/webp", "image/gif", "image/heic", "image/heif", "video/mp4", "video/quicktime", "video/webm", "video/x-m4v"]);
  const mimeBase = contentType.split(";")[0].trim().toLowerCase();
  if (!ALLOWED_MEDIA_TYPES_PROVIDER.has(mimeBase)) {
    res.status(400).json({ error: "Only image or video files are accepted (JPEG, PNG, WebP, GIF, HEIC, MP4, MOV, WebM)" }); return;
  }
  if (!Number.isFinite(size) || size <= 0 || size > 100 * 1024 * 1024) {
    res.status(400).json({ error: "File size must be between 1 byte and 100 MB" }); return;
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
  const ALLOWED_IMAGE_TYPES = new Set(["image/jpeg", "image/jpg", "image/png", "image/webp", "image/gif", "image/heic", "image/heif", "video/mp4", "video/quicktime", "video/webm", "video/x-m4v"]);
  const MAX_FILE_SIZE = 100 * 1024 * 1024;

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
    res.status(400).json({ error: "Stored file is not an allowed image or video type" }); return;
  }
  if (actualSize > MAX_FILE_SIZE) {
    res.status(400).json({ error: "Stored file exceeds the 100 MB limit" }); return;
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

  // Derive mediaType from the verified GCS content type (not from client claim or URL extension)
  const inferredMediaType = actualContentType.startsWith('video/') ? 'video' : 'photo';

  const [photo] = await db.insert(providerWorkPhotosTable)
    .values({ id: generateId(), providerId: pid, url, caption: caption ?? null, mediaType: inferredMediaType })
    .returning();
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

// GET /api/provider/me/application — where the provider's application stands (dashboard banner)
router.get("/me/application", async (req, res) => {
  const { applicationView } = await import("../lib/providerApplications");
  res.json(await applicationView(providerId(req)));
});

// POST /api/provider/me/application/resubmit — after "changes requested": send the application again
router.post("/me/application/resubmit", async (req, res) => {
  const pid = providerId(req);
  const [p] = await db.update(providerProfilesTable).set({ status: "application_submitted" })
    .where(and(eq(providerProfilesTable.id, pid), eq(providerProfilesTable.status, "pending_changes")))
    .returning({ id: providerProfilesTable.id, displayName: providerProfilesTable.displayName });
  if (!p) { res.status(409).json({ error: "Only an application with changes requested can be sent again" }); return; }
  await logAudit({ actor: (req as AuthenticatedRequest).auth.email ?? pid, actorRole: "provider", action: "provider_resubmit", entityType: "provider", entityId: pid, description: `Provider sent the application again after changes were requested: ${p.displayName}` });
  const { notifyApplication } = await import("../lib/providerApplications");
  await notifyApplication({ id: pid, name: p.displayName }, "resubmitted");
  res.json({ status: "application_submitted" });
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
      title: masked(req2?.title ?? null),
      categoryName: catRow?.name ?? null,
      areaName: areaRow?.name ?? null,
      description: masked(req2?.description ?? null),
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

  const [categoryRows, areaRows, photos, existingQuoteRows, priorInspRows] = await Promise.all([
    request?.categoryId
      ? db.select({ name: serviceCategoriesTable.name }).from(serviceCategoriesTable).where(eq(serviceCategoriesTable.id, request.categoryId)).limit(1)
      : Promise.resolve([]),
    request?.areaId
      ? db.select({ name: arubaAreasTable.name }).from(arubaAreasTable).where(eq(arubaAreasTable.id, request.areaId)).limit(1)
      : Promise.resolve([]),
    db.select({ id: requestMediaTable.id, url: requestMediaTable.url, mediaType: requestMediaTable.mediaType })
      .from(requestMediaTable).where(eq(requestMediaTable.requestId, invite.requestId)),
    // Existing final-quote response, if any
    db.select().from(providerResponsesTable)
      .where(and(
        eq(providerResponsesTable.inviteId, invite.id),
        eq(providerResponsesTable.providerId, pid),
        eq(providerResponsesTable.responseType, "quote"),
      ))
      .limit(1),
    // Check if this invite was previously responded to via inspection
    db.select({ id: providerResponsesTable.id }).from(providerResponsesTable)
      .where(and(
        eq(providerResponsesTable.inviteId, invite.id),
        eq(providerResponsesTable.providerId, pid),
        eq(providerResponsesTable.responseType, "inspection"),
      ))
      .limit(1),
  ]);

  const existingQuote = existingQuoteRows[0] ?? null;
  const hadInspection = (priorInspRows[0] ?? null) !== null;
  // Provider can submit a final quote when the invite was claimed by an inspection response
  // and no quote has been submitted yet
  const canSubmitFinalQuote = invite.status === "responded" && hadInspection && !existingQuote;
  // Existing quote is editable when not locked by customer decision and request not closed
  const LOCKED_RESP_INV = ["selected", "not_selected", "withdrawn"];
  const LOCKED_REQ_INV = ["completed", "cancelled"];
  const quoteEditable = !!(existingQuote &&
    !LOCKED_RESP_INV.includes(existingQuote.status) &&
    !LOCKED_REQ_INV.includes(request?.status ?? ""));

  res.json({
    ...invite,
    categoryName: categoryRows[0]?.name ?? null,
    areaName: areaRows[0]?.name ?? null,
    photos,
    existingQuote: existingQuote ? {
      id: existingQuote.id,
      status: existingQuote.status,
      quoteTitle: existingQuote.quoteTitle,
      lineItemsJson: existingQuote.lineItemsJson,
      totalClientPrice: existingQuote.totalClientPrice,
      whatsIncluded: existingQuote.whatsIncluded,
      whatsExcluded: existingQuote.whatsExcluded,
      estimatedDuration: existingQuote.estimatedDuration,
      earliestAvailability: existingQuote.earliestAvailability,
      paymentTerms: existingQuote.paymentTerms,
      depositRequired: existingQuote.depositRequired,
      warrantyInfo: existingQuote.warrantyInfo,
      quoteExpiresAt: existingQuote.quoteExpiresAt,
      providerNotes: existingQuote.providerNotes,
    } : null,
    canSubmitFinalQuote,
    quoteEditable,
    request: request ? {
      requestNumber: request.requestNumber, title: masked(request.title), description: masked(request.description),
      categoryId: request.categoryId, areaId: request.areaId, preferredDate: request.preferredDate,
      isFlexibleDate: request.isFlexibleDate, isUrgent: request.isUrgent, hasAccess: request.hasAccess,
      inspectionAccepted: request.inspectionAccepted, budgetAwg: request.budgetAwg,
      status: request.status,
      // On-call fields — public hints (protected contact/access details not included until after selection)
      timingType: request.timingType,
      preferredHourlyRateAwg: request.preferredHourlyRateAwg,
      maxAuthorizedAmountAwg: request.maxAuthorizedAmountAwg,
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
  const [request] = await db.select({ timingType: customerRequestsTable.timingType })
    .from(customerRequestsTable).where(eq(customerRequestsTable.id, invite.requestId)).limit(1);
  if (!request || request.timingType !== "standard") {
    res.status(400).json({ error: "Use the on-call response flow for this request" }); return;
  }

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
      const estimateMin = strictNum(body.estimateMinAwg, "estimateMinAwg");
      const estimateMax = strictNum(body.estimateMaxAwg, "estimateMaxAwg");
      const estimateNote = toStr(body.estimateNote);
      if (estimateMin === null || estimateMin < 0 || estimateMax === null || estimateMax < estimateMin) {
        res.status(400).json({ error: "Provide a valid estimate range with a maximum at least equal to the minimum" }); return;
      }
      if (!estimateNote || estimateNote.length > 500) {
        res.status(400).json({ error: "estimateNote is required and must be 500 characters or fewer" }); return;
      }
      if (typeof body.estimateInspectionNeeded !== "boolean") {
        res.status(400).json({ error: "estimateInspectionNeeded must be true or false" }); return;
      }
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
    let responseId = generateId();

    // ── Final-quote path after inspection ────────────────────────────────────
    // When an invite has already been claimed by an inspection response, the
    // invite status is "responded" — we cannot re-claim it.  Instead we insert
    // a new quote response directly, without touching the invite status.
    if (responseType === "quote" && invite.status === "responded") {
      const [priorInspResp] = await db.select({ id: providerResponsesTable.id })
        .from(providerResponsesTable)
        .where(and(
          eq(providerResponsesTable.inviteId, invite.id),
          eq(providerResponsesTable.providerId, pid),
          eq(providerResponsesTable.responseType, "inspection"),
        ))
        .limit(1);

      if (!priorInspResp) {
        res.status(409).json({ error: "Cannot submit a quote for an already-responded invite unless a prior inspection response exists" });
        return;
      }

      // Atomically check-then-insert to prevent duplicate final quotes on concurrent submissions
      const { lineItems: validLineItemsFQ, total: computedTotalFQ } = validateAndComputeLineItems(body.lineItemsJson);

      try {
        await db.transaction(async (txFQ) => {
          const [existingQuoteInTx] = await txFQ.select({ id: providerResponsesTable.id })
            .from(providerResponsesTable)
            .where(and(
              eq(providerResponsesTable.inviteId, invite.id),
              eq(providerResponsesTable.responseType, "quote"),
            ))
            .limit(1);
          if (existingQuoteInTx) {
            throw Object.assign(new Error("A final quote has already been submitted for this inspection. Use the edit endpoint to update it."), { httpStatus: 409 });
          }
          await txFQ.insert(providerResponsesTable).values({
            id: responseId,
            requestId: invite.requestId,
            providerId: pid,
            inviteId: invite.id,
            responseType: "quote",
            status: "submitted",
            quoteTitle: toStr(body.quoteTitle),
            lineItemsJson: validLineItemsFQ.length > 0 ? JSON.stringify(validLineItemsFQ) : "[]",
            totalClientPrice: computedTotalFQ > 0 ? computedTotalFQ : null,
            whatsIncluded: toStr(body.whatsIncluded),
            whatsExcluded: toStr(body.whatsExcluded),
            earliestAvailability: toStr(body.earliestAvailability),
            estimatedDuration: toStr(body.estimatedDuration),
            paymentTerms: toStr(body.paymentTerms),
            depositRequired: strictNum(body.depositRequired, "depositRequired"),
            warrantyInfo: toStr(body.warrantyInfo),
            quoteExpiresAt: toStr(body.quoteExpiresAt),
            providerNotes: toStr(body.providerNotes),
            inspectionType: null, inspectionFee: null, clarificationMessage: null,
            declineReason: null, appointmentOptionsJson: null,
            estimatedHasiFee: null, estimatedProviderEarnings: null, pricingSnapshotJson: null,
          });
        });
      } catch (e: unknown) {
        const err = e as { httpStatus?: number; message?: string };
        if (err.httpStatus === 409) { res.status(409).json({ error: err.message }); return; }
        throw e;
      }

      // Publish before replying: autoscale can pause work left running after the
      // response, which would leave the quote unsent. autoPublish never throws.
      await autoPublishResponse(responseId, invite.requestId, "quote");
      res.status(201).json({ responseId, message: "Final quote submitted" });
      return;
    }

    if (responseType === "interested") {
      // ── Non-terminal path: signal interest, keep invite pending ──────────
      await db.transaction(async (tx) => {
        // Lock the invite so concurrent estimate updates and terminal responses
        // serialize around the same lifecycle state.
        const [invCheck] = await tx.select({ status: requestProviderInvitesTable.status, expiresAt: requestProviderInvitesTable.expiresAt })
          .from(requestProviderInvitesTable).where(eq(requestProviderInvitesTable.id, invite.id)).for("update").limit(1);
        const nowExpired = invCheck?.expiresAt && new Date(invCheck.expiresAt) < new Date();
        if (nowExpired) throw Object.assign(new Error("EXPIRED"), { httpStatus: 410 });
        if (invCheck?.status !== "pending") throw Object.assign(new Error("CONFLICT"), { httpStatus: 409 });

        const [existingInterest] = await tx.select({ id: providerResponsesTable.id })
          .from(providerResponsesTable)
          .where(and(
            eq(providerResponsesTable.inviteId, invite.id),
            eq(providerResponsesTable.responseType, "interested"),
          ))
          .limit(1);

        const estimateValues = {
          estimateMinAwg: strictNum(body.estimateMinAwg, "estimateMinAwg"),
          estimateMaxAwg: strictNum(body.estimateMaxAwg, "estimateMaxAwg"),
          estimateNote: toStr(body.estimateNote),
          estimateInspectionNeeded: body.estimateInspectionNeeded as boolean,
        };
        if (existingInterest) {
          // Keep the same response ID so retry/update notifications remain idempotent.
          responseId = existingInterest.id;
          await tx.update(providerResponsesTable).set(estimateValues)
            .where(eq(providerResponsesTable.id, existingInterest.id));
        } else {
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
            ...estimateValues,
          });
        }
        // Invite intentionally left as "pending" — provider can still submit later
      });

    } else {
      // ── Terminal path: claim invite + insert response ─────────────────────
      await db.transaction(async (tx) => {
        // Use the same invite lock as estimate updates so an interest row cannot
        // be inserted between its deletion and the terminal state transition.
        await tx.select({ id: requestProviderInvitesTable.id })
          .from(requestProviderInvitesTable).where(eq(requestProviderInvitesTable.id, invite.id)).for("update").limit(1);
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

    if (responseType === "interested") {
      // An estimate is customer-visible immediately. It creates the same
      // comparison destination as an official response, without making the
      // estimate itself eligible for selection.
      const [request] = await db.select({
        id: customerRequestsTable.id,
        status: customerRequestsTable.status,
        comparisonToken: customerRequestsTable.comparisonToken,
      }).from(customerRequestsTable).where(eq(customerRequestsTable.id, invite.requestId)).limit(1);
      const upgradeable = new Set(["received", "under_review", "providers_contacted", "responses_received"]);
      if (request) {
        const comparisonToken = request.comparisonToken ?? generateSecureToken();
        const shouldUpgrade = upgradeable.has(request.status);
        await db.update(customerRequestsTable).set({
          comparisonToken,
          ...(shouldUpgrade ? { status: "options_available" } : {}),
        }).where(eq(customerRequestsTable.id, request.id));
        if (shouldUpgrade) {
          await db.insert(requestStatusHistoryTable).values({
            id: generateId(),
            requestId: request.id,
            status: "options_available",
            changedBy: "system",
            notes: "Provider shared a non-binding estimate",
          }).catch(() => {});
        }
      }
      // Start/reuse the provider's HASI conversation, then notify both sides with
      // stable event keys so retries or later estimate edits never create duplicates.
      openJobConversation({
        jobType: "marketplace",
        requestId: invite.requestId,
        providerId: pid,
        providerUserId: pid,
        conversationSide: "provider",
      }).then(() => publishJobEvent({
        requestId: invite.requestId,
        providerId: pid,
        side: "both",
        eventKey: `provider_estimate:${invite.id}`,
        body: "A provider has shared an estimate. Review it and request an official quotation when you are ready.",
        providerBody: "Your estimate is visible to the customer. You can send an official quotation whenever you are ready.",
        notificationLevel: "normal",
      })).catch(() => {});
      notifyCustomersByRequest(invite.requestId, {
        eventKey: `customer:provider_estimate:${invite.id}`,
        title: "New provider estimate",
        body: "A provider has shared an estimate for your request.",
        type: "quote",
      }).catch(() => {});
    }
    // Auto-publish valid responses before replying (non-fatal) so autoscale
    // cannot pause it after the response is sent.
    if (responseType === "quote" || responseType === "inspection") {
      await autoPublishResponse(responseId, invite.requestId, responseType);
    }
    res.status(201).json({ responseId, message: "Response submitted" });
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

// PUT /api/provider/invites/:token/respond — edit an existing quote response
router.put("/invites/:token/respond", async (req, res) => {
  const pid = providerId(req);
  const [agrCheckPut] = await db.select({ id: providerAgreementsTable.id })
    .from(providerAgreementsTable)
    .where(and(eq(providerAgreementsTable.providerId, pid), eq(providerAgreementsTable.agreementVersion, AGREEMENT_VERSION)))
    .limit(1);
  if (!agrCheckPut) { res.status(403).json({ error: "agreement_required", currentVersion: AGREEMENT_VERSION }); return; }

  const [invite] = await db.select().from(requestProviderInvitesTable)
    .where(eq(requestProviderInvitesTable.inviteToken, req.params.token)).limit(1);
  if (!invite || invite.providerId !== pid) { res.status(404).json({ error: "Invite not found" }); return; }

  const body = req.body as Record<string, unknown>;
  if (body.responseType && body.responseType !== "quote") {
    res.status(400).json({ error: "PUT /respond only supports editing quote responses" }); return;
  }

  const toStr = (v: unknown): string | null => typeof v === "string" && v.trim() ? v.trim() : null;
  const strictNum = (v: unknown, field: string): number | null => {
    if (v === null || v === undefined || v === "") return null;
    const n = Number(v);
    if (!isFinite(n) || n < 0) throw Object.assign(new Error(`${field} must be a non-negative number`), { httpStatus: 400 });
    return n;
  };
  const VALID_LINE_TYPES_PUT = ["labour", "materials", "additional", "discount"] as const;
  const validateAndComputeLineItemsPut = (items: unknown) => {
    if (!Array.isArray(items) || items.length === 0) return { lineItems: [], total: 0 };
    const lineItems = items.map((item, i) => {
      if (typeof item !== "object" || !item) throw Object.assign(new Error(`lineItemsJson[${i}]: invalid format`), { httpStatus: 400 });
      const li = item as Record<string, unknown>;
      const desc = toStr(li.description);
      if (!desc) throw Object.assign(new Error(`lineItemsJson[${i}]: description is required`), { httpStatus: 400 });
      const lineType = typeof li.type === "string" ? li.type : "additional";
      if (!VALID_LINE_TYPES_PUT.includes(lineType as typeof VALID_LINE_TYPES_PUT[number])) {
        throw Object.assign(new Error(`lineItemsJson[${i}]: type must be one of: ${VALID_LINE_TYPES_PUT.join(", ")}`), { httpStatus: 400 });
      }
      const qty = Number(li.qty);
      if (!isFinite(qty) || qty <= 0) throw Object.assign(new Error(`lineItemsJson[${i}]: qty must be positive`), { httpStatus: 400 });
      const unitPrice = Number(li.unitPrice);
      if (!isFinite(unitPrice) || unitPrice < 0) throw Object.assign(new Error(`lineItemsJson[${i}]: unitPrice must be non-negative`), { httpStatus: 400 });
      const amountAwg = lineType === "discount" ? -(qty * unitPrice) : qty * unitPrice;
      return { type: lineType, description: desc, qty, unitPrice, amountAwg };
    });
    return { lineItems, total: lineItems.reduce((s, li) => s + li.amountAwg, 0) };
  };

  try {
    if (!toStr(body.quoteTitle)) { res.status(400).json({ error: "quoteTitle is required" }); return; }
    if (!toStr(body.earliestAvailability)) { res.status(400).json({ error: "earliestAvailability is required" }); return; }
    strictNum(body.depositRequired, "depositRequired");
    if (!Array.isArray(body.lineItemsJson) || body.lineItemsJson.length === 0) {
      res.status(400).json({ error: "At least one line item is required" }); return;
    }
    const { total } = validateAndComputeLineItemsPut(body.lineItemsJson);
    if (total <= 0) { res.status(400).json({ error: "Computed quote total must be positive" }); return; }
  } catch (e: unknown) {
    const err = e as { httpStatus?: number; message?: string };
    res.status(err.httpStatus ?? 400).json({ error: err.message ?? "Validation error" }); return;
  }

  const [existingResponse] = await db.select()
    .from(providerResponsesTable)
    .where(and(
      eq(providerResponsesTable.inviteId, invite.id),
      eq(providerResponsesTable.providerId, pid),
      eq(providerResponsesTable.responseType, "quote"),
    ))
    .limit(1);
  if (!existingResponse) { res.status(404).json({ error: "No existing quote found for this invite" }); return; }

  const LOCKED_RESP_PUT = ["selected", "not_selected", "withdrawn"];
  const LOCKED_REQ_PUT = ["completed", "cancelled"];
  if (LOCKED_RESP_PUT.includes(existingResponse.status)) {
    res.status(409).json({ error: "Quote is locked — customer has already accepted or declined" }); return;
  }
  const [requestCheck] = await db.select({ status: customerRequestsTable.status })
    .from(customerRequestsTable).where(eq(customerRequestsTable.id, invite.requestId)).limit(1);
  if (requestCheck && LOCKED_REQ_PUT.includes(requestCheck.status)) {
    res.status(409).json({ error: "Request is closed — the quote cannot be edited" }); return;
  }

  const { lineItems: validLineItemsPut, total: computedTotalPut } = validateAndComputeLineItemsPut(body.lineItemsJson);

  // Recompute platform-fee snapshot on every edit so billing reflects the revised total
  let estimatedHasiFee: number | null = existingResponse.estimatedHasiFee ?? null;
  let estimatedProviderEarnings: number | null = existingResponse.estimatedProviderEarnings ?? null;
  let pricingSnapshotJson: string | null = existingResponse.pricingSnapshotJson ?? null;
  if (computedTotalPut > 0) {
    try {
      const [settings] = await db.select().from(platformSettingsTable).where(eq(platformSettingsTable.id, "singleton")).limit(1).catch(() => [null]);
      const configuredTiers = await db.select().from(pricingTiersTable).catch(() => [] as typeof pricingTiersTable.$inferSelect[]);
      const useTiers = configuredTiers.length > 0 ? (configuredTiers as import("../lib/pricing").PricingTierConfig[]) : undefined;
      const feeCap = (settings as any)?.feeCap2500 ?? 500;
      const foundingEnabled = (settings as any)?.foundingProviderEnabled ?? true;
      const foundingFreeJobs = (settings as any)?.foundingProviderFreeJobs ?? 2;
      const [prov] = await db.select({ isFoundingProvider: providerProfilesTable.isFoundingProvider, foundingJobsUsed: providerProfilesTable.foundingJobsUsed })
        .from(providerProfilesTable).where(eq(providerProfilesTable.id, pid)).limit(1);
      const foundingCtx = {
        isFoundingProvider: prov?.isFoundingProvider ?? false,
        foundingJobsUsed: prov?.foundingJobsUsed ?? 0,
        foundingJobsAllowed: foundingFreeJobs,
        foundingProviderEnabled: foundingEnabled,
      };
      const breakdown = calculatePricingBreakdown(computedTotalPut, useTiers, feeCap, foundingCtx);
      estimatedHasiFee = breakdown.hasiFee;
      estimatedProviderEarnings = breakdown.providerEarnings;
      pricingSnapshotJson = JSON.stringify(breakdown);
    } catch {
      // Non-fatal: keep existing snapshot; billing engine can recalculate later
    }
  }

  // If the quote was already customer-visible (approved), reset to submitted then
  // re-publish atomically so the customer always sees up-to-date pricing.
  const wasApproved = existingResponse.status === "approved";

  await db.update(providerResponsesTable)
    .set({
      quoteTitle: toStr(body.quoteTitle),
      lineItemsJson: validLineItemsPut.length > 0 ? JSON.stringify(validLineItemsPut) : "[]",
      totalClientPrice: computedTotalPut > 0 ? computedTotalPut : null,
      whatsIncluded: toStr(body.whatsIncluded),
      whatsExcluded: toStr(body.whatsExcluded),
      earliestAvailability: toStr(body.earliestAvailability),
      estimatedDuration: toStr(body.estimatedDuration),
      paymentTerms: toStr(body.paymentTerms),
      depositRequired: strictNum(body.depositRequired, "depositRequired"),
      warrantyInfo: toStr(body.warrantyInfo),
      quoteExpiresAt: toStr(body.quoteExpiresAt),
      providerNotes: toStr(body.providerNotes),
      estimatedHasiFee,
      estimatedProviderEarnings,
      pricingSnapshotJson,
      // Reset so autoPublish can re-approve and propagate updated pricing to the customer
      status: wasApproved ? "submitted" : existingResponse.status,
      updatedAt: new Date(),
    })
    .where(eq(providerResponsesTable.id, existingResponse.id));

  // Re-publish before replying so the customer comparison page reflects the new total
  if (wasApproved) {
    await autoPublishResponse(existingResponse.id, invite.requestId, "quote");
  }

  res.json({ responseId: existingResponse.id, message: "Quote updated" });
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

  const LOCKED_RESP_STATUSES = ["selected", "not_selected", "withdrawn"];
  const LOCKED_REQ_STATUSES_LIST = ["completed", "cancelled"];

  // Enrich with category/area names, invite token, and final-quote status
  const enriched = await Promise.all(jobs.map(async (job) => {
    const [request] = await db.select({
      requestNumber: customerRequestsTable.requestNumber,
      title: customerRequestsTable.title,
      categoryId: customerRequestsTable.categoryId,
      areaId: customerRequestsTable.areaId,
      status: customerRequestsTable.status,
    }).from(customerRequestsTable).where(eq(customerRequestsTable.id, job.requestId)).limit(1);
    if (!request) return { ...job, categoryName: null, areaName: null, requestNumber: null, inviteToken: null, finalQuoteStatus: null, finalQuoteTotalClientPrice: null, finalQuoteEditable: false };

    const [catRows, areaRows, inviteRows, fqRows] = await Promise.all([
      db.select({ name: serviceCategoriesTable.name }).from(serviceCategoriesTable).where(eq(serviceCategoriesTable.id, request.categoryId)).limit(1),
      db.select({ name: arubaAreasTable.name }).from(arubaAreasTable).where(eq(arubaAreasTable.id, request.areaId)).limit(1),
      db.select({ inviteToken: requestProviderInvitesTable.inviteToken })
        .from(requestProviderInvitesTable)
        .where(and(eq(requestProviderInvitesTable.requestId, job.requestId), eq(requestProviderInvitesTable.providerId, pid)))
        .limit(1),
      db.select({ status: providerResponsesTable.status, totalClientPrice: providerResponsesTable.totalClientPrice })
        .from(providerResponsesTable)
        .where(and(
          eq(providerResponsesTable.requestId, job.requestId),
          eq(providerResponsesTable.providerId, pid),
          eq(providerResponsesTable.responseType, "quote"),
        ))
        .limit(1),
    ]);

    const fq = fqRows[0] ?? null;
    const finalQuoteEditable = !!(fq &&
      !LOCKED_RESP_STATUSES.includes(fq.status) &&
      !LOCKED_REQ_STATUSES_LIST.includes(request.status));

    return {
      ...withoutPrivateJobFields(job),
      categoryName: catRows[0]?.name ?? null,
      areaName: areaRows[0]?.name ?? null,
      requestNumber: request.requestNumber,
      title: masked(request.title),
      inviteToken: inviteRows[0]?.inviteToken ?? null,
      finalQuoteStatus: fq?.status ?? null,
      finalQuoteTotalClientPrice: fq?.totalClientPrice ?? null,
      finalQuoteEditable,
    };
  }));

  res.json(enriched);
});

// GET /api/provider/jobs/:id
router.get("/jobs/:id", async (req, res) => {
  const pid = providerId(req);
  const [job] = await db.select().from(jobsTable).where(and(eq(jobsTable.id, req.params.id), eq(jobsTable.providerId, pid))).limit(1);
  if (!job) { res.status(404).json({ error: "Job not found" }); return; }

  const [request, history] = await Promise.all([
    db.select().from(customerRequestsTable).where(eq(customerRequestsTable.id, job.requestId)).limit(1).then(r => r[0] ?? null),
    db.select().from(jobStatusHistoryTable).where(eq(jobStatusHistoryTable.jobId, job.id)).orderBy(jobStatusHistoryTable.createdAt),
  ]);

  const [catRows, areaRows, inviteRows, fqRows] = await Promise.all([
    request?.categoryId ? db.select({ name: serviceCategoriesTable.name }).from(serviceCategoriesTable).where(eq(serviceCategoriesTable.id, request.categoryId)).limit(1) : Promise.resolve([]),
    request?.areaId ? db.select({ name: arubaAreasTable.name }).from(arubaAreasTable).where(eq(arubaAreasTable.id, request.areaId)).limit(1) : Promise.resolve([]),
    db.select({ inviteToken: requestProviderInvitesTable.inviteToken })
      .from(requestProviderInvitesTable)
      .where(and(eq(requestProviderInvitesTable.requestId, job.requestId), eq(requestProviderInvitesTable.providerId, pid)))
      .limit(1),
    db.select({
      status: providerResponsesTable.status,
      totalClientPrice: providerResponsesTable.totalClientPrice,
    })
      .from(providerResponsesTable)
      .where(and(
        eq(providerResponsesTable.requestId, job.requestId),
        eq(providerResponsesTable.providerId, pid),
        eq(providerResponsesTable.responseType, "quote"),
      ))
      .limit(1),
  ]);

  const fq = fqRows[0] ?? null;
  const LOCKED_RESP = ["selected", "not_selected", "withdrawn"];
  const LOCKED_REQ = ["completed", "cancelled"];
  const finalQuoteEditable = !!(fq &&
    !LOCKED_RESP.includes(fq.status) &&
    !LOCKED_REQ.includes(request?.status ?? ""));

  // After selection the provider gets the customer's short name and, for on-call jobs, how to get
  // in. Never a phone number, WhatsApp number or email: they talk in the Hasi chat (lib/customerPrivacy).
  const revealContact = !!job.contactRevealedAt;
  res.json({
    ...withoutPrivateJobFields(job),
    inviteToken: inviteRows[0]?.inviteToken ?? null,
    finalQuoteStatus: fq?.status ?? null,
    finalQuoteTotalClientPrice: fq?.totalClientPrice ?? null,
    finalQuoteEditable,
    request: request ? {
      requestNumber: request.requestNumber,
      title: masked(request.title),
      categoryId: request.categoryId,
      areaId: request.areaId,
      categoryName: catRows[0]?.name ?? null,
      areaName: areaRows[0]?.name ?? null,
      timingType: request.timingType,
      customerName: revealContact ? providerFacingName(request.fullName) : null,
      // On-call fields for getting to the job — only after selection (contactRevealedAt is set at job creation)
      contactPerson: revealContact && request.contactPerson ? providerFacingName(request.contactPerson) : null,
      accessInstructionsOncall: revealContact ? masked(request.accessInstructionsOncall) : null,
      mapLinkOncall: revealContact ? request.mapLinkOncall : null,
    } : null,
    statusHistory: history,
  });
});

// Statuses where appointment scheduling is permitted (quote already accepted)
const APPOINTMENT_ELIGIBLE_STATUSES = new Set([
  "selected", "work_in_progress", "in_progress",
  "inspection_scheduled", "inspection_completed",
]);

// POST /api/provider/jobs/:id/appointment/propose
router.post("/jobs/:id/appointment/propose", async (req, res) => {
  const pid = providerId(req);
  const [job] = await db.select().from(jobsTable).where(and(eq(jobsTable.id, req.params.id), eq(jobsTable.providerId, pid))).limit(1);
  if (!job) { res.status(404).json({ error: "Job not found" }); return; }

  if (!APPOINTMENT_ELIGIBLE_STATUSES.has(job.status)) {
    res.status(400).json({ error: `Appointments can only be proposed for active jobs. Current status: ${job.status}` });
    return;
  }

  const { startsAt, endsAt, notes } = req.body as { startsAt?: string; endsAt?: string | null; notes?: string | null };
  if (!startsAt) { res.status(400).json({ error: "startsAt is required" }); return; }

  const startDate = new Date(startsAt);
  const endDate = endsAt ? new Date(endsAt) : null;

  if (isNaN(startDate.getTime())) { res.status(400).json({ error: "startsAt is not a valid ISO datetime" }); return; }
  if (endDate && isNaN(endDate.getTime())) { res.status(400).json({ error: "endsAt is not a valid ISO datetime" }); return; }
  if (endDate && endDate <= startDate) { res.status(400).json({ error: "endsAt must be after startsAt" }); return; }

  await db.update(jobsTable).set({
    proposedAppointmentAt: startDate,
    appointmentWindowEndAt: endDate,
    appointmentNotes: notes ?? null,
    appointmentConfirmedAt: null,
    appointmentChangeRequestedAt: null,
    appointmentReminderSentAt: null,
  }).where(eq(jobsTable.id, job.id));

  // Notify customer
  const [request, providerProfile] = await Promise.all([
    db.select().from(customerRequestsTable).where(eq(customerRequestsTable.id, job.requestId)).limit(1).then(r => r[0] ?? null),
    db.select({ displayName: providerProfilesTable.displayName }).from(providerProfilesTable).where(eq(providerProfilesTable.id, pid)).limit(1).then(r => r[0] ?? null),
  ]);

  if (request) {
    const lang = (request.preferredLanguage === "es" ? "es" : "en") as "en" | "es";
    const provName = publicName(providerProfile?.displayName ?? "Your provider");
    const ARUBA_TZ = "America/Aruba";
    const timeStr = startDate.toLocaleTimeString("en", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: ARUBA_TZ });
    const dateStr = startDate.toLocaleDateString("en", { weekday: "short", month: "short", day: "numeric", timeZone: ARUBA_TZ });

    notifyCustomersByRequest(request.id, {
      eventKey: `appointment:proposed:${job.id}:${startDate.getTime()}`,
      title: lang === "es" ? "Fecha de visita propuesta" : "Visit date proposed",
      body: `${provName}: ${dateStr} at ${timeStr}`,
    }).catch(() => {});

    // Post system event to customer conversation
    publishJobEvent({
      requestId: request.id,
      side: "customer",
      eventKey: `appointment_proposed:${job.id}:${startDate.getTime()}`,
      body: `${provName} has proposed a visit on ${dateStr} at ${timeStr}. Please confirm or request a different time.`,
      notificationLevel: "normal",
    }).catch(() => {});

    if (request.email) {
      const [settingsRow] = await db.select().from(platformSettingsTable).where(eq(platformSettingsTable.id, "singleton")).limit(1).catch(() => [null]);
      const publicUrl = (settingsRow as any)?.hasiPublicUrl ?? "https://hasiaruba.com";
      const statusUrl = `${publicUrl}/status/${request.statusToken}`;
      const html = appointmentProposedEmail(lang, request.requestNumber, provName, startDate, endDate, statusUrl, masked(notes ?? null));
      const subject = lang === "es"
        ? `Fecha de visita propuesta — ${request.requestNumber}`
        : `Visit date proposed — ${request.requestNumber}`;
      sendEmail({ to: request.email, subject, html }).catch(() => {});
    }
  }

  res.json({ ok: true });
});

/**
 * Statuses that a provider must NEVER be able to set via the portal PATCH endpoint.
 * "completed" and "dispute" are canonical terminal states that are only reached
 * through the dedicated completion-confirmation and dispute flows. Blocking them
 * here prevents bypassing those flows while still allowing all legitimate
 * provider-initiated transitions (on_my_way, arrived, work_started, work_in_progress,
 * inspection_scheduled, inspection_in_progress, cancelled, etc.).
 */
const PROVIDER_PORTAL_BLOCKED_STATUSES = new Set(["completed", "dispute"]);

// PATCH /api/provider/jobs/:id/status
router.patch("/jobs/:id/status", async (req, res) => {
  const pid = providerId(req);
  const { status, notes } = req.body as { status: string; notes?: string };

  if (!status || typeof status !== "string") {
    res.status(400).json({ error: "status is required" });
    return;
  }

  if (PROVIDER_PORTAL_BLOCKED_STATUSES.has(status)) {
    res.status(400).json({
      error: `'${status}' cannot be set via the status endpoint. Use the dedicated completion or dispute workflow instead.`,
    });
    return;
  }

  const [job] = await db.select().from(jobsTable).where(and(eq(jobsTable.id, req.params.id), eq(jobsTable.providerId, pid))).limit(1);
  if (!job) { res.status(404).json({ error: "Job not found" }); return; }

  // Guard against mutating jobs that are already in a terminal state
  if (PROVIDER_PORTAL_BLOCKED_STATUSES.has(job.status) || job.status === "cancelled") {
    res.status(409).json({ error: `Cannot update status — job is already in terminal state: ${job.status}` });
    return;
  }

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

  // Post system events for status transitions that have customer-visible meaning.
  // Quick-update statuses (on_my_way, arrived, work_started) post to both sides so
  // customers receive a friendly notification regardless of whether the provider
  // triggered the update from the chat action menu or the provider portal.
  const PROVIDER_STATUS_MESSAGES: Record<string, { internal: string; customer: string; level: "silent" | "normal" }> = {
    on_my_way: { internal: "Status — On My Way", customer: "Your provider is on the way", level: "silent" },
    arrived: { internal: "Status — Arrived", customer: "Your provider has arrived at the property", level: "silent" },
    work_started: { internal: "Status — Work Started", customer: "Work has begun on your request", level: "silent" },
    cancelled: { internal: "Status — Job Cancelled", customer: "The provider has cancelled this job. Our team will be in touch.", level: "normal" },
  };
  const statusMsg = PROVIDER_STATUS_MESSAGES[status];
  if (statusMsg) {
    publishJobEvent({
      requestId: job.requestId,
      providerId: pid,
      side: "both",
      eventKey: `provider_status:${job.id}:${status}:${Date.now()}`,
      body: statusMsg.customer,
      providerBody: statusMsg.internal,
      notificationLevel: statusMsg.level,
    }).catch(() => {});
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
  // A job the customer sent back ("Not yet") is marked done again: the keys of this round are new, so the
  // customer's push, WhatsApp card and chat note go out again (lib/publicCompletion).
  const { completionRound, roundSuffix } = await import("../lib/publicCompletion");
  const round = roundSuffix(await completionRound(job.id));
  // Only an open job can be marked done: a job already waiting for the customer, finished, in dispute or
  // cancelled is left alone (no second confirmation card, no reopening). Same set as the admin path (chat.ts).
  const moved = await db.transaction(async (tx) => {
    const [u] = await tx.update(jobsTable)
      .set({ status: "completion_pending", finalPrice, completionNotes: body.completionNotes, warrantyInfo: body.warrantyInfo, completionPendingAt: new Date() })
      .where(and(eq(jobsTable.id, job.id), sql`${jobsTable.status} NOT IN ('completed','dispute','cancelled','completion_pending')`))
      .returning({ id: jobsTable.id });
    if (!u) return false;
    await tx.update(customerRequestsTable).set({ status: "completion_pending", confirmationToken }).where(eq(customerRequestsTable.id, request.id));
    await tx.insert(requestStatusHistoryTable).values({ id: generateId(), requestId: request.id, status: "completion_pending", changedBy: pid });
    return true;
  });
  if (!moved) {
    res.status(409).json({
      error: job.status === "completion_pending"
        ? "This job is already marked done. The customer has been asked to confirm."
        : "This job can no longer be marked done.",
      status: job.status,
    });
    return;
  }

  const [profile] = await db.select().from(providerProfilesTable).where(eq(providerProfilesTable.id, pid)).limit(1);
  const [settings] = await db.select().from(platformSettingsTable).where(eq(platformSettingsTable.id, "singleton")).limit(1).catch(() => [null]);
  const publicUrl = (settings as any)?.hasiPublicUrl ?? "https://hasiaruba.com";
  const lang = (request.preferredLanguage as "en" | "es") ?? "en";
  const confirmUrl = `${publicUrl}/confirm/${confirmationToken}`;
  const html = completionConfirmationEmail(lang, request.requestNumber, profile?.displayName ?? "Provider", finalPrice, confirmUrl);
  await sendEmail({ to: request.email, subject: lang === "es" ? "Confirma que el trabajo fue completado" : "Confirm work completion", html });

  // Notify customer via push: work complete, confirmation required (fire-and-forget)
  notifyCustomersByRequest(request.id, {
    eventKey: `customer:${request.id}${round}:completion_pending`,
    title: "Please confirm work completion",
    body: `${publicName(profile?.displayName, "Your provider")} has marked the job as complete. Please review and confirm.`,
  }).catch(() => {});

  // Post system events to both conversations
  publishJobEvent({
    requestId: request.id,
    providerId: pid,
    side: "both",
    eventKey: `completion_pending:${job.id}${round}`,
    body: `${publicName(profile?.displayName, "Your provider")} has marked the work as complete. Please check your email to confirm.`,
    providerBody: "Your completion has been submitted. Waiting for customer confirmation.",
    notificationLevel: "normal",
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
    body: `${publicName(profile?.displayName, "A provider")} completed inspection for request ${request?.requestNumber ?? job.requestId}.`,
    linkPath: `/admin/requests`,
  }).catch(() => {});

  // Notify customer via push: inspection done, final quote coming (fire-and-forget)
  notifyCustomersByRequest(job.requestId, {
    eventKey: `customer:${job.requestId}:inspection_completed`,
    title: "Inspection completed",
    body: "Your inspection is done. A final quote will be available shortly.",
    type: "quote",
  }).catch(() => {});

  // Post system event to customer conversation
  publishJobEvent({
    requestId: job.requestId,
    side: "customer",
    eventKey: `inspection_completed:${job.id}`,
    body: `The inspection is complete. ${publicName(profile?.displayName, "Your provider")} will prepare a final quote shortly.`,
    notificationLevel: "normal",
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

  // Mark as generated — no fee charged
  const updates: Record<string, unknown> = { status: "generated", generatedAt: new Date() };
  const [updated] = await db.update(invoicesTable).set(updates).where(eq(invoicesTable.id, invoice.id)).returning();
  res.json({ ...updated, items: JSON.parse((updated.itemsJson as string) ?? "[]"), message: "Invoice generated." });
});

// GET /api/provider/earnings — period-filtered and lifetime earnings stats + job drilldown
router.get("/earnings", async (req, res) => {
  const pid = providerId(req);
  if (!pid) { res.status(403).json({ error: "Unauthorized" }); return; }

  const { period = "this_month", year, month } = req.query as { period?: string; year?: string; month?: string };

  // Compute date range
  const now = new Date();
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth(); // 0-indexed

  let rangeStart: Date | null = null;
  let rangeEnd: Date | null = null;

  switch (period) {
    case "this_month":
      rangeStart = new Date(currentYear, currentMonth, 1);
      rangeEnd = new Date(currentYear, currentMonth + 1, 0, 23, 59, 59, 999);
      break;
    case "last_month": {
      const y = currentMonth === 0 ? currentYear - 1 : currentYear;
      const m = currentMonth === 0 ? 11 : currentMonth - 1;
      rangeStart = new Date(y, m, 1);
      rangeEnd = new Date(y, m + 1, 0, 23, 59, 59, 999);
      break;
    }
    case "last_3_months":
      rangeStart = new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000);
      rangeEnd = now;
      break;
    case "this_year":
      rangeStart = new Date(currentYear, 0, 1);
      rangeEnd = new Date(currentYear, 11, 31, 23, 59, 59, 999);
      break;
    case "last_year":
      rangeStart = new Date(currentYear - 1, 0, 1);
      rangeEnd = new Date(currentYear - 1, 11, 31, 23, 59, 59, 999);
      break;
    case "custom": {
      const y = year ? parseInt(year, 10) : currentYear;
      const m = month ? parseInt(month, 10) - 1 : currentMonth; // convert to 0-indexed
      rangeStart = new Date(y, m, 1);
      rangeEnd = new Date(y, m + 1, 0, 23, 59, 59, 999);
      break;
    }
    case "all_time":
    default:
      rangeStart = null;
      rangeEnd = null;
      break;
  }

  const dateClauseMarketplace = rangeStart && rangeEnd
    ? sql`AND j.completed_at >= ${rangeStart.toISOString()} AND j.completed_at <= ${rangeEnd.toISOString()}`
    : sql``;

  const dateClauseDirect = rangeStart && rangeEnd
    ? sql`AND COALESCE(da.admin_approved_at, da.completion_submitted_at) >= ${rangeStart.toISOString()} AND COALESCE(da.admin_approved_at, da.completion_submitted_at) <= ${rangeEnd.toISOString()}`
    : sql``;

  // ── Marketplace jobs query ──────────────────────────────────────────────────
  // Payment status is tracked via provider_fee_entries (is_billed + statement paid),
  // NOT via statement_items which are never populated.
  const marketplaceResult = await db.execute(sql`
    SELECT
      j.id,
      j.job_number,
      j.completed_at,
      j.provider_earnings,
      j.hasi_fee  AS job_hasi_fee,
      pfe.amount_awg AS fee_amount,
      pfe.is_billed,
      ms.status   AS statement_status,
      ms.paid_at  AS statement_paid_at,
      sc.name     AS category_name,
      cr.request_number
    FROM jobs j
    LEFT JOIN provider_fee_entries pfe ON pfe.job_id = j.id AND pfe.entry_type = 'hasi_fee'
    LEFT JOIN monthly_statements ms ON ms.id = pfe.statement_id
    LEFT JOIN customer_requests cr ON cr.id = j.request_id
    LEFT JOIN service_categories sc ON sc.id = cr.category_id
    WHERE j.provider_id = ${pid}
      AND j.status = 'completed'
      ${dateClauseMarketplace}
    ORDER BY j.completed_at DESC
  `);

  // ── Direct assignment jobs query ────────────────────────────────────────────
  // approved_amount on direct_eligible_jobs = total (labour + materials) when present.
  // Falls back to admin_approved_amount → approved_labour_price → labour_price when
  // the eligible-job record doesn't exist yet (e.g. provider_marked_complete stage).
  // Invoice existence is NOT required for a completed job to appear in stats.
  const directResult = await db.execute(sql`
    SELECT
      da.id,
      da.assignment_number,
      da.admin_approved_at,
      da.completion_submitted_at,
      da.completion_breakdown_json,
      da.category_id,
      da.direct_category_id,
      da.title,
      da.admin_approved_amount,
      da.approved_labour_price,
      da.labour_price,
      dej.approved_amount    AS eligible_approved_amount,
      di.status              AS invoice_status,
      di.paid_at             AS invoice_paid_at,
      COALESCE(dc.name, sc.name) AS category_name,
      COALESCE(
        (SELECT SUM(pfe.amount_awg) FROM provider_fee_entries pfe
         WHERE pfe.direct_assignment_id = da.id AND pfe.entry_type = 'hasi_fee'),
        0
      ) AS raw_hasi_fee,
      COALESCE(
        (SELECT SUM(pfe.amount_awg) FROM provider_fee_entries pfe
         WHERE pfe.direct_assignment_id = da.id AND pfe.entry_type = 'founding_discount'),
        0
      ) AS founding_discount
    FROM direct_assignments da
    LEFT JOIN direct_eligible_jobs dej ON dej.assignment_id = da.id
    LEFT JOIN direct_invoice_jobs dij ON dij.eligible_job_id = dej.id
    LEFT JOIN direct_invoices di ON di.id = dij.invoice_id
    LEFT JOIN direct_categories dc ON dc.id = da.direct_category_id
    LEFT JOIN service_categories sc ON sc.id = da.category_id
    WHERE da.assigned_provider_id = ${pid}
      AND da.status IN ('admin_approved', 'ready_for_invoice', 'invoiced', 'provider_marked_complete')
      ${dateClauseDirect}
    ORDER BY COALESCE(da.admin_approved_at, da.completion_submitted_at) DESC
  `);

  // ── Lifetime stats ──────────────────────────────────────────────────────────
  // Marketplace: use provider_fee_entries (is_billed + statement paid) — not statement_items
  const lifetimeMarketplaceResult = await db.execute(sql`
    SELECT
      COALESCE(SUM(COALESCE(j.provider_earnings, 0)), 0) AS total_earned,
      COUNT(*) AS total_paid_jobs
    FROM jobs j
    LEFT JOIN provider_fee_entries pfe ON pfe.job_id = j.id AND pfe.entry_type = 'hasi_fee'
    LEFT JOIN monthly_statements ms ON ms.id = pfe.statement_id
    WHERE j.provider_id = ${pid}
      AND j.status = 'completed'
      AND pfe.is_billed = true
      AND ms.status = 'paid'
  `);

  // Direct: fetch individual rows so TypeScript can parse completion_breakdown_json
  // for the materials split and compute net provider earnings accurately.
  const lifetimeDirectResult = await db.execute(sql`
    SELECT
      dej.approved_amount    AS eligible_approved_amount,
      da.completion_breakdown_json,
      COALESCE(
        (SELECT SUM(pfe2.amount_awg) FROM provider_fee_entries pfe2
         WHERE pfe2.direct_assignment_id = da.id AND pfe2.entry_type = 'hasi_fee'),
        0
      ) AS raw_hasi_fee,
      COALESCE(
        (SELECT SUM(pfe3.amount_awg) FROM provider_fee_entries pfe3
         WHERE pfe3.direct_assignment_id = da.id AND pfe3.entry_type = 'founding_discount'),
        0
      ) AS founding_discount
    FROM direct_assignments da
    LEFT JOIN direct_eligible_jobs dej ON dej.assignment_id = da.id
    LEFT JOIN direct_invoice_jobs dij ON dij.eligible_job_id = dej.id
    LEFT JOIN direct_invoices di ON di.id = dij.invoice_id
    WHERE da.assigned_provider_id = ${pid}
      AND da.status IN ('admin_approved', 'ready_for_invoice', 'invoiced', 'provider_marked_complete')
      AND di.status = 'paid'
  `);

  // ── Process results ─────────────────────────────────────────────────────────

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const mRows: any[] = Array.isArray(marketplaceResult) ? marketplaceResult : (marketplaceResult as any).rows ?? [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const dRows: any[] = Array.isArray(directResult) ? directResult : (directResult as any).rows ?? [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const lmRows: any[] = Array.isArray(lifetimeMarketplaceResult) ? lifetimeMarketplaceResult : (lifetimeMarketplaceResult as any).rows ?? [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const ldRawRows: any[] = Array.isArray(lifetimeDirectResult) ? lifetimeDirectResult : (lifetimeDirectResult as any).rows ?? [];

  /** Parse completion_breakdown_json and sum material (non-labour) line items */
  function materialsFromJson(json: unknown): number {
    try {
      const breakdown: { type?: string; amount?: number; price?: number }[] = JSON.parse(String(json ?? "[]"));
      return breakdown
        .filter(item => item.type !== "labour")
        .reduce((s, item) => s + (item.amount ?? item.price ?? 0), 0);
    } catch { return 0; }
  }

  // Build jobs array
  interface EarningsJob {
    id: string;
    source: "marketplace" | "direct";
    jobNumber: string;
    service: string | null;
    completionDate: string | null;
    providerAmountAwg: number;
    hasiFeeAwg: number;
    paymentStatus: "paid" | "unpaid";
    paidDate: string | null;
    category: string | null;
    /** True when amount is based on agreed price — no admin-approved eligible record yet. */
    isEstimated: boolean;
  }

  const jobs: EarningsJob[] = [];

  for (const r of mRows) {
    // A marketplace job is paid when its fee entry has been billed (is_billed=true)
    // and the linked monthly_statement has status='paid'.
    const isPaid = r.is_billed === true && r.statement_status === "paid";
    // provider_earnings on the job is the authoritative net amount owed to the provider.
    const providerAmount = Math.round(Number(r.provider_earnings ?? 0) * 100) / 100;
    // fee_amount is the HASI fee from provider_fee_entries; fall back to job.hasi_fee.
    const hasiFee = Math.round(Number(r.fee_amount ?? r.job_hasi_fee ?? 0) * 100) / 100;
    jobs.push({
      id: r.id,
      source: "marketplace",
      jobNumber: r.request_number ?? r.job_number,
      service: r.category_name ?? null,
      completionDate: r.completed_at ? new Date(r.completed_at).toISOString() : null,
      providerAmountAwg: providerAmount,
      hasiFeeAwg: hasiFee,
      paymentStatus: isPaid ? "paid" : "unpaid",
      paidDate: r.statement_paid_at ? new Date(r.statement_paid_at).toISOString() : null,
      category: r.category_name ?? null,
      isEstimated: false,
    });
  }

  for (const r of dRows) {
    // A direct job is paid only when its linked invoice is marked paid by admin.
    // Jobs without an invoice (provider_marked_complete, admin_approved pre-invoice)
    // are unpaid but must still appear with a real amount.
    const isPaid = r.invoice_status === "paid";
    const netHasiFee = Math.round((Number(r.raw_hasi_fee ?? 0) - Number(r.founding_discount ?? 0)) * 100) / 100;

    let labourAmount: number;
    let isEstimated = false;
    if (r.eligible_approved_amount != null) {
      // Admin has created an eligible-job record — use it as the authoritative amount.
      // dej.approved_amount = labour + materials; subtract materials for the labour net.
      const eligibleTotal = Number(r.eligible_approved_amount);
      const materialsAmt = materialsFromJson(r.completion_breakdown_json);
      labourAmount = Math.max(0, eligibleTotal - materialsAmt);
    } else {
      // No eligible-job record yet (awaiting admin approval / pre-invoice).
      // Fall back to the agreed labour price — already excludes materials.
      const agreedAmount = Number(r.admin_approved_amount ?? r.approved_labour_price ?? r.labour_price ?? 0);
      labourAmount = Math.max(0, agreedAmount);
      isEstimated = true;
    }

    const providerAmount = Math.max(0, Math.round((labourAmount - Math.max(0, netHasiFee)) * 100) / 100);
    const completionDate = r.admin_approved_at ?? r.completion_submitted_at;
    jobs.push({
      id: r.id,
      source: "direct",
      jobNumber: r.assignment_number,
      service: r.category_name ?? r.title ?? null,
      completionDate: completionDate ? new Date(completionDate).toISOString() : null,
      providerAmountAwg: providerAmount,
      hasiFeeAwg: Math.max(0, netHasiFee),
      paymentStatus: isPaid ? "paid" : "unpaid",
      paidDate: r.invoice_paid_at ? new Date(r.invoice_paid_at).toISOString() : null,
      category: r.category_name ?? null,
      isEstimated,
    });
  }

  // Period stats
  const unpaidJobs = jobs.filter(j => j.paymentStatus === "unpaid");
  const paidJobs = jobs.filter(j => j.paymentStatus === "paid");
  const totalToBePaidAwg = Math.round(unpaidJobs.reduce((s, j) => s + j.providerAmountAwg, 0) * 100) / 100;
  const paidAwg = Math.round(paidJobs.reduce((s, j) => s + j.providerAmountAwg, 0) * 100) / 100;

  // Lifetime stats — aggregate lifetime direct rows in TypeScript using the same
  // materialsFromJson helper so the materials split is applied consistently.
  const ltMEarned = Number(lmRows[0]?.total_earned ?? 0);
  const ltMJobs = Number(lmRows[0]?.total_paid_jobs ?? 0);
  const ltDEarned = ldRawRows.reduce((sum, r) => {
    const netHasiFeeRow = Math.max(0, Number(r.raw_hasi_fee ?? 0) - Number(r.founding_discount ?? 0));
    const totalRow = Number(r.eligible_approved_amount ?? 0);
    const mats = materialsFromJson(r.completion_breakdown_json);
    const labour = Math.max(0, totalRow - mats);
    return sum + Math.max(0, labour - netHasiFeeRow);
  }, 0);
  const ltDJobs = ldRawRows.length;
  const totalEarnedAwg = Math.round((ltMEarned + ltDEarned) * 100) / 100;
  const totalPaidJobs = ltMJobs + ltDJobs;
  const averagePerPaidJobAwg = totalPaidJobs > 0
    ? Math.round((totalEarnedAwg / totalPaidJobs) * 100) / 100
    : 0;

  res.json({
    periodStats: {
      totalToBePaidAwg,
      paidAwg,
      jobsCompletedCount: jobs.length,
    },
    lifetimeStats: {
      totalEarnedAwg,
      totalPaidJobs,
      averagePerPaidJobAwg,
    },
    jobs,
  });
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

router.get("/statements/:id", async (req, res) => {
  const pid = providerId(req);
  const [statement] = await db.select().from(monthlyStatementsTable)
    .where(and(eq(monthlyStatementsTable.id, req.params.id), eq(monthlyStatementsTable.providerId, pid))).limit(1);
  if (!statement) { res.status(404).json({ error: "Statement not found" }); return; }
  const items = await db.select().from(statementItemsTable).where(eq(statementItemsTable.statementId, statement.id)).orderBy(statementItemsTable.createdAt);
  res.json({ statement, items });
});

router.get("/statements/:id/pdf", async (req, res) => {
  const pid = providerId(req);
  const [statement] = await db.select().from(monthlyStatementsTable)
    .where(and(eq(monthlyStatementsTable.id, req.params.id), eq(monthlyStatementsTable.providerId, pid))).limit(1);
  if (!statement?.pdfStorageKey && !statement?.pdfUrl) { res.status(404).json({ error: "Statement PDF not available" }); return; }
  const url = await new ObjectStorageService().getSignedDownloadURL(statement.pdfStorageKey ?? statement.pdfUrl!, 300);
  res.json({ url });
});

// ─── Invoice Template ────────────────────────────────────────────────────────
// Sensitive fields (persoonsnummer, bankAccountNumber) are masked to last-4
// characters in the provider-facing GET. Admin GET (in admin.ts) returns full values.

function maskSensitive(value: string | null | undefined): string | null {
  if (!value) return value ?? null;
  if (value.length <= 4) return "*".repeat(value.length);
  return "•".repeat(value.length - 4) + value.slice(-4);
}

// POST /api/provider/me/invoice-logo — validate upload token and return the logo object path as logoUrl
router.post("/me/invoice-logo", async (req, res) => {
  const pid = providerId(req);
  const { objectPath, uploadTokenId } = req.body as { objectPath?: string; uploadTokenId?: string };
  if (!objectPath || !uploadTokenId) {
    res.status(400).json({ error: "objectPath and uploadTokenId are required" }); return;
  }

  const [token] = await db.select().from(mediaUploadTokensTable)
    .where(eq(mediaUploadTokensTable.id, uploadTokenId)).limit(1);
  if (!token) { res.status(400).json({ error: "Invalid upload token" }); return; }
  if (token.objectPath !== objectPath) { res.status(400).json({ error: "Upload token path mismatch" }); return; }
  if (token.usedAt) { res.status(400).json({ error: "Upload token already used" }); return; }
  if (new Date(token.expiresAt) < new Date()) { res.status(400).json({ error: "Upload token expired" }); return; }

  const { ObjectStorageService, ObjectNotFoundError } = await import("../lib/objectStorage");
  const storageSvc = new ObjectStorageService();
  const ALLOWED_IMAGE_TYPES = new Set(["image/jpeg", "image/jpg", "image/png", "image/webp", "image/gif", "image/heic", "image/heif"]);
  const MAX_FILE_SIZE = 5 * 1024 * 1024; // 5 MB for logos

  try {
    const meta = await storageSvc.getObjectEntityMetadata(objectPath);
    const ct = meta.contentType.split(";")[0].trim().toLowerCase();
    if (!ALLOWED_IMAGE_TYPES.has(ct)) { res.status(400).json({ error: "Stored file is not an allowed image type" }); return; }
    if (meta.size > MAX_FILE_SIZE) { res.status(400).json({ error: "Logo image must be 5 MB or smaller" }); return; }
  } catch (e) {
    if (e instanceof ObjectNotFoundError) { res.status(400).json({ error: "Uploaded file not found in storage" }); return; }
    throw e;
  }

  // Atomically claim the token
  const claimed = await db.update(mediaUploadTokensTable)
    .set({ usedAt: new Date() })
    .where(and(
      eq(mediaUploadTokensTable.id, uploadTokenId),
      sql`${mediaUploadTokensTable.usedAt} IS NULL`,
      sql`${mediaUploadTokensTable.expiresAt} > NOW()`,
      eq(mediaUploadTokensTable.objectPath, objectPath),
    ))
    .returning({ id: mediaUploadTokensTable.id });
  if (claimed.length === 0) { res.status(400).json({ error: "Upload token invalid or already used" }); return; }

  // Directly write the verified path into this provider's invoice template.
  // This is the ONLY code path that can set logoUrl — the template PUT route
  // does not accept logoUrl to prevent unauthorized private-object disclosure.
  const [existingTmpl] = await db.select({ id: providerInvoiceTemplatesTable.id })
    .from(providerInvoiceTemplatesTable)
    .where(eq(providerInvoiceTemplatesTable.providerId, pid)).limit(1);

  if (existingTmpl) {
    await db.update(providerInvoiceTemplatesTable)
      .set({ logoUrl: objectPath } as Partial<typeof providerInvoiceTemplatesTable.$inferInsert>)
      .where(eq(providerInvoiceTemplatesTable.id, existingTmpl.id));
  } else {
    const newRow: typeof providerInvoiceTemplatesTable.$inferInsert = {
      id: pid,
      providerId: pid,
      logoUrl: objectPath,
    };
    await db.insert(providerInvoiceTemplatesTable).values(newRow);
  }

  res.json({ logoUrl: objectPath });
});

// DELETE /api/provider/me/invoice-logo — clear the stored logo URL
router.delete("/me/invoice-logo", async (req, res) => {
  const pid = providerId(req);
  await db.update(providerInvoiceTemplatesTable)
    .set({ logoUrl: null } as Record<string, unknown>)
    .where(eq(providerInvoiceTemplatesTable.providerId, pid));
  res.json({ ok: true });
});

// GET /api/provider/me/invoice-template
router.get("/me/invoice-template", async (req, res) => {
  const pid = providerId(req);
  const [tmpl] = await db.select().from(providerInvoiceTemplatesTable)
    .where(eq(providerInvoiceTemplatesTable.providerId, pid)).limit(1);
  if (!tmpl) { res.json(null); return; }
  res.json({
    ...tmpl,
    persoonsnummer: maskSensitive(tmpl.persoonsnummer),
    bankAccountNumber: maskSensitive(tmpl.bankAccountNumber),
  });
});

// PUT /api/provider/me/invoice-template — create or fully replace the template
router.put("/me/invoice-template", async (req, res) => {
  const pid = providerId(req);
  const body = req.body as Record<string, unknown>;

  const str = (k: string): string | null | undefined => {
    if (!(k in body)) return undefined;
    const v = body[k];
    return typeof v === "string" ? (v.trim() || null) : null;
  };
  const num = (k: string): number | null | undefined => {
    if (!(k in body)) return undefined;
    const v = Number(body[k]);
    return Number.isFinite(v) ? v : null;
  };
  const bool_ = (k: string): boolean | undefined => {
    if (!(k in body)) return undefined;
    return Boolean(body[k]);
  };

  const vals: Record<string, unknown> = {};
  const maybeSet = (k: string, v: unknown) => { if (v !== undefined) vals[k] = v; };

  maybeSet("legalName",             str("legalName"));
  maybeSet("kvkNumber",             str("kvkNumber"));
  maybeSet("persoonsnummer",        str("persoonsnummer"));
  maybeSet("invoiceEmail",          str("invoiceEmail"));
  maybeSet("invoicePhone",          str("invoicePhone"));
  maybeSet("accountHolderName",     str("accountHolderName"));
  maybeSet("bankName",              str("bankName"));
  maybeSet("bankAccountNumber",     str("bankAccountNumber"));
  maybeSet("defaultCurrency",       str("defaultCurrency") ?? undefined);
  // logoUrl is intentionally excluded — it can only be set via POST /me/invoice-logo
  // to ensure the path is verified as belonging to this provider.
  maybeSet("businessAddress",       str("businessAddress"));
  maybeSet("invoiceColor",          (() => {
    const raw = str("invoiceColor");
    if (raw === undefined) return undefined;
    if (raw === null) return null;
    // Only accept 3- or 6-digit hex (#RGB / #RRGGBB) — the two forms PDFKit handles correctly.
    // The UI <input type="color"> always emits 6-digit hex, so 4/8-digit alpha forms are never
    // produced by normal use but could be sent directly; reject them here to prevent bad PDF colors.
    return /^#[0-9A-Fa-f]{3}$|^#[0-9A-Fa-f]{6}$/.test(raw) ? raw : undefined;
  })());
  maybeSet("taxNumber",             str("taxNumber"));
  maybeSet("taxApplicable",         bool_("taxApplicable"));
  maybeSet("taxPercentage",         num("taxPercentage"));
  maybeSet("taxDescription",        str("taxDescription"));
  maybeSet("invoicePrefix",         str("invoicePrefix") ?? undefined);
  maybeSet("startingInvoiceNumber", (() => {
    if (!("startingInvoiceNumber" in body)) return undefined;
    const v = Number(body.startingInvoiceNumber);
    return Number.isFinite(v) && v >= 1 ? Math.floor(v) : undefined;
  })());
  maybeSet("paymentInstructions",   str("paymentInstructions"));
  maybeSet("invoiceNotes",          str("invoiceNotes"));

  const [existing] = await db.select({ id: providerInvoiceTemplatesTable.id })
    .from(providerInvoiceTemplatesTable)
    .where(eq(providerInvoiceTemplatesTable.providerId, pid)).limit(1);

  if (existing) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await db.update(providerInvoiceTemplatesTable).set(vals as any).where(eq(providerInvoiceTemplatesTable.id, existing.id));
  } else {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await db.insert(providerInvoiceTemplatesTable).values({ id: pid, providerId: pid, ...vals } as any);
  }
  {
    // Hands-off invoices (autonomy round, C4): a run skipped for missing details goes again at once.
    const { rerunAfterDetailsSaved } = await import("../lib/orgHandsOffInvoicing");
    void rerunAfterDetailsSaved(pid).catch((err) => logger.warn({ err, providerId: pid }, "hands-off invoice re-run after saving details failed"));
  }

  const [updated] = await db.select().from(providerInvoiceTemplatesTable)
    .where(eq(providerInvoiceTemplatesTable.providerId, pid)).limit(1);
  res.json({
    ...updated,
    persoonsnummer: maskSensitive(updated?.persoonsnummer),
    bankAccountNumber: maskSensitive(updated?.bankAccountNumber),
  });
});

// POST /api/provider/invites/:token/on-call-respond
// Provider submits an on-call response for an on-call request.
router.post("/invites/:token/on-call-respond", async (req, res) => {
  const pid = providerId(req);

  const [invite] = await db.select().from(requestProviderInvitesTable)
    .where(eq(requestProviderInvitesTable.inviteToken, req.params.token)).limit(1);
  if (!invite || invite.providerId !== pid) { res.status(404).json({ error: "Invite not found" }); return; }

  const [request] = await db.select().from(customerRequestsTable).where(eq(customerRequestsTable.id, invite.requestId)).limit(1);
  if (!request || request.timingType !== "on_call") {
    res.status(400).json({ error: "This invite is not for an on-call request" }); return;
  }

  if (invite.expiresAt && new Date(invite.expiresAt) < new Date()) {
    res.status(410).json({ error: "This invite has expired" }); return;
  }

  const body = req.body as {
    responseType?: string;
    arrivalEstimateMinutes?: number;
    calloutFeeAwg?: number;
    hourlyRateAwg?: number;
    fixedQuoteAwg?: number;
    inspectionRequired?: boolean;
    note?: string;
  };

  const VALID_ON_CALL_TYPES = ["available_now", "estimated_arrival", "call_out_fee", "hourly_rate", "fixed_quote", "inspection_required", "clarification", "declined"] as const;
  const responseType = body.responseType as typeof VALID_ON_CALL_TYPES[number];
  if (!responseType || !VALID_ON_CALL_TYPES.includes(responseType)) {
    res.status(400).json({ error: "Invalid responseType", allowed: VALID_ON_CALL_TYPES }); return;
  }

  // ── Server-side validation: response-type-specific required fields ──────────
  const isFinitePositive = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;
  const isFiniteNonNeg  = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;

  if (responseType === "estimated_arrival") {
    if (!isFinitePositive(body.arrivalEstimateMinutes) || !Number.isInteger(body.arrivalEstimateMinutes)) {
      res.status(400).json({ error: "estimated_arrival requires arrivalEstimateMinutes to be a positive integer" }); return;
    }
  }
  if (responseType === "call_out_fee") {
    if (!isFinitePositive(body.calloutFeeAwg)) {
      res.status(400).json({ error: "call_out_fee requires calloutFeeAwg to be a positive number" }); return;
    }
  }
  if (responseType === "hourly_rate") {
    if (!isFinitePositive(body.hourlyRateAwg)) {
      res.status(400).json({ error: "hourly_rate requires hourlyRateAwg to be a positive number" }); return;
    }
  }
  if (responseType === "fixed_quote") {
    if (!isFinitePositive(body.fixedQuoteAwg)) {
      res.status(400).json({ error: "fixed_quote requires fixedQuoteAwg to be a positive number" }); return;
    }
  }
  // Any supplied numeric field must be finite and non-negative (prevents NaN/Infinity in DB)
  if (body.arrivalEstimateMinutes !== undefined && !isFiniteNonNeg(body.arrivalEstimateMinutes)) {
    res.status(400).json({ error: "arrivalEstimateMinutes must be a finite non-negative number" }); return;
  }
  if (body.calloutFeeAwg !== undefined && !isFiniteNonNeg(body.calloutFeeAwg)) {
    res.status(400).json({ error: "calloutFeeAwg must be a finite non-negative number" }); return;
  }
  if (body.hourlyRateAwg !== undefined && !isFiniteNonNeg(body.hourlyRateAwg)) {
    res.status(400).json({ error: "hourlyRateAwg must be a finite non-negative number" }); return;
  }
  if (body.fixedQuoteAwg !== undefined && !isFiniteNonNeg(body.fixedQuoteAwg)) {
    res.status(400).json({ error: "fixedQuoteAwg must be a finite non-negative number" }); return;
  }

  // Upsert: one response per provider per request
  const existing = await db.select({ id: onCallResponsesTable.id })
    .from(onCallResponsesTable)
    .where(and(eq(onCallResponsesTable.requestId, request.id), eq(onCallResponsesTable.providerId, pid)))
    .limit(1);

  const responseId = existing[0]?.id ?? generateId();

  const vals = {
    requestId: request.id,
    providerId: pid,
    responseType,
    arrivalEstimateMinutes: typeof body.arrivalEstimateMinutes === "number" ? Math.round(body.arrivalEstimateMinutes) : null,
    calloutFeeAwg: typeof body.calloutFeeAwg === "number" ? Math.round(body.calloutFeeAwg) : null,
    hourlyRateAwg: typeof body.hourlyRateAwg === "number" ? Math.round(body.hourlyRateAwg) : null,
    fixedQuoteAwg: typeof body.fixedQuoteAwg === "number" ? Math.round(body.fixedQuoteAwg) : null,
    inspectionRequired: body.inspectionRequired ?? false,
    note: body.note?.trim() ?? null,
  };

  if (existing[0]) {
    await db.update(onCallResponsesTable).set(vals).where(eq(onCallResponsesTable.id, existing[0].id));
  } else {
    await db.insert(onCallResponsesTable).values({ id: responseId, ...vals });
  }

  // Claim the invite (non-declined responses mark invite as responded)
  if (responseType !== "declined") {
    await db.update(requestProviderInvitesTable)
      .set({ status: "responded" })
      .where(eq(requestProviderInvitesTable.id, invite.id));
  }

  // ── State transition: first actionable response moves request to under_review ─
  // This makes the request comparison page live for the customer and is
  // race-safe: the conditional WHERE only matches received / providers_contacted;
  // if two providers respond simultaneously only one transition fires.
  // A website on-call request is released at once and stays `received` (only the
  // admin invite route sets providers_contacted), so `received` moves on too:
  // otherwise the customer's page kept "waiting" while providers had answered.
  const RESPONSE_TRIGGERS_TRANSITION = ["available_now", "estimated_arrival", "call_out_fee", "hourly_rate", "fixed_quote"];
  let statusTransitioned = false;
  if (RESPONSE_TRIGGERS_TRANSITION.includes(responseType)) {
    const transitioned = await db.update(customerRequestsTable)
      .set({ status: "under_review" })
      .where(and(
        eq(customerRequestsTable.id, request.id),
        inArray(customerRequestsTable.status, ["received", "providers_contacted"]),
      ))
      .returning({ id: customerRequestsTable.id });
    if (transitioned.length > 0) {
      await db.insert(requestStatusHistoryTable).values({
        id: generateId(), requestId: request.id,
        status: "under_review", changedBy: "system",
        notes: "On-call response received — moved to under_review",
      });
      statusTransitioned = true;
    }
  }

  await logAudit({
    actor: pid, actorRole: "provider", action: "on_call_respond",
    entityType: "request", entityId: request.id,
    description: `Provider submitted on-call response: ${responseType}`,
  });

  // Notify admin (push). The customer already sees an actionable answer on the comparison page.
  notifyAdmin({
    eventKey: `on_call_response:${responseId}`,
    title: "On-call response received",
    body: `A provider responded to on-call request ${request.requestNumber} — ${responseType}${RESPONSE_TRIGGERS_TRANSITION.includes(responseType) ? ". The customer sees it on the comparison page; nothing to do." : ""}`,
    linkPath: `/admin/requests/${request.id}`,
  }).catch(() => {});

  // Notify customer via push so they know to open the comparison link
  if (RESPONSE_TRIGGERS_TRANSITION.includes(responseType)) {
    notifyCustomersByRequest(request.id, {
      eventKey: `on_call_response:${responseId}:customer`,
      title: statusTransitioned
        ? "A provider is available! 🔔"
        : "New provider response",
      body: statusTransitioned
        ? `A provider has responded to your urgent request ${request.requestNumber}. Tap to see their offer.`
        : `Another provider responded to ${request.requestNumber}. Tap to compare.`,
      type: "quote",
    }).catch(() => {});
  }

  // ── Emails: customer + admin ───────────────────────────────────────────────
  // Fire-and-forget — never block the provider's response
  (async () => {
    try {
      const [settings] = await db.select().from(platformSettingsTable)
        .where(eq(platformSettingsTable.id, "singleton")).limit(1).catch(() => [null]);
      const publicUrl = (settings as any)?.hasiPublicUrl ?? "https://hasiaruba.com";
      const adminEmail = process.env.ADMIN_EMAIL ?? "admin@hasiaruba.com";

      const [providerRow] = await db.select({ displayName: providerProfilesTable.displayName })
        .from(providerProfilesTable).where(eq(providerProfilesTable.id, pid)).limit(1);
      const providerName = providerRow?.displayName ?? "Provider";

      const comparisonUrl = `${publicUrl}/comparison/${request.comparisonToken}`;
      const adminRequestUrl = `${publicUrl}/admin/requests/${request.id}`;
      const lang = (request.preferredLanguage as "en" | "es") ?? "en";

      // Customer email — only for actionable (non-declined) response types
      if (RESPONSE_TRIGGERS_TRANSITION.includes(responseType) && request.email && request.comparisonToken) {
        const html = statusTransitioned
          ? onCallProviderFirstResponseEmail(lang, request.fullName, request.requestNumber, comparisonUrl)
          : onCallProviderAdditionalResponseEmail(lang, request.fullName, request.requestNumber, comparisonUrl);
        const subject = statusTransitioned
          ? (lang === "es" ? `⚡ Proveedor disponible — ${request.requestNumber}` : `⚡ Provider available — ${request.requestNumber}`)
          : (lang === "es" ? `Nueva respuesta on-call — ${request.requestNumber}` : `New on-call response — ${request.requestNumber}`);
        await sendEmail({ to: request.email, subject, html });
      }

      // Admin email — every response including declined
      const adminHtml = adminOnCallResponseEmail(request.requestNumber, providerName, responseType, adminRequestUrl);
      await sendEmail({ to: adminEmail, subject: `On-call response — ${request.requestNumber}`, html: adminHtml });
    } catch {
      // Non-fatal — emails are best-effort
    }
  })();

  return res.status(201).json({ responseId, message: "On-call response submitted" });
});

// ── Provider Messaging Hub ────────────────────────────────────────────────────

/**
 * GET /api/provider/conversations
 * List all conversations where this provider is a participant.
 * Ordered by latest activity (latest message, or conversation created_at).
 *
 * Query params:
 *   search      — filter by request number, assignment number, or job title (case-insensitive)
 *   unread_only — 'true' to show only conversations with unread messages
 *   limit       — page size (default 60, max 100)
 *   cursor      — ISO timestamp; returns conversations with latest_at < cursor
 */
router.get("/conversations", async (req, res) => {
  const pid = providerId(req);
  const { search, unread_only, limit = "60", cursor } = req.query as {
    search?: string;
    unread_only?: string;
    limit?: string;
    cursor?: string;
  };

  const limitNum = Math.min(100, Math.max(1, parseInt(limit)));
  const onlyUnread = unread_only === "true";

  // Build dynamic WHERE fragments with bound parameters (no sql.raw interpolation)
  type SQLFragment = ReturnType<typeof sql>;
  const fragments: SQLFragment[] = [
    // Only conversations where this provider is an active participant
    sql`jcp.participant_type = 'provider'`,
    sql`jcp.user_id = ${pid}`,
    sql`jcp.removed_at IS NULL`,
  ];

  if (onlyUnread) {
    fragments.push(sql`jcp.unread_count > 0`);
  }
  if (cursor) {
    const cursorDate = new Date(cursor);
    if (!isNaN(cursorDate.getTime())) {
      fragments.push(sql`COALESCE(lm.msg_at, jc.created_at) < ${cursorDate}`);
    }
  }
  if (search?.trim()) {
    const term = `%${search.trim().toLowerCase()}%`;
    fragments.push(sql`(
      LOWER(cr.request_number)       LIKE ${term}
      OR LOWER(cr.title)             LIKE ${term}
      OR LOWER(da.assignment_number) LIKE ${term}
      OR LOWER(da.title)             LIKE ${term}
      OR LOWER(sc.name)              LIKE ${term}
    )`);
  }

  const whereClause = sql`WHERE ${sql.join(fragments, sql` AND `)}`;

  const rawResult = await db.execute(sql`
    WITH latest_msg AS (
      SELECT DISTINCT ON (conversation_id)
        conversation_id,
        body,
        sender_type,
        created_at AS msg_at
      FROM job_messages
      WHERE message_type <> 'internal_note'
      ORDER BY conversation_id, created_at DESC
    )
    SELECT
      jc.id,
      jc.job_type,
      jc.conversation_status,
      jc.request_id,
      jc.direct_assignment_id,
      jc.created_at,
      lm.body         AS latest_body,
      lm.sender_type  AS latest_sender_type,
      lm.msg_at       AS latest_at,
      jcp.unread_count AS provider_unread_count,
      -- Marketplace metadata
      cr.request_number,
      cr.title         AS cr_title,
      cr.status        AS cr_status,
      sc.name          AS category_name,
       (
         SELECT rpi.invite_token
         FROM request_provider_invites rpi
         WHERE rpi.request_id = jc.request_id AND rpi.provider_id = ${pid}
         ORDER BY rpi.created_at DESC
         LIMIT 1
       ) AS invite_token,
      -- Direct assignment metadata
      da.assignment_number,
      da.title         AS da_title,
      da.status        AS da_status
    FROM job_conversations jc
    JOIN job_conversation_participants jcp ON (
      jcp.conversation_id = jc.id
      AND jcp.participant_type = 'provider'
      AND jcp.user_id = ${pid}
      AND jcp.removed_at IS NULL
    )
    LEFT JOIN latest_msg lm       ON lm.conversation_id = jc.id
    LEFT JOIN customer_requests cr ON jc.request_id = cr.id
    LEFT JOIN service_categories sc ON cr.category_id = sc.id
    LEFT JOIN direct_assignments da ON jc.direct_assignment_id = da.id
    ${whereClause}
    ORDER BY COALESCE(lm.msg_at, jc.created_at) DESC
    LIMIT ${limitNum}
  `);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rows: any[] = Array.isArray(rawResult) ? rawResult : (rawResult as any).rows ?? [];

  const conversations = rows.map((r) => ({
    id: r.id as string,
    jobType: r.job_type as string,
    conversationStatus: r.conversation_status as string,
    requestId: r.request_id as string | null,
    directAssignmentId: r.direct_assignment_id as string | null,
    createdAt: r.created_at as string,
    latestMessage: r.latest_at
      ? {
          body: r.latest_body as string | null,
          senderType: r.latest_sender_type as string | null,
          createdAt: r.latest_at as string,
        }
      : null,
    providerUnreadCount: r.provider_unread_count != null ? Number(r.provider_unread_count) : 0,
    requestNumber: r.request_number as string | null,
    assignmentNumber: r.assignment_number as string | null,
    jobTitle: (r.cr_title ? masked(r.cr_title as string) : r.da_title) as string | null,
    jobStatus: (r.cr_status ?? r.da_status) as string | null,
    categoryName: r.category_name as string | null,
    inviteToken: r.invite_token as string | null,
  }));

  const hasMore = conversations.length === limitNum;
  const nextCursor =
    hasMore && conversations.length > 0
      ? (conversations[conversations.length - 1].latestMessage?.createdAt ??
         conversations[conversations.length - 1].createdAt)
      : null;

  res.json({ conversations, hasMore, nextCursor });
});

/**
 * GET /api/provider/conversations/unread-count
 * Total unread messages across all provider conversations.
 * Used for the nav badge.
 * NOTE: This MUST be registered before /conversations/:conversationId so Express
 * does not treat the literal "unread-count" string as a conversationId param.
 */
router.get("/conversations/unread-count", async (req, res) => {
  const pid = providerId(req);

  const [row] = await db
    .select({ total: sql<number>`COALESCE(SUM(unread_count), 0)::int` })
    .from(jobConversationParticipantsTable)
    .where(
      and(
        eq(jobConversationParticipantsTable.participantType, "provider"),
        eq(jobConversationParticipantsTable.userId, pid),
        sql`${jobConversationParticipantsTable.removedAt} IS NULL`,
      ),
    );

  res.json({ unreadCount: row?.total ?? 0 });
});

/**
 * GET /api/provider/conversations/:conversationId
 * Fetch a single conversation's metadata if this provider is a participant.
 * Used by the messages page deep-link fallback when the conversation is not
 * in the current (paginated) list.
 */
router.get("/conversations/:conversationId", async (req, res) => {
  const pid = providerId(req);
  const { conversationId } = req.params;

  const rawResult = await db.execute(sql`
    WITH latest_msg AS (
      SELECT DISTINCT ON (conversation_id)
        conversation_id,
        body,
        sender_type,
        created_at AS msg_at
      FROM job_messages
      WHERE conversation_id = ${conversationId}
        AND message_type <> 'internal_note'
      ORDER BY conversation_id, created_at DESC
    )
    SELECT
      jc.id,
      jc.job_type,
      jc.conversation_status,
      jc.request_id,
      jc.direct_assignment_id,
      jc.created_at,
      lm.body         AS latest_body,
      lm.sender_type  AS latest_sender_type,
      lm.msg_at       AS latest_at,
      jcp.unread_count AS provider_unread_count,
      cr.request_number,
      cr.title         AS cr_title,
      cr.status        AS cr_status,
      sc.name          AS category_name,
       (
         SELECT rpi.invite_token
         FROM request_provider_invites rpi
         WHERE rpi.request_id = jc.request_id AND rpi.provider_id = ${pid}
         ORDER BY rpi.created_at DESC
         LIMIT 1
       ) AS invite_token,
      da.assignment_number,
      da.title         AS da_title,
      da.status        AS da_status
    FROM job_conversations jc
    JOIN job_conversation_participants jcp ON (
      jcp.conversation_id = jc.id
      AND jcp.participant_type = 'provider'
      AND jcp.user_id = ${pid}
      AND jcp.removed_at IS NULL
    )
    LEFT JOIN latest_msg lm       ON lm.conversation_id = jc.id
    LEFT JOIN customer_requests cr ON jc.request_id = cr.id
    LEFT JOIN service_categories sc ON cr.category_id = sc.id
    LEFT JOIN direct_assignments da ON jc.direct_assignment_id = da.id
    WHERE jc.id = ${conversationId}
    LIMIT 1
  `);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rows: any[] = Array.isArray(rawResult) ? rawResult : (rawResult as any).rows ?? [];
  if (rows.length === 0) {
    return res.status(404).json({ error: "Conversation not found or access denied" });
  }

  const r = rows[0];
  return res.json({
    id: r.id as string,
    jobType: r.job_type as string,
    conversationStatus: r.conversation_status as string,
    requestId: r.request_id as string | null,
    directAssignmentId: r.direct_assignment_id as string | null,
    createdAt: r.created_at as string,
    latestMessage: r.latest_at
      ? { body: r.latest_body as string | null, senderType: r.latest_sender_type as string | null, createdAt: r.latest_at as string }
      : null,
    providerUnreadCount: r.provider_unread_count != null ? Number(r.provider_unread_count) : 0,
    requestNumber: r.request_number as string | null,
    assignmentNumber: r.assignment_number as string | null,
    jobTitle: (r.cr_title ? masked(r.cr_title as string) : r.da_title) as string | null,
    jobStatus: (r.cr_status ?? r.da_status) as string | null,
    categoryName: r.category_name as string | null,
    inviteToken: r.invite_token as string | null,
  });
});

export default router;
