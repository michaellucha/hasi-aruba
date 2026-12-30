import { Router } from "express";
import { db, customerRequestsTable, providerAccountsTable, providerProfilesTable, providerServicesTable, providerAreasTable, requestProviderInvitesTable, providerResponsesTable, jobsTable, reviewsTable, monthlyStatementsTable, statementItemsTable, providerFeeEntriesTable, providerFeeRulesTable, statementShareTokensTable, statementSequenceTable, auditLogsTable, requestStatusHistoryTable, jobStatusHistoryTable, serviceCategoriesTable, arubaAreasTable, platformSettingsTable, requestMediaTable, requestOpportunityEventsTable, jobOriginRecordsTable, providerAgreementsTable, providerInvoiceTemplatesTable, jobConversationsTable, jobConversationParticipantsTable, jobMessagesTable, jobMessageAttachmentsTable, jobMessageReportsTable, jobChatAdminAccessTable, directAssignmentInvitesTable, directAssignmentsTable, directInvoicesTable, customerAccountsTable, customerPropertiesTable } from "@workspace/db";
import { eq, and, desc, count, sum, sql, gte, lt, lte, like, or, inArray, isNull, isNotNull } from "drizzle-orm";
import { requireAuth, type AuthenticatedRequest } from "../lib/auth";
import { generateId, generateSecureToken, formatStatementNumber } from "../lib/tokens";
import { sendEmail, providerInviteEmail, quotesReadyEmail, reviewInvitationEmail, buildEmail, customerRequestStatusEmail, providerSettlementPaymentRequestEmail, providerSettlementPaidEmail } from "../lib/email";
import { logAudit } from "../lib/audit";
import { recordPublicHasiFee } from "../lib/publicFeeEntry";
import { calculatePricingBreakdown } from "../lib/pricing";
import { AGREEMENT_VERSION } from "../lib/agreement";
import { deactivateCustomerPushSubscriptions, notify } from "../lib/notify";
import { submitToIndexNow, providerProfileUrl } from "../lib/indexnow";
import { publishJobEvent } from "../lib/chatService";
import { ObjectStorageService } from "../lib/objectStorage";
import { generateProviderFeeStatementPdf, hashStatementShareToken, roundAwg, calculateRuleFee, type SettlementPdfItem } from "../lib/providerFeeSettlement";

const router = Router();
router.use(requireAuth("admin", "staff"));

function actorEmail(req: Express.Request): string {
  return (req as AuthenticatedRequest).auth.email;
}

type StatementItemRecord = typeof statementItemsTable.$inferSelect;

function statementPdfItems(items: StatementItemRecord[]): SettlementPdfItem[] {
  return items.map((item) => ({
    source: item.source === "hasi_direct" ? "hasi_direct" : "hasi_public",
    jobNumber: item.jobNumber ?? "—",
    propertyName: item.propertyName ?? "",
    serviceDate: item.serviceDate ?? "",
    description: item.description,
    labourAmount: Number(item.labourAmount ?? item.finalPrice ?? 0),
    materialsAmount: Number(item.materialsAmount ?? 0),
    feeRate: item.feeRate,
    feeBasis: item.feeBasis,
    amountDue: Number(item.amountDue),
  }));
}

async function statementDetails(statementId: string) {
  const [statement] = await db.select().from(monthlyStatementsTable)
    .where(eq(monthlyStatementsTable.id, statementId)).limit(1);
  if (!statement) return null;
  const [provider] = await db.select({
    displayName: providerProfilesTable.displayName,
    email: providerProfilesTable.email,
    accountId: providerProfilesTable.accountId,
  }).from(providerProfilesTable).where(eq(providerProfilesTable.id, statement.providerId)).limit(1);
  const items = await db.select().from(statementItemsTable)
    .where(eq(statementItemsTable.statementId, statementId))
    .orderBy(statementItemsTable.createdAt);
  return { statement, provider, items };
}

async function saveStatementPdf(
  statement: typeof monthlyStatementsTable.$inferSelect,
  providerName: string,
  items: StatementItemRecord[],
) {
  const pdf = await generateProviderFeeStatementPdf({
    statementNumber: statement.statementNumber,
    periodStart: statement.periodStart,
    periodEnd: statement.periodEnd,
    providerName,
    status: statement.status,
    paymentReference: statement.paymentReference,
    paidDate: statement.paidDate,
    totalDueAwg: Number(statement.totalDueAwg),
    items: statementPdfItems(items),
  });
  const storageKey = await new ObjectStorageService().saveBufferAsPrivateObject(
    pdf,
    `provider-fee-statements/${statement.id}.pdf`,
    "application/pdf",
  );
  await db.update(monthlyStatementsTable).set({ pdfUrl: storageKey, pdfStorageKey: storageKey })
    .where(eq(monthlyStatementsTable.id, statement.id));
  return storageKey;
}

// GET /api/admin/overview
router.get("/overview", async (req, res) => {
  const [newReq] = await db.select({ count: count() }).from(customerRequestsTable).where(eq(customerRequestsTable.status, "received"));
  const [review] = await db.select({ count: count() }).from(customerRequestsTable).where(eq(customerRequestsTable.status, "under_review"));
  const [responses] = await db.select({ count: count() }).from(providerResponsesTable).where(eq(providerResponsesTable.status, "submitted"));
  const [awaitingClient] = await db.select({ count: count() }).from(customerRequestsTable).where(eq(customerRequestsTable.status, "options_available"));
  const [activeJobs] = await db.select({ count: count() }).from(jobsTable).where(sql`status NOT IN ('completed','dispute','cancelled')`);
  const [confirmPending] = await db.select({ count: count() }).from(jobsTable).where(eq(jobsTable.status, "completion_pending"));
  const [disputes] = await db.select({ count: count() }).from(jobsTable).where(eq(jobsTable.status, "dispute"));
  const [verReviews] = await db.select({ count: count() }).from(reviewsTable).where(and(eq(reviewsTable.isVerified, true), eq(reviewsTable.isHidden, false)));
  const [pendingBalance] = await db.select({ total: sum(providerFeeEntriesTable.amountAwg) }).from(providerFeeEntriesTable).where(eq(providerFeeEntriesTable.isBilled, false));
  const [overdue] = await db.select({ count: count() }).from(monthlyStatementsTable).where(eq(monthlyStatementsTable.status, "overdue"));
  const [completed] = await db.select({ count: count() }).from(jobsTable).where(eq(jobsTable.status, "completed"));
  const [whatsappPending] = await db.select({ count: count() }).from(requestProviderInvitesTable).where(eq(requestProviderInvitesTable.status, "pending"));
  const [directWhatsappPending] = await db.select({ count: count() }).from(directAssignmentInvitesTable).where(and(eq(directAssignmentInvitesTable.status, "invited"), isNull(directAssignmentInvitesTable.whatsappSentAt)));
  const [directUnpaid] = await db
    .select({ count: count() })
    .from(directInvoicesTable)
    .where(inArray(directInvoicesTable.status, ["draft", "finalizing", "finalized", "downloaded", "provider_marked_sent"]));

  const now = new Date();
  const weekStart = new Date(now);
  weekStart.setHours(0, 0, 0, 0);
  weekStart.setDate(weekStart.getDate() - ((weekStart.getDay() + 6) % 7)); // Mon
  const weekEnd = new Date(weekStart);
  weekEnd.setDate(weekEnd.getDate() + 7);
  const [apptThisWeek] = await db.select({ count: count() }).from(jobsTable).where(and(
    isNotNull(jobsTable.appointmentConfirmedAt),
    isNotNull(jobsTable.proposedAppointmentAt),
    gte(jobsTable.proposedAppointmentAt, weekStart),
    lt(jobsTable.proposedAppointmentAt, weekEnd),
  ));

  res.json({
    newRequests: newReq.count,
    requestsAwaitingReview: review.count,
    providerResponses: responses.count,
    optionsAwaitingClient: awaitingClient.count,
    activeJobs: activeJobs.count,
    confirmationsPending: confirmPending.count,
    disputes: disputes.count,
    whatsappPending: whatsappPending.count,
    directWhatsappPending: directWhatsappPending.count,
    pendingProviderBalanceAwg: parseFloat(Number(pendingBalance.total ?? 0).toFixed(2)),
    overdueStatements: overdue.count,
    completedJobs: completed.count,
    verifiedReviews: verReviews.count,
    appointmentsThisWeek: apptThisWeek.count,
    directUnpaidInvoiceCount: directUnpaid.count,
  });
});

// GET /api/admin/requests
router.get("/requests", async (req, res) => {
  const { status, page = "1", limit = "20" } = req.query as { status?: string; page?: string; limit?: string };
  const pageNum = Math.max(1, parseInt(page));
  const limitNum = Math.min(100, Math.max(1, parseInt(limit)));
  const offset = (pageNum - 1) * limitNum;

  let baseQuery = db.select().from(customerRequestsTable);
  if (status) baseQuery = baseQuery.where(eq(customerRequestsTable.status, status)) as typeof baseQuery;
  const requests = await baseQuery.orderBy(desc(customerRequestsTable.createdAt)).limit(limitNum).offset(offset);
  let countQuery = db.select({ count: count() }).from(customerRequestsTable);
  if (status) countQuery = countQuery.where(eq(customerRequestsTable.status, status)) as typeof countQuery;
  const [totalRow] = await countQuery;

  // Enrich with category and area names
  const catIds = [...new Set(requests.map(r => r.categoryId).filter(Boolean))];
  const areaIds = [...new Set(requests.map(r => r.areaId).filter(Boolean))];
  const [cats, areas] = await Promise.all([
    catIds.length > 0 ? db.select({ id: serviceCategoriesTable.id, name: serviceCategoriesTable.name }).from(serviceCategoriesTable).where(inArray(serviceCategoriesTable.id, catIds)) : [],
    areaIds.length > 0 ? db.select({ id: arubaAreasTable.id, name: arubaAreasTable.name }).from(arubaAreasTable).where(inArray(arubaAreasTable.id, areaIds)) : [],
  ]);
  const catMap = Object.fromEntries(cats.map(c => [c.id, c.name]));
  const areaMap = Object.fromEntries(areas.map(a => [a.id, a.name]));
  const enriched = requests.map(r => ({ ...r, categoryName: catMap[r.categoryId] ?? null, areaName: areaMap[r.areaId] ?? null }));

  res.json({ requests: enriched, total: totalRow.count, page: pageNum, limit: limitNum });
});

// GET /api/admin/requests/:id
router.get("/requests/:id", async (req, res) => {
  const [request] = await db.select().from(customerRequestsTable).where(eq(customerRequestsTable.id, req.params.id)).limit(1);
  if (!request) { res.status(404).json({ error: "Request not found" }); return; }
  const [invites, responses, history, media, catRow, areaRow, oppEvents] = await Promise.all([
    db.select().from(requestProviderInvitesTable).where(eq(requestProviderInvitesTable.requestId, request.id)),
    db.select().from(providerResponsesTable).where(eq(providerResponsesTable.requestId, request.id)),
    db.select().from(requestStatusHistoryTable).where(eq(requestStatusHistoryTable.requestId, request.id)).orderBy(requestStatusHistoryTable.createdAt),
    db.select({ url: requestMediaTable.url, mediaType: requestMediaTable.mediaType, createdAt: requestMediaTable.createdAt }).from(requestMediaTable).where(eq(requestMediaTable.requestId, request.id)).orderBy(requestMediaTable.createdAt),
    db.select({ name: serviceCategoriesTable.name }).from(serviceCategoriesTable).where(eq(serviceCategoriesTable.id, request.categoryId)).limit(1),
    db.select({ name: arubaAreasTable.name }).from(arubaAreasTable).where(eq(arubaAreasTable.id, request.areaId)).limit(1),
    db.select().from(requestOpportunityEventsTable).where(eq(requestOpportunityEventsTable.requestId, request.id)).orderBy(requestOpportunityEventsTable.createdAt),
  ]);

  // Enrich invites with provider display names
  const enrichedInvites = await Promise.all(invites.map(async inv => {
    const [p] = await db.select({ displayName: providerProfilesTable.displayName }).from(providerProfilesTable).where(eq(providerProfilesTable.id, inv.providerId)).limit(1);
    return { ...inv, providerName: p?.displayName ?? null };
  }));

  // Enrich responses with provider display names
  const enrichedResponses = await Promise.all(responses.map(async resp => {
    const [p] = await db.select({ displayName: providerProfilesTable.displayName }).from(providerProfilesTable).where(eq(providerProfilesTable.id, resp.providerId)).limit(1);
    return { ...resp, providerName: p?.displayName ?? null };
  }));

  // Build opportunity activity: preferred providers who got early access + their current response
  const earlyAccessEvents = oppEvents.filter(e => e.eventType === "early_access_granted" && e.providerId);
  const opportunityActivity = await Promise.all(earlyAccessEvents.map(async ev => {
    const [p] = await db.select({ displayName: providerProfilesTable.displayName }).from(providerProfilesTable).where(eq(providerProfilesTable.id, ev.providerId!)).limit(1);
    const response = responses.find(r => r.providerId === ev.providerId);
    return {
      providerId: ev.providerId!,
      providerName: p?.displayName ?? null,
      grantedAt: ev.createdAt,
      responseType: response?.responseType ?? null, // 'quote' | 'inspection' | 'clarification' | 'declined' | null
    };
  }));

  // The job and the customer's latest completion answer (the issue resolve panel, autonomy round A8).
  const [job] = await db.select({ id: jobsTable.id, status: jobsTable.status, finalPrice: jobsTable.finalPrice, providerId: jobsTable.providerId })
    .from(jobsTable).where(eq(jobsTable.requestId, request.id)).limit(1);
  const { completionConfirmationsTable } = await import("@workspace/db");
  const [lastAnswer] = job ? await db.select({ outcome: completionConfirmationsTable.outcome, issueDescription: completionConfirmationsTable.issueDescription, at: completionConfirmationsTable.createdAt })
    .from(completionConfirmationsTable).where(eq(completionConfirmationsTable.jobId, job.id)).orderBy(desc(completionConfirmationsTable.createdAt)).limit(1) : [];

  res.json({
    ...request,
    categoryName: catRow[0]?.name ?? null,
    areaName: areaRow[0]?.name ?? null,
    job: job ? { ...job, lastCompletionAnswer: lastAnswer ?? null } : null,
    invites: enrichedInvites,
    responses: enrichedResponses,
    statusHistory: history,
    media,
    opportunityActivity,
  });
});

// PATCH /api/admin/requests/:id/status
router.patch("/requests/:id/status", async (req, res) => {
  const { status, notes } = req.body as { status: string; notes?: string };
  const [request] = await db.select().from(customerRequestsTable).where(eq(customerRequestsTable.id, req.params.id)).limit(1);
  if (!request) { res.status(404).json({ error: "Not found" }); return; }
  const oldStatus = request.status;
  await db.update(customerRequestsTable).set({ status }).where(eq(customerRequestsTable.id, request.id));
  await db.insert(requestStatusHistoryTable).values({ id: generateId(), requestId: request.id, status, notes, changedBy: actorEmail(req) });
  await logAudit({ actor: actorEmail(req), actorRole: "admin", action: "update_request_status", entityType: "request", entityId: request.id, description: `Status → ${status}` });
  // Deactivate push subscriptions when admin moves request to a terminal state
  if (status === "cancelled" || status === "completed") {
    deactivateCustomerPushSubscriptions(request.id).catch(() => {});
  }
  // Email customer on meaningful status transitions that don't have their own dedicated email flows
  // (options_available → quotesReadyEmail handled in /comparison; provider_selected/inspection_scheduled handled in requests.ts)
  const CUSTOMER_EMAIL_STATUSES = new Set(["under_review", "providers_contacted", "work_in_progress", "looking_for_more_providers", "cancelled", "issue_reported"]);
  if (request.email && status !== oldStatus && CUSTOMER_EMAIL_STATUSES.has(status)) {
    try {
      const [settings] = await db.select().from(platformSettingsTable).where(eq(platformSettingsTable.id, "singleton")).limit(1).catch(() => [null]);
      const publicUrl = (settings as any)?.hasiPublicUrl ?? "https://hasiaruba.com";
      const lang = (request.preferredLanguage === "es" ? "es" : "en") as "en" | "es";
      const trackingUrl = `${publicUrl}/status/${request.statusToken}`;
      const html = customerRequestStatusEmail(lang, request.fullName, request.requestNumber, status, trackingUrl);
      if (html) {
        await sendEmail({
          to: request.email,
          subject: lang === "es"
            ? `Actualización de tu solicitud — ${request.requestNumber}`
            : `Update on your request — ${request.requestNumber}`,
          html,
        });
      }
    } catch { /* non-fatal — status update already committed */ }
  }
  // Post a system event to the customer conversation for meaningful status transitions
  if (status !== oldStatus) {
    const STATUS_CHAT_LABELS: Record<string, string> = {
      under_review: "Your request is being reviewed by our team.",
      providers_contacted: "We've reached out to qualified providers about your request.",
      options_available: "Your provider options are now ready for you to review.",
      work_in_progress: "Great news — your provider is now working on your request.",
      looking_for_more_providers: "We're searching for additional providers for your request.",
      cancelled: "Your request has been cancelled. Please contact us if you have any questions.",
      issue_reported: "We've noted an issue with your request and our team will be in touch.",
    };
    const chatLabel = STATUS_CHAT_LABELS[status];
    if (chatLabel) {
      publishJobEvent({
        requestId: request.id,
        side: "customer",
        eventKey: `admin_status:${request.id}:${status}`,
        body: chatLabel,
        notificationLevel: status === "cancelled" ? "normal" : "silent",
      }).catch(() => {});
    }
  }
  res.json({ status });
});

// GET /api/admin/requests/:id/match-suggestions
router.get("/requests/:id/match-suggestions", async (req, res) => {
  const [request] = await db.select().from(customerRequestsTable).where(eq(customerRequestsTable.id, req.params.id)).limit(1);
  if (!request) { res.status(404).json({ error: "Not found" }); return; }

  // All providers in this category; separately track who also covers the area
  const [catProviders, areaProviders] = await Promise.all([
    db.select({ pid: providerServicesTable.providerId }).from(providerServicesTable).where(eq(providerServicesTable.categoryId, request.categoryId)),
    db.select({ pid: providerAreasTable.providerId }).from(providerAreasTable).where(eq(providerAreasTable.areaId, request.areaId)),
  ]);
  const catIds = [...new Set(catProviders.map(r => r.pid))];
  const areaIds = new Set(areaProviders.map(r => r.pid));
  // Exact matches (category + area) first, then category-only — cap at 20
  const sorted = [
    ...catIds.filter(id => areaIds.has(id)),
    ...catIds.filter(id => !areaIds.has(id)),
  ].slice(0, 20);

  const suggestions = await Promise.all(sorted.map(async (pid) => {
    const [p] = await db.select().from(providerProfilesTable)
      .where(and(eq(providerProfilesTable.id, pid), eq(providerProfilesTable.status, "active")))
      .limit(1);
    if (!p) return null;

    const [ratingRow, jobRow, providerAreas] = await Promise.all([
      db.select({ avg: sql<string>`AVG(${reviewsTable.overallRating})`, cnt: count() }).from(reviewsTable)
        .where(and(eq(reviewsTable.providerId, pid), eq(reviewsTable.isHidden, false))),
      db.select({ cnt: count() }).from(jobsTable)
        .where(and(eq(jobsTable.providerId, pid), eq(jobsTable.status, "completed"))),
      db.select({ areaId: providerAreasTable.areaId }).from(providerAreasTable)
        .where(eq(providerAreasTable.providerId, pid)),
    ]);

    const areaNames = await Promise.all(
      providerAreas.map(async a => {
        const [ar] = await db.select({ name: arubaAreasTable.name }).from(arubaAreasTable)
          .where(eq(arubaAreasTable.id, a.areaId)).limit(1);
        return ar?.name ?? null;
      })
    );

    return {
      id: p.id,
      displayName: p.displayName,
      isFoundingProvider: p.isFoundingProvider,
      isPreferred: p.badgeHasiPreferred,
      exactMatch: areaIds.has(pid),
      averageRating: ratingRow[0]?.avg ? parseFloat(Number(ratingRow[0].avg).toFixed(1)) : null,
      completedJobs: jobRow[0]?.cnt ?? 0,
      areasServed: areaNames.filter((n): n is string => n !== null),
    };
  }));

  res.json(suggestions.filter(Boolean));
});

// POST /api/admin/requests/:id/release — trigger general release immediately
router.post("/requests/:id/release", async (req, res) => {
  const [request] = await db.select().from(customerRequestsTable).where(eq(customerRequestsTable.id, req.params.id)).limit(1);
  if (!request) { res.status(404).json({ error: "Not found" }); return; }
  const { triggerGeneralRelease } = await import("../lib/autoRelease");
  await triggerGeneralRelease(request.id);
  await logAudit({ actor: actorEmail(req), actorRole: "admin", action: "manual_release", entityType: "request", entityId: request.id, description: "Admin manually triggered general release" });
  res.json({ released: true });
});

// POST /api/admin/requests/:id/pause-release
router.post("/requests/:id/pause-release", async (req, res) => {
  const [request] = await db.select().from(customerRequestsTable).where(eq(customerRequestsTable.id, req.params.id)).limit(1);
  if (!request) { res.status(404).json({ error: "Not found" }); return; }
  await db.update(customerRequestsTable).set({ autoReleasePaused: true }).where(eq(customerRequestsTable.id, request.id));
  await db.insert(requestOpportunityEventsTable).values({ id: generateId(), requestId: request.id, providerId: null, eventType: "release_paused" });
  await logAudit({ actor: actorEmail(req), actorRole: "admin", action: "pause_release", entityType: "request", entityId: request.id, description: "Auto-release paused" });
  res.json({ paused: true });
});

// POST /api/admin/requests/:id/unpause-release
router.post("/requests/:id/unpause-release", async (req, res) => {
  const [request] = await db.select().from(customerRequestsTable).where(eq(customerRequestsTable.id, req.params.id)).limit(1);
  if (!request) { res.status(404).json({ error: "Not found" }); return; }
  await db.update(customerRequestsTable).set({ autoReleasePaused: false }).where(eq(customerRequestsTable.id, request.id));
  await db.insert(requestOpportunityEventsTable).values({ id: generateId(), requestId: request.id, providerId: null, eventType: "release_unpaused" });
  await logAudit({ actor: actorEmail(req), actorRole: "admin", action: "unpause_release", entityType: "request", entityId: request.id, description: "Auto-release unpaused" });
  res.json({ paused: false });
});

// POST /api/admin/requests/:id/invite
router.post("/requests/:id/invite", async (req, res) => {
  const { providerIds } = req.body as { providerIds: string[] };
  const [request] = await db.select().from(customerRequestsTable).where(eq(customerRequestsTable.id, req.params.id)).limit(1);
  if (!request) { res.status(404).json({ error: "Not found" }); return; }
  if (!Array.isArray(providerIds) || providerIds.length === 0) { res.status(400).json({ error: "providerIds required" }); return; }

  const [category] = await db.select().from(serviceCategoriesTable).where(eq(serviceCategoriesTable.id, request.categoryId)).limit(1);
  const [area] = await db.select().from(arubaAreasTable).where(eq(arubaAreasTable.id, request.areaId)).limit(1);
  const [settings] = await db.select().from(platformSettingsTable).where(eq(platformSettingsTable.id, "singleton")).limit(1).catch(() => [null]);
  const publicUrl = (settings as any)?.hasiPublicUrl ?? "https://hasiaruba.com";

  const results: Array<{ providerId: string; status: string; inviteToken?: string; emailSent?: boolean; emailError?: string }> = [];

  for (const pid of providerIds) {
    const existing = await db.select().from(requestProviderInvitesTable).where(and(eq(requestProviderInvitesTable.requestId, request.id), eq(requestProviderInvitesTable.providerId, pid))).limit(1);
    if (existing.length > 0) { results.push({ providerId: pid, status: "already_invited" }); continue; }

    // Guard: only active providers may receive invites
    const [profileCheck] = await db.select({ status: providerProfilesTable.status })
      .from(providerProfilesTable).where(eq(providerProfilesTable.id, pid)).limit(1);
    if (!profileCheck || profileCheck.status !== "active") {
      results.push({ providerId: pid, status: "skipped_not_active" });
      continue;
    }

    // Skip providers who have not accepted the current platform-use agreement
    const [agr] = await db.select({ id: providerAgreementsTable.id })
      .from(providerAgreementsTable)
      .where(and(eq(providerAgreementsTable.providerId, pid), eq(providerAgreementsTable.agreementVersion, AGREEMENT_VERSION)))
      .limit(1);
    if (!agr) { results.push({ providerId: pid, status: "skipped_no_agreement" }); continue; }

    const inviteToken = generateSecureToken();
    const inviteId = generateId();
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    await db.insert(requestProviderInvitesTable).values({ id: inviteId, requestId: request.id, providerId: pid, inviteToken, expiresAt, sentAt: new Date() });

    // Email is on providerAccountsTable; profile only stores display data
    let emailSent = false;
    let emailError: string | undefined;
    const [provider] = await db.select({ displayName: providerProfilesTable.displayName, accountId: providerProfilesTable.accountId })
      .from(providerProfilesTable).where(eq(providerProfilesTable.id, pid)).limit(1);
    if (provider?.accountId) {
      const [acct] = await db.select({ email: providerAccountsTable.email, preferredLanguage: providerAccountsTable.preferredLanguage })
        .from(providerAccountsTable).where(eq(providerAccountsTable.id, provider.accountId)).limit(1);
      if (acct?.email) {
        const lang = (acct.preferredLanguage === "es" ? "es" : "en") as "en" | "es";
        const responseUrl = `${publicUrl}/provider/invites/${inviteToken}`;
        const html = providerInviteEmail(lang, request.requestNumber, category?.name ?? "", area?.name ?? "", responseUrl);
        try {
          await sendEmail({ to: acct.email, subject: lang === "es" ? `Nueva solicitud — ${request.requestNumber}` : `New request — ${request.requestNumber}`, html });
          emailSent = true;
        } catch (err) {
          emailError = err instanceof Error ? err.message : "Unknown error";
        }
      } else {
        emailError = "No email address on file";
      }
    } else {
      emailError = "Provider account not found";
    }

    // WhatsApp too (Michael, 19 Nov 2026: "it should be all done via WhatsApp"): the bell, and for a provider with
    // WhatsApp alerts on, the job card with its answer buttons (lib/whatsapp/providerNotify, as for automatic invites).
    notify({
      recipientType: "provider", recipientId: pid, eventKey: `admininvite:${request.id}:${pid}`,
      title: "New opportunity", body: `A new ${category?.name ?? "service"} request is available for you.`, linkPath: `/provider/invites`,
    }).catch(() => {});

    results.push({ providerId: pid, status: "invited", inviteToken, emailSent, emailError: emailSent ? undefined : emailError });
  }

  await db.update(customerRequestsTable).set({ status: "providers_contacted" }).where(eq(customerRequestsTable.id, request.id));
  await logAudit({ actor: actorEmail(req), actorRole: "admin", action: "invite_providers", entityType: "request", entityId: request.id, description: `Invited ${providerIds.length} providers` });

  // Email customer that providers have been contacted (fire-and-forget)
  if (request.email && request.status !== "providers_contacted") {
    try {
      const lang = (request.preferredLanguage === "es" ? "es" : "en") as "en" | "es";
      const trackingUrl = `${publicUrl}/status/${request.statusToken}`;
      const html = customerRequestStatusEmail(lang, request.fullName, request.requestNumber, "providers_contacted", trackingUrl);
      if (html) {
        await sendEmail({
          to: request.email,
          subject: lang === "es" ? `Proveedores contactados — ${request.requestNumber}` : `Providers contacted — ${request.requestNumber}`,
          html,
        });
      }
    } catch { /* non-fatal */ }
  }

  res.json({ results });
});

// POST /api/admin/requests/:id/invites/:inviteId/resend — resend email for an existing invite
router.post("/requests/:id/invites/:inviteId/resend", async (req, res) => {
  const [invite] = await db.select().from(requestProviderInvitesTable)
    .where(and(eq(requestProviderInvitesTable.id, req.params.inviteId), eq(requestProviderInvitesTable.requestId, req.params.id)))
    .limit(1);
  if (!invite) { res.status(404).json({ error: "Invite not found" }); return; }

  const [request] = await db.select().from(customerRequestsTable).where(eq(customerRequestsTable.id, req.params.id)).limit(1);
  const [category] = await db.select().from(serviceCategoriesTable).where(eq(serviceCategoriesTable.id, request?.categoryId ?? "")).limit(1).catch(() => [null]);
  const [area] = await db.select().from(arubaAreasTable).where(eq(arubaAreasTable.id, request?.areaId ?? "")).limit(1).catch(() => [null]);
  const [settings] = await db.select().from(platformSettingsTable).where(eq(platformSettingsTable.id, "singleton")).limit(1).catch(() => [null]);
  const publicUrl = (settings as any)?.hasiPublicUrl ?? "https://hasiaruba.com";

  const [provider] = await db.select({ accountId: providerProfilesTable.accountId }).from(providerProfilesTable)
    .where(eq(providerProfilesTable.id, invite.providerId)).limit(1);
  if (!provider?.accountId) { res.status(400).json({ error: "Provider account not found" }); return; }

  const [acct] = await db.select({ email: providerAccountsTable.email, preferredLanguage: providerAccountsTable.preferredLanguage })
    .from(providerAccountsTable).where(eq(providerAccountsTable.id, provider.accountId)).limit(1);
  if (!acct?.email) { res.status(400).json({ error: "Provider has no email address" }); return; }

  const lang = (acct.preferredLanguage === "es" ? "es" : "en") as "en" | "es";
  const responseUrl = `${publicUrl}/provider/invites/${invite.inviteToken}`;
  const html = providerInviteEmail(lang, request?.requestNumber ?? "", category?.name ?? "", area?.name ?? "", responseUrl);
  try {
    await sendEmail({ to: acct.email, subject: lang === "es" ? `Nueva solicitud — ${request?.requestNumber}` : `New request — ${request?.requestNumber}`, html });
    await db.update(requestProviderInvitesTable).set({ sentAt: new Date() }).where(eq(requestProviderInvitesTable.id, invite.id));
    await logAudit({ actor: actorEmail(req), actorRole: "admin", action: "resend_invite", entityType: "invite", entityId: invite.id, description: `Resent invite to provider ${invite.providerId}` });
    res.json({ emailSent: true });
  } catch (err) {
    res.status(502).json({ error: "Email delivery failed", detail: err instanceof Error ? err.message : String(err) });
  }
});

// POST /api/admin/requests/:id/comparison — approve responses and publish comparison page
router.post("/requests/:id/comparison", async (req, res) => {
  const { responseIds } = req.body as { responseIds: string[] };
  const [request] = await db.select().from(customerRequestsTable).where(eq(customerRequestsTable.id, req.params.id)).limit(1);
  if (!request) { res.status(404).json({ error: "Not found" }); return; }

  // Statuses that must block re-publishing (customer already selected a provider)
  const POST_SELECTION_STATUSES = ["provider_selected", "inspection_scheduled", "work_in_progress", "completion_pending", "completed", "issue_reported", "cancelled"];

  const comparisonToken = request.comparisonToken ?? generateSecureToken();

  // Atomic publish: conditional UPDATE guards against racing with the customer select endpoint.
  // Throwing inside the transaction callback guarantees rollback of all prior writes.
  class PublishConflict extends Error { constructor() { super("POST_SELECTION"); } }

  let publishConflict = false;
  try {
    await db.transaction(async (tx) => {
      const updated = await tx.update(customerRequestsTable)
        .set({ status: "options_available", comparisonToken })
        .where(and(
          eq(customerRequestsTable.id, request.id),
          sql`${customerRequestsTable.status} NOT IN (${sql.join(POST_SELECTION_STATUSES.map(s => sql`${s}`), sql`, `)})`
        ))
        .returning({ id: customerRequestsTable.id });

      if (updated.length === 0) throw new PublishConflict(); // post-selection — rollback everything

      await tx.insert(requestStatusHistoryTable).values({
        id: generateId(), requestId: request.id, status: "options_available", changedBy: actorEmail(req),
      });

      // Reset previously approved responses to submitted, then approve the requested set.
      // Only quote responses can be approved — other types (inspection/clarification/decline)
      // are read-only for the admin and must never be surfaced to the customer.
      await tx.update(providerResponsesTable)
        .set({ status: "submitted" })
        .where(and(eq(providerResponsesTable.requestId, request.id), eq(providerResponsesTable.status, "approved")));

      if (Array.isArray(responseIds) && responseIds.length > 0) {
        for (const rid of responseIds) {
          await tx.update(providerResponsesTable)
            .set({ status: "approved" })
            .where(and(
              eq(providerResponsesTable.id, rid),
              eq(providerResponsesTable.requestId, request.id),
              eq(providerResponsesTable.responseType, "quote") // only quotes can be approved
            ));
        }
      }
    });
  } catch (err) {
    if (err instanceof PublishConflict) {
      publishConflict = true;
    } else {
      throw err;
    }
  }

  if (publishConflict) {
    res.status(409).json({ error: "Comparison cannot be re-published after a provider has been selected" }); return;
  }

  await logAudit({ actor: actorEmail(req), actorRole: "admin", action: "publish_comparison", entityType: "request", entityId: request.id, description: "Published comparison page" });

  const [settings] = await db.select().from(platformSettingsTable).where(eq(platformSettingsTable.id, "singleton")).limit(1).catch(() => [null]);
  const publicUrl = (settings as any)?.hasiPublicUrl ?? "https://hasiaruba.com";
  const comparisonUrl = `${publicUrl}/comparison/${comparisonToken}`;

  // Email customer that quotes are ready (sent after commit, non-fatal)
  if (request.email) {
    try {
      const lang = (request.preferredLanguage as "en" | "es") ?? "en";
      const html = quotesReadyEmail(lang, request.fullName, request.requestNumber, comparisonUrl);
      await sendEmail({ to: request.email, subject: lang === "es" ? `Tus cotizaciones están listas — ${request.requestNumber}` : `Your quotes are ready — ${request.requestNumber}`, html });
    } catch { /* non-fatal */ }
  }

  res.json({ comparisonToken, comparisonUrl });
});

// GET /api/admin/providers
router.get("/providers", async (req, res) => {
  const { status, page = "1", limit = "20" } = req.query as { status?: string; page?: string; limit?: string };
  const pageNum = Math.max(1, parseInt(page));
  const limitNum = Math.min(100, Math.max(1, parseInt(limit)));
  const offset = (pageNum - 1) * limitNum;
  let q = db.select().from(providerProfilesTable);
  if (status) q = q.where(eq(providerProfilesTable.status, status)) as typeof q;
  const providers = await q.orderBy(desc(providerProfilesTable.createdAt)).limit(limitNum).offset(offset);
  const [totalRow] = await db.select({ count: count() }).from(providerProfilesTable);
  const { providerAccountsTable } = await import("@workspace/db");
  const enriched = await Promise.all(providers.map(async p => {
    const [acct] = p.accountId
      ? await db.select({ email: providerAccountsTable.email, preferredLanguage: providerAccountsTable.preferredLanguage }).from(providerAccountsTable).where(eq(providerAccountsTable.id, p.accountId)).limit(1)
      : [null];
    return { ...p, email: acct?.email, preferredLanguage: acct?.preferredLanguage };
  }));
  res.json({ providers: enriched, total: totalRow.count, page: pageNum, limit: limitNum });
});

// GET /api/admin/providers/:id
router.get("/providers/:id", async (req, res) => {
  const [profile] = await db.select().from(providerProfilesTable).where(eq(providerProfilesTable.id, req.params.id)).limit(1);
  if (!profile) { res.status(404).json({ error: "Not found" }); return; }
  const services = await db.select().from(providerServicesTable).where(eq(providerServicesTable.providerId, profile.id));
  const areas = await db.select().from(providerAreasTable).where(eq(providerAreasTable.providerId, profile.id));
  const { providerAccountsTable } = await import("@workspace/db");
  const [acct] = profile.accountId
    ? await db.select({ email: providerAccountsTable.email, preferredLanguage: providerAccountsTable.preferredLanguage }).from(providerAccountsTable).where(eq(providerAccountsTable.id, profile.accountId)).limit(1)
    : [null];
  res.json({ ...profile, email: acct?.email, preferredLanguage: acct?.preferredLanguage, categoriesServed: services.map(s => s.categoryId), areasServed: areas.map(a => a.areaId) });
});

// GET /api/admin/providers/:id/invoice-template — full (unmasked) view for admin
router.get("/providers/:id/invoice-template", async (req, res) => {
  const [tmpl] = await db.select().from(providerInvoiceTemplatesTable)
    .where(eq(providerInvoiceTemplatesTable.providerId, req.params.id)).limit(1);
  res.json(tmpl ?? null);
});

// PATCH /api/admin/providers/:id/status
router.patch("/providers/:id/status", async (req, res) => {
  const { status, notes } = req.body as { status: string; notes?: string };

  // Capture old status before update so we know whether the profile was previously public
  const [existing] = await db
    .select({ status: providerProfilesTable.status, profileSlug: providerProfilesTable.profileSlug })
    .from(providerProfilesTable)
    .where(eq(providerProfilesTable.id, req.params.id))
    .limit(1);

  const [p] = await db.update(providerProfilesTable).set({ status }).where(eq(providerProfilesTable.id, req.params.id)).returning();
  if (!p) { res.status(404).json({ error: "Not found" }); return; }
  await logAudit({ actor: actorEmail(req), actorRole: "admin", action: "update_provider_status", entityType: "provider", entityId: req.params.id, description: `Status → ${status}. ${notes ?? ""}` });

  // Notify IndexNow when the profile transitions into or out of public visibility
  const wasPublic = existing?.status === "active" || existing?.status === "active_paused";
  const isPublic = status === "active" || status === "active_paused";
  if (wasPublic || isPublic) {
    void submitToIndexNow([providerProfileUrl({ id: req.params.id, profileSlug: existing?.profileSlug })]);
  }

  // Notify the provider by email
  try {
    const { providerAccountsTable } = await import("@workspace/db");
    const [account] = await db.select().from(providerAccountsTable).where(eq(providerAccountsTable.id, p.accountId ?? "")).limit(1);
    if (account) {
      const { sendEmail, providerStatusUpdateEmail } = await import("../lib/email");
      const lang = (account.preferredLanguage === "es" ? "es" : "en") as "en" | "es";
      await sendEmail({
        to: account.email,
        subject: status === "active"
          ? (lang === "es" ? "¡Tu solicitud ha sido aprobada! — Hasi Aruba" : "Your application has been approved! — Hasi Aruba")
          : (lang === "es" ? "Actualización de tu solicitud — Hasi Aruba" : "Application update — Hasi Aruba"),
        html: providerStatusUpdateEmail(lang, p.displayName, status, notes),
      });
    }
  } catch (_) { /* non-fatal */ }

  res.json({ status });
});

// PATCH /api/admin/providers/:id/badges
router.patch("/providers/:id/badges", async (req, res) => {
  const badges = req.body as {
    emailVerified?: boolean; phoneVerified?: boolean; identityVerified?: boolean;
    businessRegVerified?: boolean; certificationVerified?: boolean; hasiPreferred?: boolean;
  };
  const updates: Record<string, boolean> = {};
  if (badges.emailVerified !== undefined) updates["badgeEmailVerified"] = badges.emailVerified;
  if (badges.phoneVerified !== undefined) updates["badgePhoneVerified"] = badges.phoneVerified;
  if (badges.identityVerified !== undefined) updates["badgeIdentityVerified"] = badges.identityVerified;
  if (badges.businessRegVerified !== undefined) updates["badgeBusinessRegVerified"] = badges.businessRegVerified;
  if (badges.certificationVerified !== undefined) updates["badgeCertificationVerified"] = badges.certificationVerified;
  if (badges.hasiPreferred !== undefined) updates["badgeHasiPreferred"] = badges.hasiPreferred;
  const profileUpdates: Record<string, boolean> = { ...updates };
  if ((req.body as any).servesAllAruba !== undefined) profileUpdates["servesAllAruba"] = (req.body as any).servesAllAruba;
  const [p] = await db.update(providerProfilesTable).set(profileUpdates).where(eq(providerProfilesTable.id, req.params.id)).returning();
  if (!p) { res.status(404).json({ error: "Not found" }); return; }
  await logAudit({ actor: actorEmail(req), actorRole: "admin", action: "update_provider_badges", entityType: "provider", entityId: req.params.id, description: `Updated badges: ${JSON.stringify(badges)}` });
  res.json({ badges: { emailVerified: p.badgeEmailVerified, phoneVerified: p.badgePhoneVerified, identityVerified: p.badgeIdentityVerified, businessRegVerified: p.badgeBusinessRegVerified, certificationVerified: p.badgeCertificationVerified, hasiPreferred: p.badgeHasiPreferred }, servesAllAruba: p.servesAllAruba });
});

// PATCH /api/admin/providers/:id/directory-visibility
router.patch("/providers/:id/directory-visibility", async (req, res) => {
  const { hidden } = req.body as { hidden: boolean };
  if (typeof hidden !== "boolean") { res.status(400).json({ error: "hidden must be a boolean" }); return; }
  const [p] = await db.update(providerProfilesTable)
    .set({ isHiddenFromDirectory: hidden })
    .where(eq(providerProfilesTable.id, req.params.id))
    .returning();
  if (!p) { res.status(404).json({ error: "Not found" }); return; }
  await logAudit({ actor: actorEmail(req), actorRole: "admin", action: "update_provider_directory_visibility", entityType: "provider", entityId: req.params.id, description: hidden ? "Hidden from directory" : "Restored to directory" });
  res.json({ isHiddenFromDirectory: p.isHiddenFromDirectory });
});

// POST /api/admin/jobs/:id/resolve-issue — the customer reported an issue (job in dispute). Two outcomes,
// neither changes an amount, a fee or an invoice (lib/publicCompletion): back_to_provider, confirm_again.
router.post("/jobs/:id/resolve-issue", async (req, res) => {
  const { action, note } = req.body as { action?: string; note?: string };
  if (action !== "back_to_provider" && action !== "confirm_again") {
    res.status(400).json({ error: "action must be back_to_provider or confirm_again" }); return;
  }
  const cleanNote = typeof note === "string" && note.trim() ? note.trim().slice(0, 1000) : null;
  const { resolveIssue } = await import("../lib/publicCompletion");
  const r = await resolveIssue(req.params.id, action, actorEmail(req), cleanNote);
  if (!r.ok) { res.status(r.status).json({ error: r.error }); return; }
  await logAudit({ actor: actorEmail(req), actorRole: "admin", action: "resolve_job_issue", entityType: "job", entityId: req.params.id, description: `Issue resolved: ${action}${cleanNote ? ` — ${cleanNote}` : ""}` });
  res.json({ status: r.status });
});

// POST /api/admin/jobs/:id/confirm — manual completion confirm
router.post("/jobs/:id/confirm", async (req, res) => {
  const { reason } = req.body as { reason?: string };
  const [job] = await db.select().from(jobsTable).where(eq(jobsTable.id, req.params.id)).limit(1);
  if (!job) { res.status(404).json({ error: "Not found" }); return; }
  const [request] = await db.select().from(customerRequestsTable).where(eq(customerRequestsTable.id, job.requestId)).limit(1);
  if (!request) { res.status(404).json({ error: "Request not found" }); return; }

  // Look up fee details before the transaction.
  // Use amountDueToHasi from the pricing snapshot (already applies founding discount
  // and custom tiers); fall back to gross estimatedHasiFee if snapshot absent.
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
    // Atomic guard: only proceed if job is not already in a terminal state.
    // Terminal statuses: completed, dispute, cancelled.
    const TERMINAL = ["completed", "dispute", "cancelled"];
    if (TERMINAL.includes(job.status)) {
      alreadyProcessed = true;
      return;
    }

    const jobUpdated = await tx.update(jobsTable)
      .set({ status: "completed", completedAt: new Date(), feeConfirmed: true })
      .where(and(eq(jobsTable.id, job.id), sql`${jobsTable.status} NOT IN ('completed','dispute','cancelled')`))
      .returning({ id: jobsTable.id });

    if (jobUpdated.length === 0) {
      alreadyProcessed = true;
      return;
    }

    // Record the platform fee owed to Hasi (estimatedHasiFee, NOT provider earnings)
    // Once per job (lib/publicFeeEntry).
    if (amountOwedToHasi > 0) {
      await recordPublicHasiFee(tx, {
        providerId: job.providerId, jobId: job.id, amountAwg: amountOwedToHasi,
        description: `Hasi platform fee — job confirmed by admin`,
      });
    }

    // Generate review token and mark request completed atomically
    reviewToken = generateSecureToken();
    await tx.update(customerRequestsTable)
      .set({ status: "completed", reviewToken })
      .where(eq(customerRequestsTable.id, job.requestId));
  });

  if (alreadyProcessed) {
    res.json({ message: "Job already confirmed", alreadyProcessed: true });
    return;
  }

  await logAudit({ actor: actorEmail(req), actorRole: "admin", action: "manual_confirm_job", entityType: "job", entityId: job.id, description: `Manual completion: ${reason ?? "admin confirmed"}` });
  // Deactivate push subscriptions now that the request is completed (fire-and-forget)
  deactivateCustomerPushSubscriptions(job.requestId).catch(() => {});
  // Post completion events to both conversations
  publishJobEvent({
    requestId: job.requestId,
    providerId: job.providerId,
    side: "both",
    eventKey: `admin_confirmed:${job.id}`,
    body: "Your job has been marked as complete. Thank you for using HASI!",
    providerBody: "This job has been confirmed as complete by the HASI team. Thank you!",
    notificationLevel: "normal",
  }).catch(() => {});

  // Send review invitation (non-fatal — email failure does not affect the confirmed state)
  if (reviewToken) {
    try {
      const [provider] = await db.select().from(providerProfilesTable).where(eq(providerProfilesTable.id, job.providerId)).limit(1);
      const [settings] = await db.select().from(platformSettingsTable).where(eq(platformSettingsTable.id, "singleton")).limit(1).catch(() => [null]);
      const publicUrl = (settings as any)?.hasiPublicUrl ?? "https://hasiaruba.com";
      const lang = (request.preferredLanguage as "en" | "es") ?? "en";
      const reviewUrl = `${publicUrl}/review/${reviewToken}`;
      const html = reviewInvitationEmail(lang, request.requestNumber, provider?.displayName ?? "Provider", reviewUrl);
      await sendEmail({ to: request.email, subject: lang === "es" ? "Deja tu reseña" : "Leave your review", html });
    } catch { /* non-fatal */ }
  }

  res.json({ message: "Job confirmed as completed", reviewToken });
});

// GET /api/admin/reviews
router.get("/reviews", async (req, res) => {
  const { page = "1", limit = "20" } = req.query as { page?: string; limit?: string };
  const pageNum = Math.max(1, parseInt(page));
  const limitNum = Math.min(100, Math.max(1, parseInt(limit)));
  const offset = (pageNum - 1) * limitNum;
  const reviews = await db.select().from(reviewsTable).orderBy(desc(reviewsTable.createdAt)).limit(limitNum).offset(offset);
  const [total] = await db.select({ count: count() }).from(reviewsTable);
  res.json({ reviews, total: total.count, page: pageNum, limit: limitNum });
});

// PATCH /api/admin/reviews/:id/moderate
router.patch("/reviews/:id/moderate", async (req, res) => {
  const { action, reason } = req.body as { action: "hide" | "restore"; reason?: string };
  const hide = action === "hide";
  const now = new Date();
  const [review] = await db.update(reviewsTable).set({
    isHidden: hide,
    hiddenReason: hide ? reason : null,
    hiddenBy: hide ? actorEmail(req) : null,
    hiddenAt: hide ? now : null,
  }).where(eq(reviewsTable.id, req.params.id)).returning();
  if (!review) { res.status(404).json({ error: "Not found" }); return; }
  await logAudit({ actor: actorEmail(req), actorRole: "admin", action: `${action}_review`, entityType: "review", entityId: req.params.id, description: `Review ${action}: ${reason ?? ""}` });
  res.json({ isHidden: review.isHidden });
});

// GET /api/admin/statements
router.get("/statements", async (req, res) => {
  const { status, page = "1", limit = "20" } = req.query as { status?: string; page?: string; limit?: string };
  const pageNum = Math.max(1, parseInt(page));
  const limitNum = Math.min(100, Math.max(1, parseInt(limit)));
  const offset = (pageNum - 1) * limitNum;
  const whereClause = status ? eq(monthlyStatementsTable.status, status) : undefined;
  const statements = await db.select({
    statement: monthlyStatementsTable,
    providerName: providerProfilesTable.displayName,
  }).from(monthlyStatementsTable)
    .leftJoin(providerProfilesTable, eq(monthlyStatementsTable.providerId, providerProfilesTable.id))
    .where(whereClause)
    .orderBy(desc(monthlyStatementsTable.createdAt))
    .limit(limitNum)
    .offset(offset);
  const [totalRow] = await db.select({ count: count() }).from(monthlyStatementsTable).where(whereClause);
  res.json({ statements: statements.map(row => ({ ...row.statement, providerName: row.providerName })), total: totalRow.count, page: pageNum, limit: limitNum });
});

// POST /api/admin/statements/generate — creates reviewable drafts only.
router.post("/statements/generate", async (req, res) => {
  const { month } = req.body as { month?: string };
  // Backlog is intentional: fees released from an old draft or created before
  // this settlement system must remain eligible instead of being stranded by a
  // calendar boundary. A supplied month narrows the new-fee portion only.
  const hasMonthFilter = /^\d{4}-\d{2}$/.test(month ?? "");
  const parsedMonth = hasMonthFilter ? month! : new Date().toISOString().slice(0, 7);
  const [year, mon] = parsedMonth.split("-").map(Number);
  const periodStart = `${parsedMonth}-01`;
  const periodEnd = new Date(Date.UTC(year, mon, 0)).toISOString().slice(0, 10);
  const start = new Date(`${periodStart}T00:00:00.000Z`);
  const end = new Date(Date.UTC(year, mon, 1));
  const candidates = await db.selectDistinct({ providerId: providerFeeEntriesTable.providerId })
    .from(providerFeeEntriesTable)
    .where(and(eq(providerFeeEntriesTable.isBilled, false), isNull(providerFeeEntriesTable.statementId), ...(hasMonthFilter ? [gte(providerFeeEntriesTable.createdAt, start), lt(providerFeeEntriesTable.createdAt, end)] : [])));
  const statementIds: string[] = [];

  for (const { providerId } of candidates) {
    const statementId = await db.transaction(async tx => {
      const entries = await tx.select().from(providerFeeEntriesTable).where(and(
        eq(providerFeeEntriesTable.providerId, providerId),
        eq(providerFeeEntriesTable.isBilled, false),
        isNull(providerFeeEntriesTable.statementId),
        ...(hasMonthFilter ? [gte(providerFeeEntriesTable.createdAt, start), lt(providerFeeEntriesTable.createdAt, end)] : []),
      )).for("update");
      if (entries.length === 0) return null;
      await tx.insert(statementSequenceTable).values({ id: "singleton", lastNumber: "0" }).onConflictDoNothing();
      const [sequence] = await tx.update(statementSequenceTable)
        .set({ lastNumber: sql`(CAST(${statementSequenceTable.lastNumber} AS integer) + 1)::text` })
        .where(eq(statementSequenceTable.id, "singleton")).returning({ lastNumber: statementSequenceTable.lastNumber });
      const id = generateId();
      const total = roundAwg(entries.reduce((total, entry) => total + Number(entry.amountAwg), 0));
      await tx.insert(monthlyStatementsTable).values({
        id, providerId, statementNumber: formatStatementNumber(year, Number(sequence.lastNumber)),
        periodStart, periodEnd, totalDueAwg: total, status: "draft",
      });
      await tx.insert(statementItemsTable).values(entries.map(entry => ({
        id: generateId(), statementId: id, jobId: entry.jobId, jobNumber: entry.jobNumber ?? entry.directAssignmentId ?? "—",
        description: entry.description, finalPrice: Number(entry.labourAmount ?? 0), hasiFee: Number(entry.amountAwg),
        foundingDiscount: 0, amountDue: Number(entry.amountAwg), providerFeeEntryId: entry.id,
        directAssignmentId: entry.directAssignmentId, source: entry.source, propertyName: entry.propertyName,
        serviceDate: entry.createdAt.toISOString().slice(0, 10), labourAmount: entry.labourAmount,
        materialsAmount: entry.materialsAmount, feeRate: entry.feeRate, feeBasis: entry.feeBasis, feeRuleId: entry.feeRuleId,
      })));
      await tx.update(providerFeeEntriesTable).set({ statementId: id }).where(inArray(providerFeeEntriesTable.id, entries.map(entry => entry.id)));
      return id;
    });
    if (statementId) statementIds.push(statementId);
  }
  await logAudit({ actor: actorEmail(req), actorRole: "admin", action: "generate_statement_drafts", entityType: "statement", description: `Generated ${statementIds.length} settlement draft(s) for ${parsedMonth}` });
  res.json({ generated: statementIds.length, statementIds, month: hasMonthFilter ? parsedMonth : null });
});

router.get("/statements/:id", async (req, res) => {
  const detail = await statementDetails(req.params.id);
  if (!detail) { res.status(404).json({ error: "Statement not found" }); return; }
  res.json(detail);
});

router.post("/statements/:id/items/:itemId/exclude", async (req, res) => {
  const detail = await statementDetails(req.params.id);
  if (!detail) { res.status(404).json({ error: "Statement not found" }); return; }
  if (detail.statement.status !== "draft") { res.status(409).json({ error: "Only draft items can be excluded" }); return; }
  const item = detail.items.find(row => row.id === req.params.itemId);
  if (!item?.providerFeeEntryId) { res.status(404).json({ error: "Statement item not found" }); return; }
  await db.transaction(async tx => {
    await tx.delete(statementItemsTable).where(eq(statementItemsTable.id, item.id));
    await tx.update(providerFeeEntriesTable).set({ statementId: null })
      .where(and(eq(providerFeeEntriesTable.id, item.providerFeeEntryId!), eq(providerFeeEntriesTable.statementId, req.params.id), eq(providerFeeEntriesTable.isBilled, false)));
    const [remaining] = await tx.select({ total: sum(statementItemsTable.amountDue) }).from(statementItemsTable).where(eq(statementItemsTable.statementId, req.params.id));
    await tx.update(monthlyStatementsTable).set({ totalDueAwg: roundAwg(Number(remaining.total ?? 0)) }).where(eq(monthlyStatementsTable.id, req.params.id));
  });
  res.json({ status: "excluded" });
});

// POST /api/admin/statements/:id/void — only a review draft can release fees.
router.post("/statements/:id/void", async (req, res) => {
  const [stmt] = await db
    .select()
    .from(monthlyStatementsTable)
    .where(eq(monthlyStatementsTable.id, req.params.id))
    .limit(1);

  if (!stmt) { res.status(404).json({ error: "Statement not found" }); return; }
  if (stmt.status !== "draft") {
    res.status(409).json({
      error: `Cannot void a statement with status '${stmt.status}'. Only draft statements can be voided.`,
    });
    return;
  }

  const [voided] = await db.transaction(async tx => {
    await tx.update(providerFeeEntriesTable).set({ statementId: null })
      .where(and(eq(providerFeeEntriesTable.statementId, req.params.id), eq(providerFeeEntriesTable.isBilled, false)));
    await tx.delete(statementItemsTable).where(eq(statementItemsTable.statementId, req.params.id));
    return tx.update(monthlyStatementsTable).set({ status: "cancelled" })
      .where(eq(monthlyStatementsTable.id, req.params.id)).returning();
  });

  await logAudit({
    actor: actorEmail(req),
    actorRole: "admin",
    action: "void_statement",
    entityType: "statement",
    entityId: req.params.id,
    description: `Voided statement ${stmt.statementNumber} — fee entries reset to unbilled`,
  });

  res.json({ status: "cancelled", statement: voided });
});

router.post("/statements/:id/issue", async (req, res) => {
  const { paymentUrl } = req.body as { paymentUrl?: string };
  if (!paymentUrl || !/^https?:\/\//i.test(paymentUrl)) { res.status(400).json({ error: "A valid payment URL is required" }); return; }
  const detail = await statementDetails(req.params.id);
  if (!detail) { res.status(404).json({ error: "Statement not found" }); return; }
  if (detail.statement.status !== "draft") { res.status(409).json({ error: "Only draft statements can be released" }); return; }
  if (detail.items.length === 0) { res.status(400).json({ error: "A statement must include at least one fee item" }); return; }
  const shareToken = generateSecureToken(32);
  const publicUrl = process.env.PUBLIC_APP_URL ?? "https://hasiaruba.com";
  const shareUrl = `${publicUrl.replace(/\/$/, "")}/api/statements/share/${shareToken}`;
  const pendingStatement = { ...detail.statement, status: "pending_payment", paymentUrl };
  await saveStatementPdf(pendingStatement, detail.provider?.displayName ?? "Provider", detail.items);
  await db.transaction(async tx => {
    await tx.update(providerFeeEntriesTable).set({ isBilled: true }).where(and(eq(providerFeeEntriesTable.statementId, req.params.id), eq(providerFeeEntriesTable.isBilled, false)));
    await tx.insert(statementShareTokensTable).values({ id: generateId(), statementId: req.params.id, tokenHash: hashStatementShareToken(shareToken) });
    await tx.update(monthlyStatementsTable).set({
      status: "pending_payment", paymentUrl, paymentRequestedAt: new Date(), paymentSentAt: null,
    }).where(and(eq(monthlyStatementsTable.id, req.params.id), eq(monthlyStatementsTable.status, "draft")));
  });
  const email = detail.provider?.email ?? (detail.provider?.accountId
    ? (await db.select({ email: providerAccountsTable.email }).from(providerAccountsTable).where(eq(providerAccountsTable.id, detail.provider.accountId)).limit(1))[0]?.email
    : null);
  const emailResult = email ? await sendEmail({
      to: email, subject: `Hasi fee statement ${detail.statement.statementNumber}`,
      html: providerSettlementPaymentRequestEmail(detail.provider?.displayName ?? "Provider", detail.statement.statementNumber, Number(detail.statement.totalDueAwg), shareUrl, paymentUrl),
      idempotencyKey: `statement-payment-request-${req.params.id}`,
    }) : null;
  if (emailResult && emailResult.status !== "failed") {
    await db.update(monthlyStatementsTable).set({ paymentSentAt: new Date() }).where(eq(monthlyStatementsTable.id, req.params.id));
  }
  await logAudit({ actor: actorEmail(req), actorRole: "admin", action: "issue_provider_settlement", entityType: "statement", entityId: req.params.id, description: `Released ${detail.statement.statementNumber} for payment` });
  // Also on WhatsApp for providers who opted in (no-op when WhatsApp is not configured).
  import("../lib/whatsapp/statements").then((m) => m.sendStatementOnWhatsapp(req.params.id)).catch(() => {});
  res.json({ status: "pending_payment", shareUrl, emailStatus: emailResult?.status ?? "failed" });
});

// POST /api/admin/statements/:id/send-payment-request — recover from a
// delivery failure without re-billing the settlement. A fresh scoped link is
// generated each time; the DB stores only its hash.
router.post("/statements/:id/send-payment-request", async (req, res) => {
  const detail = await statementDetails(req.params.id);
  if (!detail) { res.status(404).json({ error: "Statement not found" }); return; }
  if (!["pending_payment", "issued", "payment_submitted", "overdue"].includes(detail.statement.status) || !detail.statement.paymentUrl) {
    res.status(409).json({ error: "This statement is not ready for a payment request" }); return;
  }
  const email = detail.provider?.email ?? (detail.provider?.accountId
    ? (await db.select({ email: providerAccountsTable.email }).from(providerAccountsTable).where(eq(providerAccountsTable.id, detail.provider.accountId)).limit(1))[0]?.email
    : null);
  if (!email) { res.status(400).json({ error: "This provider has no email address for the payment request" }); return; }
  const token = generateSecureToken(32);
  const shareUrl = `${(process.env.PUBLIC_APP_URL ?? "https://hasiaruba.com").replace(/\/$/, "")}/api/statements/share/${token}`;
  const emailResult = await sendEmail({
    to: email,
    subject: `Hasi fee statement ${detail.statement.statementNumber}`,
    html: providerSettlementPaymentRequestEmail(detail.provider?.displayName ?? "Provider", detail.statement.statementNumber, Number(detail.statement.totalDueAwg), shareUrl, detail.statement.paymentUrl),
    idempotencyKey: `statement-payment-request-${req.params.id}`,
  });
  if (emailResult.status === "failed") {
    res.status(502).json({ error: "The payment request could not be delivered. Try again after checking the provider email.", emailStatus: "failed" }); return;
  }
  await db.transaction(async tx => {
    await tx.update(statementShareTokensTable).set({ tokenHash: hashStatementShareToken(token), revokedAt: null })
      .where(eq(statementShareTokensTable.statementId, req.params.id));
    await tx.update(monthlyStatementsTable).set({ paymentSentAt: new Date() }).where(eq(monthlyStatementsTable.id, req.params.id));
  });
  await logAudit({ actor: actorEmail(req), actorRole: "admin", action: "resend_provider_settlement_request", entityType: "statement", entityId: req.params.id, description: `Resent payment request for ${detail.statement.statementNumber}` });
  res.json({ status: "sent" });
});

router.get("/statements/:id/pdf", async (req, res) => {
  const detail = await statementDetails(req.params.id);
  if (!detail?.statement.pdfStorageKey && !detail?.statement.pdfUrl) { res.status(404).json({ error: "Statement PDF not available" }); return; }
  const url = await new ObjectStorageService().getSignedDownloadURL(detail.statement.pdfStorageKey ?? detail.statement.pdfUrl!, 300);
  res.json({ url });
});

// PATCH /api/admin/statements/:id/paid
router.patch("/statements/:id/paid", async (req, res) => {
  // The admin Mark Paid button sends no body; Express 5 leaves req.body undefined then.
  const { paidDate, paymentReference, paidNote } = (req.body ?? {}) as { paidDate?: string; paymentReference?: string; paidNote?: string };
  const detail = await statementDetails(req.params.id);
  if (!detail) { res.status(404).json({ error: "Not found" }); return; }
  if (!["pending_payment", "issued", "payment_submitted", "overdue"].includes(detail.statement.status)) { res.status(409).json({ error: "Only an issued statement can be marked paid" }); return; }
  const updated = { ...detail.statement, status: "paid", paidDate: paidDate ?? new Date().toISOString().slice(0, 10), paymentReference: paymentReference ?? null, paidNote: paidNote ?? null };
  await saveStatementPdf(updated, detail.provider?.displayName ?? "Provider", detail.items);
  await db.update(monthlyStatementsTable).set({ status: "paid", paidAt: new Date(), paidVerifiedBy: actorEmail(req), paidDate: updated.paidDate, paymentReference: updated.paymentReference, paidNote: updated.paidNote }).where(eq(monthlyStatementsTable.id, req.params.id));
  const email = detail.provider?.email;
  if (email) await sendEmail({
    to: email,
    subject: `Payment confirmed: ${detail.statement.statementNumber}`,
    // A paid email does not receive the raw share token (only the issue event
    // gets one). The provider portal enforces ownership before showing its PDF.
    html: providerSettlementPaidEmail(
      detail.provider?.displayName ?? "Provider",
      detail.statement.statementNumber,
      `${(process.env.PUBLIC_APP_URL ?? "https://hasiaruba.com").replace(/\/$/, "")}/provider/statements`,
    ),
    idempotencyKey: `statement-paid-${req.params.id}`,
  });
  await logAudit({ actor: actorEmail(req), actorRole: "admin", action: "mark_statement_paid", entityType: "statement", entityId: req.params.id, description: "Marked settlement as paid" });
  res.json({ status: "paid" });
});

// GET /api/admin/whatsapp-queue — shows pending invites not yet WhatsApp-notified
router.get("/whatsapp-queue", async (req, res) => {
  const pending = await db.select().from(requestProviderInvitesTable)
    .where(and(eq(requestProviderInvitesTable.status, "pending"), isNull(requestProviderInvitesTable.whatsappSentAt)))
    .orderBy(desc(requestProviderInvitesTable.createdAt));
  const [settings] = await db.select().from(platformSettingsTable).where(eq(platformSettingsTable.id, "singleton")).limit(1).catch(() => [null]);
  const publicUrl = (settings as any)?.hasiPublicUrl ?? "https://hasiaruba.com";
  const result = await Promise.all(pending.map(async (inv) => {
    const [request] = await db.select().from(customerRequestsTable).where(eq(customerRequestsTable.id, inv.requestId)).limit(1);
    const [provider] = await db.select().from(providerProfilesTable).where(eq(providerProfilesTable.id, inv.providerId)).limit(1);
    const msg = `Hi ${provider?.displayName}, a customer is looking for help with "${request?.title ?? "service"}". View and respond here: ${publicUrl}/provider/invites/${inv.inviteToken}`;
    return { id: inv.id, providerId: inv.providerId, providerName: provider?.displayName, providerWhatsapp: provider?.whatsapp, requestNumber: request?.requestNumber, whatsappMessage: msg, sentAt: inv.sentAt };
  }));
  res.json(result);
});

// PATCH /api/admin/whatsapp-queue/:id/mark-sent
// Records that the admin has sent the WhatsApp message; does NOT change invite status so provider can still respond.
router.patch("/whatsapp-queue/:id/mark-sent", async (req, res) => {
  const [inv] = await db.update(requestProviderInvitesTable)
    .set({ whatsappSentAt: new Date() })
    .where(eq(requestProviderInvitesTable.id, req.params['id'] as string))
    .returning();
  if (!inv) { res.status(404).json({ error: "Invite not found" }); return; }
  res.json({ status: "sent" });
});

// GET /api/admin/origin-records — immutable job introduction audit trail
router.get("/origin-records", async (req, res) => {
  const { providerId, requestId, page = "1", limit = "20" } = req.query as { providerId?: string; requestId?: string; page?: string; limit?: string };
  const pageNum = Math.max(1, parseInt(page));
  const limitNum = Math.min(100, Math.max(1, parseInt(limit)));
  const offset = (pageNum - 1) * limitNum;

  const conditions: ReturnType<typeof eq>[] = [];
  if (providerId) conditions.push(eq(jobOriginRecordsTable.providerId, providerId));
  if (requestId) conditions.push(eq(jobOriginRecordsTable.requestId, requestId));

  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

  const [records, [totalRow]] = await Promise.all([
    db.select()
      .from(jobOriginRecordsTable)
      .where(whereClause)
      .orderBy(desc(jobOriginRecordsTable.createdAt))
      .limit(limitNum)
      .offset(offset),
    db.select({ count: count() })
      .from(jobOriginRecordsTable)
      .where(whereClause),
  ]);

  // Enrich with provider display names
  const enriched = await Promise.all(records.map(async (r) => {
    const [p] = await db.select({ displayName: providerProfilesTable.displayName })
      .from(providerProfilesTable).where(eq(providerProfilesTable.id, r.providerId)).limit(1);
    return { ...r, providerName: p?.displayName ?? null };
  }));

  res.json({ records: enriched, total: totalRow.count, page: pageNum, limit: limitNum });
});

// GET /api/admin/audit-logs
router.get("/audit-logs", async (req, res) => {
  const { page = "1", limit = "50" } = req.query as { page?: string; limit?: string };
  const pageNum = Math.max(1, parseInt(page));
  const limitNum = Math.min(200, Math.max(1, parseInt(limit)));
  const offset = (pageNum - 1) * limitNum;
  const logs = await db.select().from(auditLogsTable).orderBy(desc(auditLogsTable.createdAt)).limit(limitNum).offset(offset);
  const [total] = await db.select({ count: count() }).from(auditLogsTable);
  res.json({ logs, total: total.count, page: pageNum, limit: limitNum });
});

// GET /api/admin/billing-summary?month=YYYY-MM
// Per-provider billing roll-up: fees accrued, outstanding invoiced amount, paid amount.
router.get("/billing-summary", async (req, res) => {
  const monthParam = (req.query.month as string) ?? "";
  const now = new Date();
  const defaultMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const month = /^\d{4}-\d{2}$/.test(monthParam) ? monthParam : defaultMonth;

  const [year, mon] = month.split("-").map(Number);
  const monthStart = new Date(year, mon - 1, 1);
  const monthEnd   = new Date(year, mon, 1); // exclusive upper bound

  // ── Fee entries created in the requested month ────────────────────────────
  const feeRows = await db
    .select({
      providerId:   providerFeeEntriesTable.providerId,
      accrued:      sum(providerFeeEntriesTable.amountAwg),
      unbilledCount: sql<number>`COUNT(*) FILTER (WHERE ${providerFeeEntriesTable.isBilled} = false)`,
    })
    .from(providerFeeEntriesTable)
    .where(and(
      gte(providerFeeEntriesTable.createdAt, monthStart),
      lt(providerFeeEntriesTable.createdAt, monthEnd),
    ))
    .groupBy(providerFeeEntriesTable.providerId);

  // ── Statements whose period starts in the requested month ─────────────────
  // periodStart is stored as YYYY-MM-DD text; LIKE 'YYYY-MM-%' is safe.
  const stmtRows = await db
    .select({
      providerId: monthlyStatementsTable.providerId,
      invoiced: sql<number>`SUM(CASE WHEN ${monthlyStatementsTable.status} IN ('pending_payment','issued','payment_submitted','overdue') THEN ${monthlyStatementsTable.totalDueAwg} ELSE 0 END)`,
      paid:     sql<number>`SUM(CASE WHEN ${monthlyStatementsTable.status} = 'paid' THEN ${monthlyStatementsTable.totalDueAwg} ELSE 0 END)`,
    })
    .from(monthlyStatementsTable)
    .where(like(monthlyStatementsTable.periodStart, `${month}-%`))
    .groupBy(monthlyStatementsTable.providerId);

  // ── Join with provider names ───────────────────────────────────────────────
  const allIds = [...new Set([...feeRows.map(r => r.providerId), ...stmtRows.map(r => r.providerId)])];
  const profiles = allIds.length > 0
    ? await db.select({ id: providerProfilesTable.id, displayName: providerProfilesTable.displayName })
        .from(providerProfilesTable)
        .where(inArray(providerProfilesTable.id, allIds))
    : [];
  const nameMap = Object.fromEntries(profiles.map(p => [p.id, p.displayName]));
  const stmtMap = Object.fromEntries(stmtRows.map(r => [r.providerId, r]));

  // Build rows from fee entries (includes every provider with any fee activity this month)
  const rows: Array<{
    providerId: string; providerName: string | null;
    accrued: number; invoiced: number; paid: number; unbilledCount: number;
  }> = feeRows.map(fee => {
    const stmt = stmtMap[fee.providerId];
    return {
      providerId:   fee.providerId,
      providerName: nameMap[fee.providerId] ?? null,
      accrued:      parseFloat(Number(fee.accrued ?? 0).toFixed(2)),
      invoiced:     parseFloat(Number(stmt?.invoiced ?? 0).toFixed(2)),
      paid:         parseFloat(Number(stmt?.paid     ?? 0).toFixed(2)),
      unbilledCount: Number(fee.unbilledCount ?? 0),
    };
  });

  // Add any providers who only appear in statements for this month (no new fees)
  for (const stmt of stmtRows) {
    if (!rows.find(r => r.providerId === stmt.providerId)) {
      rows.push({
        providerId:   stmt.providerId,
        providerName: nameMap[stmt.providerId] ?? null,
        accrued:      0,
        invoiced:     parseFloat(Number(stmt.invoiced ?? 0).toFixed(2)),
        paid:         parseFloat(Number(stmt.paid     ?? 0).toFixed(2)),
        unbilledCount: 0,
      });
    }
  }

  rows.sort((a, b) => (a.providerName ?? "").localeCompare(b.providerName ?? ""));

  const totals = {
    accrued:  parseFloat(rows.reduce((s, r) => s + r.accrued, 0).toFixed(2)),
    invoiced: parseFloat(rows.reduce((s, r) => s + r.invoiced, 0).toFixed(2)),
    paid:     parseFloat(rows.reduce((s, r) => s + r.paid, 0).toFixed(2)),
  };

  res.json({ month, rows, totals });
});

// ── Admin Global Messaging Hub endpoints ─────────────────────────────────────

/**
 * GET /api/admin/conversations
 * Global conversation list for the admin messaging hub.
 * Returns all conversations ordered by latest message, with job metadata,
 * latest message preview, and admin unread count.
 *
 * Privacy: message body/sender are ONLY returned when the requesting admin
 * already has an active participant row for that conversation (i.e. has
 * previously called POST /jobs/:id/conversations/access). This mirrors the
 * same gate enforced by GET /jobs/:id/conversations.
 *
 * Query params:
 *   search  — filter by job number or title (case-insensitive)
 *   side    — 'customer' | 'provider' | 'all' (default 'all')
 *   status  — 'active' | 'all' (default 'all')
 *   limit   — page size (default 40, max 100)
 *   cursor  — ISO timestamp; returns conversations with latest_at < cursor (for pagination)
 */
router.get("/conversations", async (req, res) => {
  const { search, side, status, limit = "40", cursor } = req.query as {
    search?: string;
    side?: string;
    status?: string;
    limit?: string;
    cursor?: string;
  };

  const adminId = (req as unknown as AuthenticatedRequest).auth.sub;
  const limitNum = Math.min(100, Math.max(1, parseInt(limit)));

  // Validate and normalise enum params to avoid injection via string interpolation
  const sideFilter =
    side === "customer" || side === "provider" ? side : "all";
  const statusFilter = status === "active" ? "active" : "all";

  // Build dynamic WHERE clause fragments using Drizzle sql`` (which binds values
  // as parameters rather than interpolating them into the SQL string).
  type SQLFragment = ReturnType<typeof sql>;
  const fragments: SQLFragment[] = [];

  if (sideFilter !== "all") {
    fragments.push(sql`jc.conversation_side = ${sideFilter}`);
  }
  if (statusFilter === "active") {
    fragments.push(sql`jc.conversation_status = ${"active"}`);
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
      LOWER(cr.request_number)   LIKE ${term}
      OR LOWER(cr.title)         LIKE ${term}
      OR LOWER(da.assignment_number) LIKE ${term}
      OR LOWER(da.title)         LIKE ${term}
    )`);
  }

  const whereClause =
    fragments.length > 0
      ? sql`WHERE ${sql.join(fragments, sql` AND `)}`
      : sql``;

  // The full query uses a DISTINCT ON CTE for the latest message per conversation.
  // Message body and sender are gated: returned only when this admin already has
  // an active participant row (ap.id IS NOT NULL).
  const rawResult = await db.execute(sql`
    WITH latest_msg AS (
      SELECT DISTINCT ON (conversation_id)
        conversation_id,
        body,
        sender_type,
        message_type,
        created_at AS msg_at
      FROM job_messages
      ORDER BY conversation_id, created_at DESC
    ),
    admin_part AS (
      SELECT id, conversation_id, unread_count
      FROM job_conversation_participants
      WHERE participant_type = 'admin'
        AND user_id         = ${adminId}
        AND removed_at IS NULL
    )
    SELECT
      jc.id,
      jc.job_type,
      jc.conversation_side,
      jc.conversation_status,
      jc.request_id,
      jc.direct_assignment_id,
      jc.provider_id,
      jc.created_at,
      -- Message preview: body and sender only exposed when admin is a participant
      CASE WHEN ap.id IS NOT NULL THEN lm.body         ELSE NULL END AS latest_body,
      CASE WHEN ap.id IS NOT NULL THEN lm.sender_type  ELSE NULL END AS latest_sender_type,
      CASE WHEN ap.id IS NOT NULL THEN lm.message_type ELSE NULL END AS latest_msg_type,
      -- Timestamp is non-sensitive; always return it so the list can sort
      lm.msg_at          AS latest_at,
      ap.unread_count    AS admin_unread_count,
      -- ap.id being non-null means this admin is an active participant
      (ap.id IS NOT NULL) AS is_admin_participant,
      cr.request_number,
      cr.title           AS cr_title,
      cr.status          AS cr_status,
      cr.full_name       AS customer_name,
      da.assignment_number,
      da.title           AS da_title,
      da.status          AS da_status,
      pp.display_name    AS provider_name
    FROM job_conversations jc
    LEFT JOIN latest_msg lm      ON lm.conversation_id = jc.id
    LEFT JOIN admin_part ap      ON ap.conversation_id  = jc.id
    LEFT JOIN customer_requests  cr ON jc.request_id          = cr.id
    LEFT JOIN direct_assignments da ON jc.direct_assignment_id = da.id
    LEFT JOIN provider_profiles  pp ON jc.provider_id         = pp.id
    ${whereClause}
    ORDER BY COALESCE(lm.msg_at, jc.created_at) DESC
    LIMIT ${limitNum}
  `);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rows: any[] = Array.isArray(rawResult) ? rawResult : (rawResult as any).rows ?? [];

  const conversations = rows.map((r) => ({
    id: r.id as string,
    jobType: r.job_type as string,
    conversationSide: r.conversation_side as string,
    conversationStatus: r.conversation_status as string,
    requestId: r.request_id as string | null,
    directAssignmentId: r.direct_assignment_id as string | null,
    providerId: r.provider_id as string | null,
    createdAt: r.created_at as string,
    // latest_body is NULL when the admin has not yet been granted access
    latestMessage: r.latest_at
      ? {
          body: r.latest_body as string | null,        // null = not yet accessed
          senderType: r.latest_sender_type as string | null,
          messageType: r.latest_msg_type as string | null,
          createdAt: r.latest_at as string,
        }
      : null,
    adminUnreadCount: r.admin_unread_count != null ? Number(r.admin_unread_count) : 0,
    isAdminParticipant: r.is_admin_participant === true || r.is_admin_participant === "true" || r.is_admin_participant === 1,
    // Marketplace job metadata
    requestNumber: r.request_number as string | null,
    jobTitle: (r.cr_title ?? r.da_title) as string | null,
    jobStatus: (r.cr_status ?? r.da_status) as string | null,
    customerName: r.customer_name as string | null,
    // Direct assignment metadata
    assignmentNumber: r.assignment_number as string | null,
    // Provider
    providerName: r.provider_name as string | null,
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
 * GET /api/admin/conversations/unread-count
 * Total unread message count across all conversations for this admin.
 * Used by the sidebar badge.
 */
router.get("/conversations/unread-count", async (req, res) => {
  const adminId = (req as unknown as AuthenticatedRequest).auth.sub;

  const [row] = await db
    .select({ total: sql<number>`COALESCE(SUM(unread_count), 0)::int` })
    .from(jobConversationParticipantsTable)
    .where(
      and(
        eq(jobConversationParticipantsTable.participantType, "admin"),
        eq(jobConversationParticipantsTable.userId, adminId),
        sql`${jobConversationParticipantsTable.removedAt} IS NULL`,
      ),
    );

  res.json({ unreadCount: row?.total ?? 0 });
});

// ── Admin Chat / Conversation endpoints ──────────────────────────────────────

const VALID_ACCESS_REASONS = ["support", "reported_issue", "dispute", "safety", "technical", "direct_assignment"];

/**
 * POST /api/admin/jobs/:jobId/conversations/access
 * Admin enters a conversation; records access + adds admin as participant.
 */
router.post("/jobs/:jobId/conversations/access", async (req, res) => {
  const conversationId = req.params.jobId;
  const { reason } = req.body as { reason?: string };

  if (!reason || !VALID_ACCESS_REASONS.includes(reason)) {
    res.status(400).json({ error: `reason must be one of: ${VALID_ACCESS_REASONS.join(", ")}` });
    return;
  }

  const [conversation] = await db
    .select()
    .from(jobConversationsTable)
    .where(eq(jobConversationsTable.id, conversationId))
    .limit(1);

  if (!conversation) {
    res.status(404).json({ error: "Conversation not found" });
    return;
  }

  const administratorId = (req as any).auth.sub as string;

  // Record admin access
  await db.insert(jobChatAdminAccessTable).values({
    id: generateId(),
    conversationId,
    administratorId,
    accessReason: reason,
    sentMessage: false,
  });

  // Add admin as participant only if not already an active participant.
  // job_conversation_participants has no unique index on (conversationId, userId),
  // so we guard with an explicit existence check to avoid phantom duplicates.
  const [existingParticipant] = await db
    .select({ id: jobConversationParticipantsTable.id })
    .from(jobConversationParticipantsTable)
    .where(
      and(
        eq(jobConversationParticipantsTable.conversationId, conversationId),
        eq(jobConversationParticipantsTable.participantType, "admin"),
        eq(jobConversationParticipantsTable.userId, administratorId),
        sql`${jobConversationParticipantsTable.removedAt} IS NULL`,
      ),
    )
    .limit(1);

  if (!existingParticipant) {
    await db.insert(jobConversationParticipantsTable).values({
      id: generateId(),
      conversationId,
      participantType: "admin",
      userId: administratorId,
    });
  }

  await logAudit({
    actor: actorEmail(req),
    actorRole: "admin",
    action: "admin_chat_access",
    entityType: "conversation",
    entityId: conversationId,
    description: `Admin entered conversation. Reason: ${reason}`,
  });

  // Load messages
  const messages = await db
    .select()
    .from(jobMessagesTable)
    .where(eq(jobMessagesTable.conversationId, conversationId))
    .orderBy(jobMessagesTable.createdAt);

  res.json({ conversation, messages });
});

/**
 * GET /api/admin/jobs/:jobId/conversations
 * Conversation view for admins.
 *
 * Metadata (conversation, participants, access history) is always returned
 * so the UI can render the access-gate prompt.
 *
 * Message content (messages, attachments, reports) is ONLY returned when the
 * calling admin already has an active participant row — i.e. they have
 * previously called POST /conversations/access and been added to the
 * conversation.  Until that point `messages` is omitted from the response.
 */
router.get("/jobs/:jobId/conversations", async (req, res) => {
  const conversationId = req.params.jobId;
  const adminId = (req as unknown as AuthenticatedRequest).auth.sub;

  const [conversation] = await db
    .select()
    .from(jobConversationsTable)
    .where(eq(jobConversationsTable.id, conversationId))
    .limit(1);

  if (!conversation) {
    res.status(404).json({ error: "Conversation not found" });
    return;
  }

  const [participants, accessHistory] = await Promise.all([
    db.select().from(jobConversationParticipantsTable)
      .where(eq(jobConversationParticipantsTable.conversationId, conversationId)),
    db.select().from(jobChatAdminAccessTable)
      .where(eq(jobChatAdminAccessTable.conversationId, conversationId))
      .orderBy(desc(jobChatAdminAccessTable.accessedAt)),
  ]);

  // Resolve provider display names for the participant list so the UI never
  // shows raw UUIDs. Admin/staff/org_user rows surface as "Hasi Staff".
  const providerParticipantIds = participants
    .filter((p) => p.participantType === "provider" && p.userId)
    .map((p) => p.userId as string);

  const providerProfiles =
    providerParticipantIds.length > 0
      ? await db
          .select({ id: providerProfilesTable.id, displayName: providerProfilesTable.displayName })
          .from(providerProfilesTable)
          .where(inArray(providerProfilesTable.id, providerParticipantIds))
      : [];

  const providerNameMap = new Map(providerProfiles.map((p) => [p.id, p.displayName]));

  const participantsWithNames = participants.map((p) => {
    let displayName: string;
    if (p.participantType === "provider" && p.userId) {
      displayName = providerNameMap.get(p.userId) ?? "Provider";
    } else if (["admin", "staff", "org_user"].includes(p.participantType)) {
      displayName = "Hasi Staff";
    } else {
      displayName = "Customer";
    }
    return { ...p, displayName };
  });

  // Determine whether this admin is an active participant
  const isParticipant = participants.some(
    (p) => p.userId === adminId && p.participantType === "admin" && !p.removedAt,
  );

  // Only return sensitive message content to admins who have formally accessed
  // this conversation (i.e. have an active participant row).
  if (!isParticipant) {
    res.json({ conversation, participants: participantsWithNames, accessHistory, isParticipant: false });
    return;
  }

  const messages = await db
    .select()
    .from(jobMessagesTable)
    .where(eq(jobMessagesTable.conversationId, conversationId))
    .orderBy(jobMessagesTable.createdAt);

  const msgIds = messages.map((m) => m.id);
  const [attachments, reports] = await Promise.all([
    msgIds.length > 0
      ? db.select().from(jobMessageAttachmentsTable).where(inArray(jobMessageAttachmentsTable.messageId, msgIds))
      : Promise.resolve([]),
    msgIds.length > 0
      ? db.select().from(jobMessageReportsTable).where(inArray(jobMessageReportsTable.messageId, msgIds))
      : Promise.resolve([]),
  ]);

  const attachmentsByMsg = new Map<string, typeof attachments>();
  for (const a of attachments) {
    const list = attachmentsByMsg.get(a.messageId) ?? [];
    list.push(a);
    attachmentsByMsg.set(a.messageId, list);
  }
  const reportsByMsg = new Map<string, typeof reports>();
  for (const r of reports) {
    const list = reportsByMsg.get(r.messageId) ?? [];
    list.push(r);
    reportsByMsg.set(r.messageId, list);
  }

  const enrichedMessages = messages.map((m) => ({
    ...m,
    attachments: attachmentsByMsg.get(m.id) ?? [],
    reports: reportsByMsg.get(m.id) ?? [],
  }));

  res.json({
    conversation,
    participants: participantsWithNames,
    messages: enrichedMessages,
    accessHistory,
    isParticipant: true,
  });
});

/**
 * GET /api/admin/reports
 * Paginated list of reported messages across all conversations.
 *
 * Authorization: any admin/staff may see report triage metadata (reason, status,
 * reporter explanation, job context). However, the reported message body and
 * sender details are PRIVATE chat content — they are only included when the
 * calling admin is already an active participant in that conversation. This
 * mirrors the same gate enforced by the conversation-detail endpoint.
 */
router.get("/reports", async (req, res) => {
  const { status = "pending", page = "1", limit = "20" } = req.query as {
    status?: string;
    page?: string;
    limit?: string;
  };
  const pageNum = Math.max(1, parseInt(page));
  const limitNum = Math.min(100, Math.max(1, parseInt(limit)));
  const offset = (pageNum - 1) * limitNum;
  const adminId = (req as unknown as AuthenticatedRequest).auth.sub;

  const whereClause = status !== "all" ? eq(jobMessageReportsTable.status, status) : undefined;

  const [reports, [totalRow]] = await Promise.all([
    db.select()
      .from(jobMessageReportsTable)
      .where(whereClause)
      .orderBy(desc(jobMessageReportsTable.createdAt))
      .limit(limitNum)
      .offset(offset),
    db.select({ count: count() }).from(jobMessageReportsTable).where(whereClause),
  ]);

  // Enrich with message + conversation context.
  // Message body is only returned when the calling admin is an active participant
  // in the corresponding conversation — otherwise it is redacted.
  const enriched = await Promise.all(
    reports.map(async (report) => {
      const [message] = await db
        .select()
        .from(jobMessagesTable)
        .where(eq(jobMessagesTable.id, report.messageId))
        .limit(1);

      const conversationId = message?.conversationId ?? null;
      let requestId: string | null = null;
      let requestNumber: string | null = null;

      if (conversationId) {
        const [conv] = await db
          .select()
          .from(jobConversationsTable)
          .where(eq(jobConversationsTable.id, conversationId))
          .limit(1);
        if (conv?.requestId) {
          requestId = conv.requestId;
          const [reqRow] = await db
            .select({ requestNumber: customerRequestsTable.requestNumber })
            .from(customerRequestsTable)
            .where(eq(customerRequestsTable.id, conv.requestId))
            .limit(1);
          requestNumber = reqRow?.requestNumber ?? null;
        }
      }

      // Gate message body: only expose to admins who have accessed this conversation
      let messageBody: string | null = null;
      let messageSenderType: string | null = null;
      let messageCreatedAt: Date | null = null;
      let callerIsParticipant = false;

      if (conversationId) {
        const [participant] = await db
          .select({ id: jobConversationParticipantsTable.id })
          .from(jobConversationParticipantsTable)
          .where(
            and(
              eq(jobConversationParticipantsTable.conversationId, conversationId),
              eq(jobConversationParticipantsTable.participantType, "admin"),
              eq(jobConversationParticipantsTable.userId, adminId),
              sql`${jobConversationParticipantsTable.removedAt} IS NULL`,
            ),
          )
          .limit(1);
        callerIsParticipant = !!participant;
      }

      if (callerIsParticipant) {
        messageBody = message?.body ?? null;
        messageSenderType = message?.senderType ?? null;
        messageCreatedAt = message?.createdAt ?? null;
      }

      return {
        ...report,
        messageBody,
        messageSenderType,
        messageCreatedAt,
        conversationId,
        requestId,
        requestNumber,
        // Let the UI know whether the admin can see full content or needs to access first
        callerIsParticipant,
      };
    }),
  );

  res.json({ reports: enriched, total: totalRow.count, page: pageNum, limit: limitNum });
});

/**
 * POST /api/admin/reports/:reportId/review
 * Mark a report as reviewed or dismissed.
 */
router.post("/reports/:reportId/review", async (req, res) => {
  const { action } = req.body as { action?: "reviewed" | "dismissed" };

  if (!action || !["reviewed", "dismissed"].includes(action)) {
    res.status(400).json({ error: "action must be 'reviewed' or 'dismissed'" });
    return;
  }

  const [report] = await db
    .select()
    .from(jobMessageReportsTable)
    .where(eq(jobMessageReportsTable.id, req.params.reportId))
    .limit(1);

  if (!report) {
    res.status(404).json({ error: "Report not found" });
    return;
  }

  const [updated] = await db
    .update(jobMessageReportsTable)
    .set({ status: action, reviewedBy: actorEmail(req), reviewedAt: new Date() })
    .where(eq(jobMessageReportsTable.id, req.params.reportId))
    .returning();

  await logAudit({
    actor: actorEmail(req),
    actorRole: "admin",
    action: `report_${action}`,
    entityType: "message_report",
    entityId: req.params.reportId,
    description: `Report ${action} by admin`,
  });

  res.json(updated);
});

// POST /api/admin/test-email
// Sends a test email and returns a structured delivery report.
// Never includes the API key, HTML body, or customer data in the response.
router.post("/test-email", async (req, res) => {
  const fromEmail = process.env.RESEND_FROM_EMAIL ?? "noreply@hasiaruba.com";
  const { to } = req.body as { to?: string };

  if (!to || typeof to !== "string" || !to.includes("@")) {
    res.status(400).json({ error: "A valid recipient email address is required in the request body: { \"to\": \"...\" }" });
    return;
  }

  const subject = "Hasi Aruba email test";
  const html = buildEmail("en", subject,
    "<h2>Resend Connected ✓</h2><p>Resend has been successfully connected to Hasi Aruba. This test message confirms that outbound email delivery is working correctly.</p>",
  );

  let result;
  try {
    result = await sendEmail({ to, subject, html });
  } catch (err) {
    // Both Resend and outbox DB failed
    res.status(502).json({
      resendAccepted: false,
      resendEmailId: null,
      senderAddress: fromEmail,
      outboxUpdated: false,
      error: err instanceof Error ? err.message.slice(0, 200) : "Delivery and outbox both failed",
    });
    return;
  }

  await logAudit({
    actor: actorEmail(req),
    actorRole: "admin",
    action: "test_email_sent",
    entityType: "email_outbox",
    entityId: result.outboxId,
    description: `Test email → ${to}: status=${result.status}`,
  });

  res.json({
    resendAccepted: result.status === "sent",
    resendEmailId: result.resendMessageId,
    senderAddress: result.senderAddress,
    outboxUpdated: true,
    outboxId: result.outboxId,
    status: result.status,
    error: result.errorMessage ?? null,
  });
});

// ── Customer Accounts ────────────────────────────────────────────────────────

// GET /api/admin/customers — paginated list of customer accounts with request + property counts
router.get("/customers", async (req, res) => {
  const page = Math.max(1, parseInt(String(req.query.page ?? "1"), 10));
  const limit = 50;
  const offset = (page - 1) * limit;
  const search = String(req.query.search ?? "").trim().toLowerCase();

  const rows = await db
    .select({
      id: customerAccountsTable.id,
      email: customerAccountsTable.email,
      name: customerAccountsTable.name,
      phone: customerAccountsTable.phone,
      googleLinked: customerAccountsTable.googleId,
      createdAt: customerAccountsTable.createdAt,
    })
    .from(customerAccountsTable)
    .orderBy(desc(customerAccountsTable.createdAt))
    .limit(limit + 1)
    .offset(offset);

  const filtered = search
    ? rows.filter(r => (r.email ?? "").includes(search) || r.name.toLowerCase().includes(search))
    : rows;

  const hasMore = filtered.length > limit;
  const items = filtered.slice(0, limit);

  // Attach counts
  const ids = items.map(r => r.id);
  let reqCounts: Array<{ customerId: string | null; count: number }> = [];
  let propCounts: Array<{ customerId: string; count: number }> = [];
  if (ids.length > 0) {
    reqCounts = await db
      .select({ customerId: customerRequestsTable.customerId, count: count() })
      .from(customerRequestsTable)
      .where(inArray(customerRequestsTable.customerId, ids))
      .groupBy(customerRequestsTable.customerId);
    propCounts = await db
      .select({ customerId: customerPropertiesTable.customerId, count: count() })
      .from(customerPropertiesTable)
      .where(inArray(customerPropertiesTable.customerId, ids))
      .groupBy(customerPropertiesTable.customerId);
  }

  const reqMap = Object.fromEntries(reqCounts.map(r => [r.customerId, r.count]));
  const propMap = Object.fromEntries(propCounts.map(r => [r.customerId, r.count]));

  res.json({
    items: items.map(r => ({
      ...r,
      googleLinked: !!r.googleLinked,
      requestCount: reqMap[r.id] ?? 0,
      propertyCount: propMap[r.id] ?? 0,
    })),
    hasMore,
    page,
  });
});

// GET /api/admin/customers/:id — customer detail with requests + properties
router.get("/customers/:id", async (req, res) => {
  const [account] = await db
    .select({
      id: customerAccountsTable.id,
      email: customerAccountsTable.email,
      name: customerAccountsTable.name,
      phone: customerAccountsTable.phone,
      preferredLanguage: customerAccountsTable.preferredLanguage,
      hasPassword: customerAccountsTable.hasPassword,
      googleLinked: customerAccountsTable.googleId,
      createdAt: customerAccountsTable.createdAt,
    })
    .from(customerAccountsTable)
    .where(eq(customerAccountsTable.id, req.params.id))
    .limit(1);
  if (!account) { res.status(404).json({ error: "Customer not found" }); return; }

  const properties = await db
    .select()
    .from(customerPropertiesTable)
    .where(eq(customerPropertiesTable.customerId, account.id))
    .orderBy(customerPropertiesTable.createdAt);

  const requests = await db
    .select({
      id: customerRequestsTable.id,
      requestNumber: customerRequestsTable.requestNumber,
      title: customerRequestsTable.title,
      status: customerRequestsTable.status,
      categoryId: customerRequestsTable.categoryId,
      propertyId: customerRequestsTable.propertyId,
      statusToken: customerRequestsTable.statusToken,
      createdAt: customerRequestsTable.createdAt,
    })
    .from(customerRequestsTable)
    .where(eq(customerRequestsTable.customerId, account.id))
    .orderBy(desc(customerRequestsTable.createdAt))
    .limit(100);

  res.json({
    account: { ...account, googleLinked: !!account.googleLinked },
    properties,
    requests,
  });
});

// GET /api/admin/jobs/:id — full detail for a single normal job
router.get("/jobs/:id", async (req, res) => {
  const jobId = req.params.id;

  const rows = await db.execute<{
    // job
    job_id: string;
    job_number: string;
    job_status: string;
    final_price: number | null;
    job_created_at: string;
    proposed_appointment_at: string | null;
    appointment_window_end_at: string | null;
    appointment_confirmed_at: string | null;
    // request
    req_id: string;
    request_number: string;
    title: string | null;
    description: string;
    category_id: string;
    area_id: string;
    preferred_date: string | null;
    is_flexible_date: boolean;
    is_urgent: boolean;
    address: string | null;
    clarification_notes: string | null;
    full_name: string;
    email: string;
    whatsapp: string;
    // provider
    provider_id: string;
    provider_name: string;
    provider_logo: string | null;
    // category + area names
    category_name: string | null;
    area_name: string | null;
  }>(sql`
    SELECT
      j.id AS job_id, j.job_number, j.status AS job_status, j.final_price,
      j.created_at AS job_created_at, j.proposed_appointment_at,
      j.appointment_window_end_at, j.appointment_confirmed_at,
      cr.id AS req_id, cr.request_number, cr.title, cr.description,
      cr.category_id, cr.area_id, cr.preferred_date, cr.is_flexible_date,
      cr.is_urgent, cr.address, cr.clarification_notes,
      cr.full_name, cr.email, cr.whatsapp,
      pp.id AS provider_id, pp.display_name AS provider_name, pp.logo_url AS provider_logo,
      sc.name AS category_name, aa.name AS area_name
    FROM jobs j
    JOIN customer_requests cr ON cr.id = j.request_id
    JOIN provider_profiles pp ON pp.id = j.provider_id
    LEFT JOIN service_categories sc ON sc.id = cr.category_id
    LEFT JOIN aruba_areas aa ON aa.id = cr.area_id
    WHERE j.id = ${jobId}
    LIMIT 1
  `);

  const row = rows.rows[0];
  if (!row) { res.status(404).json({ error: "Job not found" }); return; }

  // Also fetch the provider's quote/response for this job's request
  const [response] = await db
    .select({
      quotePrice: providerResponsesTable.totalClientPrice,
      notes: providerResponsesTable.providerNotes,
    })
    .from(providerResponsesTable)
    .where(and(
      eq(providerResponsesTable.requestId, row.req_id),
      eq(providerResponsesTable.providerId, row.provider_id),
    ))
    .limit(1);

  res.json({
    id: row.job_id,
    jobNumber: row.job_number,
    status: row.job_status,
    finalPrice: row.final_price,
    createdAt: row.job_created_at,
    proposedAppointmentAt: row.proposed_appointment_at,
    appointmentWindowEndAt: row.appointment_window_end_at,
    appointmentConfirmedAt: row.appointment_confirmed_at,
    request: {
      id: row.req_id,
      requestNumber: row.request_number,
      title: row.title,
      description: row.description,
      categoryId: row.category_id,
      categoryName: row.category_name,
      areaId: row.area_id,
      areaName: row.area_name,
      preferredDate: row.preferred_date,
      isFlexibleDate: row.is_flexible_date,
      isUrgent: row.is_urgent,
      address: row.address,
      clarificationNotes: row.clarification_notes,
      fullName: row.full_name,
      email: row.email,
      whatsapp: row.whatsapp,
    },
    provider: {
      id: row.provider_id,
      displayName: row.provider_name,
      logoUrl: row.provider_logo,
    },
    quote: response ? { quotePrice: response.quotePrice, notes: response.notes } : null,
  });
});

// PATCH /api/admin/requests/:id/details — edit editable request fields
router.patch("/requests/:id/details", async (req, res) => {
  const reqId = req.params.id;
  const b = req.body as Record<string, unknown>;

  // ── Field-level validation ────────────────────────────────────────────────
  if (b.description !== undefined) {
    if (typeof b.description !== "string" || !b.description.trim()) {
      res.status(400).json({ error: "description must be a non-empty string" }); return;
    }
  }
  // title is NOT NULL in the schema — reject null and empty strings
  if (b.title !== undefined) {
    if (b.title === null || typeof b.title !== "string" || !b.title.trim()) {
      res.status(400).json({ error: "title must be a non-empty string" }); return;
    }
  }
  if (b.isFlexibleDate !== undefined && typeof b.isFlexibleDate !== "boolean") {
    res.status(400).json({ error: "isFlexibleDate must be a boolean" }); return;
  }
  if (b.isUrgent !== undefined && typeof b.isUrgent !== "boolean") {
    res.status(400).json({ error: "isUrgent must be a boolean" }); return;
  }
  if (b.preferredDate !== undefined && b.preferredDate !== null && typeof b.preferredDate !== "string") {
    res.status(400).json({ error: "preferredDate must be a string or null" }); return;
  }
  if (b.address !== undefined && b.address !== null && typeof b.address !== "string") {
    res.status(400).json({ error: "address must be a string or null" }); return;
  }
  if (b.clarificationNotes !== undefined && b.clarificationNotes !== null && typeof b.clarificationNotes !== "string") {
    res.status(400).json({ error: "clarificationNotes must be a string or null" }); return;
  }

  // ── Foreign-key existence checks (both columns are NOT NULL in schema) ────
  if (b.categoryId !== undefined) {
    if (b.categoryId === null || typeof b.categoryId !== "string" || !b.categoryId.trim()) {
      res.status(400).json({ error: "categoryId must be a non-empty string" }); return;
    }
    const [cat] = await db
      .select({ id: serviceCategoriesTable.id })
      .from(serviceCategoriesTable)
      .where(eq(serviceCategoriesTable.id, b.categoryId as string))
      .limit(1);
    if (!cat) { res.status(400).json({ error: "categoryId does not reference a known category" }); return; }
  }
  if (b.areaId !== undefined) {
    if (b.areaId === null || typeof b.areaId !== "string" || !b.areaId.trim()) {
      res.status(400).json({ error: "areaId must be a non-empty string" }); return;
    }
    const [area] = await db
      .select({ id: arubaAreasTable.id })
      .from(arubaAreasTable)
      .where(eq(arubaAreasTable.id, b.areaId as string))
      .limit(1);
    if (!area) { res.status(400).json({ error: "areaId does not reference a known area" }); return; }
  }

  // ── Build safe update set ─────────────────────────────────────────────────
  const ALLOWED = ["title", "description", "categoryId", "areaId", "preferredDate", "isFlexibleDate", "isUrgent", "address", "clarificationNotes"] as const;
  const updates: Record<string, unknown> = {};
  for (const key of ALLOWED) {
    if (b[key] !== undefined) updates[key] = b[key];
  }
  if (Object.keys(updates).length === 0) {
    res.status(400).json({ error: "No valid fields to update" }); return;
  }
  const [updated] = await db
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    .update(customerRequestsTable)
    .set(updates as any)
    .where(eq(customerRequestsTable.id, reqId))
    .returning({ id: customerRequestsTable.id });
  if (!updated) { res.status(404).json({ error: "Request not found" }); return; }
  res.json({ ok: true });
});

// GET /api/admin/jobs — paginated jobs list with enriched data
router.get("/jobs", async (req, res) => {
  const { page = "1", limit = "25", status } = req.query as { page?: string; limit?: string; status?: string };
  const pageNum = Math.max(1, parseInt(page));
  const limitNum = Math.min(100, Math.max(1, parseInt(limit)));
  const offset = (pageNum - 1) * limitNum;

  const rows = await db.execute<{
    id: string;
    job_number: string;
    status: string;
    final_price: number | null;
    created_at: string;
    proposed_appointment_at: string | null;
    appointment_window_end_at: string | null;
    appointment_confirmed_at: string | null;
    request_number: string;
    title: string | null;
    provider_name: string;
  }>(sql`
    SELECT
      j.id,
      j.job_number,
      j.status,
      j.final_price,
      j.created_at,
      j.proposed_appointment_at,
      j.appointment_window_end_at,
      j.appointment_confirmed_at,
      cr.request_number,
      cr.title,
      pp.display_name AS provider_name
    FROM jobs j
    JOIN customer_requests cr ON cr.id = j.request_id
    JOIN provider_profiles pp ON pp.id = j.provider_id
    ${status ? sql`WHERE j.status = ${status}` : sql``}
    ORDER BY j.created_at DESC
    LIMIT ${limitNum} OFFSET ${offset}
  `);

  const totalResult = await db.execute<{ cnt: string }>(sql`
    SELECT COUNT(*) AS cnt FROM jobs j
    ${status ? sql`WHERE j.status = ${status}` : sql``}
  `);
  const totalRow = totalResult.rows[0];

  res.json({
    items: rows.rows.map(r => ({
      id: r.id,
      jobNumber: r.job_number,
      status: r.status,
      finalPrice: r.final_price,
      createdAt: r.created_at,
      requestNumber: r.request_number,
      title: r.title,
      providerName: r.provider_name,
      proposedAppointmentAt: r.proposed_appointment_at,
      appointmentWindowEndAt: r.appointment_window_end_at,
      appointmentConfirmedAt: r.appointment_confirmed_at,
    })),
    total: parseInt(String(totalRow?.cnt ?? "0")),
    page: pageNum,
    limit: limitNum,
  });
});

// GET /api/admin/appointments/this-week — confirmed appointments in the current Mon–Sun week
router.get("/appointments/this-week", async (req, res) => {
  const now = new Date();
  const weekStart = new Date(now);
  weekStart.setHours(0, 0, 0, 0);
  weekStart.setDate(weekStart.getDate() - ((weekStart.getDay() + 6) % 7));
  const weekEnd = new Date(weekStart);
  weekEnd.setDate(weekEnd.getDate() + 7);

  const rows = await db.execute<{
    id: string;
    job_number: string;
    status: string;
    proposed_appointment_at: string;
    appointment_window_end_at: string | null;
    provider_name: string;
    request_number: string;
    title: string | null;
    customer_name: string | null;
  }>(sql`
    SELECT
      j.id,
      j.job_number,
      j.status,
      j.proposed_appointment_at,
      j.appointment_window_end_at,
      pp.display_name AS provider_name,
      cr.request_number,
      cr.title,
      cr.full_name AS customer_name
    FROM jobs j
    JOIN customer_requests cr ON cr.id = j.request_id
    JOIN provider_profiles pp ON pp.id = j.provider_id
    WHERE j.appointment_confirmed_at IS NOT NULL
      AND j.proposed_appointment_at >= ${weekStart.toISOString()}
      AND j.proposed_appointment_at < ${weekEnd.toISOString()}
    ORDER BY j.proposed_appointment_at ASC
  `);

  res.json({
    weekStart: weekStart.toISOString(),
    weekEnd: weekEnd.toISOString(),
    items: rows.rows.map(r => ({
      id: r.id,
      jobNumber: r.job_number,
      status: r.status,
      proposedAppointmentAt: r.proposed_appointment_at,
      appointmentWindowEndAt: r.appointment_window_end_at,
      providerName: r.provider_name,
      requestNumber: r.request_number,
      title: r.title,
      customerName: r.customer_name,
    })),
  });
});

export default router;
