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

// Admin: update pricing tiers (replace all) — atomic, validated
router.put("/tiers", requireAuth("admin"), async (req, res) => {
  const { tiers } = req.body as { tiers: Array<{ minAwg: number; maxAwg?: number | null; feeType: string; feeValue: number; sortOrder: number }> };
  if (!Array.isArray(tiers) || tiers.length === 0) {
    res.status(400).json({ error: "tiers array must be non-empty" }); return;
  }

  // Validate each tier
  for (let i = 0; i < tiers.length; i++) {
    const t = tiers[i];
    if (!["flat", "percentage"].includes(t.feeType)) {
      res.status(400).json({ error: `Tier ${i + 1}: feeType must be 'flat' or 'percentage'` }); return;
    }
    if (!isFinite(t.feeValue) || t.feeValue < 0) {
      res.status(400).json({ error: `Tier ${i + 1}: feeValue must be a non-negative number` }); return;
    }
    if (!isFinite(t.minAwg) || t.minAwg < 0) {
      res.status(400).json({ error: `Tier ${i + 1}: minAwg must be a non-negative number` }); return;
    }
    if (t.maxAwg != null) {
      if (!isFinite(t.maxAwg) || t.maxAwg <= t.minAwg) {
        res.status(400).json({ error: `Tier ${i + 1}: maxAwg must be greater than minAwg` }); return;
      }
    }
    if (t.feeType === "percentage" && t.feeValue > 100) {
      res.status(400).json({ error: `Tier ${i + 1}: percentage feeValue cannot exceed 100` }); return;
    }
  }

  // Sort by minAwg to validate ranges
  const sorted = [...tiers].sort((a, b) => a.minAwg - b.minAwg);

  // Exactly one terminal tier (no maxAwg)
  const openEnded = sorted.filter(t => t.maxAwg == null);
  if (openEnded.length !== 1) {
    res.status(400).json({ error: "Exactly one tier must have no upper bound (the top tier)" }); return;
  }
  // Terminal tier must be last
  if (sorted[sorted.length - 1].maxAwg != null) {
    res.status(400).json({ error: "The open-ended tier must have the highest minAwg" }); return;
  }

  // Check for gaps or overlaps between consecutive tiers
  for (let i = 0; i < sorted.length - 1; i++) {
    const curr = sorted[i];
    const next = sorted[i + 1];
    if (curr.maxAwg == null) {
      res.status(400).json({ error: "Only the last tier can have no upper bound" }); return;
    }
    if (Math.abs(curr.maxAwg - next.minAwg) > 0.001) {
      res.status(400).json({
        error: `Gap or overlap between tiers: tier ending at ${curr.maxAwg} and tier starting at ${next.minAwg}`,
      }); return;
    }
  }

  // Atomic replace: delete then insert inside a transaction
  const rows = tiers.map((t, i) => ({
    id: generateId(),
    minAwg: t.minAwg,
    maxAwg: t.maxAwg ?? null,
    feeType: t.feeType,
    feeValue: t.feeValue,
    sortOrder: t.sortOrder ?? i,
  }));

  const inserted = await db.transaction(async (tx) => {
    await tx.delete(pricingTiersTable);
    return tx.insert(pricingTiersTable).values(rows).returning();
  });

  res.json(inserted);
});

export default router;
