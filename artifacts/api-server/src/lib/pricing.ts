/**
 * Hasi Aruba Pricing Engine
 * Server-side only — never expose raw fee logic to clients.
 * All amounts in AWG, rounded to 2 decimal places.
 */

export interface PricingTierConfig {
  minAwg: number;
  maxAwg: number | null;
  feeType: "flat" | "percentage";
  feeValue: number;
  sortOrder: number;
}

export interface PricingBreakdown {
  clientPrice: number;
  hasiFee: number;
  providerEarnings: number;
  foundingDiscount: number;
  amountDueToHasi: number;
  isFoundingProvider: boolean;
  foundingJobsRemaining: number;
  tierLabel: string;
}

export interface FoundingProviderContext {
  isFoundingProvider: boolean;
  foundingJobsUsed: number;
  foundingJobsAllowed: number;
  foundingProviderEnabled: boolean;
}

const DEFAULT_TIERS: PricingTierConfig[] = [
  { minAwg: 0, maxAwg: 149.99, feeType: "flat", feeValue: 10, sortOrder: 1 },
  { minAwg: 150, maxAwg: 299.99, feeType: "flat", feeValue: 15, sortOrder: 2 },
  { minAwg: 300, maxAwg: 999.99, feeType: "percentage", feeValue: 10, sortOrder: 3 },
  { minAwg: 1000, maxAwg: 2499.99, feeType: "percentage", feeValue: 7.5, sortOrder: 4 },
  { minAwg: 2500, maxAwg: null, feeType: "percentage", feeValue: 5, sortOrder: 5 },
];

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function getTier(clientPrice: number, tiers: PricingTierConfig[]): PricingTierConfig | null {
  const sorted = [...tiers].sort((a, b) => a.sortOrder - b.sortOrder);
  for (const tier of sorted) {
    const inMin = clientPrice >= tier.minAwg;
    const inMax = tier.maxAwg === null || clientPrice <= tier.maxAwg;
    if (inMin && inMax) return tier;
  }
  return null;
}

function getTierLabel(tier: PricingTierConfig): string {
  if (tier.feeType === "flat") return `AWG ${tier.feeValue.toFixed(2)} flat fee`;
  return `${tier.feeValue}% of client price`;
}

export function calculateFeeFromClientPrice(
  clientPrice: number,
  tiers: PricingTierConfig[] = DEFAULT_TIERS,
  feeCap: number = 500
): { fee: number; tierLabel: string } {
  const tier = getTier(clientPrice, tiers);
  if (!tier) return { fee: 0, tierLabel: "No tier" };

  let fee: number;
  if (tier.feeType === "flat") {
    fee = tier.feeValue;
  } else {
    fee = (clientPrice * tier.feeValue) / 100;
    // Apply cap only for the highest tier (maxAwg = null)
    if (tier.maxAwg === null && fee > feeCap) {
      fee = feeCap;
    }
  }
  return { fee: round2(fee), tierLabel: getTierLabel(tier) };
}

/**
 * Mode B: given desired provider net earnings, calculate the minimum client price.
 * Correctly handles tier boundaries.
 */
export function calculateClientPriceFromDesiredNet(
  desiredNet: number,
  tiers: PricingTierConfig[] = DEFAULT_TIERS,
  feeCap: number = 500
): number {
  const sorted = [...tiers].sort((a, b) => a.sortOrder - b.sortOrder);

  for (const tier of sorted) {
    let clientPrice: number;
    if (tier.feeType === "flat") {
      clientPrice = desiredNet + tier.feeValue;
    } else {
      // clientPrice - (clientPrice * pct/100) = desiredNet
      // clientPrice * (1 - pct/100) = desiredNet
      // clientPrice = desiredNet / (1 - pct/100)
      const pct = tier.feeValue / 100;
      clientPrice = desiredNet / (1 - pct);
      // Check fee cap
      const fee = clientPrice * pct;
      if (tier.maxAwg === null && fee > feeCap) {
        // Fee is capped, so clientPrice = desiredNet + feeCap
        clientPrice = desiredNet + feeCap;
      }
    }
    clientPrice = round2(clientPrice);

    // Verify this client price actually lands in this tier
    const checkTier = getTier(clientPrice, tiers);
    if (checkTier === tier) {
      return clientPrice;
    }
  }

  // Fallback: highest tier
  const lastTier = sorted[sorted.length - 1];
  if (lastTier.feeType === "percentage") {
    const pct = lastTier.feeValue / 100;
    return round2(desiredNet / (1 - pct));
  }
  return round2(desiredNet + lastTier.feeValue);
}

export function calculatePricingBreakdown(
  clientPrice: number,
  tiers: PricingTierConfig[] = DEFAULT_TIERS,
  feeCap: number = 500,
  founding: FoundingProviderContext = {
    isFoundingProvider: false,
    foundingJobsUsed: 0,
    foundingJobsAllowed: 2,
    foundingProviderEnabled: true,
  }
): PricingBreakdown {
  const { fee, tierLabel } = calculateFeeFromClientPrice(clientPrice, tiers, feeCap);
  const providerEarnings = round2(clientPrice - fee);

  const jobsRemaining = Math.max(0, founding.foundingJobsAllowed - founding.foundingJobsUsed);
  const isEligibleForDiscount =
    founding.isFoundingProvider &&
    founding.foundingProviderEnabled &&
    jobsRemaining > 0;

  const foundingDiscount = isEligibleForDiscount ? fee : 0;
  const amountDueToHasi = round2(fee - foundingDiscount);

  return {
    clientPrice: round2(clientPrice),
    hasiFee: fee,
    providerEarnings,
    foundingDiscount,
    amountDueToHasi,
    isFoundingProvider: founding.isFoundingProvider,
    foundingJobsRemaining: jobsRemaining,
    tierLabel,
  };
}

export { DEFAULT_TIERS };

// ── Hasi Direct Fee ───────────────────────────────────────────────────────────
// Applied to labour only (never materials, receipts, expenses, or tax).
//
//  < AWG 75   → 10% of labour, minimum AWG 3
//  AWG 75–149 → AWG 7.50 flat
//  ≥ AWG 150  → 7.5% of labour, maximum AWG 50

const DIRECT_FEE_CAP = 50;

export function calculateDirectFee(labourAwg: number): { fee: number; tierLabel: string } {
  if (labourAwg < 75) {
    const raw = labourAwg * 0.10;
    const fee = round2(Math.max(raw, 3));
    return { fee, tierLabel: "Direct 10% (min AWG 3)" };
  }
  if (labourAwg < 150) {
    return { fee: 7.50, tierLabel: "Direct AWG 7.50 flat" };
  }
  const raw = labourAwg * 0.075;
  const capped = raw > DIRECT_FEE_CAP;
  const fee = round2(Math.min(raw, DIRECT_FEE_CAP));
  return { fee, tierLabel: capped ? "Direct 7.5% — capped at AWG 50" : "Direct 7.5%" };
}

/**
 * Full Direct breakdown including founding-provider discount.
 * `labourAwg` is the fee base — pass labour only, not materials.
 */
export function calculateDirectBreakdown(
  labourAwg: number,
  founding: FoundingProviderContext = {
    isFoundingProvider: false,
    foundingJobsUsed: 0,
    foundingJobsAllowed: 2,
    foundingProviderEnabled: true,
  }
): PricingBreakdown {
  const { fee, tierLabel } = calculateDirectFee(labourAwg);
  const providerEarnings = round2(labourAwg - fee);

  const jobsRemaining = Math.max(0, founding.foundingJobsAllowed - founding.foundingJobsUsed);
  const isEligibleForDiscount =
    founding.isFoundingProvider &&
    founding.foundingProviderEnabled &&
    jobsRemaining > 0;

  const foundingDiscount = isEligibleForDiscount ? fee : 0;
  const amountDueToHasi = round2(fee - foundingDiscount);

  return {
    clientPrice: round2(labourAwg),
    hasiFee: fee,
    providerEarnings,
    foundingDiscount,
    amountDueToHasi,
    isFoundingProvider: founding.isFoundingProvider,
    foundingJobsRemaining: jobsRemaining,
    tierLabel,
  };
}
