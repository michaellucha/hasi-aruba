import { Router } from "express";
import { db, customerRequestsTable, requestStatusHistoryTable, requestSequenceTable, requestProviderInvitesTable, providerResponsesTable, providerProfilesTable, jobsTable, jobOriginRecordsTable, completionConfirmationsTable, reviewsTable, platformSettingsTable, requestMediaTable, mediaUploadTokensTable, providerFeeEntriesTable, requestOpportunityEventsTable, providerServicesTable, providerAreasTable, providerAccountsTable, serviceCategoriesTable, arubaAreasTable, providerAgreementsTable, antiBypassResponsesTable, circumventionFlagsTable, customerPushSubscriptionsTable, jobConversationParticipantsTable, jobConversationsTable, onCallResponsesTable } from "@workspace/db";
import { eq, and, sql, avg, count, or, isNull } from "drizzle-orm";
import { ObjectStorageService, ObjectNotFoundError } from "../lib/objectStorage";
import { AGREEMENT_VERSION } from "../lib/agreement";

const objectStorageService = new ObjectStorageService();

const ALLOWED_IMAGE_CONTENT_TYPES = new Set([
  'image/jpeg', 'image/jpg', 'image/png',
  'image/webp', 'image/gif', 'image/heic', 'image/heif',
  'video/mp4', 'video/quicktime', 'video/webm', 'video/x-m4v',
]);
const MAX_FILE_SIZE_BYTES = 100 * 1024 * 1024; // raised for video support
import { generateId, generateSecureToken, formatRequestNumber } from "../lib/tokens";
import { logAudit } from "../lib/audit";
import { sendEmail, customerRequestConfirmation, completionConfirmationEmail, reviewInvitationEmail, providerSelectedEmail, customerSelectionConfirmationEmail, preferredProviderOpportunityEmail, providerInviteEmail, inspectionScheduledEmail, antiBypassQuestionEmail, inspectionCompletedEmail, providerDeclinedByCustomerEmail, appointmentConfirmedEmail, appointmentChangeRequestedEmail } from "../lib/email";
import { logger } from "../lib/logger";
import { triggerGeneralRelease, inviteMoreProviders } from "../lib/autoRelease";
import { autoPublishResponse } from "../lib/autoPublish";
import { notify, notifyCustomersByRequest, deactivateCustomerPushSubscriptions } from "../lib/notify";
import { openJobConversation, postSystemMessage, ensureCustomerConversation, publishJobEvent } from "../lib/chatService";

const router = Router();

const STATUS_LABELS: Record<string, { en: string; es: string }> = {
  received: { en: "Request received", es: "Solicitud recibida" },
  under_review: { en: "Under review", es: "En revisión" },
  providers_contacted: { en: "Providers contacted", es: "Proveedores contactados" },
  responses_received: { en: "Responses received", es: "Respuestas recibidas" },
  options_available: { en: "Options available", es: "Opciones disponibles" },
  looking_for_more_providers: { en: "Looking for more providers", es: "Buscando más proveedores" },
  provider_selected: { en: "Provider selected", es: "Proveedor seleccionado" },
  inspection_scheduled: { en: "Inspection scheduled", es: "Inspección programada" },
  inspection_completed: { en: "Inspection completed", es: "Inspección completada" },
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
    hasAccess?: boolean; inspectionAccepted: boolean;
    budgetAwg?: number; preferredLanguage?: string; address?: string;
    uploadTokenIds?: string[]; // server-issued tokens from POST /api/storage/uploads/request-url
    preferredProviderId?: string; // set when customer arrives via a provider's direct booking link
    // On-call fields
    timingType?: string;
    contactPerson?: string;
    contactNumberOncall?: string;
    accessInstructionsOncall?: string;
    mapLinkOncall?: string;
    preferredHourlyRateAwg?: number;
    maxAuthorizedAmountAwg?: number;
    // AC-specific fields (populated when categoryId === 'cat-003')
    numAcUnits?: number;
    acDetails?: string;
  };

  if (!body.fullName || !body.email || !body.whatsapp || !body.categoryId || !body.areaId || !body.title || !body.description) {
    res.status(400).json({ error: "Missing required fields" });
    return;
  }

  if (typeof body.inspectionAccepted !== "boolean") {
    res.status(400).json({ error: "inspectionAccepted is required and must be a boolean" });
    return;
  }

  // AC-specific validation: numAcUnits is required and must be a positive integer
  if (body.categoryId === "cat-003") {
    if (typeof body.numAcUnits !== "number" || !Number.isInteger(body.numAcUnits) || body.numAcUnits < 1) {
      res.status(400).json({ error: "numAcUnits is required for Air Conditioning & Refrigeration requests and must be a positive integer" });
      return;
    }
  }

  const requestId = generateId();
  const requestNumber = formatRequestNumber(await nextRequestNumber());
  const statusToken = generateSecureToken();
  const lang = (body.preferredLanguage === "es" ? "es" : "en") as "en" | "es";
  // On-call requests get their comparison token immediately so the customer
  // can poll the waiting page as soon as providers start responding.
  const onCallComparisonToken = body.timingType === "on_call" ? generateSecureToken() : null;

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
    inspectionAccepted: body.inspectionAccepted,
    budgetAwg: body.budgetAwg,
    preferredProviderId: body.preferredProviderId ?? null,
    status: "received",
    statusToken,
    // On-call fields — only persist when timingType === 'on_call'
    timingType: body.timingType === "on_call" ? "on_call" : "standard",
    comparisonToken: onCallComparisonToken,   // populated immediately for on-call; set later by admin for standard
    contactPerson: body.timingType === "on_call" ? (body.contactPerson ?? null) : null,
    contactNumberOncall: body.timingType === "on_call" ? (body.contactNumberOncall ?? null) : null,
    accessInstructionsOncall: body.timingType === "on_call" ? (body.accessInstructionsOncall ?? null) : null,
    mapLinkOncall: body.timingType === "on_call" ? (body.mapLinkOncall ?? null) : null,
    preferredHourlyRateAwg: body.timingType === "on_call" && typeof body.preferredHourlyRateAwg === "number" ? body.preferredHourlyRateAwg : null,
    maxAuthorizedAmountAwg: body.timingType === "on_call" && typeof body.maxAuthorizedAmountAwg === "number" ? body.maxAuthorizedAmountAwg : null,
    // AC-specific fields
    numAcUnits: body.categoryId === "cat-003" && typeof body.numAcUnits === "number" && body.numAcUnits > 0 ? body.numAcUnits : null,
    acDetails: body.categoryId === "cat-003" && typeof body.acDetails === "string" && body.acDetails.trim() ? body.acDetails.trim() : null,
  });

  await db.insert(requestStatusHistoryTable).values({
    id: generateId(), requestId, status: "received", changedBy: "system",
    notes: "Request submitted by customer",
  });

  // Save uploaded photos — validate each upload token was server-issued, unexpired, and unused
  if (body.uploadTokenIds && body.uploadTokenIds.length > 0) {
    const tokenIds = body.uploadTokenIds.slice(0, 10); // hard cap: 10 media files
    const now = new Date();
    const claimedMedia: { url: string; mediaType: string }[] = [];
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
        claimedMedia.push({
          url: claimed[0].objectPath,
          mediaType: actualContentType.startsWith('video/') ? 'video' : 'photo',
        });
      }
    }
    if (claimedMedia.length > 0) {
      await db.insert(requestMediaTable).values(
        claimedMedia.map(({ url, mediaType }) => ({
          id: generateId(),
          requestId,
          url,
          mediaType,
        }))
      );
    }
  }

  const { hasiWhatsapp, publicUrl } = await getSettings();
  const statusUrl = `${publicUrl}/status/${statusToken}`;
  const onCallComparisonUrl = onCallComparisonToken ? `${publicUrl}/comparison/${onCallComparisonToken}` : null;
  const emailHtml = customerRequestConfirmation(lang, requestNumber, statusUrl, hasiWhatsapp, onCallComparisonUrl ?? undefined);
  await sendEmail({ to: body.email, subject: lang === "es" ? `Solicitud recibida — ${requestNumber}` : `Request received — ${requestNumber}`, html: emailHtml });
  await logAudit({ actor: body.email, action: "submit_request", entityType: "request", entityId: requestId, description: `Customer submitted request ${requestNumber}` });

  // Create the Customer↔HASI conversation thread immediately so customers can
  // communicate with HASI from the moment their request is submitted.
  // Fire-and-forget — non-fatal if it fails; ensureCustomerConversation never throws.
  ensureCustomerConversation(requestId).then(() =>
    publishJobEvent({
      requestId,
      side: "customer",
      eventKey: `request_received:${requestId}`,
      body: "Your request has been received. We'll be in touch once we've matched you with qualified providers.",
      notificationLevel: "normal",
    }),
  ).catch(
    (err) => logger.error({ err, requestId }, "ensureCustomerConversation fire-and-forget failed"),
  );

  // Mark this request as needing distribution BEFORE any async work.
  // earlyAccessGrantAttempted=true is the durable signal the background job uses
  // to retry any request whose initial distribution failed entirely (i.e. no
  // earlyAccessExpiresAt was ever set and earlyAccessReleased is still false).
  await db.update(customerRequestsTable)
    .set({ earlyAccessGrantAttempted: true })
    .where(eq(customerRequestsTable.id, requestId));

  // Grant early access to Hasi Preferred Providers.
  // Awaited so failures are handled synchronously. If grant fails, immediately
  // attempt general release as a fallback. If that also fails, the background job
  // will retry on its next tick (earlyAccessGrantAttempted=true guards the query).
  try {
    await grantEarlyAccess({ requestId, requestNumber, categoryId: body.categoryId, areaId: body.areaId, lang, publicUrl });
  } catch (err) {
    logger.error({ err }, "Early access grant failed — attempting immediate general release as fallback");
    try {
      await triggerGeneralRelease(requestId);
    } catch (releaseErr) {
      logger.error({ err: releaseErr }, "General release fallback also failed — background job will retry on next tick");
    }
  }

  // If the customer arrived via a provider's direct share link, ensure that provider receives
  // an invite immediately (even if they weren't in the early-access pool). Fire-and-forget;
  // invalid/tampered provider IDs are rejected silently inside the function.
  if (body.preferredProviderId) {
    dispatchDirectBookingInvite({
      requestId, requestNumber,
      categoryId: body.categoryId, areaId: body.areaId,
      publicUrl, preferredProviderId: body.preferredProviderId,
    }).catch(err => logger.error({ err }, "Direct booking invite dispatch failed"));
  }

  res.status(201).json({ requestNumber, requestId, statusToken, statusUrl, ...(onCallComparisonToken ? { comparisonToken: onCallComparisonToken, comparisonUrl: onCallComparisonUrl } : {}) });
});

// Simple in-memory rate limiter for POST /find (max 5 per IP per 15 min)
const findRateLimits = new Map<string, { count: number; resetAt: number }>();
function checkFindRateLimit(ip: string): boolean {
  const now = Date.now();
  const entry = findRateLimits.get(ip);
  if (!entry || now > entry.resetAt) {
    findRateLimits.set(ip, { count: 1, resetAt: now + 15 * 60 * 1000 });
    return true;
  }
  if (entry.count >= 5) return false;
  entry.count++;
  return true;
}

// POST /api/requests/find — cross-device recovery: sends tracking link to email
router.post("/find", async (req, res) => {
  const ip =
    (req.headers["x-forwarded-for"] as string)?.split(",")[0]?.trim() ??
    req.socket?.remoteAddress ??
    "unknown";

  const GENERIC = "If the information matches a request, we've sent the tracking link to your email.";

  if (!checkFindRateLimit(ip)) {
    res.status(429).json({ message: GENERIC });
    return;
  }

  const { email, requestNumber } = req.body as { email?: string; requestNumber?: string };

  // Always respond generically — never reveal whether a request/email exists
  try {
    if (email && requestNumber) {
      // Exact lookup: email + request number provided
      const [request] = await db
        .select()
        .from(customerRequestsTable)
        .where(
          and(
            eq(customerRequestsTable.email, email.trim().toLowerCase()),
            eq(customerRequestsTable.requestNumber, requestNumber.trim().toUpperCase())
          )
        )
        .limit(1);

      if (request) {
        const { hasiWhatsapp, publicUrl } = await getSettings();
        const statusUrl = `${publicUrl}/status/${request.statusToken}`;
        const lang = (request.preferredLanguage as "en" | "es") ?? "en";
        const html = customerRequestConfirmation(lang, request.requestNumber, statusUrl, hasiWhatsapp);
        const subject =
          lang === "es"
            ? `Tu enlace de seguimiento — ${request.requestNumber}`
            : `Your tracking link — ${request.requestNumber}`;
        await sendEmail({ to: request.email, subject, html });
        await logAudit({
          actor: request.email,
          action: "request_link_recovery",
          entityType: "request",
          entityId: request.id,
          description: `Customer requested tracking link recovery for ${request.requestNumber}`,
        });
      }
    } else if (email) {
      // Email-only lookup: send tracking links for all non-cancelled requests (cap at 5)
      const requests = await db
        .select()
        .from(customerRequestsTable)
        .where(
          and(
            eq(customerRequestsTable.email, email.trim().toLowerCase()),
            sql`${customerRequestsTable.status} != 'cancelled'`
          )
        )
        .limit(5);

      if (requests.length > 0) {
        const { hasiWhatsapp, publicUrl } = await getSettings();
        for (const request of requests) {
          const statusUrl = `${publicUrl}/status/${request.statusToken}`;
          const lang = (request.preferredLanguage as "en" | "es") ?? "en";
          const html = customerRequestConfirmation(lang, request.requestNumber, statusUrl, hasiWhatsapp);
          const subject =
            lang === "es"
              ? `Tu enlace de seguimiento — ${request.requestNumber}`
              : `Your tracking link — ${request.requestNumber}`;
          await sendEmail({ to: request.email, subject, html });
        }
        await logAudit({
          actor: email.trim().toLowerCase(),
          action: "request_link_recovery",
          entityType: "request",
          entityId: requests[0].id,
          description: `Customer requested tracking link recovery by email — ${requests.length} request(s) found`,
        });
      }
    }
  } catch {
    // Swallow all errors — always return generic message
  }

  res.json({ message: GENERIC });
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

  // Resolve selected provider name + appointment data if applicable
  let selectedProviderName: string | null = null;
  let appointment: {
    proposedAt: string;
    windowEndAt: string | null;
    confirmedAt: string | null;
    changeRequestedAt: string | null;
    notes: string | null;
    jobId: string;
    actionable: boolean;
  } | null = null;
  if (["provider_selected", "inspection_scheduled", "work_in_progress", "completion_pending", "completed"].includes(request.status)) {
    const [job] = await db.select().from(jobsTable).where(eq(jobsTable.requestId, request.id)).limit(1);
    if (job) {
      const [prov] = await db.select({ displayName: providerProfilesTable.displayName }).from(providerProfilesTable).where(eq(providerProfilesTable.id, job.providerId)).limit(1);
      selectedProviderName = prov?.displayName ?? null;
      if (job.proposedAppointmentAt) {
        // actionable = customer can still confirm / request-change (job is in an eligible active state)
        const actionable = APPT_ELIGIBLE_STATUSES.has(job.status);
        appointment = {
          proposedAt: job.proposedAppointmentAt.toISOString(),
          windowEndAt: job.appointmentWindowEndAt?.toISOString() ?? null,
          confirmedAt: job.appointmentConfirmedAt?.toISOString() ?? null,
          changeRequestedAt: job.appointmentChangeRequestedAt?.toISOString() ?? null,
          notes: job.appointmentNotes ?? null,
          jobId: job.id,
          actionable,
        };
      }
    }
  }

  // Show comparison link for all statuses where the comparison endpoint will serve content
  const comparisonVisible = ["options_available", "provider_selected", "inspection_scheduled", "work_in_progress", "completion_pending", "completed", "issue_reported"].includes(request.status) && !!request.comparisonToken;

  // Provider activity counts — shown on the status page to give customers confidence.
  // reviewingCount = pending invites: "interested" responses keep the invite pending,
  // so this naturally includes both not-yet-responded and interest-signalled providers.
  const [pendingInvRow] = await db.select({ cnt: count(requestProviderInvitesTable.id) })
    .from(requestProviderInvitesTable)
    .where(and(
      eq(requestProviderInvitesTable.requestId, request.id),
      eq(requestProviderInvitesTable.status, "pending"),
    ));
  const [optionsRow] = await db.select({ cnt: count(providerResponsesTable.id) })
    .from(providerResponsesTable)
    .where(and(
      eq(providerResponsesTable.requestId, request.id),
      sql`${providerResponsesTable.status} IN ('approved', 'selected')`,
    ));
  const reviewingCount = Number(pendingInvRow?.cnt ?? 0);
  const optionsCount = Number(optionsRow?.cnt ?? 0);

  // Unread chat message count for this customer's participant row(s)
  const unreadChatResult = await db.execute<{ total: number }>(sql`
    SELECT COALESCE(SUM(jcp.unread_count), 0)::int AS total
    FROM job_conversation_participants jcp
    JOIN job_conversations jc ON jc.id = jcp.conversation_id
    WHERE jcp.participant_type = 'customer'
      AND jcp.user_id = ${request.id}
      AND jcp.removed_at IS NULL
      AND jc.conversation_status = 'active'
  `);
  const unreadChatMessages = Number(unreadChatResult.rows[0]?.total ?? 0);

  res.json({
    requestNumber: request.requestNumber,
    requestId: request.id,
    title: request.title,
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
    comparisonAvailable: comparisonVisible,
    comparisonToken: comparisonVisible ? request.comparisonToken : null,
    selectedProviderName,
    appointment,
    preferredDate: request.preferredDate,
    isUrgent: request.isUrgent,
    reviewingCount,
    optionsCount,
    unreadChatMessages,
  });
});

// Statuses where appointment interactions are permitted (must match provider.ts set)
const APPT_ELIGIBLE_STATUSES = new Set([
  "selected", "work_in_progress", "in_progress",
  "inspection_scheduled", "inspection_completed",
]);

// POST /api/requests/status/:token/appointment/confirm
router.post("/status/:token/appointment/confirm", async (req, res) => {
  const [request] = await db.select().from(customerRequestsTable).where(eq(customerRequestsTable.statusToken, req.params.token)).limit(1);
  if (!request) { res.status(404).json({ error: "Request not found" }); return; }

  const [job] = await db.select().from(jobsTable).where(eq(jobsTable.requestId, request.id)).limit(1);
  if (!job) { res.status(404).json({ error: "No active job for this request" }); return; }
  if (!APPT_ELIGIBLE_STATUSES.has(job.status)) { res.status(400).json({ error: "Appointment actions are not available for this job's current status" }); return; }
  if (!job.proposedAppointmentAt) { res.status(400).json({ error: "No appointment has been proposed yet" }); return; }

  await db.update(jobsTable).set({
    appointmentConfirmedAt: new Date(),
    appointmentChangeRequestedAt: null,
  }).where(eq(jobsTable.id, job.id));

  // Notify provider in-app
  notify({
    recipientType: "provider",
    recipientId: job.providerId,
    eventKey: `appointment:confirmed:${job.id}`,
    title: "Appointment confirmed",
    body: `Customer confirmed the appointment for ${request.requestNumber}`,
    linkPath: `/provider/jobs/${job.id}`,
  }).catch(() => {});

  // Post system event to provider conversation
  publishJobEvent({
    requestId: request.id,
    providerId: job.providerId,
    side: "provider",
    eventKey: `appointment_confirmed:${job.id}`,
    body: "The customer has confirmed the appointment.",
    notificationLevel: "normal",
  }).catch(() => {});

  // Email provider — look up account via profile.accountId
  const [provProfile] = await db.select({ accountId: providerProfilesTable.accountId }).from(providerProfilesTable).where(eq(providerProfilesTable.id, job.providerId)).limit(1);
  if (provProfile?.accountId) {
    const [provAccount] = await db.select({ email: providerAccountsTable.email }).from(providerAccountsTable).where(eq(providerAccountsTable.id, provProfile.accountId)).limit(1);
    if (provAccount?.email) {
      const html = appointmentConfirmedEmail("en", request.requestNumber, request.fullName ?? "Customer", job.proposedAppointmentAt, job.appointmentWindowEndAt ?? null);
      sendEmail({ to: provAccount.email, subject: `Appointment confirmed — ${request.requestNumber}`, html }).catch(() => {});
    }
  }

  res.json({ ok: true });
});

// POST /api/requests/status/:token/appointment/request-change
router.post("/status/:token/appointment/request-change", async (req, res) => {
  const [request] = await db.select().from(customerRequestsTable).where(eq(customerRequestsTable.statusToken, req.params.token)).limit(1);
  if (!request) { res.status(404).json({ error: "Request not found" }); return; }

  const [job] = await db.select().from(jobsTable).where(eq(jobsTable.requestId, request.id)).limit(1);
  if (!job) { res.status(404).json({ error: "No active job for this request" }); return; }
  if (!APPT_ELIGIBLE_STATUSES.has(job.status)) { res.status(400).json({ error: "Appointment actions are not available for this job's current status" }); return; }
  if (!job.proposedAppointmentAt) { res.status(400).json({ error: "No appointment has been proposed yet" }); return; }

  const { message } = req.body as { message?: string };

  await db.update(jobsTable).set({
    appointmentChangeRequestedAt: new Date(),
    appointmentConfirmedAt: null,
  }).where(eq(jobsTable.id, job.id));

  // Notify provider in-app
  notify({
    recipientType: "provider",
    recipientId: job.providerId,
    eventKey: `appointment:change-requested:${job.id}:${Date.now()}`,
    title: "Different time requested",
    body: `${request.fullName ?? "Customer"} would like a different time for ${request.requestNumber}`,
    linkPath: `/provider/jobs/${job.id}`,
  }).catch(() => {});

  // Post system event to provider conversation
  publishJobEvent({
    requestId: request.id,
    providerId: job.providerId,
    side: "provider",
    eventKey: `appointment_change_requested:${job.id}:${Date.now()}`,
    body: "The customer has requested a different appointment time.",
    notificationLevel: "normal",
  }).catch(() => {});

  // Email provider — look up account via profile.accountId
  const [provProfile2] = await db.select({ accountId: providerProfilesTable.accountId }).from(providerProfilesTable).where(eq(providerProfilesTable.id, job.providerId)).limit(1);
  if (provProfile2?.accountId) {
    const [provAccount2] = await db.select({ email: providerAccountsTable.email }).from(providerAccountsTable).where(eq(providerAccountsTable.id, provProfile2.accountId)).limit(1);
    if (provAccount2?.email) {
      const html = appointmentChangeRequestedEmail("en", request.requestNumber, request.fullName ?? "Customer", message ?? null);
      sendEmail({ to: provAccount2.email, subject: `Different time requested — ${request.requestNumber}`, html }).catch(() => {});
    }
  }

  res.json({ ok: true });
});

// POST /api/requests/status/:token/subscribe — register a push subscription for a customer (no auth)
// The status token acts as the authentication credential for this endpoint.
router.post("/status/:token/subscribe", async (req, res) => {
  const { endpoint, p256dh, auth: authKey } = req.body ?? {};
  if (!endpoint || !p256dh || !authKey) {
    res.status(400).json({ error: "endpoint, p256dh, and auth are required" });
    return;
  }

  const [request] = await db
    .select({ id: customerRequestsTable.id, status: customerRequestsTable.status })
    .from(customerRequestsTable)
    .where(eq(customerRequestsTable.statusToken, req.params.token))
    .limit(1);

  if (!request) { res.status(404).json({ error: "Request not found" }); return; }
  // Don't accept subscriptions for cancelled requests
  if (request.status === "cancelled") { res.status(404).json({ error: "Request not found" }); return; }

  await db
    .insert(customerPushSubscriptionsTable)
    .values({
      id: generateId(),
      requestId: request.id,
      statusToken: req.params.token,
      endpoint,
      p256dh,
      auth: authKey,
    })
    .onConflictDoUpdate({
      target: [customerPushSubscriptionsTable.endpoint, customerPushSubscriptionsTable.requestId],
      // Re-activate if previously deactivated, and refresh keys in case they rotated
      set: { p256dh, auth: authKey, active: true, deactivatedAt: null },
    });

  res.json({ ok: true });
});

// DELETE /api/requests/status/:token/subscribe — deactivate a specific push subscription for a customer (no auth)
// The status token acts as the authentication credential. Only the calling device's endpoint is deactivated.
router.delete("/status/:token/subscribe", async (req, res) => {
  const { endpoint } = req.body ?? {};
  if (!endpoint) {
    res.status(400).json({ error: "endpoint is required" });
    return;
  }

  const [request] = await db
    .select({ id: customerRequestsTable.id, status: customerRequestsTable.status })
    .from(customerRequestsTable)
    .where(eq(customerRequestsTable.statusToken, req.params.token))
    .limit(1);

  if (!request) { res.status(404).json({ error: "Request not found" }); return; }
  if (request.status === "cancelled") { res.status(404).json({ error: "Request not found" }); return; }

  // Mark only this device's endpoint as inactive — other devices for the same request are unaffected
  await db
    .update(customerPushSubscriptionsTable)
    .set({ active: false, deactivatedAt: new Date() })
    .where(and(
      eq(customerPushSubscriptionsTable.requestId, request.id),
      eq(customerPushSubscriptionsTable.endpoint, endpoint),
    ));

  res.json({ ok: true });
});

// GET /api/requests/comparison/:token
router.get("/comparison/:token", async (req, res) => {
  const [request] = await db.select().from(customerRequestsTable).where(eq(customerRequestsTable.comparisonToken, req.params.token)).limit(1);
  if (!request) { res.status(404).json({ error: "Comparison page not found" }); return; }
  // All statuses after options_available can view the comparison; earlier statuses return isPublished:false
  // On-call requests are visible as soon as providers are contacted (responses arrive in real time)
  const COMPARISON_VISIBLE_STATUSES = ["options_available", "looking_for_more_providers", "provider_selected", "inspection_scheduled", "work_in_progress", "completion_pending", "completed", "issue_reported"];
  const ON_CALL_VISIBLE_STATUSES = [...COMPARISON_VISIBLE_STATUSES, "providers_contacted", "under_review"];
  const visibleStatuses = request.timingType === "on_call" ? ON_CALL_VISIBLE_STATUSES : COMPARISON_VISIBLE_STATUSES;
  if (!visibleStatuses.includes(request.status)) {
    res.json({ requestNumber: request.requestNumber, title: request.title, isPublished: false, isOnCall: request.timingType === "on_call", selectedProviderId: null, selectedProvider: null, options: [], requestStatus: request.status }); return;
  }

  // ── On-call requests: build options from on_call_responses ────────────────
  if (request.timingType === "on_call") {
    const onCallResps = await db.select().from(onCallResponsesTable)
      .where(and(eq(onCallResponsesTable.requestId, request.id), sql`${onCallResponsesTable.responseType} != 'declined'`))
      .orderBy(onCallResponsesTable.createdAt);

    const selectedOnCallId = onCallResps.find(r => r.isSelected)?.id ?? null;
    const selectedProviderId = onCallResps.find(r => r.isSelected)?.providerId ?? null;

    const options = await Promise.all(onCallResps.map(async (resp, index) => {
      const [provider] = await db.select().from(providerProfilesTable).where(eq(providerProfilesTable.id, resp.providerId)).limit(1);
      const revealIdentity = !!selectedProviderId && resp.providerId === selectedProviderId;
      const anonymousLabel = `Provider ${String.fromCharCode(65 + index)}`;
      const displayName = revealIdentity ? (provider?.displayName ?? "Provider") : anonymousLabel;
      const displayLogoUrl: string | null = revealIdentity ? (provider?.logoUrl ?? null) : null;
      const [ratingRow] = await db.select({ avg: avg(reviewsTable.overallRating), cnt: count(reviewsTable.id) })
        .from(reviewsTable).innerJoin(jobsTable, eq(jobsTable.id, reviewsTable.jobId)).where(eq(jobsTable.providerId, resp.providerId));
      const [jobRow] = await db.select({ cnt: count(jobsTable.id) }).from(jobsTable)
        .where(and(eq(jobsTable.providerId, resp.providerId), eq(jobsTable.status, "completed")));
      return {
        onCallResponseId: resp.id,
        responseId: resp.id, // alias so frontend select call works with same field
        providerId: resp.providerId,
        providerName: displayName,
        providerLogoUrl: displayLogoUrl,
        badges: {
          emailVerified: provider?.badgeEmailVerified,
          phoneVerified: provider?.badgePhoneVerified,
          identityVerified: provider?.badgeIdentityVerified,
          businessRegVerified: provider?.badgeBusinessRegVerified,
          certificationVerified: provider?.badgeCertificationVerified,
          hasiPreferred: provider?.badgeHasiPreferred,
        },
        isNewProvider: (provider?.foundingJobsUsed ?? 0) === 0,
        averageRating: ratingRow?.avg ? parseFloat(Number(ratingRow.avg).toFixed(1)) : null,
        reviewCount: Number(ratingRow?.cnt ?? 0),
        completedJobs: Number(jobRow?.cnt ?? 0),
        responseType: "on_call",
        onCallResponseType: resp.responseType,
        arrivalEstimateMinutes: resp.arrivalEstimateMinutes,
        calloutFeeAwg: resp.calloutFeeAwg,
        hourlyRateAwg: resp.hourlyRateAwg,
        fixedQuoteAwg: resp.fixedQuoteAwg,
        inspectionRequired: resp.inspectionRequired,
        note: resp.note,
        isSelected: resp.isSelected,
      };
    }));

    let selectedProvider: { providerName: string } | null = null;
    if (selectedProviderId) {
      const [selProv] = await db.select({ displayName: providerProfilesTable.displayName }).from(providerProfilesTable).where(eq(providerProfilesTable.id, selectedProviderId)).limit(1);
      if (selProv) selectedProvider = { providerName: selProv.displayName ?? "Provider" };
    }

    return res.json({
      requestNumber: request.requestNumber, title: request.title,
      isPublished: true, isOnCall: true,
      selectedProviderId, selectedProvider,
      options, requestStatus: request.status,
    });
  }

  // ── Standard requests: build options from provider_responses ──────────────
  // Official responses must be approved/selected. Interested estimates are
  // intentionally visible while still submitted; they are non-binding and are
  // blocked by the selection endpoint below.
  // Sorted by createdAt so Provider A/B/C labels are stable across requests.
  const responses = await db.select().from(providerResponsesTable)
    .where(and(
      eq(providerResponsesTable.requestId, request.id),
      or(
        sql`${providerResponsesTable.status} IN ('approved', 'selected')`,
        eq(providerResponsesTable.responseType, "interested"),
      ),
    ))
    .orderBy(providerResponsesTable.createdAt);

  // Determine selected provider BEFORE mapping so anonymization logic can use it
  const selectedProviderId = responses.find(r => r.status === "selected")?.providerId ?? null;

  const options = await Promise.all(responses.map(async (resp, index) => {
    const [provider] = await db.select().from(providerProfilesTable).where(eq(providerProfilesTable.id, resp.providerId)).limit(1);

    // Estimates deliberately identify the provider so customers can decide whom
    // to ask for an official quote. Official options retain the existing
    // anonymous-until-selected behavior.
    const anonymousLabel = `Provider ${String.fromCharCode(65 + index)}`; // A, B, C…
    const revealIdentity = resp.responseType === "interested" || (!!selectedProviderId && resp.providerId === selectedProviderId);
    const displayName = revealIdentity ? (provider?.displayName ?? "Provider") : anonymousLabel;
    const displayLogoUrl: string | null = revealIdentity ? (provider?.logoUrl ?? null) : null;
    // Rating and job count
    const [ratingRow] = await db
      .select({ avg: avg(reviewsTable.overallRating), cnt: count(reviewsTable.id) })
      .from(reviewsTable)
      .innerJoin(jobsTable, eq(jobsTable.id, reviewsTable.jobId))
      .where(eq(jobsTable.providerId, resp.providerId));
    const [jobRow] = await db
      .select({ cnt: count(jobsTable.id) })
      .from(jobsTable)
      .where(and(eq(jobsTable.providerId, resp.providerId), eq(jobsTable.status, "completed")));
    // Parse line items
    let lineItems: unknown[] = [];
    if (resp.lineItemsJson) {
      try { lineItems = JSON.parse(resp.lineItemsJson as string); } catch { /* ignore */ }
    }
    return {
      responseId: resp.id,
      providerId: resp.providerId,
      providerName: displayName,
      providerLogoUrl: displayLogoUrl,
      badges: {
        emailVerified: provider?.badgeEmailVerified,
        phoneVerified: provider?.badgePhoneVerified,
        identityVerified: provider?.badgeIdentityVerified,
        businessRegVerified: provider?.badgeBusinessRegVerified,
        certificationVerified: provider?.badgeCertificationVerified,
        hasiPreferred: provider?.badgeHasiPreferred,
      },
      isNewProvider: (provider?.foundingJobsUsed ?? 0) === 0,
      averageRating: ratingRow?.avg ? parseFloat(Number(ratingRow.avg).toFixed(1)) : null,
      reviewCount: Number(ratingRow?.cnt ?? 0),
      completedJobs: Number(jobRow?.cnt ?? 0),
      responseType: resp.responseType,
      quoteTitle: resp.quoteTitle,
      lineItems,
      totalClientPrice: resp.totalClientPrice,
      inspectionType: resp.inspectionType,
      inspectionFee: resp.inspectionFee,
      inspectionNotes: resp.clarificationMessage,  // providers use clarificationMessage for inspection notes
      clarificationMessage: resp.clarificationMessage,
      whatsIncluded: resp.whatsIncluded,
      whatsExcluded: resp.whatsExcluded,
      warrantyInfo: resp.warrantyInfo,
      earliestAvailability: resp.earliestAvailability,
      estimatedDuration: resp.estimatedDuration,
      paymentTerms: resp.paymentTerms,
      depositRequired: resp.depositRequired,
      quoteExpiresAt: resp.quoteExpiresAt,
      providerNotes: resp.providerNotes,
      estimateMinAwg: resp.estimateMinAwg,
      estimateMaxAwg: resp.estimateMaxAwg,
      estimateNote: resp.estimateNote,
      estimateInspectionNeeded: resp.estimateInspectionNeeded,
      waitingForOfficialQuote: resp.responseType === "interested",
    };
  }));

  // selectedProviderId was computed before the map — just resolve the display name for the banner
  let selectedProvider: { providerName: string } | null = null;
  if (selectedProviderId) {
    const [selProv] = await db.select({ displayName: providerProfilesTable.displayName }).from(providerProfilesTable).where(eq(providerProfilesTable.id, selectedProviderId)).limit(1);
    if (selProv) selectedProvider = { providerName: selProv.displayName ?? "Provider" };
  }

  const customerConversationId = await ensureCustomerConversation(request.id);
  const interestedCount = responses.filter(r => r.responseType === "interested").length;
  const officialQuoteCount = responses.filter(r => r.responseType === "quote").length;
  return res.json({
    requestNumber: request.requestNumber,
    title: request.title,
    customerConversationId,
    isPublished: true,
    selectedProviderId,
    selectedProvider,
    options,
    interestedCount,
    officialQuoteCount,
    requestStatus: request.status,
  });
});

// POST /api/requests/comparison/:token/request-quotation
// Customer asks an interested provider to turn their estimate into an official quote.
router.post("/comparison/:token/request-quotation", async (req, res) => {
  const { responseId } = req.body as { responseId?: string };
  if (!responseId) { res.status(400).json({ error: "responseId is required" }); return; }
  const [request] = await db.select().from(customerRequestsTable)
    .where(eq(customerRequestsTable.comparisonToken, req.params.token)).limit(1);
  if (!request || request.timingType === "on_call") { res.status(404).json({ error: "Not found" }); return; }
  const [response] = await db.select().from(providerResponsesTable).where(and(
    eq(providerResponsesTable.id, responseId),
    eq(providerResponsesTable.requestId, request.id),
    eq(providerResponsesTable.responseType, "interested"),
  )).limit(1);
  if (!response) { res.status(400).json({ error: "Only an interested provider can be asked for an official quotation" }); return; }
  const [invite] = response.inviteId
    ? await db.select({ inviteToken: requestProviderInvitesTable.inviteToken })
      .from(requestProviderInvitesTable).where(eq(requestProviderInvitesTable.id, response.inviteId)).limit(1)
    : [null];

  const eventKey = `official_quote_requested:${response.id}`;
  // Ensure both destinations exist before publishing. This makes the
  // idempotent event durable even when the customer asks immediately after an
  // estimate is submitted.
  await Promise.all([
    ensureCustomerConversation(request.id),
    openJobConversation({
      jobType: "marketplace",
      requestId: request.id,
      providerId: response.providerId,
      providerUserId: response.providerId,
      conversationSide: "provider",
    }),
  ]);
  await publishJobEvent({
    requestId: request.id,
    providerId: response.providerId,
    side: "both",
    eventKey,
    body: "You requested an official quotation from an interested provider.",
    providerBody: "The customer requested an official quotation. Open the request to send or update your quote.",
    notificationLevel: "normal",
  });
  await notify({
    recipientType: "provider",
    recipientId: response.providerId,
    eventKey,
    title: "Official quotation requested",
    body: "A customer requested an official quotation for a marketplace request.",
    linkPath: invite ? `/provider/invites/${invite.inviteToken}` : "/provider/invites",
    type: "quote",
  });
  res.json({ ok: true, message: "Official quotation requested" });
});

// POST /api/requests/comparison/:token/select
router.post("/comparison/:token/select", async (req, res) => {
  const { responseId } = req.body as { responseId: string };
  const [request] = await db.select().from(customerRequestsTable).where(eq(customerRequestsTable.comparisonToken, req.params.token)).limit(1);
  if (!request) { res.status(404).json({ error: "Not found" }); return; }
  const SELECTION_BLOCKED = new Set(["provider_selected", "work_in_progress", "completion_pending", "completed", "issue_reported", "cancelled"]);
  if (SELECTION_BLOCKED.has(request.status)) { res.status(409).json({ error: "A provider has already been selected for this request" }); return; }

  // ── On-call path ──────────────────────────────────────────────────────────
  if (request.timingType === "on_call") {
    const [onCallResp] = await db.select().from(onCallResponsesTable)
      .where(and(eq(onCallResponsesTable.id, responseId), eq(onCallResponsesTable.requestId, request.id)))
      .limit(1);
    if (!onCallResp || onCallResp.responseType === "declined") {
      res.status(400).json({ error: "On-call response not eligible for selection" }); return;
    }
    const [provider] = await db.select().from(providerProfilesTable).where(eq(providerProfilesTable.id, onCallResp.providerId)).limit(1);
    const confirmationToken = generateSecureToken();
    const jobId = generateId();
    const jobNumber = `JOB-${generateId()}`;
    await db.transaction(async (tx) => {
      const updated = await tx.update(customerRequestsTable)
        .set({ status: "provider_selected", confirmationToken })
        .where(and(eq(customerRequestsTable.id, request.id), sql`${customerRequestsTable.status} NOT IN ('provider_selected','work_in_progress','completion_pending','completed','issue_reported','cancelled')`))
        .returning({ id: customerRequestsTable.id });
      if (updated.length === 0) throw new Error("already_selected");
      await tx.update(onCallResponsesTable)
        .set({ isSelected: true, selectedAt: new Date() })
        .where(eq(onCallResponsesTable.id, onCallResp.id));
      await tx.insert(requestStatusHistoryTable).values({ id: generateId(), requestId: request.id, status: "provider_selected", changedBy: "customer" });
      await tx.insert(jobsTable).values({
        id: jobId, jobNumber, requestId: request.id,
        providerId: onCallResp.providerId, responseId: null,
        status: "selected", finalPrice: onCallResp.fixedQuoteAwg ? onCallResp.fixedQuoteAwg / 100 : null,
        contactRevealedAt: new Date(),
      });
    });
    const lang = (request.preferredLanguage as "en" | "es") ?? "en";
    if (provider?.email) {
      try {
        const html = providerSelectedEmail(lang, request.requestNumber, request.fullName, request.whatsapp, request.email);
        await sendEmail({ to: provider.email, subject: lang === "es" ? `Seleccionado — ${request.requestNumber}` : `Selected — ${request.requestNumber}`, html });
      } catch { /* non-fatal */ }
    }
    if (request.email) {
      try {
        const html = customerSelectionConfirmationEmail(lang, request.fullName, request.requestNumber, provider?.displayName ?? "your provider", true /* isOnCall */);
        await sendEmail({ to: request.email, subject: lang === "es" ? `Proveedor confirmado — ${request.requestNumber}` : `Provider confirmed — ${request.requestNumber}`, html });
      } catch { /* non-fatal */ }
    }
    notify({ recipientType: "provider", recipientId: onCallResp.providerId, eventKey: `on_call:${onCallResp.id}:selected`, title: "You've been selected! 🎉", body: `A customer has chosen you for on-call request ${request.requestNumber}.`, linkPath: "/provider/jobs", type: "quote" }).catch(() => {});
    await logAudit({ actor: request.email, action: "select_provider_on_call", entityType: "request", entityId: request.id, description: `Selected on-call provider ${provider?.displayName}` });
    let conversationId: string | null = null;
    try {
      conversationId = await openJobConversation({ jobType: "marketplace", requestId: request.id, providerId: onCallResp.providerId, conversationType: "marketplace", customerRequestId: request.id, providerUserId: onCallResp.providerId });
      publishJobEvent({
        requestId: request.id,
        providerId: onCallResp.providerId,
        side: "both",
        eventKey: `provider_selected:${request.id}:${onCallResp.providerId}`,
        body: `Good news! ${provider?.displayName ?? "Your provider"} has been selected for your request.`,
        providerBody: `You've been selected for this on-call job. The customer's contact details are now available in the job brief.`,
        notificationLevel: "normal",
      }).catch(() => {});
    } catch (err) { logger.error({ err }, "openJobConversation failed after on-call selection"); }
    return res.json({ message: "Provider selected", jobId, confirmationToken, conversationId });
  }

  // ── Standard path ─────────────────────────────────────────────────────────
  // Only allow selecting an admin-approved quote response
  const [response] = await db.select().from(providerResponsesTable)
    .where(and(
      eq(providerResponsesTable.id, responseId),
      eq(providerResponsesTable.requestId, request.id),
      eq(providerResponsesTable.status, "approved"),
      eq(providerResponsesTable.responseType, "quote")
    )).limit(1);
  if (!response) { res.status(400).json({ error: "Response not eligible for selection" }); return; }

  // Fetch provider info before transaction (read-only, safe outside)
  const [provider] = await db.select().from(providerProfilesTable).where(eq(providerProfilesTable.id, response.providerId)).limit(1);

  // Pre-fetch invite for origin record (read-only, safe outside transaction)
  const [quoteInvite] = response.inviteId
    ? await db.select().from(requestProviderInvitesTable).where(eq(requestProviderInvitesTable.id, response.inviteId)).limit(1)
    : [null];

  // Atomic selection: conditional UPDATE prevents concurrent double-selection under READ COMMITTED.
  // If the request was already transitioned by another request, the conditional WHERE matches zero
  // rows and .returning() returns an empty array — we detect this and return 409 without any writes.
  const confirmationToken = generateSecureToken();
  const jobId = generateId();
  // Append generateId() to make the job number collision-resistant for simultaneous requests
  const jobNumber = `JOB-${generateId()}`;

  // Sentinel errors for expected conflicts — thrown inside the transaction to guarantee rollback
  class SelectConflict extends Error { constructor(public reason: "already_selected" | "response_conflict") { super(reason); } }

  // For final-quote selection after an inspection: find any existing inspection job for same provider
  // so we can convert it instead of creating a duplicate job record.
  const isInspectionState = request.status === "inspection_scheduled";
  const inspectionProviderId = (request as any).inspectionProviderId as string | null;
  const isSameProviderFinalQuote = isInspectionState && response.providerId === inspectionProviderId;

  // If converting an inspection job, find it now (read-only, safe outside transaction)
  const [existingInspectionJob] = isSameProviderFinalQuote
    ? await db.select().from(jobsTable).where(and(
        eq(jobsTable.requestId, request.id),
        eq(jobsTable.providerId, response.providerId),
        sql`${jobsTable.status} IN ('inspection_scheduled','inspection_completed')`,
      )).limit(1)
    : [null];

  let conflictReason: "already_selected" | "response_conflict" | null = null;
  try {
    await db.transaction(async (tx) => {
      // Conditional UPDATE: transitions unless the request is already hard-blocked.
      // inspection_scheduled is allowed through — customer can accept a final quote.
      const updated = await tx.update(customerRequestsTable)
        .set({ status: "provider_selected", confirmationToken })
        .where(and(
          eq(customerRequestsTable.id, request.id),
          sql`${customerRequestsTable.status} NOT IN ('provider_selected','work_in_progress','completion_pending','completed','issue_reported','cancelled')`,
        ))
        .returning({ id: customerRequestsTable.id });
      if (updated.length === 0) throw new SelectConflict("already_selected");

      // Mark the approved-quote response as selected.
      const respUpdated = await tx.update(providerResponsesTable)
        .set({ status: "selected" })
        .where(and(eq(providerResponsesTable.id, response.id), eq(providerResponsesTable.status, "approved")))
        .returning({ id: providerResponsesTable.id });
      if (respUpdated.length === 0) throw new SelectConflict("response_conflict");

      const now = new Date();
      await tx.insert(requestStatusHistoryTable).values({
        id: generateId(), requestId: request.id, status: "provider_selected", changedBy: "customer",
      });

      if (existingInspectionJob) {
        // Convert the existing inspection job to the final selected job
        await tx.update(jobsTable)
          .set({ status: "selected", finalPrice: response.totalClientPrice, responseId: response.id, inspectionOutcome: "final_quote_accepted" })
          .where(eq(jobsTable.id, existingInspectionJob.id));
      } else {
        // Normal path: create a new job record
        await tx.insert(jobsTable).values({
          id: jobId, jobNumber, requestId: request.id,
          providerId: response.providerId, responseId: response.id,
          status: "selected", finalPrice: response.totalClientPrice,
          contactRevealedAt: now,
        });
        // Immutable introduction record
        await tx.insert(jobOriginRecordsTable).values({
          id: generateId(),
          requestId: request.id,
          requestNumber: request.requestNumber,
          customerReference: request.email,
          providerId: response.providerId,
          invitationDate: quoteInvite?.sentAt ?? quoteInvite?.createdAt ?? null,
          responseDate: response.createdAt,
          responseType: "quote",
          customerSelectionDate: now,
          contactRevealedAt: now,
          quotedPrice: response.totalClientPrice ?? null,
          jobId,
        });
      }
    });
  } catch (err) {
    if (err instanceof SelectConflict) {
      conflictReason = err.reason;
    } else {
      throw err; // unexpected error — re-throw
    }
  }

  if (conflictReason) {
    res.status(409).json({ error: conflictReason === "already_selected" ? "A provider has already been selected for this request" : "Selection conflict — please try again" });
    return;
  }

  // Emails sent only after successful commit (non-fatal)
  const lang = (request.preferredLanguage as "en" | "es") ?? "en";
  if (provider?.email) {
    try {
      const html = providerSelectedEmail(lang, request.requestNumber, request.fullName, request.whatsapp, request.email);
      await sendEmail({ to: provider.email, subject: lang === "es" ? `Seleccionado — ${request.requestNumber}` : `Selected — ${request.requestNumber}`, html });
    } catch { /* non-fatal */ }
  }
  if (request.email) {
    try {
      const html = customerSelectionConfirmationEmail(lang, request.fullName, request.requestNumber, provider?.displayName ?? "your provider");
      await sendEmail({ to: request.email, subject: lang === "es" ? `Proveedor confirmado — ${request.requestNumber}` : `Provider confirmed — ${request.requestNumber}`, html });
    } catch { /* non-fatal */ }
  }

  // Notify the selected provider (fire-and-forget)
  if (response.providerId) {
    notify({
      recipientType: "provider",
      recipientId: response.providerId,
      eventKey: `response:${response.id}:selected`,
      title: "You've been selected! 🎉",
      body: `A customer has chosen your quote for request ${request.requestNumber}.`,
      linkPath: `/provider/jobs`,
      type: "quote",
    }).catch(() => {});
  }

  await logAudit({ actor: request.email, action: "select_provider", entityType: "request", entityId: request.id, description: `Selected provider ${provider?.displayName}` });

  // Open (or reactivate) the chat conversation for this job — awaited so conversationId
  // is returned in the response. Non-fatal: failure is logged but does not block selection.
  let conversationId: string | null = null;
  try {
    conversationId = await openJobConversation({
      jobType: "marketplace",
      requestId: request.id,
      providerId: response.providerId,
      conversationType: "marketplace",
      customerRequestId: request.id,
      providerUserId: response.providerId,
    });
    publishJobEvent({
      requestId: request.id,
      providerId: response.providerId,
      side: "both",
      eventKey: `provider_selected:${request.id}:${response.providerId}`,
      body: `Good news! ${provider?.displayName ?? "Your provider"} has been selected for your request.`,
      providerBody: `You've been selected for this job. The customer's contact details are now available in the job brief.`,
      notificationLevel: "normal",
    }).catch(() => {});
  } catch (err) {
    logger.error({ err }, "openJobConversation failed after provider selection");
  }

  const returnedJobId = existingInspectionJob ? existingInspectionJob.id : jobId;
  return res.json({ message: "Provider selected", jobId: returnedJobId, confirmationToken, conversationId });
});

    // POST /api/requests/comparison/:token/accept-inspection
    router.post("/comparison/:token/accept-inspection", async (req, res) => {
    const { responseId } = req.body as { responseId: string };
    const [request] = await db.select().from(customerRequestsTable)
      .where(eq(customerRequestsTable.comparisonToken, req.params.token)).limit(1);
    if (!request) { res.status(404).json({ error: "Not found" }); return; }
    // Block if already past selection — conditional UPDATE in transaction also guards this atomically
    const INSPECTION_BLOCKED = new Set(["provider_selected", "inspection_scheduled", "work_in_progress", "completion_pending", "completed", "issue_reported", "cancelled"]);
    if (INSPECTION_BLOCKED.has(request.status)) {
      res.status(409).json({ error: "A provider has already been selected for this request" }); return;
    }

    const [response] = await db.select().from(providerResponsesTable)
      .where(and(
        eq(providerResponsesTable.id, responseId),
        eq(providerResponsesTable.requestId, request.id),
        eq(providerResponsesTable.status, "approved"),
        eq(providerResponsesTable.responseType, "inspection"),
      )).limit(1);
    if (!response) { res.status(400).json({ error: "Inspection response not found or not eligible" }); return; }

    const [provider] = await db.select().from(providerProfilesTable)
      .where(eq(providerProfilesTable.id, response.providerId)).limit(1);

    // Pre-generate job identifiers and pre-fetch invite before transaction (read-only, safe outside)
    const inspectionJobId = generateId();
    const inspectionJobNumber = `JOB-${generateId()}`;
    const [inspectionInvite] = response.inviteId
      ? await db.select().from(requestProviderInvitesTable).where(eq(requestProviderInvitesTable.id, response.inviteId)).limit(1)
      : [null];

    class AcceptConflict extends Error {}
    let conflictOccurred = false;

    try {
      await db.transaction(async (tx) => {
        const updated = await tx.update(customerRequestsTable)
          .set({ status: "inspection_scheduled", matchingPausedForInspection: true, ...({"inspectionScheduledAt": new Date(), "inspectionProviderId": response.providerId} as any) })
          .where(and(
            eq(customerRequestsTable.id, request.id),
            sql`${customerRequestsTable.status} NOT IN ('provider_selected','inspection_scheduled','work_in_progress','completion_pending','completed','issue_reported','cancelled')`,
          ))
          .returning({ id: customerRequestsTable.id });
        if (updated.length === 0) throw new AcceptConflict("conflict");

        await tx.update(providerResponsesTable).set({ status: "selected" })
          .where(eq(providerResponsesTable.id, responseId));

        await tx.insert(requestStatusHistoryTable).values({
          id: generateId(), requestId: request.id,
          status: "inspection_scheduled", changedBy: "customer",
        });
        // Create job row so inspection is tracked and contactRevealedAt is recorded
        const inspectionNow = new Date();
        await tx.insert(jobsTable).values({
          id: inspectionJobId,
          jobNumber: inspectionJobNumber,
          requestId: request.id,
          providerId: response.providerId,
          responseId: response.id,
          status: "inspection_scheduled",
          contactRevealedAt: inspectionNow,
        });
        // Immutable introduction record — providers cannot edit or delete this row
        await tx.insert(jobOriginRecordsTable).values({
          id: generateId(),
          requestId: request.id,
          requestNumber: request.requestNumber,
          customerReference: request.email,
          providerId: response.providerId,
          invitationDate: inspectionInvite?.sentAt ?? inspectionInvite?.createdAt ?? null,
          responseDate: response.createdAt,
          responseType: "inspection",
          customerSelectionDate: inspectionNow,
          contactRevealedAt: inspectionNow,
          quotedPrice: response.inspectionFee ?? null,
          jobId: inspectionJobId,
        });
      });
    } catch (err) {
      if (err instanceof AcceptConflict) {
        conflictOccurred = true;
      } else {
        throw err;
      }
    }

    if (conflictOccurred) {
      res.status(409).json({ error: "Inspection could not be accepted — please refresh and try again" });
      return;
    }

    const lang = (request.preferredLanguage as "en" | "es") ?? "en";

    if (request.email) {
      try {
        const html = inspectionScheduledEmail(lang, request.fullName, request.requestNumber, provider?.displayName ?? "the provider", true);
        await sendEmail({ to: request.email, subject: lang === "es" ? `Inspección programada — ${request.requestNumber}` : `Inspection scheduled — ${request.requestNumber}`, html });
      } catch { /* non-fatal */ }
    }

    if (provider?.accountId) {
      const [acct] = await db.select({ email: providerAccountsTable.email, preferredLanguage: providerAccountsTable.preferredLanguage })
        .from(providerAccountsTable).where(eq(providerAccountsTable.id, provider.accountId)).limit(1);
      if (acct?.email) {
        try {
          const provLang = (acct.preferredLanguage === "es" ? "es" : "en") as "en" | "es";
          const html = inspectionScheduledEmail(provLang, provider.displayName ?? "Provider", request.requestNumber, request.fullName, false);
          await sendEmail({ to: acct.email, subject: provLang === "es" ? `Inspección aceptada — ${request.requestNumber}` : `Inspection accepted — ${request.requestNumber}`, html });
        } catch { /* non-fatal */ }
      }
    }

    // Notify the inspection provider (fire-and-forget)
    if (response.providerId) {
      notify({
        recipientType: "provider",
        recipientId: response.providerId,
        eventKey: `response:${response.id}:inspection_accepted`,
        title: "Inspection scheduled! 📅",
        body: `A customer has booked your inspection for request ${request.requestNumber}.`,
        linkPath: `/provider/jobs`,
        type: "quote",
      }).catch(() => {});
    }

    await logAudit({ actor: request.email, action: "accept_inspection", entityType: "request", entityId: request.id, description: `Customer accepted inspection from ${provider?.displayName}` });

    // Open inspection chat conversation — awaited so conversationId is returned in the response
    let inspectionConversationId: string | null = null;
    try {
      inspectionConversationId = await openJobConversation({
        jobType: "marketplace",
        requestId: request.id,
        providerId: response.providerId,
        conversationType: "marketplace",
        customerRequestId: request.id,
        providerUserId: response.providerId,
      });
      publishJobEvent({
        requestId: request.id,
        providerId: response.providerId,
        side: "both",
        eventKey: `inspection_accepted:${request.id}:${response.providerId}`,
        body: `An inspection has been scheduled with ${provider?.displayName ?? "your provider"}. They'll be in touch to arrange a visit.`,
        providerBody: `You've been booked for an inspection. The customer's contact details are now available in the job brief.`,
        notificationLevel: "normal",
      }).catch(() => {});
    } catch (err) {
      logger.error({ err }, "openJobConversation failed after inspection acceptance");
    }

    res.json({ message: "Inspection accepted", conversationId: inspectionConversationId });
    });



// POST /api/requests/comparison/:token/decline-inspection-provider
// Customer declines the inspection provider — reopens the request for other options
router.post("/comparison/:token/decline-inspection-provider", async (req, res) => {
  const [request] = await db.select().from(customerRequestsTable)
    .where(eq(customerRequestsTable.comparisonToken, req.params.token)).limit(1);
  if (!request) { res.status(404).json({ error: "Not found" }); return; }
  if (request.status !== "inspection_scheduled") {
    res.status(409).json({ error: "Request is not in inspection_scheduled state" }); return;
  }

  const inspectionProviderId = (request as any).inspectionProviderId as string | null;
  if (!inspectionProviderId) { res.status(400).json({ error: "No inspection provider found" }); return; }

  // Find the inspection job
  const [inspectionJob] = await db.select().from(jobsTable)
    .where(and(
      eq(jobsTable.requestId, request.id),
      eq(jobsTable.providerId, inspectionProviderId),
      sql`${jobsTable.status} IN ('inspection_scheduled','inspection_completed')`,
    )).limit(1);
  if (!inspectionJob) { res.status(400).json({ error: "Inspection job not found" }); return; }

  // Find the inspection response (selected)
  const [inspectionResponse] = await db.select().from(providerResponsesTable)
    .where(and(
      eq(providerResponsesTable.requestId, request.id),
      eq(providerResponsesTable.providerId, inspectionProviderId),
      eq(providerResponsesTable.status, "selected"),
      eq(providerResponsesTable.responseType, "inspection"),
    )).limit(1);

  // Mark inspection job as declined
  await db.update(jobsTable)
    .set({ status: "cancelled", inspectionOutcome: "declined_by_customer" })
    .where(eq(jobsTable.id, inspectionJob.id));

  // Mark inspection response as declined so it disappears from comparison page
  if (inspectionResponse) {
    await db.update(providerResponsesTable)
      .set({ status: "declined" })
      .where(eq(providerResponsesTable.id, inspectionResponse.id));
  }

  // Also mark any final quotes from this provider as declined
  await db.update(providerResponsesTable)
    .set({ status: "declined" })
    .where(and(
      eq(providerResponsesTable.requestId, request.id),
      eq(providerResponsesTable.providerId, inspectionProviderId),
      eq(providerResponsesTable.status, "approved"),
    ));

  // Check if other approved responses still exist to determine next status
  const [approvedCount] = await db.select({ cnt: count(providerResponsesTable.id) })
    .from(providerResponsesTable)
    .where(and(
      eq(providerResponsesTable.requestId, request.id),
      eq(providerResponsesTable.status, "approved"),
    ));
  const hasOtherOptions = Number(approvedCount?.cnt ?? 0) > 0;
  const nextStatus = hasOtherOptions ? "options_available" : "responses_received";

  await db.update(customerRequestsTable)
    .set({ status: nextStatus, matchingPausedForInspection: false, ...({"inspectionScheduledAt": null, "inspectionProviderId": null} as any) })
    .where(eq(customerRequestsTable.id, request.id));

  await db.insert(requestStatusHistoryTable).values({
    id: generateId(), requestId: request.id, status: nextStatus, changedBy: "customer",
    notes: `Customer declined inspection provider ${inspectionProviderId}`,
  });

  // Email the inspection provider
  const [provider] = await db.select().from(providerProfilesTable)
    .where(eq(providerProfilesTable.id, inspectionProviderId)).limit(1);
  if (provider?.accountId) {
    const [acct] = await db.select({ email: providerAccountsTable.email, preferredLanguage: providerAccountsTable.preferredLanguage })
      .from(providerAccountsTable).where(eq(providerAccountsTable.id, provider.accountId)).limit(1);
    if (acct?.email) {
      try {
        const provLang = (acct.preferredLanguage === "es" ? "es" : "en") as "en" | "es";
        const html = providerDeclinedByCustomerEmail(provLang, provider.displayName ?? "Provider", request.requestNumber);
        await sendEmail({ to: acct.email, subject: provLang === "es" ? `Solicitud no aceptada — ${request.requestNumber}` : `Request not accepted — ${request.requestNumber}`, html });
      } catch { /* non-fatal */ }
    }
  }

  await logAudit({ actor: request.email ?? "customer", action: "decline_inspection_provider", entityType: "request", entityId: request.id, description: `Customer declined inspection from ${provider?.displayName}` });
  res.json({ message: "Inspection provider declined", nextStatus });
});

// POST /api/requests/comparison/:token/request-more-providers
// Customer requests that more providers be invited for this request
router.post("/comparison/:token/request-more-providers", async (req, res) => {
  const [request] = await db.select().from(customerRequestsTable)
    .where(eq(customerRequestsTable.comparisonToken, req.params.token)).limit(1);
  if (!request) { res.status(404).json({ error: "Not found" }); return; }

  const VALID_STATUSES = ["options_available", "looking_for_more_providers", "responses_received"];
  if (!VALID_STATUSES.includes(request.status)) {
    res.status(409).json({ error: "Cannot request more providers in the current state" }); return;
  }

  await db.update(customerRequestsTable)
    .set({ status: "looking_for_more_providers" })
    .where(eq(customerRequestsTable.id, request.id));

  await db.insert(requestStatusHistoryTable).values({
    id: generateId(), requestId: request.id, status: "looking_for_more_providers", changedBy: "customer",
  });

  // Invite additional matching providers (non-blocking)
  const invited = await inviteMoreProviders(request.id).catch(() => 0);

  await logAudit({ actor: request.email ?? "customer", action: "request_more_providers", entityType: "request", entityId: request.id, description: `Customer requested more providers; ${invited} new invites sent` });
  res.json({ message: "More providers are being invited", invited });
});

// GET /api/requests/confirm/:token
router.get("/confirm/:token", async (req, res) => {
  const [request] = await db.select().from(customerRequestsTable).where(eq(customerRequestsTable.confirmationToken, req.params.token)).limit(1);
  if (!request) { res.status(404).json({ error: "Not found" }); return; }
  const [job] = await db.select().from(jobsTable).where(eq(jobsTable.requestId, request.id)).limit(1);
  const [provider] = job ? await db.select().from(providerProfilesTable).where(eq(providerProfilesTable.id, job.providerId)).limit(1) : [null];
  res.json({ requestNumber: request.requestNumber, providerName: provider?.displayName ?? "Provider", finalPrice: job?.finalPrice, jobStatus: job?.status, lang: (request.preferredLanguage as "en" | "es") ?? "en" });
});

// POST /api/requests/confirm/:token
router.post("/confirm/:token", async (req, res) => {
  const { outcome, issueDescription, finalAmountPaid } = req.body as { outcome: string; issueDescription?: string; finalAmountPaid?: number };

  // Validate outcome against the three allowed values
  const ALLOWED_OUTCOMES = ["confirmed", "issue", "not_completed"] as const;
  if (!ALLOWED_OUTCOMES.includes(outcome as typeof ALLOWED_OUTCOMES[number])) {
    res.status(400).json({ error: "Invalid outcome. Allowed values: confirmed, issue, not_completed" });
    return;
  }
  // Require a description whenever something went wrong
  if (outcome === "issue" && !issueDescription?.trim()) {
    res.status(400).json({ error: "issueDescription is required when reporting an issue" });
    return;
  }

  const validOutcome = outcome as "confirmed" | "issue" | "not_completed";
  const [request] = await db.select().from(customerRequestsTable).where(eq(customerRequestsTable.confirmationToken, req.params.token)).limit(1);
  if (!request) { res.status(404).json({ error: "Not found" }); return; }
  const [job] = await db.select().from(jobsTable).where(eq(jobsTable.requestId, request.id)).limit(1);
  if (!job) { res.status(404).json({ error: "Job not found" }); return; }

  const newRequestStatus = validOutcome === "confirmed" ? "completed" : "issue_reported";
  const newJobStatus = validOutcome === "confirmed" ? "completed" : "dispute";

  // Look up fee details before entering the transaction.
  // amountDueToHasi from the pricing snapshot already accounts for founding-provider
  // discounts and custom tiers — prefer it over the gross estimatedHasiFee.
  const [response] = job.responseId
    ? await db.select({ estimatedHasiFee: providerResponsesTable.estimatedHasiFee, pricingSnapshotJson: providerResponsesTable.pricingSnapshotJson })
        .from(providerResponsesTable).where(eq(providerResponsesTable.id, job.responseId)).limit(1)
    : [null];
  let amountOwedToHasi = response?.estimatedHasiFee ?? 0;
  if (response?.pricingSnapshotJson) {
    try {
      const snap = JSON.parse(response.pricingSnapshotJson) as { amountDueToHasi?: number };
      if (typeof snap.amountDueToHasi === "number") amountOwedToHasi = snap.amountDueToHasi;
    } catch { /* fall back to estimatedHasiFee */ }
  }

  let alreadyProcessed = false;
  let reviewToken: string | null = null;

  await db.transaction(async (tx) => {
    // Atomic guard: update the job status only if it is still in "completion_pending".
    // If 0 rows are updated, a concurrent request already processed this confirmation.
    const jobUpdated = await tx.update(jobsTable)
      .set({ status: newJobStatus, ...(validOutcome === "confirmed" ? { completedAt: new Date(), feeConfirmed: true } : {}) })
      .where(and(eq(jobsTable.id, job.id), eq(jobsTable.status, "completion_pending")))
      .returning({ id: jobsTable.id });

    if (jobUpdated.length === 0) {
      alreadyProcessed = true;
      return; // abort — already handled
    }

    // All writes in the same transaction — exactly one confirmation row, one fee entry
    await tx.insert(completionConfirmationsTable).values({
      id: generateId(), jobId: job.id, outcome: validOutcome, issueDescription: issueDescription?.trim(),
      confirmedFinalPrice: (typeof finalAmountPaid === "number" && isFinite(finalAmountPaid) && finalAmountPaid >= 0) ? finalAmountPaid : job.finalPrice, confirmedAt: new Date(),
    });
    await tx.update(customerRequestsTable).set({ status: newRequestStatus }).where(eq(customerRequestsTable.id, request.id));
    await tx.insert(requestStatusHistoryTable).values({ id: generateId(), requestId: request.id, status: newRequestStatus, changedBy: "customer" });

    if (validOutcome === "confirmed") {
      // Record the fee Hasi retains from this job (estimatedHasiFee, e.g. AWG 15), not provider earnings
      if (amountOwedToHasi > 0) {
        await tx.insert(providerFeeEntriesTable).values({
          id: generateId(), providerId: job.providerId, jobId: job.id,
          entryType: "hasi_fee", amountAwg: amountOwedToHasi, isBilled: false,
          description: `Hasi platform fee — job confirmed by customer`,
        });
      }
      // Generate review token inside the transaction so it's committed atomically
      reviewToken = generateSecureToken();
      await tx.update(customerRequestsTable).set({ reviewToken }).where(eq(customerRequestsTable.id, request.id));
    }
  });

  if (alreadyProcessed) {
    res.json({ outcome: validOutcome, message: "Confirmation already recorded", alreadyProcessed: true });
    return;
  }

  // Post system event to both conversations reflecting the outcome
  {
    const eventSuffix = `confirm:${job.id}`;
    const customerText =
      validOutcome === "confirmed"
        ? "You've confirmed the work is complete. Thank you! We'll send a review invitation shortly."
        : validOutcome === "issue"
        ? "You've reported an issue with the work. The HASI team will be in touch."
        : "You've indicated the work isn't complete yet. We'll follow up with your provider.";
    const providerText =
      validOutcome === "confirmed"
        ? "The customer has confirmed the work is complete. Job closed — thank you!"
        : validOutcome === "issue"
        ? "The customer reported an issue with the work. The HASI team is reviewing the situation."
        : "The customer indicated the work isn't complete yet. Please follow up with them.";
    publishJobEvent({
      requestId: request.id,
      providerId: job.providerId,
      side: "both",
      eventKey: eventSuffix,
      body: customerText,
      providerBody: providerText,
      notificationLevel: "normal",
    }).catch(() => {});
  }

  // Deactivate push subscriptions for terminal states (fire-and-forget)
  if (validOutcome === "confirmed") {
    deactivateCustomerPushSubscriptions(request.id).catch(() => {});
  }

  // Post-transaction: email customer on issue_reported (non-fatal)
  if (validOutcome === "issue" && request.email) {
    try {
      const { publicUrl } = await getSettings();
      const lang = (request.preferredLanguage as "en" | "es") ?? "en";
      const trackingUrl = `${publicUrl}/status/${request.statusToken}`;
      const { customerRequestStatusEmail } = await import("../lib/email");
      const html = customerRequestStatusEmail(lang, request.fullName, request.requestNumber, "issue_reported", trackingUrl);
      if (html) {
        await sendEmail({
          to: request.email,
          subject: lang === "es" ? `Problema reportado — ${request.requestNumber}` : `Issue reported — ${request.requestNumber}`,
          html,
        });
      }
    } catch { /* non-fatal */ }
  }

  // Post-transaction: send review invitation email (non-fatal — email failure does not roll back)
  if (validOutcome === "confirmed" && reviewToken) {
    try {
      const { publicUrl } = await getSettings();
      const [provider] = await db.select().from(providerProfilesTable).where(eq(providerProfilesTable.id, job.providerId)).limit(1);
      const lang = (request.preferredLanguage as "en" | "es") ?? "en";
      const reviewUrl = `${publicUrl}/review/${reviewToken}`;
      const html = reviewInvitationEmail(lang, request.requestNumber, provider?.displayName ?? "Provider", reviewUrl);
      await sendEmail({ to: request.email, subject: lang === "es" ? "Deja tu reseña" : "Leave your review", html });
    } catch { /* non-fatal */ }
  }

  // Anti-bypass question: triggered when customer says "Not yet" and contact details were already revealed
  if (validOutcome === "not_completed" && job.contactRevealedAt && !job.antiBypassSentAt) {
    try {
      const antiBypassToken = generateSecureToken();
      // Claim the slot with token only — sentAt is set AFTER delivery is confirmed durable
      const claimed = await db.update(jobsTable)
        .set({ antiBypassToken })
        .where(and(eq(jobsTable.id, job.id), isNull(jobsTable.antiBypassToken)))
        .returning({ id: jobsTable.id });
      if (claimed.length > 0) {
        const { publicUrl } = await getSettings();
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
    } catch (err) {
      logger.error({ err, jobId: job.id }, "Failed to trigger anti-bypass question");
    }
  }

  res.json({ outcome: validOutcome, message: "Confirmation recorded", reviewToken: reviewToken ?? undefined });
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

// ─── Early-access grant for Hasi Preferred Providers ──────────────────────────

// dispatchDirectBookingInvite — ensures the preferred provider (from a direct share link)
// always receives an invite, even if they weren't selected by the normal early-access flow.
async function dispatchDirectBookingInvite({
  requestId, requestNumber, categoryId, areaId, publicUrl, preferredProviderId,
}: {
  requestId: string; requestNumber: string; categoryId: string;
  areaId: string; publicUrl: string; preferredProviderId: string;
}): Promise<void> {
  // Validate the provider is active and has accepted the platform agreement
  const [profile] = await db.select({
    id: providerProfilesTable.id,
    status: providerProfilesTable.status,
    isPaused: providerProfilesTable.isPaused,
    accountId: providerProfilesTable.accountId,
  }).from(providerProfilesTable)
    .where(eq(providerProfilesTable.id, preferredProviderId)).limit(1);

  if (!profile || profile.status !== "active" || profile.isPaused) {
    logger.info({ requestId, preferredProviderId }, "Direct booking: preferred provider not active — clearing attribution");
    // Clear the attribution so it doesn't mislead admins with a stale/forged ID
    await db.update(customerRequestsTable)
      .set({ preferredProviderId: null })
      .where(eq(customerRequestsTable.id, requestId)).catch(() => {});
    return;
  }

  const [agr] = await db.select({ id: providerAgreementsTable.id })
    .from(providerAgreementsTable)
    .where(and(
      eq(providerAgreementsTable.providerId, preferredProviderId),
      eq(providerAgreementsTable.agreementVersion, AGREEMENT_VERSION),
    )).limit(1);
  if (!agr) {
    logger.info({ requestId, preferredProviderId }, "Direct booking: preferred provider has not signed agreement — skipping invite");
    return;
  }

  // Skip if already invited by the early-access flow
  const [existing] = await db.select({ id: requestProviderInvitesTable.id })
    .from(requestProviderInvitesTable)
    .where(and(
      eq(requestProviderInvitesTable.requestId, requestId),
      eq(requestProviderInvitesTable.providerId, preferredProviderId),
    )).limit(1);
  if (existing) {
    logger.info({ requestId, preferredProviderId }, "Direct booking: preferred provider already invited by early-access — no duplicate needed");
    return;
  }

  const inviteToken = generateSecureToken();
  await db.insert(requestProviderInvitesTable).values({
    id: generateId(), requestId, providerId: preferredProviderId, inviteToken,
    expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    sentAt: new Date(), isEarlyAccess: false,
  });

  const [[catRow], [areaRow]] = await Promise.all([
    db.select({ name: serviceCategoriesTable.name }).from(serviceCategoriesTable).where(eq(serviceCategoriesTable.id, categoryId)).limit(1),
    db.select({ name: arubaAreasTable.name }).from(arubaAreasTable).where(eq(arubaAreasTable.id, areaId)).limit(1),
  ]);

  if (profile.accountId) {
    const [acct] = await db.select({ email: providerAccountsTable.email, preferredLanguage: providerAccountsTable.preferredLanguage })
      .from(providerAccountsTable).where(eq(providerAccountsTable.id, profile.accountId)).limit(1);
    if (acct?.email) {
      const providerLang = (acct.preferredLanguage === "es" ? "es" : "en") as "en" | "es";
      const responseUrl = `${publicUrl}/provider/invites/${inviteToken}`;
      const html = providerInviteEmail(providerLang, requestNumber, catRow?.name ?? "", areaRow?.name ?? "", responseUrl);
      sendEmail({
        to: acct.email,
        subject: providerLang === "es" ? `Solicitud directa — ${requestNumber}` : `Direct booking request — ${requestNumber}`,
        html,
      }).catch(() => {});
    }
  }

  notify({
    recipientType: "provider",
    recipientId: preferredProviderId,
    eventKey: `directbooking:${requestId}:${preferredProviderId}`,
    title: "📬 Direct booking request",
    body: `A customer specifically requested you for a ${catRow?.name ?? "service"} job.`,
    linkPath: `/provider/invites`,
  }).catch(() => {});

  logger.info({ requestId, preferredProviderId }, "Direct booking invite dispatched to preferred provider");
}

async function grantEarlyAccess({ requestId, requestNumber, categoryId, areaId, lang, publicUrl }: {
  requestId: string; requestNumber: string; categoryId: string;
  areaId: string; lang: "en" | "es"; publicUrl: string;
}): Promise<void> {
  // Read early-access duration from settings
  const [settings] = await db.select().from(platformSettingsTable).where(eq(platformSettingsTable.id, "singleton")).limit(1).catch(() => [null]);
  const minutes = (settings as any)?.preferredProviderEarlyAccessMinutes ?? 30;

  // Find providers matching category
  const catProviders = await db.select({ pid: providerServicesTable.providerId }).from(providerServicesTable).where(eq(providerServicesTable.categoryId, categoryId));
  const catIds = new Set(catProviders.map(r => r.pid));
  if (catIds.size === 0) return;

  // Find area-matching providers
  const areaProviders = await db.select({ pid: providerAreasTable.providerId }).from(providerAreasTable).where(eq(providerAreasTable.areaId, areaId));
  const areaIds = new Set(areaProviders.map(r => r.pid));

  // Get preferred providers: active, not paused, badgeHasiPreferred=true
  const preferred = await db.select().from(providerProfilesTable).where(and(
    eq(providerProfilesTable.badgeHasiPreferred, true),
    eq(providerProfilesTable.status, "active"),
    eq(providerProfilesTable.isPaused, false),
  ));

  // Filter: must match category AND (match area OR servesAllAruba)
  const eligible = preferred.filter(p => catIds.has(p.id) && (areaIds.has(p.id) || p.servesAllAruba));

  if (eligible.length === 0) {
    // No preferred providers matched — skip the exclusive window and release immediately to all regular providers.
    await triggerGeneralRelease(requestId);
    return;
  }

  // Mutex check: if the scheduler already claimed general release while we were
  // discovering providers, abort early-access grant to preserve mutual exclusivity.
  const [freshState] = await db.select({ earlyAccessReleased: customerRequestsTable.earlyAccessReleased })
    .from(customerRequestsTable).where(eq(customerRequestsTable.id, requestId)).limit(1);
  if (freshState?.earlyAccessReleased) {
    logger.info({ requestId }, "General release already claimed — aborting early-access grant");
    return;
  }

  // Atomically claim the early-access window.
  // The conditional WHERE (earlyAccessReleased=false) makes this the mutex:
  // if general release was claimed between our mutex check and here, the UPDATE
  // affects 0 rows (returning is empty) and we abort without creating any invites.
  const expiresAt = new Date(Date.now() + minutes * 60 * 1000);
  const claimedExpiry = await db.update(customerRequestsTable)
    .set({ earlyAccessExpiresAt: expiresAt })
    .where(and(eq(customerRequestsTable.id, requestId), eq(customerRequestsTable.earlyAccessReleased, false)))
    .returning({ id: customerRequestsTable.id });

  if (claimedExpiry.length === 0) {
    logger.info({ requestId }, "earlyAccessExpiresAt claim failed — general release already set, aborting early-access grant");
    return;
  }

  // Load category/area names for email
  const [catRow] = await db.select({ name: serviceCategoriesTable.name }).from(serviceCategoriesTable).where(eq(serviceCategoriesTable.id, categoryId)).limit(1);
  const [areaRow] = await db.select({ name: arubaAreasTable.name }).from(arubaAreasTable).where(eq(arubaAreasTable.id, areaId)).limit(1);

  // Load targetValidOptions for the invitation cap
  const [earlySettings] = await db.select().from(platformSettingsTable).where(eq(platformSettingsTable.id, "singleton")).limit(1).catch(() => [null]);
  const earlyTargetOptions: number = (earlySettings as any)?.targetValidOptions ?? 3;

  for (const p of eligible) {
    // Invitation cap: stop inviting if we already have enough approved responses
    const [capRow] = await db.select({ cnt: count(providerResponsesTable.id) })
      .from(providerResponsesTable)
      .where(and(
        eq(providerResponsesTable.requestId, requestId),
        sql`${providerResponsesTable.status} IN ('approved', 'selected')`,
      ));
    if (Number(capRow?.cnt ?? 0) >= earlyTargetOptions) {
      logger.info({ requestId, earlyTargetOptions }, "Early-access invitation cap reached — stopping invites");
      break;
    }

    // Check not already invited
    const existing = await db.select().from(requestProviderInvitesTable)
      .where(and(eq(requestProviderInvitesTable.requestId, requestId), eq(requestProviderInvitesTable.providerId, p.id))).limit(1);
    if (existing.length > 0) continue;

    // Skip providers who have not accepted the current platform-use agreement
    const [agr] = await db.select({ id: providerAgreementsTable.id })
      .from(providerAgreementsTable)
      .where(and(eq(providerAgreementsTable.providerId, p.id), eq(providerAgreementsTable.agreementVersion, AGREEMENT_VERSION)))
      .limit(1);
    if (!agr) continue;

    const inviteToken = generateSecureToken();
    await db.insert(requestProviderInvitesTable).values({
      id: generateId(), requestId, providerId: p.id, inviteToken,
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      sentAt: new Date(), isEarlyAccess: true,
    });

    // Log early_access_granted event
    await db.insert(requestOpportunityEventsTable).values({
      id: generateId(), requestId, providerId: p.id, eventType: "early_access_granted",
    });

    // Send early-access email
    if (p.accountId) {
      const [acct] = await db.select({ email: providerAccountsTable.email, preferredLanguage: providerAccountsTable.preferredLanguage })
        .from(providerAccountsTable).where(eq(providerAccountsTable.id, p.accountId)).limit(1);
      if (acct?.email) {
        const providerLang = (acct.preferredLanguage === "es" ? "es" : "en") as "en" | "es";
        const responseUrl = `${publicUrl}/provider/invites/${inviteToken}`;
        const html = preferredProviderOpportunityEmail(providerLang, requestNumber, catRow?.name ?? "", areaRow?.name ?? "", responseUrl, minutes);
        await sendEmail({ to: acct.email, subject: providerLang === "es" ? `⭐ Acceso anticipado — ${requestNumber}` : `⭐ Early access — ${requestNumber}`, html }).catch(() => {});
      }
    }
    // Notify provider of new early-access opportunity (fire-and-forget)
    // eventKey = earlyaccess:{requestId}:{providerId} — unique for this pair
    notify({
      recipientType: "provider",
      recipientId: p.id,
      eventKey: `earlyaccess:${requestId}:${p.id}`,
      title: "⭐ New early-access opportunity",
      body: `You have exclusive early access to a new ${catRow?.name ?? "service"} request.`,
      linkPath: `/provider/invites`,
    }).catch(() => {});
  }
}

// GET /api/requests/anti-bypass/:token — question context for the anti-bypass page
router.get("/anti-bypass/:token", async (req, res) => {
  const [job] = await db.select().from(jobsTable).where(eq(jobsTable.antiBypassToken, req.params.token)).limit(1);
  if (!job) { res.status(404).json({ error: "Not found" }); return; }
  const [request] = await db.select().from(customerRequestsTable).where(eq(customerRequestsTable.id, job.requestId)).limit(1);
  const [provider] = await db.select({ displayName: providerProfilesTable.displayName })
    .from(providerProfilesTable).where(eq(providerProfilesTable.id, job.providerId)).limit(1);
  const [existing] = await db.select({ response: antiBypassResponsesTable.response })
    .from(antiBypassResponsesTable).where(eq(antiBypassResponsesTable.jobId, job.id)).limit(1);
  res.json({
    requestNumber: request?.requestNumber ?? null,
    providerName: provider?.displayName ?? null,
    lang: (request?.preferredLanguage as "en" | "es") ?? "en",
    responded: !!existing?.response,
  });
});

// POST /api/requests/anti-bypass/:token — record customer response
router.post("/anti-bypass/:token", async (req, res) => {
  const { response } = req.body as { response: string };
  const ALLOWED_RESPONSES = ["yes", "no", "help"] as const;
  if (!ALLOWED_RESPONSES.includes(response as typeof ALLOWED_RESPONSES[number])) {
    res.status(400).json({ error: "Invalid response. Allowed: yes, no, help" }); return;
  }
  const validResponse = response as "yes" | "no" | "help";

  const [job] = await db.select().from(jobsTable).where(eq(jobsTable.antiBypassToken, req.params.token)).limit(1);
  if (!job) { res.status(404).json({ error: "Not found" }); return; }

  const [existing] = await db.select({ id: antiBypassResponsesTable.id, response: antiBypassResponsesTable.response })
    .from(antiBypassResponsesTable).where(eq(antiBypassResponsesTable.jobId, job.id)).limit(1);
  if (existing?.response) {
    res.json({ message: "Response already recorded", response: existing.response }); return;
  }

  const now = new Date();
  if (existing) {
    await db.update(antiBypassResponsesTable)
      .set({ response: validResponse, respondedAt: now })
      .where(eq(antiBypassResponsesTable.id, existing.id));
  } else {
    await db.insert(antiBypassResponsesTable).values({
      id: generateId(), jobId: job.id, response: validResponse,
      respondedAt: now, sentAt: job.antiBypassSentAt ?? now,
    });
  }

  if (validResponse === "yes" || validResponse === "help") {
    const flagType = validResponse === "yes" ? "customer_confirmed_bypass" : "support_request";
    // Idempotent: skip if this flag type already exists for this job
    const [existingFlag] = await db.select({ id: circumventionFlagsTable.id })
      .from(circumventionFlagsTable)
      .where(and(eq(circumventionFlagsTable.jobId, job.id), eq(circumventionFlagsTable.flagType, flagType)))
      .limit(1);
    if (!existingFlag) {
      await db.insert(circumventionFlagsTable).values({
        id: generateId(), jobId: job.id, flagType,
        flagSource: "anti_bypass_response",
        notes: validResponse === "yes"
          ? `Customer confirmed working outside Hasi Aruba for job ${job.jobNumber}`
          : `Customer requested help regarding job ${job.jobNumber}`,
      });
    }
  }

  res.json({ message: "Response recorded", response: validResponse });
});

export default router;
