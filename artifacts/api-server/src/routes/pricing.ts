import { Router } from "express";
import { db, pricingTiersTable } from "@workspace/db";
import { asc, eq } from "drizzle-orm";
import { requireAuth } from "../lib/auth";
import { generateId } from "../lib/tokens";
import {
  calculatePricingBreakdown,
  calculateClientPriceFromDesiredNet,
  type PricingTierConfig,
} from "../lib/pricing";

const router = Router();

async function getDbTiers(): Promise<PricingTierConfig[]> {
  const rows = await db.select().from(pricingTiersTable).orderBy(asc(pricingTiersTable.sortOrder));
  if (rows.length === 0) return [];
  return rows.map(r => ({
    minAwg: r.minAwg,
    maxAwg: r.maxAwg ?? null,
    feeType: r.feeType as "flat" | "percentage",
    feeValue: r.feeValue,
    sortOrder: r.sortOrder,
  }));
}

// POST /api/pricing/calculate
router.post("/calculate", async (req, res) => {
  const {
    mode,
    clientPrice,
    desiredProviderNet,
    isFoundingProvider = false,
    foundingJobsUsed = 0,
    foundingJobsAllowed = 2,
    foundingProviderEnabled = true,
  } = req.body as {
    mode: "client_price" | "desired_net";
    clientPrice?: number;
    desiredProviderNet?: number;
    isFoundingProvider?: boolean;
    foundingJobsUsed?: number;
    foundingJobsAllowed?: number;
    foundingProviderEnabled?: boolean;
  };

  const dbTiers = await getDbTiers();

  let resolvedClientPrice: number;
  if (mode === "desired_net") {
    if (!desiredProviderNet || desiredProviderNet <= 0) {
      res.status(400).json({ error: "desiredProviderNet required for mode=desired_net" });
      return;
    }
    resolvedClientPrice = calculateClientPriceFromDesiredNet(desiredProviderNet, dbTiers);
  } else {
    if (!clientPrice || clientPrice <= 0) {
      res.status(400).json({ error: "clientPrice required for mode=client_price" });
      return;
    }
    resolvedClientPrice = clientPrice;
  }

  const breakdown = calculatePricingBreakdown(resolvedClientPrice, dbTiers, 500, {
    isFoundingProvider,
    foundingJobsUsed,
    foundingJobsAllowed,
    foundingProviderEnabled,
  });

  res.json(breakdown);
});

// GET /api/pricing/tiers
router.get("/tiers", async (_req, res) => {
  const tiers = await db.select().from(pricingTiersTable).orderBy(asc(pricingTiersTable.sortOrder));
  res.json(tiers);
});

// Admin: update pricing tiers (replace all)
router.put("/tiers", requireAuth("admin"), async (req, res) => {
  const { tiers } = req.body as { tiers: Array<{ minAwg: number; maxAwg?: number; feeType: string; feeValue: number; sortOrder: number }> };
  if (!Array.isArray(tiers)) { res.status(400).json({ error: "tiers array required" }); return; }

  await db.delete(pricingTiersTable);
  const rows = tiers.map(t => ({
    id: generateId(),
    minAwg: t.minAwg,
    maxAwg: t.maxAwg ?? null,
    feeType: t.feeType,
    feeValue: t.feeValue,
    sortOrder: t.sortOrder,
  }));
  const inserted = await db.insert(pricingTiersTable).values(rows).returning();
  res.json(inserted);
});

export default router;
