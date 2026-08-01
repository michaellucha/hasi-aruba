import { Router } from "express";
import { db, platformSettingsTable, emailOutboxTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { requireAuth } from "../lib/auth";

const router = Router();

// GET /api/settings
router.get("/", async (_req, res) => {
  const [settings] = await db.select().from(platformSettingsTable).where(eq(platformSettingsTable.id, "singleton")).limit(1);
  if (!settings) {
    // Return defaults
    res.json({
      hasiWhatsappNumber: "+2975000000",
      hasiSupportEmail: "support@hasiaruba.com",
      hasiPublicUrl: "https://hasiaruba.com",
      billingCutoffDay: 26,
      invoiceGenerationFeeAwg: 1.0,
      foundingProviderEnabled: true,
      foundingProviderFreeJobs: 2,
      preferredProviderEarlyAccessMinutes: 30,
    });
    return;
  }
  res.json(settings);
});

// PATCH /api/admin/settings
router.patch("/", requireAuth("admin"), async (req, res) => {
  const existing = await db.select().from(platformSettingsTable).where(eq(platformSettingsTable.id, "singleton")).limit(1);
  if (existing.length === 0) {
    // Insert
    const [inserted] = await db.insert(platformSettingsTable).values({ id: "singleton", ...req.body }).returning();
    res.json(inserted);
  } else {
    const [updated] = await db.update(platformSettingsTable).set(req.body).where(eq(platformSettingsTable.id, "singleton")).returning();
    res.json(updated);
  }
});

// GET /api/admin/email-outbox
router.get("/email-outbox", requireAuth("admin", "staff"), async (_req, res) => {
  const emails = await db.select().from(emailOutboxTable).orderBy(emailOutboxTable.createdAt);
  res.json(emails);
});

export default router;
