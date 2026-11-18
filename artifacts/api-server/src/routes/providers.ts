import { masked, publicName } from "../lib/customerPrivacy";
import { Router } from "express";
import { Readable } from "stream";
import { currentCategoryId } from "../lib/serviceCategories";
import { db, providerProfilesTable, providerServicesTable, providerAreasTable, reviewsTable, serviceCategoriesTable, arubaAreasTable, providerWorkPhotosTable, providerAgreementsTable, providerInvoiceTemplatesTable } from "@workspace/db";
import { AGREEMENT_VERSION } from "../lib/agreement";
import { eq, and, avg, count, sql, inArray } from "drizzle-orm";
import { requireAuth, type AuthenticatedRequest } from "../lib/auth";
import { generateId } from "../lib/tokens";
import { logAudit } from "../lib/audit";
import { serializeApplicationAnswers } from "../lib/applicationAnswers";
import { getPublicInvoiceLogoUrl } from "../lib/provider-public-invoice-logo";

const router = Router();

async function getProviderPublic(providerId: string) {
  const [profile] = await db.select().from(providerProfilesTable).where(eq(providerProfilesTable.id, providerId)).limit(1);
  if (!profile) return null;
  if (profile.status !== "active" && profile.status !== "active_paused") return null;
  if (profile.isHiddenFromDirectory) return null;

  const [services, areas, statsRows, photos, invoiceTemplates] = await Promise.all([
    db.select({
      id: serviceCategoriesTable.id,
      name: serviceCategoriesTable.name,
      nameEs: serviceCategoriesTable.nameEs,
    })
      .from(providerServicesTable)
      .innerJoin(serviceCategoriesTable, eq(providerServicesTable.categoryId, serviceCategoriesTable.id))
      .where(eq(providerServicesTable.providerId, providerId)),
    db.select({
      id: arubaAreasTable.id,
      name: arubaAreasTable.name,
      nameEs: arubaAreasTable.nameEs,
    })
      .from(providerAreasTable)
      .innerJoin(arubaAreasTable, eq(providerAreasTable.areaId, arubaAreasTable.id))
      .where(eq(providerAreasTable.providerId, providerId)),
    db.select({ avg: avg(reviewsTable.overallRating), count: count() })
      .from(reviewsTable).where(and(eq(reviewsTable.providerId, providerId), eq(reviewsTable.isHidden, false))),
    db.select({ id: providerWorkPhotosTable.id, url: providerWorkPhotosTable.url, caption: providerWorkPhotosTable.caption, mediaType: providerWorkPhotosTable.mediaType })
      .from(providerWorkPhotosTable)
      .where(eq(providerWorkPhotosTable.providerId, providerId))
      .orderBy(providerWorkPhotosTable.createdAt),
    db.select({ logoUrl: providerInvoiceTemplatesTable.logoUrl })
      .from(providerInvoiceTemplatesTable)
      .where(eq(providerInvoiceTemplatesTable.providerId, providerId))
      .limit(1),
  ]);

  const stats = statsRows[0];

  return {
    id: profile.id,
    profileSlug: profile.profileSlug ?? null,
    displayName: publicName(profile.displayName),
    bio: masked(profile.bio),
    logoUrl: profile.logoUrl,
    invoiceLogoUrl: getPublicInvoiceLogoUrl(profile, invoiceTemplates[0]?.logoUrl),
    isCompany: profile.isCompany,
    languages: profile.languages,
    status: profile.status,
    isPaused: profile.isPaused,
    isFoundingProvider: profile.isFoundingProvider,
    foundingJobsRemaining: Math.max(0, 2 - profile.foundingJobsUsed),
    badges: {
      emailVerified: profile.badgeEmailVerified,
      phoneVerified: profile.badgePhoneVerified,
      identityVerified: profile.badgeIdentityVerified,
      businessRegVerified: profile.badgeBusinessRegVerified,
      certificationVerified: profile.badgeCertificationVerified,
      hasiPreferred: profile.badgeHasiPreferred,
    },
    averageRating: stats?.avg ? parseFloat(Number(stats.avg).toFixed(2)) : null,
    reviewCount: stats?.count ?? 0,
    categoriesServed: services,
    areasServed: areas,
    workPhotos: photos.map(p => ({
      id: p.id,
      url: `/api/providers/${providerId}/photos/${p.id}`,
      caption: p.caption,
      mediaType: p.mediaType ?? 'photo',
    })),
    inspectionPolicy: profile.inspectionPolicy,
    quotesFromPhotos: profile.quotesFromPhotos,
  };
}

// GET /api/providers — public directory
router.get("/", async (req, res) => {
  const { categoryId, areaId, page = "1", limit = "20" } = req.query as {
    categoryId?: string; areaId?: string; page?: string; limit?: string;
  };
  const pageNum = Math.max(1, parseInt(page));
  const limitNum = Math.min(50, Math.max(1, parseInt(limit)));
  const offset = (pageNum - 1) * limitNum;

  let providerIds: string[];
  if (categoryId) {
    const rows = await db.select({ pid: providerServicesTable.providerId })
      .from(providerServicesTable).where(eq(providerServicesTable.categoryId, categoryId));
    providerIds = rows.map(r => r.pid);
    if (providerIds.length === 0) { res.json({ providers: [], total: 0, page: pageNum, limit: limitNum }); return; }
  }

  if (areaId) {
    const [areaRows, allArubaRows] = await Promise.all([
      db.select({ pid: providerAreasTable.providerId })
        .from(providerAreasTable).where(eq(providerAreasTable.areaId, areaId)),
      db.select({ id: providerProfilesTable.id })
        .from(providerProfilesTable).where(eq(providerProfilesTable.servesAllAruba, true)),
    ]);
    const areaProviderIds = areaRows.map(r => r.pid);
    const allArubaIds = allArubaRows.map(r => r.id);
    const combined = [...new Set([...areaProviderIds, ...allArubaIds])];
    providerIds = providerIds! ? providerIds.filter(id => combined.includes(id)) : combined;
    if (providerIds.length === 0) { res.json({ providers: [], total: 0, page: pageNum, limit: limitNum }); return; }
  }

  const idFilter = providerIds! ? inArray(providerProfilesTable.id, providerIds) : undefined;
  const whereClause = idFilter
    ? and(eq(providerProfilesTable.status, "active"), eq(providerProfilesTable.isHiddenFromDirectory, false), idFilter)
    : and(eq(providerProfilesTable.status, "active"), eq(providerProfilesTable.isHiddenFromDirectory, false));

  const activeProfiles = await db.select().from(providerProfilesTable)
    .where(whereClause)
    .limit(limitNum).offset(offset);

  const [totalCount] = await db.select({ count: count() }).from(providerProfilesTable)
    .where(whereClause);

  const providers = await Promise.all(activeProfiles.map(p => getProviderPublic(p.id)));
  res.json({ data: providers.filter(Boolean), total: totalCount.count, page: pageNum, limit: limitNum });
});

// GET /api/providers/recent-reviews — latest non-hidden reviews across all providers for the landing page
router.get("/recent-reviews", async (req, res) => {
  const rows = await db
    .select({
      id: reviewsTable.id,
      reviewType: reviewsTable.reviewType,
      overallRating: reviewsTable.overallRating,
      reviewText: reviewsTable.reviewText,
      reviewerFirstName: reviewsTable.reviewerFirstName,
      allowFirstName: reviewsTable.allowFirstName,
      createdAt: reviewsTable.createdAt,
      providerId: reviewsTable.providerId,
      providerName: providerProfilesTable.displayName,
      providerSlug: providerProfilesTable.profileSlug,
    })
    .from(reviewsTable)
    .innerJoin(providerProfilesTable, eq(reviewsTable.providerId, providerProfilesTable.id))
    .where(and(eq(reviewsTable.isHidden, false), sql`${reviewsTable.reviewText} IS NOT NULL AND trim(${reviewsTable.reviewText}) != ''`))
    .orderBy(sql`${reviewsTable.createdAt} DESC`)
    .limit(8);

  res.json({
    reviews: rows.map(r => ({
      id: r.id,
      reviewType: r.reviewType ?? "customer",
      overallRating: r.overallRating,
      reviewText: r.reviewText,
      reviewerFirstName: r.allowFirstName ? r.reviewerFirstName : null,
      createdAt: r.createdAt,
      providerId: r.providerId,
      providerName: r.providerName,
      providerSlug: r.providerSlug,
    })),
  });
});

// GET /api/providers/:id — public profile; :id may be an internal ID or a profileSlug
router.get("/:id", async (req, res) => {
  let provider = await getProviderPublic(req.params.id);
  if (!provider) {
    // Try slug lookup — allows shareable URLs like /providers/johns-cleaning
    const [bySlug] = await db.select({ id: providerProfilesTable.id })
      .from(providerProfilesTable)
      .where(eq(providerProfilesTable.profileSlug, req.params.id))
      .limit(1);
    if (bySlug) provider = await getProviderPublic(bySlug.id);
  }
  if (!provider) { res.status(404).json({ error: "Provider not found" }); return; }
  res.json(provider);
});

// GET /api/providers/:id/invoice-logo — public invoice logo for a visible provider
router.get("/:id/invoice-logo", async (req, res) => {
  let [profile] = await db.select({
    id: providerProfilesTable.id,
    status: providerProfilesTable.status,
    isHiddenFromDirectory: providerProfilesTable.isHiddenFromDirectory,
  })
    .from(providerProfilesTable)
    .where(eq(providerProfilesTable.id, req.params.id))
    .limit(1);

  if (!profile) {
    const [bySlug] = await db.select({
      id: providerProfilesTable.id,
      status: providerProfilesTable.status,
      isHiddenFromDirectory: providerProfilesTable.isHiddenFromDirectory,
    })
      .from(providerProfilesTable)
      .where(eq(providerProfilesTable.profileSlug, req.params.id))
      .limit(1);
    profile = bySlug;
  }

  if (!profile || (profile.status !== "active" && profile.status !== "active_paused") || profile.isHiddenFromDirectory) {
    res.status(404).json({ error: "Provider not found" });
    return;
  }

  const [template] = await db.select({ logoUrl: providerInvoiceTemplatesTable.logoUrl })
    .from(providerInvoiceTemplatesTable)
    .where(eq(providerInvoiceTemplatesTable.providerId, profile.id))
    .limit(1);
  const objectPath = template?.logoUrl;
  if (!getPublicInvoiceLogoUrl(profile, objectPath) || !objectPath) {
    res.status(404).json({ error: "Invoice logo not found" });
    return;
  }

  try {
    const { ObjectStorageService } = await import("../lib/objectStorage");
    const storageSvc = new ObjectStorageService();
    const objectFile = await storageSvc.getObjectEntityFile(objectPath);
    const response = await storageSvc.downloadObject(objectFile);
    res.status(response.status);
    response.headers.forEach((value: string, key: string) => res.setHeader(key, value));
    res.setHeader("Cache-Control", "public, max-age=3600");
    res.setHeader("Content-Disposition", "inline");
    res.setHeader("X-Content-Type-Options", "nosniff");
    if (response.body) {
      const nodeStream = Readable.fromWeb(response.body as ReadableStream<Uint8Array>);
      nodeStream.pipe(res);
    } else {
      res.end();
    }
  } catch {
    res.status(404).json({ error: "Invoice logo not found" });
  }
});

// GET /api/providers/:id/photos/:photoId — public, no auth required
router.get("/:id/photos/:photoId", async (req, res) => {
  const { id: providerId, photoId } = req.params;

  // Verify the provider is publicly visible before serving any photos
  const [profile] = await db.select({ status: providerProfilesTable.status, isHiddenFromDirectory: providerProfilesTable.isHiddenFromDirectory })
    .from(providerProfilesTable)
    .where(eq(providerProfilesTable.id, providerId))
    .limit(1);
  if (!profile || (profile.status !== "active" && profile.status !== "active_paused") || profile.isHiddenFromDirectory) {
    res.status(404).json({ error: "Provider not found" });
    return;
  }

  const [photo] = await db.select()
    .from(providerWorkPhotosTable)
    .where(and(eq(providerWorkPhotosTable.id, photoId), eq(providerWorkPhotosTable.providerId, providerId)))
    .limit(1);
  if (!photo) { res.status(404).json({ error: "Photo not found" }); return; }

  try {
    const { ObjectStorageService } = await import("../lib/objectStorage");
    const storageSvc = new ObjectStorageService();
    const objectFile = await storageSvc.getObjectEntityFile(photo.url);
    const response = await storageSvc.downloadObject(objectFile);
    res.status(response.status);
    response.headers.forEach((value: string, key: string) => res.setHeader(key, value));
    res.setHeader("Cache-Control", "public, max-age=86400");
    res.setHeader("Content-Disposition", "inline");
    res.setHeader("X-Content-Type-Options", "nosniff");
    if (response.body) {
      const nodeStream = Readable.fromWeb(response.body as ReadableStream<Uint8Array>);
      nodeStream.pipe(res);
    } else {
      res.end();
    }
  } catch {
    res.status(404).json({ error: "Photo not found" });
  }
});

// GET /api/providers/:id/reviews
router.get("/:id/reviews", async (req, res) => {
  const reviews = await db.select().from(reviewsTable)
    .where(and(eq(reviewsTable.providerId, req.params.id), eq(reviewsTable.isHidden, false)))
    .orderBy(sql`${reviewsTable.createdAt} DESC`)
    .limit(20);
  const [stats] = await db.select({ avg: avg(reviewsTable.overallRating), count: count() })
    .from(reviewsTable).where(and(eq(reviewsTable.providerId, req.params.id), eq(reviewsTable.isHidden, false)));

  res.json({
    reviews: reviews.map(r => ({
      id: r.id,
      reviewType: r.reviewType ?? "customer",
      overallRating: r.overallRating,
      qualityRating: r.qualityRating,
      communicationRating: r.communicationRating,
      punctualityRating: r.punctualityRating,
      priceAccuracyRating: r.priceAccuracyRating,
      reviewText: r.reviewText,
      reviewerFirstName: r.allowFirstName ? r.reviewerFirstName : null,
      isVerified: r.isVerified,
      providerResponse: r.providerResponse,
      providerResponseAt: r.providerResponseAt,
      createdAt: r.createdAt,
    })),
    averageRating: stats?.avg ? parseFloat(Number(stats.avg).toFixed(2)) : null,
    totalCount: stats?.count ?? 0,
  });
});

/**
 * Who is told about a new provider application: the admin address plus any
 * extra addresses in APPLICATION_NOTIFY_EMAIL (comma-separated).
 */
function applicationNotifyRecipients(adminEmail: string): string[] {
  const extra = (process.env.APPLICATION_NOTIFY_EMAIL ?? "")
    .split(",")
    .map(e => e.trim().toLowerCase())
    .filter(e => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e));
  return [...new Set([adminEmail.toLowerCase(), ...extra])];
}

// POST /api/providers/apply
router.post("/apply", async (req, res) => {
  const body = req.body as {
    email: string; password: string; displayName?: string;
    companyName?: string; legalFirstName?: string; legalLastName?: string;
    bio?: string;
    whatsapp?: string; isCompany?: boolean; legalName?: string;
    preferredLanguage?: string;
    categoriesServed?: string[]; areasServed?: string[];
    minimumCallout?: number; quotesFromPhotos?: boolean; inspectionRequired?: boolean;
    agreementVersion?: string; agreementLanguage?: string;
    applicationAnswers?: unknown;
  };

  // Support both old (displayName) and new (companyName + legalFirstName + legalLastName) shapes
  const resolvedCompanyName = (body.companyName ?? body.displayName ?? "").trim();
  const resolvedLegalFirstName = (body.legalFirstName ?? "").trim();
  const resolvedLegalLastName = (body.legalLastName ?? "").trim();

  if (!body.email || !resolvedCompanyName || !body.password) {
    res.status(400).json({ error: "Email, company name, and password are required" });
    return;
  }
  if (!resolvedLegalFirstName) {
    res.status(400).json({ error: "Legal first name is required" });
    return;
  }
  if (!resolvedLegalLastName) {
    res.status(400).json({ error: "Legal last name is required" });
    return;
  }
  if (body.password.length < 8) {
    res.status(400).json({ error: "Password must be at least 8 characters" });
    return;
  }
  if (body.agreementVersion !== AGREEMENT_VERSION) {
    res.status(400).json({ error: "Agreement acceptance is required to register", currentVersion: AGREEMENT_VERSION });
    return;
  }

  const { providerAccountsTable } = await import("@workspace/db");
  const { createHash } = await import("crypto");
  const existing = await db.select().from(providerAccountsTable).where(eq(providerAccountsTable.email, body.email.toLowerCase())).limit(1);
  if (existing.length > 0) {
    res.status(409).json({ error: "Email already registered" });
    return;
  }

  const salt = process.env.PASSWORD_SALT ?? "hasi-aruba-salt";
  const passwordHash = createHash("sha256").update(`${salt}:${body.password}`).digest("hex");

  const accountId = generateId();
  const profileId = generateId();
  const lang = (body.preferredLanguage === "es" ? "es" : "en") as "en" | "es";

  await db.insert(providerAccountsTable).values({
    id: accountId,
    email: body.email.toLowerCase(),
    passwordHash,
    preferredLanguage: lang,
  });

  await db.insert(providerProfilesTable).values({
    id: profileId,
    accountId,
    displayName: masked(resolvedCompanyName),
    companyName: resolvedCompanyName,
    legalFirstName: resolvedLegalFirstName,
    legalLastName: resolvedLegalLastName,
    bio: body.bio ?? null,
    whatsapp: body.whatsapp ?? null,
    isCompany: body.isCompany ?? false,
    legalName: body.legalName ?? null,
    minimumCallout: body.minimumCallout ?? null,
    quotesFromPhotos: body.quotesFromPhotos ?? false,
    inspectionPolicy: body.inspectionRequired ? "required" : "not_required",
    applicationAnswers: serializeApplicationAnswers(body.applicationAnswers),
    status: "application_submitted",
  });

  if (body.categoriesServed?.length) {
    // An application page opened before the category merge may still send a merged (old) id.
    const served = [...new Set(await Promise.all(body.categoriesServed.map((c: string) => currentCategoryId(c))))];
    await db.insert(providerServicesTable).values(
      served.map(categoryId => ({ id: generateId(), providerId: profileId, categoryId }))
    );
  }
  if (body.areasServed?.length) {
    await db.insert(providerAreasTable).values(
      body.areasServed.map(areaId => ({ id: generateId(), providerId: profileId, areaId }))
    );
  }

  // Record immutable agreement acceptance
  await db.insert(providerAgreementsTable).values({
    id: generateId(),
    providerId: profileId,
    agreementVersion: body.agreementVersion ?? AGREEMENT_VERSION,
    language: lang,
    ipAddress: req.ip ?? null,
  });

  await logAudit({ actor: body.email, action: "provider_apply", entityType: "provider", entityId: profileId, description: `New provider application: ${resolvedCompanyName}` });
  // The admin bell as well as the email (an application never waits on an inbox only).
  void import("../lib/providerApplications").then((m) => m.notifyApplication({ id: profileId, name: resolvedCompanyName }, "new")).catch(() => {});

  // Send emails (non-fatal)
  const { sendEmail, providerApplicationConfirmation, adminNewApplicationNotification } = await import("../lib/email");
  const { platformSettingsTable } = await import("@workspace/db");
  const [settings] = await db.select().from(platformSettingsTable).where(eq(platformSettingsTable.id, "singleton")).limit(1).catch(() => [null]);
  const publicUrl = (settings as any)?.hasiPublicUrl ?? "https://hasiaruba.com";
  const adminEmail = process.env.ADMIN_EMAIL ?? "admin@hasiaruba.com";

  sendEmail({
    to: body.email.toLowerCase(),
    subject: lang === "es" ? "Solicitud de proveedor recibida — Hasi Aruba" : "Provider application received — Hasi Aruba",
    html: providerApplicationConfirmation(lang, resolvedCompanyName),
  }).catch(() => {});

  for (const to of applicationNotifyRecipients(adminEmail)) {
    sendEmail({
      to,
      subject: `New provider application: ${resolvedCompanyName}`,
      html: adminNewApplicationNotification(resolvedCompanyName, body.email.toLowerCase(), `${publicUrl}/admin/providers`),
    }).catch(() => {});
  }

  // Return a JWT so the provider can log in immediately
  const { signToken } = await import("../lib/auth");
  const token = signToken({ sub: accountId, role: "provider", email: body.email.toLowerCase(), providerId: profileId });

  res.status(201).json({ token, role: "provider", providerId: profileId, displayName: resolvedCompanyName });
});

// POST /api/providers/complete-application — for Google-registered providers completing the form
router.post("/complete-application", requireAuth("provider"), async (req, res) => {
  const auth = (req as AuthenticatedRequest).auth;
  const body = req.body as {
    whatsapp?: string; bio?: string;
    isCompany?: boolean; legalName?: string;
    companyName?: string; legalFirstName?: string; legalLastName?: string;
    preferredLanguage?: string;
    categoriesServed?: string[]; areasServed?: string[];
    minimumCallout?: number; quotesFromPhotos?: boolean; inspectionRequired?: boolean;
    agreementVersion?: string;
    applicationAnswers?: unknown;
  };

  // Find existing profile in application_incomplete status
  const [profile] = await db
    .select()
    .from(providerProfilesTable)
    .where(eq(providerProfilesTable.accountId, auth.sub))
    .limit(1);

  if (!profile) {
    res.status(404).json({ error: "Provider profile not found" });
    return;
  }
  if (profile.status !== "application_incomplete") {
    res.status(409).json({ error: "Application already submitted" });
    return;
  }
  if (body.agreementVersion !== AGREEMENT_VERSION) {
    res.status(400).json({ error: "Agreement acceptance is required to register", currentVersion: AGREEMENT_VERSION });
    return;
  }

  const lang = (body.preferredLanguage === "es" ? "es" : "en") as "en" | "es";

  const completeCompanyName = (body.companyName ?? "").trim() || profile.companyName || profile.displayName;
  const completeLegalFirstName = (body.legalFirstName ?? "").trim() || profile.legalFirstName || "";
  const completeLegalLastName = (body.legalLastName ?? "").trim() || profile.legalLastName || "";

  // All three identity fields are required to complete an application
  if (!completeCompanyName) {
    res.status(400).json({ error: "companyName (company or business name) is required" });
    return;
  }
  if (!completeLegalFirstName) {
    res.status(400).json({ error: "legalFirstName is required" });
    return;
  }
  if (!completeLegalLastName) {
    res.status(400).json({ error: "legalLastName is required" });
    return;
  }

  await db
    .update(providerProfilesTable)
    .set({
      displayName: completeCompanyName,
      companyName: completeCompanyName,
      legalFirstName: completeLegalFirstName,
      legalLastName: completeLegalLastName,
      bio: body.bio ?? null,
      whatsapp: body.whatsapp ?? null,
      isCompany: body.isCompany ?? false,
      legalName: body.legalName ?? null,
      minimumCallout: body.minimumCallout ?? null,
      quotesFromPhotos: body.quotesFromPhotos ?? false,
      inspectionPolicy: body.inspectionRequired ? "required" : "not_required",
      applicationAnswers: serializeApplicationAnswers(body.applicationAnswers),
      status: "application_submitted",
    })
    .where(eq(providerProfilesTable.id, profile.id));

  // Update preferred language on account
  const { providerAccountsTable: acctTable } = await import("@workspace/db");
  await db.update(acctTable).set({ preferredLanguage: lang }).where(eq(acctTable.id, auth.sub));

  if (body.categoriesServed?.length) {
    await db
      .delete(providerServicesTable)
      .where(eq(providerServicesTable.providerId, profile.id));
    await db.insert(providerServicesTable).values(
      body.categoriesServed.map((categoryId) => ({
        id: generateId(),
        providerId: profile.id,
        categoryId,
      }))
    );
  }
  if (body.areasServed?.length) {
    await db.delete(providerAreasTable).where(eq(providerAreasTable.providerId, profile.id));
    await db.insert(providerAreasTable).values(
      body.areasServed.map((areaId) => ({ id: generateId(), providerId: profile.id, areaId }))
    );
  }

  // Record immutable agreement acceptance
  await db.insert(providerAgreementsTable).values({
    id: generateId(),
    providerId: profile.id,
    agreementVersion: body.agreementVersion ?? AGREEMENT_VERSION,
    language: lang,
    ipAddress: req.ip ?? null,
  });

  await logAudit({
    actor: auth.email,
    actorRole: "provider",
    action: "provider_apply",
    entityType: "provider",
    entityId: profile.id,
    description: `Provider application completed (Google sign-in): ${profile.displayName}`,
  });
  void import("../lib/providerApplications").then((m) => m.notifyApplication({ id: profile.id, name: profile.displayName }, "new")).catch(() => {});

  // Send confirmation emails (non-fatal)
  const { sendEmail, providerApplicationConfirmation, adminNewApplicationNotification } =
    await import("../lib/email");
  const { platformSettingsTable } = await import("@workspace/db");
  const [settings] = await db
    .select()
    .from(platformSettingsTable)
    .where(eq(platformSettingsTable.id, "singleton"))
    .limit(1)
    .catch(() => [null]);
  const publicUrl = (settings as Record<string, unknown>)?.hasiPublicUrl ?? "https://hasiaruba.com";
  const adminEmail = process.env.ADMIN_EMAIL ?? "admin@hasiaruba.com";

  sendEmail({
    to: auth.email,
    subject:
      lang === "es"
        ? "Solicitud de proveedor recibida — Hasi Aruba"
        : "Provider application received — Hasi Aruba",
    html: providerApplicationConfirmation(lang, profile.displayName),
  }).catch(() => {});

  for (const to of applicationNotifyRecipients(adminEmail)) {
    sendEmail({
      to,
      subject: `New provider application: ${profile.displayName}`,
      html: adminNewApplicationNotification(
        profile.displayName,
        auth.email,
        `${publicUrl}/admin/providers`
      ),
    }).catch(() => {});
  }

  res.json({ success: true, providerId: profile.id, displayName: profile.displayName });
});

export default router;
