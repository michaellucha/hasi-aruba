import { describe, it, expect } from "vitest";
import { calculateDirectFee, calculateDirectBreakdown } from "../lib/pricing";

describe("calculateDirectFee — tier examples from spec", () => {
  const cases: [number, number, string][] = [
    [35,   3.50,  "Direct 10% (min AWG 3)"],
    [50,   5.00,  "Direct 10% (min AWG 3)"],
    [75,   7.50,  "Direct AWG 7.50 flat"],
    [100,  7.50,  "Direct AWG 7.50 flat"],
    [150, 11.25,  "Direct 7.5%"],
    [700, 50.00,  "Direct 7.5% — capped at AWG 50"],
  ];

  it.each(cases)("AWG %s → fee AWG %s (%s)", (labour, expectedFee, expectedLabel) => {
    const { fee, tierLabel } = calculateDirectFee(labour);
    expect(fee).toBe(expectedFee);
    expect(tierLabel).toBe(expectedLabel);
  });
});

describe("calculateDirectFee — boundary values", () => {
  it("AWG 0 → minimum AWG 3", () => {
    const { fee } = calculateDirectFee(0);
    expect(fee).toBe(3);
  });

  it("AWG 30 → 10% = AWG 3 (minimum)", () => {
    // 30 * 0.10 = 3.00 — exactly at the minimum
    expect(calculateDirectFee(30).fee).toBe(3);
  });

  it("AWG 74.99 → still tier 1, fee AWG 7.50", () => {
    // 74.99 * 0.10 = 7.499 → rounds to 7.50
    expect(calculateDirectFee(74.99).fee).toBe(7.50);
  });

  it("AWG 149.99 → still flat AWG 7.50", () => {
    expect(calculateDirectFee(149.99).fee).toBe(7.50);
  });

  it("AWG 150 → first percentage tier, AWG 11.25", () => {
    expect(calculateDirectFee(150).fee).toBe(11.25);
  });

  it("AWG 666.67 → hits cap (7.5% of 666.67 ≈ 50.00)", () => {
    // 666.67 * 0.075 = 50.00025 → capped at 50
    const { fee, tierLabel } = calculateDirectFee(666.67);
    expect(fee).toBe(50);
    expect(tierLabel).toBe("Direct 7.5% — capped at AWG 50");
  });

  it("AWG 666.66 → just below cap (7.5% of 666.66 = 49.9995 → 50.00)", () => {
    // rounds to exactly 50 — still capped path is fine, fee === 50
    expect(calculateDirectFee(666.66).fee).toBe(50);
  });

  it("AWG 600 → 7.5% = AWG 45 (no cap)", () => {
    const { fee, tierLabel } = calculateDirectFee(600);
    expect(fee).toBe(45);
    expect(tierLabel).toBe("Direct 7.5%");
  });
});

describe("calculateDirectFee — override with materials: fee excludes materials", () => {
  it("labour AWG 100 + materials AWG 50: fee is AWG 7.50 (labour-only), not based on AWG 150 total", () => {
    // Simulate what the approval route does:
    // Provider submitted labour=100, materials=50.
    // Admin overrides labour to 80; materials still come from breakdown.
    const adjustedLabourAmount = 80;
    const materialsTotal = 50;
    const finalApprovedAmount = adjustedLabourAmount + materialsTotal; // 130 — what the client pays

    const { fee } = calculateDirectFee(adjustedLabourAmount); // fee on labour only
    expect(fee).toBe(7.50); // AWG 75–149 flat tier

    // Confirm the fee would be different (and wrong) if applied to the combined total
    const wrongFee = calculateDirectFee(finalApprovedAmount).fee;
    expect(wrongFee).toBe(7.50); // same tier here, but the principle matters at tier boundaries

    // Demonstrate the contract: at a boundary where it matters
    const labourAtBoundary = 149;          // still flat AWG 7.50
    const materialsAtBoundary = 10;        // would push total to 159 → 7.5% = AWG 11.93
    expect(calculateDirectFee(labourAtBoundary).fee).toBe(7.50);
    expect(calculateDirectFee(labourAtBoundary + materialsAtBoundary).fee).toBe(
      Math.round(159 * 0.075 * 100) / 100  // AWG 11.93 — wrong if applied to total
    );
    // Correct: fee on labour 149 = AWG 7.50; materials are not included in the fee base
    expect(calculateDirectFee(labourAtBoundary).fee).not.toBe(
      calculateDirectFee(labourAtBoundary + materialsAtBoundary).fee
    );
  });

  it("non-override path: fee on labour AWG 75, materials AWG 200 ignored", () => {
    // Labour AWG 75, materials AWG 200: fee is AWG 7.50, not based on total AWG 275
    const labourForFee = 75;
    const materialsTotal = 200;
    const { fee } = calculateDirectFee(labourForFee);
    expect(fee).toBe(7.50);
    // Wrong fee if materials were included
    expect(calculateDirectFee(labourForFee + materialsTotal).fee).toBe(
      Math.round(275 * 0.075 * 100) / 100 // AWG 20.63
    );
    expect(fee).not.toBe(calculateDirectFee(labourForFee + materialsTotal).fee);
  });
});

describe("calculateDirectBreakdown — founding discount", () => {
  it("non-founding provider: full fee is amountDueToHasi", () => {
    const b = calculateDirectBreakdown(150);
    expect(b.hasiFee).toBe(11.25);
    expect(b.foundingDiscount).toBe(0);
    expect(b.amountDueToHasi).toBe(11.25);
    expect(b.providerEarnings).toBe(150 - 11.25);
    expect(b.isFoundingProvider).toBe(false);
  });

  it("founding provider with jobs remaining: full discount", () => {
    const b = calculateDirectBreakdown(150, {
      isFoundingProvider: true,
      foundingJobsUsed: 0,
      foundingJobsAllowed: 2,
      foundingProviderEnabled: true,
    });
    expect(b.hasiFee).toBe(11.25);
    expect(b.foundingDiscount).toBe(11.25);
    expect(b.amountDueToHasi).toBe(0);
    expect(b.foundingJobsRemaining).toBe(2);
  });

  it("founding provider with no jobs remaining: no discount", () => {
    const b = calculateDirectBreakdown(150, {
      isFoundingProvider: true,
      foundingJobsUsed: 2,
      foundingJobsAllowed: 2,
      foundingProviderEnabled: true,
    });
    expect(b.foundingDiscount).toBe(0);
    expect(b.amountDueToHasi).toBe(11.25);
    expect(b.foundingJobsRemaining).toBe(0);
  });

  it("founding disabled: no discount even if jobs remain", () => {
    const b = calculateDirectBreakdown(150, {
      isFoundingProvider: true,
      foundingJobsUsed: 0,
      foundingJobsAllowed: 2,
      foundingProviderEnabled: false,
    });
    expect(b.foundingDiscount).toBe(0);
    expect(b.amountDueToHasi).toBe(11.25);
  });

  it("tierLabel is propagated to breakdown", () => {
    expect(calculateDirectBreakdown(75).tierLabel).toBe("Direct AWG 7.50 flat");
    expect(calculateDirectBreakdown(700).tierLabel).toBe("Direct 7.5% — capped at AWG 50");
  });
});
