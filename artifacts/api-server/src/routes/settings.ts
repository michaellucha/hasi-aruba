import { Router } from "express";
import { db, platformSettingsTable, emailOutboxTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { requireAuth } from "../lib/auth";

const router = Router();

const EDITABLE_SETTING_FIELDS = [
  "hasiWhatsappNumber",
  "hasiSupportEmail",
  "hasiPublicUrl",
  "billingCutoffDay",
  "foundingProviderEnabled",
  "foundingProviderFreeJobs",
  "preferredProviderEarlyAccessMinutes",
  "maxActiveInvitations",
  "targetValidOptions",
  "assistEnabled",
  "assistJobEnabled",
  "assistProviderEnabled",
  "assistCompletionEnabled",
  "assistTranslationEnabled",
] as const;

function getSettingsUpdates(input: unknown): Record<string, string | number | boolean> {
  if (!input || typeof input !== "object" || Array.isArray(input)) return {};
  const body = input as Record<string, unknown>;
  const updates: Record<string, string | number | boolean> = {};

  for (const field of EDITABLE_SETTING_FIELDS) {
    const value = body[field];
    if (value === undefined) continue;

    if (["hasiWhatsappNumber", "hasiSupportEmail", "hasiPublicUrl"].includes(field)) {
      if (typeof value !== "string") throw new Error(`${field} must be text`);
      updates[field] = value.trim();
      continue;
    }

    if ([
      "foundingProviderEnabled",
      "assistEnabled",
      "assistJobEnabled",
      "assistProviderEnabled",
      "assistCompletionEnabled",
      "assistTranslationEnabled",
    ].includes(field)) {
      if (typeof value !== "boolean") throw new Error(`${field} must be true or false`);
      updates[field] = value;
      continue;
    }

    if (!Number.isInteger(value)) throw new Error(`${field} must be a whole number`);
    updates[field] = value as number;
  }

  return updates;
}

// GET /api/settings
router.get("/", requireAuth("admin"), async (_req, res) => {
  const [settings] = await db.select().from(platformSettingsTable).where(eq(platformSettingsTable.id, "singleton")).limit(1);
  if (!settings) {
    // Return defaults
    res.json({
      hasiWhatsappNumber: "+2975000000",
      hasiSupportEmail: "support@hasiaruba.com",
      hasiPublicUrl: "https://hasiaruba.com",
      billingCutoffDay: 26,
      foundingProviderEnabled: true,
      foundingProviderFreeJobs: 2,
      preferredProviderEarlyAccessMinutes: 30,
    });
    return;
  }
  res.json(settings);
});

// PATCH /api/settings
router.patch("/", requireAuth("admin"), async (req, res) => {
  try {
    const updates = getSettingsUpdates(req.body);
    if (Object.keys(updates).length === 0) {
      res.status(400).json({ error: "Provide at least one setting to update" });
      return;
    }

    const existing = await db.select().from(platformSettingsTable).where(eq(platformSettingsTable.id, "singleton")).limit(1);
    if (existing.length === 0) {
      const [inserted] = await db.insert(platformSettingsTable).values({ id: "singleton", ...updates }).returning();
      res.json(inserted);
      return;
    }

    const [updated] = await db.update(platformSettingsTable).set(updates).where(eq(platformSettingsTable.id, "singleton")).returning();
    res.json(updated);
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : "Could not save settings" });
  }
});

// GET /api/admin/email-outbox
router.get("/email-outbox", requireAuth("admin", "staff"), async (_req, res) => {
  const emails = await db.select().from(emailOutboxTable).orderBy(emailOutboxTable.createdAt);
  res.json(emails);
});

export default router;
