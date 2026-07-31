import { Router } from "express";
import { db, providerProfilesTable, providerServicesTable, providerAreasTable, requestProviderInvitesTable, providerResponsesTable, customerRequestsTable, jobsTable, jobStatusHistoryTable, reviewsTable, invoicesTable, invoiceSequenceTable, monthlyStatementsTable, statementItemsTable, providerFeeEntriesTable, requestStatusHistoryTable, platformSettingsTable } from "@workspace/db";
import { eq, and, desc, sql, avg, count, sum } from "drizzle-orm";
import { requireAuth, type AuthenticatedRequest } from "../lib/auth";
import { generateId, generateSecureToken } from "../lib/tokens";
import { calculatePricingBreakdown } from "../lib/pricing";
import { sendEmail, completionConfirmationEmail } from "../lib/email";
import { logAudit } from "../lib/audit";

const router = Router();

// All provider routes require provider auth
router.use(requireAuth("provider"));

function providerId(req: Express.Request): string {
  return (req as AuthenticatedRequest).auth.providerId ?? "";
}

// GET /api/provider/me — dashboard overview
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
  }
  const [updated] = await db.select().from(providerProfilesTable).where(eq(providerProfilesTable.id, pid)).limit(1);
  res.json(updated);
});

// GET /api/provider/invites
router.get("/invites", async (req, res) => {
  const pid = providerId(req);
  const invites = await db.select().from(requestProviderInvitesTable)
    .where(eq(requestProviderInvitesTable.providerId, pid))
    .orderBy(desc(requestProviderInvitesTable.sentAt));
  res.json(invites);
});

// GET /api/provider/invites/:token
router.get("/invites/:token", async (req, res) => {
  const pid = providerId(req);
  const [invite] = await db.select().from(requestProviderInvitesTable).where(eq(requestProviderInvitesTable.inviteToken, req.params.token)).limit(1);
  if (!invite || invite.providerId !== pid) { res.status(404).json({ error: "Invite not found" }); return; }
  const [request] = await db.select().from(customerRequestsTable).where(eq(customerRequestsTable.id, invite.requestId)).limit(1);
  res.json({ ...invite, request: request ? {
    requestNumber: request.requestNumber, title: request.title, description: request.description,
    categoryId: request.categoryId, areaId: request.areaId, preferredDate: request.preferredDate,
    isFlexibleDate: request.isFlexibleDate, isUrgent: request.isUrgent, hasAccess: request.hasAccess,
    inspectionAccepted: request.inspectionAccepted, budgetAwg: request.budgetAwg,
  } : null });
});

// POST /api/provider/invites/:token/respond
router.post("/invites/:token/respond", async (req, res) => {
  const pid = providerId(req);
  const [invite] = await db.select().from(requestProviderInvitesTable).where(eq(requestProviderInvitesTable.inviteToken, req.params.token)).limit(1);
  if (!invite || invite.providerId !== pid) { res.status(404).json({ error: "Invite not found" }); return; }
  if (invite.status !== "pending") { res.status(400).json({ error: "Invite already responded" }); return; }

  const body = req.body as { responseType: "quote" | "inspection" | "decline" | "clarification"; [key: string]: unknown };

  const responseId = generateId();
  await db.insert(providerResponsesTable).values({
    id: responseId,
    requestId: invite.requestId,
    providerId: pid,
    inviteId: invite.id,
    responseType: body.responseType,
    status: "submitted",
    quoteTitle: (body.quoteTitle as string) ?? null,
    lineItemsJson: body.lineItemsJson ? JSON.stringify(body.lineItemsJson) : "[]",
    totalClientPrice: body.totalClientPrice as number ?? null,
    whatsIncluded: body.whatsIncluded as string ?? null,
    whatsExcluded: body.whatsExcluded as string ?? null,
    earliestAvailability: body.earliestAvailability as string ?? null,
    estimatedDuration: body.estimatedDuration as string ?? null,
    paymentTerms: body.paymentTerms as string ?? null,
    depositRequired: body.depositRequired as number ?? null,
    warrantyInfo: body.warrantyInfo as string ?? null,
    quoteExpiresAt: body.quoteExpiresAt as string ?? null,
    providerNotes: body.providerNotes as string ?? null,
    inspectionType: body.inspectionType as string ?? null,
    inspectionFee: body.inspectionFee as number ?? null,
    clarificationMessage: body.clarificationMessage as string ?? null,
    declineReason: body.declineReason as string ?? null,
  });

  await db.update(requestProviderInvitesTable).set({ status: "responded" }).where(eq(requestProviderInvitesTable.id, invite.id));

  res.status(201).json({ responseId, message: "Response submitted" });
});

// GET /api/provider/responses
router.get("/responses", async (req, res) => {
  const pid = providerId(req);
  const responses = await db.select().from(providerResponsesTable).where(eq(providerResponsesTable.providerId, pid)).orderBy(desc(providerResponsesTable.createdAt));
  res.json(responses);
});

// GET /api/provider/jobs
router.get("/jobs", async (req, res) => {
  const pid = providerId(req);
  const { status } = req.query as { status?: string };
  const whereClause = status
    ? and(eq(jobsTable.providerId, pid), eq(jobsTable.status, status))
    : eq(jobsTable.providerId, pid);
  const jobs = await db.select().from(jobsTable).where(whereClause).orderBy(desc(jobsTable.createdAt));
  res.json(jobs);
});

// GET /api/provider/jobs/:id
router.get("/jobs/:id", async (req, res) => {
  const pid = providerId(req);
  const [job] = await db.select().from(jobsTable).where(and(eq(jobsTable.id, req.params.id), eq(jobsTable.providerId, pid))).limit(1);
  if (!job) { res.status(404).json({ error: "Job not found" }); return; }
  const [request] = await db.select().from(customerRequestsTable).where(eq(customerRequestsTable.id, job.requestId)).limit(1);
  const history = await db.select().from(jobStatusHistoryTable).where(eq(jobStatusHistoryTable.jobId, job.id)).orderBy(jobStatusHistoryTable.createdAt);
  res.json({ ...job, request: request ? { requestNumber: request.requestNumber, title: request.title, categoryId: request.categoryId, areaId: request.areaId } : null, statusHistory: history });
});

// PATCH /api/provider/jobs/:id/status
router.patch("/jobs/:id/status", async (req, res) => {
  const pid = providerId(req);
  const { status, notes } = req.body as { status: string; notes?: string };
  const [job] = await db.select().from(jobsTable).where(and(eq(jobsTable.id, req.params.id), eq(jobsTable.providerId, pid))).limit(1);
  if (!job) { res.status(404).json({ error: "Job not found" }); return; }
  await db.update(jobsTable).set({ status }).where(eq(jobsTable.id, job.id));
  await db.insert(jobStatusHistoryTable).values({ id: generateId(), jobId: job.id, status, notes, changedBy: pid });
  res.json({ status, message: "Status updated" });
});

// POST /api/provider/jobs/:id/complete
router.post("/jobs/:id/complete", async (req, res) => {
  const pid = providerId(req);
  const body = req.body as { finalPrice: number; completionNotes?: string; warrantyInfo?: string };
  const [job] = await db.select().from(jobsTable).where(and(eq(jobsTable.id, req.params.id), eq(jobsTable.providerId, pid))).limit(1);
  if (!job) { res.status(404).json({ error: "Job not found" }); return; }
  const [request] = await db.select().from(customerRequestsTable).where(eq(customerRequestsTable.id, job.requestId)).limit(1);
  if (!request) { res.status(404).json({ error: "Request not found" }); return; }

  const confirmationToken = generateSecureToken();
  await db.update(customerRequestsTable).set({ status: "completion_pending", confirmationToken }).where(eq(customerRequestsTable.id, request.id));
  await db.update(jobsTable).set({ status: "completion_pending", finalPrice: body.finalPrice, completionNotes: body.completionNotes, warrantyInfo: body.warrantyInfo }).where(eq(jobsTable.id, job.id));
  await db.insert(requestStatusHistoryTable).values({ id: generateId(), requestId: request.id, status: "completion_pending", changedBy: pid });

  const [profile] = await db.select().from(providerProfilesTable).where(eq(providerProfilesTable.id, pid)).limit(1);
  const [settings] = await db.select().from(platformSettingsTable).where(eq(platformSettingsTable.id, "singleton")).limit(1).catch(() => [null]);
  const publicUrl = (settings as any)?.hasiPublicUrl ?? "https://hasiaruba.com";
  const lang = request.preferredLanguage as "en" | "es";
  const confirmUrl = `${publicUrl}/confirm/${confirmationToken}`;
  const html = completionConfirmationEmail(lang, request.requestNumber, profile?.displayName ?? "Provider", body.finalPrice, confirmUrl);
  await sendEmail({ to: request.email, subject: lang === "es" ? "Confirma que el trabajo fue completado" : "Confirm work completion", html });

  res.json({ message: "Completion submitted, customer notified", confirmationToken });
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
  const entries = await db.select().from(providerFeeEntriesTable)
    .where(and(eq(providerFeeEntriesTable.providerId, pid), eq(providerFeeEntriesTable.isBilled, false)));
  const totalPending = entries.reduce((sum, e) => sum + e.amountAwg, 0);
  const allEntries = await db.select().from(providerFeeEntriesTable).where(eq(providerFeeEntriesTable.providerId, pid)).orderBy(desc(providerFeeEntriesTable.createdAt));
  res.json({ pendingBalanceAwg: Math.round(totalPending * 100) / 100, feeEntries: allEntries });
});

// GET /api/provider/statements
router.get("/statements", async (req, res) => {
  const pid = providerId(req);
  const statements = await db.select().from(monthlyStatementsTable).where(eq(monthlyStatementsTable.providerId, pid)).orderBy(desc(monthlyStatementsTable.createdAt));
  res.json(statements);
});

export default router;
