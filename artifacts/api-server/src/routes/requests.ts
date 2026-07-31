import { Router } from "express";
import { db, customerRequestsTable, requestStatusHistoryTable, requestSequenceTable, requestProviderInvitesTable, providerResponsesTable, providerProfilesTable, jobsTable, completionConfirmationsTable, reviewsTable, platformSettingsTable, requestMediaTable, mediaUploadTokensTable } from "@workspace/db";
import { eq, and, sql } from "drizzle-orm";
import { ObjectStorageService, ObjectNotFoundError } from "../lib/objectStorage";

const objectStorageService = new ObjectStorageService();

const ALLOWED_IMAGE_CONTENT_TYPES = new Set([
  'image/jpeg', 'image/jpg', 'image/png',
  'image/webp', 'image/gif', 'image/heic', 'image/heif',
]);
const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024;
import { generateId, generateSecureToken, formatRequestNumber } from "../lib/tokens";
import { logAudit } from "../lib/audit";
import { sendEmail, customerRequestConfirmation, completionConfirmationEmail, reviewInvitationEmail } from "../lib/email";

const router = Router();

const STATUS_LABELS: Record<string, { en: string; es: string }> = {
  received: { en: "Request received", es: "Solicitud recibida" },
  under_review: { en: "Under review", es: "En revisión" },
  providers_contacted: { en: "Providers contacted", es: "Proveedores contactados" },
  responses_received: { en: "Responses received", es: "Respuestas recibidas" },
  options_available: { en: "Options available", es: "Opciones disponibles" },
  provider_selected: { en: "Provider selected", es: "Proveedor seleccionado" },
  inspection_scheduled: { en: "Inspection scheduled", es: "Inspección programada" },
  work_in_progress: { en: "Work in progress", es: "Trabajo en progreso" },
  completion_pending: { en: "Awaiting your confirmation", es: "Confirmación pendiente" },
  completed: { en: "Completed", es: "Completado" },
  issue_reported: { en: "Issue reported", es: "Problema reportado" },
  cancelled: { en: "Cancelled", es: "Cancelado" },
};

async function nextRequestNumber(): Promise<number> {
  const [seq] = await db.select().from(requestSequenceTable).where(eq(requestSequenceTable.id, "singleton")).limit(1);
  if (!seq) {
    await db.insert(requestSequenceTable).values({ id: "singleton", lastNumber: 1001 });
    return 1001;
  }
  const next = seq.lastNumber + 1;
  await db.update(requestSequenceTable).set({ lastNumber: next }).where(eq(requestSequenceTable.id, "singleton"));
  return next;
}

async function getSettings() {
  const [settings] = await db.select().from(platformSettingsTable).where(eq(platformSettingsTable.id, "singleton")).limit(1).catch(() => [null]);
  return { hasiWhatsapp: (settings as any)?.hasiWhatsappNumber ?? "+2975000000", publicUrl: (settings as any)?.hasiPublicUrl ?? "https://hasiaruba.com" };
}

// POST /api/requests — submit a customer request
router.post("/", async (req, res) => {
  const body = req.body as {
    fullName: string; whatsapp: string; email: string;
    categoryId: string; areaId: string; subcategoryId?: string;
    title: string; description: string;
    preferredDate?: string; isFlexibleDate?: boolean; isUrgent?: boolean;
    hasAccess?: boolean; inspectionAccepted?: boolean;
    budgetAwg?: number; preferredLanguage?: string; address?: string;
    uploadTokenIds?: string[]; // server-issued tokens from POST /api/storage/uploads/request-url
  };

  if (!body.fullName || !body.email || !body.whatsapp || !body.categoryId || !body.areaId || !body.title || !body.description) {
    res.status(400).json({ error: "Missing required fields" });
    return;
  }

  const requestId = generateId();
  const requestNumber = formatRequestNumber(await nextRequestNumber());
  const statusToken = generateSecureToken();
  const lang = (body.preferredLanguage === "es" ? "es" : "en") as "en" | "es";

  await db.insert(customerRequestsTable).values({
    id: requestId,
    requestNumber,
    preferredLanguage: lang,
    fullName: body.fullName,
    whatsapp: body.whatsapp,
    email: body.email.toLowerCase(),
    categoryId: body.categoryId,
    subcategoryId: body.subcategoryId,
    areaId: body.areaId,
    address: body.address,
    title: body.title,
    description: body.description,
    preferredDate: body.preferredDate,
    isFlexibleDate: body.isFlexibleDate ?? false,
    isUrgent: body.isUrgent ?? false,
    hasAccess: body.hasAccess ?? true,
    inspectionAccepted: body.inspectionAccepted ?? false,
    budgetAwg: body.budgetAwg,
    status: "received",
    statusToken,
  });

  await db.insert(requestStatusHistoryTable).values({
    id: generateId(), requestId, status: "received", changedBy: "system",
    notes: "Request submitted by customer",
  });

  // Save uploaded photos — validate each upload token was server-issued, unexpired, and unused
  if (body.uploadTokenIds && body.uploadTokenIds.length > 0) {
    const tokenIds = body.uploadTokenIds.slice(0, 5); // hard cap: 5 photos
    const now = new Date();
    const claimedPaths: string[] = [];
    for (const tokenId of tokenIds) {
      // Fetch the token to get objectPath before attempting claim
      const [token] = await db.select()
        .from(mediaUploadTokensTable)
        .where(eq(mediaUploadTokensTable.id, tokenId))
        .limit(1);
      if (!token || token.expiresAt < now) continue;

      // Verify actual GCS object metadata before claiming — enforces image-only
      // and size constraints on the stored object, not just the declared values.
      let actualContentType: string;
      let actualSize: number;
      try {
        const meta = await objectStorageService.getObjectEntityMetadata(token.objectPath);
        actualContentType = meta.contentType.split(';')[0].trim().toLowerCase();
        actualSize = meta.size;
      } catch (err) {
        if (err instanceof ObjectNotFoundError) continue; // not yet uploaded — skip
        throw err;
      }
      if (!ALLOWED_IMAGE_CONTENT_TYPES.has(actualContentType)) continue;
      if (actualSize > MAX_FILE_SIZE_BYTES) continue;

      // Atomic claim: only update if usedAt IS NULL (prevents concurrent replay)
      const claimed = await db.update(mediaUploadTokensTable)
        .set({ usedAt: now })
        .where(
          and(
            eq(mediaUploadTokensTable.id, tokenId),
            sql`${mediaUploadTokensTable.usedAt} IS NULL`,
            sql`${mediaUploadTokensTable.expiresAt} > NOW()`,
          )
        )
        .returning({ objectPath: mediaUploadTokensTable.objectPath });

      if (claimed.length > 0) {
        claimedPaths.push(claimed[0].objectPath);
      }
    }
    if (claimedPaths.length > 0) {
      await db.insert(requestMediaTable).values(
        claimedPaths.map((url) => ({
          id: generateId(),
          requestId,
          url,
          mediaType: "photo",
        }))
      );
    }
  }

  const { hasiWhatsapp, publicUrl } = await getSettings();
  const statusUrl = `${publicUrl}/status/${statusToken}`;
  const emailHtml = customerRequestConfirmation(lang, requestNumber, statusUrl, hasiWhatsapp);
  await sendEmail({ to: body.email, subject: lang === "es" ? `Solicitud recibida — ${requestNumber}` : `Request received — ${requestNumber}`, html: emailHtml });
  await logAudit({ actor: body.email, action: "submit_request", entityType: "request", entityId: requestId, description: `Customer submitted request ${requestNumber}` });

  res.status(201).json({ requestNumber, requestId, statusToken, statusUrl });
});

// GET /api/requests/status/:token
router.get("/status/:token", async (req, res) => {
  const [request] = await db.select().from(customerRequestsTable).where(eq(customerRequestsTable.statusToken, req.params.token)).limit(1);
  if (!request) { res.status(404).json({ error: "Request not found" }); return; }

  const statusHistory = await db.select().from(requestStatusHistoryTable)
    .where(eq(requestStatusHistoryTable.requestId, request.id))
    .orderBy(requestStatusHistoryTable.createdAt);

  const { hasiWhatsapp, publicUrl } = await getSettings();
  const whatsappMsg = encodeURIComponent(`Hi Hasi Aruba, I have a question about my request ${request.requestNumber}`);

  res.json({
    requestNumber: request.requestNumber,
    status: request.status,
    statusLabel: STATUS_LABELS[request.status]?.en ?? request.status,
    statusLabelEs: STATUS_LABELS[request.status]?.es ?? request.status,
    hasiWhatsapp,
    whatsappMessage: `https://wa.me/${hasiWhatsapp.replace(/\D/g, "")}?text=${whatsappMsg}`,
    statusHistory: statusHistory.map(h => ({
      status: h.status,
      statusLabel: STATUS_LABELS[h.status]?.en ?? h.status,
      statusLabelEs: STATUS_LABELS[h.status]?.es ?? h.status,
      createdAt: h.createdAt,
    })),
    comparisonAvailable: request.status === "options_available" && !!request.comparisonToken,
    comparisonToken: request.status === "options_available" ? request.comparisonToken : null,
    preferredDate: request.preferredDate,
    isUrgent: request.isUrgent,
  });
});

// GET /api/requests/comparison/:token
router.get("/comparison/:token", async (req, res) => {
  const [request] = await db.select().from(customerRequestsTable).where(eq(customerRequestsTable.comparisonToken, req.params.token)).limit(1);
  if (!request) { res.status(404).json({ error: "Comparison page not found" }); return; }
  if (!["options_available", "provider_selected", "inspection_scheduled", "work_in_progress"].includes(request.status)) {
    res.status(404).json({ error: "Options not yet available" }); return;
  }

  const responses = await db.select().from(providerResponsesTable)
    .where(and(eq(providerResponsesTable.requestId, request.id), eq(providerResponsesTable.status, "approved")));

  const options = await Promise.all(responses.map(async (resp) => {
    const [provider] = await db.select().from(providerProfilesTable).where(eq(providerProfilesTable.id, resp.providerId)).limit(1);
    return {
      responseId: resp.id,
      providerId: resp.providerId,
      providerName: provider?.displayName ?? "Provider",
      providerLogoUrl: provider?.logoUrl,
      badges: {
        emailVerified: provider?.badgeEmailVerified,
        phoneVerified: provider?.badgePhoneVerified,
        identityVerified: provider?.badgeIdentityVerified,
        businessRegVerified: provider?.badgeBusinessRegVerified,
        certificationVerified: provider?.badgeCertificationVerified,
        hasiPreferred: provider?.badgeHasiPreferred,
      },
      isNewProvider: (provider?.foundingJobsUsed ?? 0) === 0,
      responseType: resp.responseType,
      totalClientPrice: resp.totalClientPrice,
      inspectionType: resp.inspectionType,
      inspectionFee: resp.inspectionFee,
      whatsIncluded: resp.whatsIncluded,
      whatsExcluded: resp.whatsExcluded,
      warrantyInfo: resp.warrantyInfo,
      earliestAvailability: resp.earliestAvailability,
      estimatedDuration: resp.estimatedDuration,
      paymentTerms: resp.paymentTerms,
      quoteExpiresAt: resp.quoteExpiresAt,
    };
  }));

  res.json({ requestNumber: request.requestNumber, title: request.title, selectedProviderId: null, options });
});

// POST /api/requests/comparison/:token/select
router.post("/comparison/:token/select", async (req, res) => {
  const { responseId } = req.body as { responseId: string };
  const [request] = await db.select().from(customerRequestsTable).where(eq(customerRequestsTable.comparisonToken, req.params.token)).limit(1);
  if (!request) { res.status(404).json({ error: "Not found" }); return; }
  if (request.status !== "options_available") { res.status(400).json({ error: "Selection not available" }); return; }

  const [response] = await db.select().from(providerResponsesTable)
    .where(and(eq(providerResponsesTable.id, responseId), eq(providerResponsesTable.requestId, request.id))).limit(1);
  if (!response) { res.status(404).json({ error: "Response not found" }); return; }

  const confirmationToken = generateSecureToken();
  await db.update(customerRequestsTable).set({ status: "provider_selected", confirmationToken }).where(eq(customerRequestsTable.id, request.id));
  await db.update(providerResponsesTable).set({ status: "selected" }).where(eq(providerResponsesTable.id, responseId));

  const [provider] = await db.select().from(providerProfilesTable).where(eq(providerProfilesTable.id, response.providerId)).limit(1);
  const jobId = generateId();
  await db.insert(jobsTable).values({
    id: jobId, jobNumber: `JOB-${Date.now()}`, requestId: request.id,
    providerId: response.providerId, responseId: response.id,
    status: "selected", finalPrice: response.totalClientPrice,
  });
  await db.insert(requestStatusHistoryTable).values({ id: generateId(), requestId: request.id, status: "provider_selected", changedBy: "customer" });

  if (provider?.email) {
    const { providerSelectedEmail } = await import("../lib/email");
    const lang = request.preferredLanguage as "en" | "es";
    const html = providerSelectedEmail(lang, request.requestNumber, request.fullName, request.whatsapp, request.email);
    await sendEmail({ to: provider.email, subject: `Selected for ${request.requestNumber}`, html });
  }

  await logAudit({ actor: request.email, action: "select_provider", entityType: "request", entityId: request.id, description: `Selected provider ${provider?.displayName}` });
  res.json({ message: "Provider selected", jobId, confirmationToken });
});

// GET /api/requests/confirm/:token
router.get("/confirm/:token", async (req, res) => {
  const [request] = await db.select().from(customerRequestsTable).where(eq(customerRequestsTable.confirmationToken, req.params.token)).limit(1);
  if (!request) { res.status(404).json({ error: "Not found" }); return; }
  const [job] = await db.select().from(jobsTable).where(eq(jobsTable.requestId, request.id)).limit(1);
  const [provider] = job ? await db.select().from(providerProfilesTable).where(eq(providerProfilesTable.id, job.providerId)).limit(1) : [null];
  res.json({ requestNumber: request.requestNumber, providerName: provider?.displayName, finalPrice: job?.finalPrice, jobStatus: job?.status });
});

// POST /api/requests/confirm/:token
router.post("/confirm/:token", async (req, res) => {
  const { outcome, issueDescription } = req.body as { outcome: "confirmed" | "issue" | "not_completed"; issueDescription?: string };
  const [request] = await db.select().from(customerRequestsTable).where(eq(customerRequestsTable.confirmationToken, req.params.token)).limit(1);
  if (!request) { res.status(404).json({ error: "Not found" }); return; }
  const [job] = await db.select().from(jobsTable).where(eq(jobsTable.requestId, request.id)).limit(1);
  if (!job) { res.status(404).json({ error: "Job not found" }); return; }

  await db.insert(completionConfirmationsTable).values({
    id: generateId(), jobId: job.id, outcome, issueDescription,
    confirmedFinalPrice: job.finalPrice, confirmedAt: new Date(),
  });

  const newRequestStatus = outcome === "confirmed" ? "completed" : "issue_reported";
  const newJobStatus = outcome === "confirmed" ? "completed" : "dispute";
  await db.update(jobsTable).set({ status: newJobStatus, ...(outcome === "confirmed" ? { completedAt: new Date() } : {}) }).where(eq(jobsTable.id, job.id));
  await db.update(customerRequestsTable).set({ status: newRequestStatus }).where(eq(customerRequestsTable.id, request.id));
  await db.insert(requestStatusHistoryTable).values({ id: generateId(), requestId: request.id, status: newRequestStatus, changedBy: "customer" });

  if (outcome === "confirmed") {
    const reviewToken = generateSecureToken();
    await db.update(customerRequestsTable).set({ reviewToken }).where(eq(customerRequestsTable.id, request.id));
    const { publicUrl } = await getSettings();
    const [provider] = await db.select().from(providerProfilesTable).where(eq(providerProfilesTable.id, job.providerId)).limit(1);
    const lang = request.preferredLanguage as "en" | "es";
    const reviewUrl = `${publicUrl}/review/${reviewToken}`;
    const html = reviewInvitationEmail(lang, request.requestNumber, provider?.displayName ?? "Provider", reviewUrl);
    await sendEmail({ to: request.email, subject: lang === "es" ? "Deja tu reseña" : "Leave your review", html });
  }

  res.json({ outcome, message: "Confirmation recorded" });
});

// GET /api/requests/review/:token
router.get("/review/:token", async (req, res) => {
  const [request] = await db.select().from(customerRequestsTable).where(eq(customerRequestsTable.reviewToken, req.params.token)).limit(1);
  if (!request) { res.status(404).json({ error: "Not found" }); return; }
  const [job] = await db.select().from(jobsTable).where(eq(jobsTable.requestId, request.id)).limit(1);
  if (!job) { res.status(404).json({ error: "Job not found" }); return; }
  const [existing] = await db.select().from(reviewsTable).where(eq(reviewsTable.jobId, job.id)).limit(1);
  if (existing) { res.json({ alreadyReviewed: true }); return; }
  const [provider] = await db.select().from(providerProfilesTable).where(eq(providerProfilesTable.id, job.providerId)).limit(1);
  res.json({ requestNumber: request.requestNumber, providerName: provider?.displayName, alreadyReviewed: false });
});

// POST /api/requests/review/:token
router.post("/review/:token", async (req, res) => {
  const body = req.body as {
    overallRating: number; qualityRating?: number; communicationRating?: number;
    punctualityRating?: number; priceAccuracyRating?: number; reviewText?: string;
    reviewerFirstName?: string; allowFirstName?: boolean; allowWorkPhotos?: boolean;
  };
  const [request] = await db.select().from(customerRequestsTable).where(eq(customerRequestsTable.reviewToken, req.params.token)).limit(1);
  if (!request) { res.status(404).json({ error: "Not found" }); return; }
  const [job] = await db.select().from(jobsTable).where(eq(jobsTable.requestId, request.id)).limit(1);
  if (!job) { res.status(404).json({ error: "Job not found" }); return; }
  if (!body.overallRating || body.overallRating < 1 || body.overallRating > 5) {
    res.status(400).json({ error: "overallRating 1-5 required" }); return;
  }
  const [existing] = await db.select().from(reviewsTable).where(eq(reviewsTable.jobId, job.id)).limit(1);
  if (existing) { res.status(409).json({ error: "Already reviewed" }); return; }

  await db.insert(reviewsTable).values({
    id: generateId(), jobId: job.id, providerId: job.providerId,
    overallRating: body.overallRating, qualityRating: body.qualityRating,
    communicationRating: body.communicationRating, punctualityRating: body.punctualityRating,
    priceAccuracyRating: body.priceAccuracyRating, reviewText: body.reviewText,
    reviewerFirstName: body.reviewerFirstName,
    allowFirstName: body.allowFirstName ?? false,
    allowWorkPhotos: body.allowWorkPhotos ?? false,
    isVerified: true,
  });

  res.status(201).json({ message: "Review submitted" });
});

export default router;
