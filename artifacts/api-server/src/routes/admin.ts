import { Router } from "express";
import { db, customerRequestsTable, providerProfilesTable, providerServicesTable, providerAreasTable, requestProviderInvitesTable, providerResponsesTable, jobsTable, reviewsTable, monthlyStatementsTable, statementItemsTable, providerFeeEntriesTable, auditLogsTable, requestStatusHistoryTable, jobStatusHistoryTable, serviceCategoriesTable, arubaAreasTable, platformSettingsTable, requestMediaTable } from "@workspace/db";
import { eq, and, desc, count, sum, sql, gte, lte, like, or } from "drizzle-orm";
import { requireAuth, type AuthenticatedRequest } from "../lib/auth";
import { generateId, generateSecureToken } from "../lib/tokens";
import { sendEmail, providerInviteEmail } from "../lib/email";
import { logAudit } from "../lib/audit";
import { calculatePricingBreakdown } from "../lib/pricing";

const router = Router();
router.use(requireAuth("admin", "staff"));

function actorEmail(req: Express.Request): string {
  return (req as AuthenticatedRequest).auth.email;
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

  res.json({
    newRequests: newReq.count,
    requestsAwaitingReview: review.count,
    providerResponses: responses.count,
    optionsAwaitingClient: awaitingClient.count,
    activeJobs: activeJobs.count,
    confirmationsPending: confirmPending.count,
    disputes: disputes.count,
    whatsappPending: whatsappPending.count,
    pendingProviderBalanceAwg: parseFloat(Number(pendingBalance.total ?? 0).toFixed(2)),
    overdueStatements: overdue.count,
    completedJobs: completed.count,
    verifiedReviews: verReviews.count,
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
  const [total] = await db.select({ count: count() }).from(customerRequestsTable);
  res.json({ requests, total: total.count, page: pageNum, limit: limitNum });
});

// GET /api/admin/requests/:id
router.get("/requests/:id", async (req, res) => {
  const [request] = await db.select().from(customerRequestsTable).where(eq(customerRequestsTable.id, req.params.id)).limit(1);
  if (!request) { res.status(404).json({ error: "Request not found" }); return; }
  const [invites, responses, history, media] = await Promise.all([
    db.select().from(requestProviderInvitesTable).where(eq(requestProviderInvitesTable.requestId, request.id)),
    db.select().from(providerResponsesTable).where(eq(providerResponsesTable.requestId, request.id)),
    db.select().from(requestStatusHistoryTable).where(eq(requestStatusHistoryTable.requestId, request.id)).orderBy(requestStatusHistoryTable.createdAt),
    db.select({ url: requestMediaTable.url, mediaType: requestMediaTable.mediaType, createdAt: requestMediaTable.createdAt }).from(requestMediaTable).where(eq(requestMediaTable.requestId, request.id)).orderBy(requestMediaTable.createdAt),
  ]);
  res.json({ ...request, invites, responses, statusHistory: history, media });
});

// PATCH /api/admin/requests/:id/status
router.patch("/requests/:id/status", async (req, res) => {
  const { status, notes } = req.body as { status: string; notes?: string };
  const [request] = await db.select().from(customerRequestsTable).where(eq(customerRequestsTable.id, req.params.id)).limit(1);
  if (!request) { res.status(404).json({ error: "Not found" }); return; }
  await db.update(customerRequestsTable).set({ status }).where(eq(customerRequestsTable.id, request.id));
  await db.insert(requestStatusHistoryTable).values({ id: generateId(), requestId: request.id, status, notes, changedBy: actorEmail(req) });
  await logAudit({ actor: actorEmail(req), actorRole: "admin", action: "update_request_status", entityType: "request", entityId: request.id, description: `Status → ${status}` });
  res.json({ status });
});

// GET /api/admin/requests/:id/match-suggestions
router.get("/requests/:id/match-suggestions", async (req, res) => {
  const [request] = await db.select().from(customerRequestsTable).where(eq(customerRequestsTable.id, req.params.id)).limit(1);
  if (!request) { res.status(404).json({ error: "Not found" }); return; }

  // Find providers who serve this category and area
  const catProviders = await db.select({ pid: providerServicesTable.providerId }).from(providerServicesTable).where(eq(providerServicesTable.categoryId, request.categoryId));
  const areaProviders = await db.select({ pid: providerAreasTable.providerId }).from(providerAreasTable).where(eq(providerAreasTable.areaId, request.areaId));
  const catIds = new Set(catProviders.map(r => r.pid));
  const areaIds = new Set(areaProviders.map(r => r.pid));
  const matchIds = [...catIds].filter(id => areaIds.has(id));

  const suggestions = await Promise.all(matchIds.slice(0, 10).map(async (pid) => {
    const [p] = await db.select().from(providerProfilesTable).where(and(eq(providerProfilesTable.id, pid), eq(providerProfilesTable.status, "active"))).limit(1);
    return p ? { id: p.id, displayName: p.displayName, status: p.status, isFoundingProvider: p.isFoundingProvider } : null;
  }));

  res.json(suggestions.filter(Boolean));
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

  const results: Array<{ providerId: string; status: string; inviteToken?: string }> = [];

  for (const pid of providerIds) {
    const existing = await db.select().from(requestProviderInvitesTable).where(and(eq(requestProviderInvitesTable.requestId, request.id), eq(requestProviderInvitesTable.providerId, pid))).limit(1);
    if (existing.length > 0) { results.push({ providerId: pid, status: "already_invited" }); continue; }

    const inviteToken = generateSecureToken();
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    await db.insert(requestProviderInvitesTable).values({ id: generateId(), requestId: request.id, providerId: pid, inviteToken, expiresAt, sentAt: new Date() });

    const [provider] = await db.select().from(providerProfilesTable).where(eq(providerProfilesTable.id, pid)).limit(1);
    if (provider?.email) {
      const responseUrl = `${publicUrl}/provider/invites/${inviteToken}`;
      const html = providerInviteEmail("en", request.requestNumber, category?.name ?? "", area?.name ?? "", responseUrl);
      await sendEmail({ to: provider.email, subject: `New request — ${request.requestNumber}`, html });
    }

    results.push({ providerId: pid, status: "invited", inviteToken });
  }

  await db.update(customerRequestsTable).set({ status: "providers_contacted" }).where(eq(customerRequestsTable.id, request.id));
  await logAudit({ actor: actorEmail(req), actorRole: "admin", action: "invite_providers", entityType: "request", entityId: request.id, description: `Invited ${providerIds.length} providers` });
  res.json({ results });
});

// POST /api/admin/requests/:id/comparison — approve responses and publish comparison page
router.post("/requests/:id/comparison", async (req, res) => {
  const { responseIds } = req.body as { responseIds: string[] };
  const [request] = await db.select().from(customerRequestsTable).where(eq(customerRequestsTable.id, req.params.id)).limit(1);
  if (!request) { res.status(404).json({ error: "Not found" }); return; }

  const comparisonToken = request.comparisonToken ?? generateSecureToken();
  await db.update(customerRequestsTable).set({ status: "options_available", comparisonToken }).where(eq(customerRequestsTable.id, request.id));
  await db.insert(requestStatusHistoryTable).values({ id: generateId(), requestId: request.id, status: "options_available", changedBy: actorEmail(req) });

  if (Array.isArray(responseIds)) {
    await db.update(providerResponsesTable).set({ status: "approved" }).where(sql`${providerResponsesTable.id} = ANY(${responseIds}::text[])`).catch(() => {
      // Fallback for non-native arrays
    });
    for (const rid of responseIds) {
      await db.update(providerResponsesTable).set({ status: "approved" }).where(eq(providerResponsesTable.id, rid));
    }
  }

  await logAudit({ actor: actorEmail(req), actorRole: "admin", action: "publish_comparison", entityType: "request", entityId: request.id, description: "Published comparison page" });

  const [settings] = await db.select().from(platformSettingsTable).where(eq(platformSettingsTable.id, "singleton")).limit(1).catch(() => [null]);
  const publicUrl = (settings as any)?.hasiPublicUrl ?? "https://hasiaruba.com";
  res.json({ comparisonToken, comparisonUrl: `${publicUrl}/comparison/${comparisonToken}` });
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

// PATCH /api/admin/providers/:id/status
router.patch("/providers/:id/status", async (req, res) => {
  const { status, notes } = req.body as { status: string; notes?: string };
  const [p] = await db.update(providerProfilesTable).set({ status }).where(eq(providerProfilesTable.id, req.params.id)).returning();
  if (!p) { res.status(404).json({ error: "Not found" }); return; }
  await logAudit({ actor: actorEmail(req), actorRole: "admin", action: "update_provider_status", entityType: "provider", entityId: req.params.id, description: `Status → ${status}. ${notes ?? ""}` });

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
  const [p] = await db.update(providerProfilesTable).set(updates).where(eq(providerProfilesTable.id, req.params.id)).returning();
  if (!p) { res.status(404).json({ error: "Not found" }); return; }
  await logAudit({ actor: actorEmail(req), actorRole: "admin", action: "update_provider_badges", entityType: "provider", entityId: req.params.id, description: `Updated badges: ${JSON.stringify(badges)}` });
  res.json({ badges: { emailVerified: p.badgeEmailVerified, phoneVerified: p.badgePhoneVerified, identityVerified: p.badgeIdentityVerified, businessRegVerified: p.badgeBusinessRegVerified, certificationVerified: p.badgeCertificationVerified, hasiPreferred: p.badgeHasiPreferred } });
});

// GET /api/admin/jobs
router.get("/jobs", async (req, res) => {
  const { status, page = "1", limit = "20" } = req.query as { status?: string; page?: string; limit?: string };
  const pageNum = Math.max(1, parseInt(page));
  const limitNum = Math.min(100, Math.max(1, parseInt(limit)));
  const offset = (pageNum - 1) * limitNum;
  let q = db.select().from(jobsTable);
  if (status) q = q.where(eq(jobsTable.status, status)) as typeof q;
  const jobs = await q.orderBy(desc(jobsTable.createdAt)).limit(limitNum).offset(offset);
  res.json(jobs);
});

// POST /api/admin/jobs/:id/confirm — manual completion confirm
router.post("/jobs/:id/confirm", async (req, res) => {
  const { reason } = req.body as { reason: string };
  const [job] = await db.select().from(jobsTable).where(eq(jobsTable.id, req.params.id)).limit(1);
  if (!job) { res.status(404).json({ error: "Not found" }); return; }
  await db.update(jobsTable).set({ status: "completed", completedAt: new Date(), feeConfirmed: true }).where(eq(jobsTable.id, job.id));
  await db.update(customerRequestsTable).set({ status: "completed" }).where(eq(customerRequestsTable.id, job.requestId));
  await logAudit({ actor: actorEmail(req), actorRole: "admin", action: "manual_confirm_job", entityType: "job", entityId: job.id, description: `Manual completion: ${reason}` });
  res.json({ message: "Job confirmed as completed" });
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
  const [review] = await db.update(reviewsTable).set({ isHidden: hide, hiddenReason: reason, hiddenBy: actorEmail(req) }).where(eq(reviewsTable.id, req.params.id)).returning();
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
  let q = db.select().from(monthlyStatementsTable);
  if (status) q = q.where(eq(monthlyStatementsTable.status, status)) as typeof q;
  const statements = await q.orderBy(desc(monthlyStatementsTable.createdAt)).limit(limitNum).offset(offset);
  const [total] = await db.select({ count: count() }).from(monthlyStatementsTable);
  res.json({ statements, total: total.count, page: pageNum, limit: limitNum });
});

// POST /api/admin/statements/generate
router.post("/statements/generate", async (req, res) => {
  // Generate statements for all providers with unbilled fees
  const providers = await db.selectDistinct({ pid: providerFeeEntriesTable.providerId })
    .from(providerFeeEntriesTable).where(eq(providerFeeEntriesTable.isBilled, false));

  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const periodStart = `${year}-${month}-01`;
  const periodEnd = `${year}-${month}-26`;
  const results: string[] = [];

  for (const { pid } of providers) {
    const entries = await db.select().from(providerFeeEntriesTable)
      .where(and(eq(providerFeeEntriesTable.providerId, pid), eq(providerFeeEntriesTable.isBilled, false)));
    if (entries.length === 0) continue;

    const total = entries.reduce((sum, e) => sum + e.amountAwg, 0);
    const statementId = generateId();
    const statementNumber = `HS-${year}-${String(Math.floor(Math.random() * 9999)).padStart(4, "0")}`;

    await db.insert(monthlyStatementsTable).values({
      id: statementId, providerId: pid, statementNumber,
      periodStart, periodEnd, totalDueAwg: Math.round(total * 100) / 100,
      status: "issued",
    });

    for (const e of entries) {
      await db.update(providerFeeEntriesTable).set({ isBilled: true, statementId }).where(eq(providerFeeEntriesTable.id, e.id));
    }
    results.push(statementId);
  }

  await logAudit({ actor: actorEmail(req), actorRole: "admin", action: "generate_statements", entityType: "statement", description: `Generated ${results.length} statements` });
  res.json({ generated: results.length, statementIds: results });
});

// PATCH /api/admin/statements/:id/paid
router.patch("/statements/:id/paid", async (req, res) => {
  const [stmt] = await db.update(monthlyStatementsTable).set({ status: "paid", paidAt: new Date(), paidVerifiedBy: actorEmail(req) }).where(eq(monthlyStatementsTable.id, req.params.id)).returning();
  if (!stmt) { res.status(404).json({ error: "Not found" }); return; }
  await logAudit({ actor: actorEmail(req), actorRole: "admin", action: "mark_statement_paid", entityType: "statement", entityId: req.params.id, description: "Marked as paid" });
  res.json({ status: "paid" });
});

// GET /api/admin/whatsapp-queue
router.get("/whatsapp-queue", async (req, res) => {
  const pending = await db.select().from(requestProviderInvitesTable).where(eq(requestProviderInvitesTable.status, "pending")).orderBy(desc(requestProviderInvitesTable.sentAt));
  const result = await Promise.all(pending.map(async (inv) => {
    const [request] = await db.select().from(customerRequestsTable).where(eq(customerRequestsTable.id, inv.requestId)).limit(1);
    const [provider] = await db.select().from(providerProfilesTable).where(eq(providerProfilesTable.id, inv.providerId)).limit(1);
    const [settings] = await db.select().from(platformSettingsTable).where(eq(platformSettingsTable.id, "singleton")).limit(1).catch(() => [null]);
    const publicUrl = (settings as any)?.hasiPublicUrl ?? "https://hasiaruba.com";
    const msg = `Hi ${provider?.displayName}, a customer is looking for help with "${request?.title ?? "service"}". View and respond here: ${publicUrl}/provider/invites/${inv.inviteToken}`;
    return { id: inv.id, providerId: inv.providerId, providerName: provider?.displayName, providerWhatsapp: provider?.whatsapp, requestNumber: request?.requestNumber, whatsappMessage: msg, sentAt: inv.sentAt };
  }));
  res.json(result);
});

// PATCH /api/admin/whatsapp-queue/:id/mark-sent
router.patch("/whatsapp-queue/:id/mark-sent", async (req, res) => {
  const [inv] = await db.update(requestProviderInvitesTable).set({ status: "responded" }).where(eq(requestProviderInvitesTable.id, req.params.id)).returning();
  res.json({ status: "sent" });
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

export default router;
