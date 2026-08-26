import { describe, expect, it } from "vitest";
import { calculateRuleFee, hashStatementShareToken } from "../lib/providerFeeSettlement.js";
import { providerSettlementPaidEmail, providerSettlementPaymentRequestEmail } from "../lib/email.js";

describe("provider fee settlement safeguards", () => {
  it("calculates the Lucha/Coolair rule from labour only", () => {
    expect(calculateRuleFee(200, 50)).toBe(100);
    expect(calculateRuleFee(99.99, 50)).toBe(50);
    // Materials never enter the calculation; callers only supply labour.
    expect(calculateRuleFee(0, 50)).toBe(0);
  });

  it("does not expose a share token in storage", () => {
    const token = "a".repeat(64);
    expect(hashStatementShareToken(token)).not.toBe(token);
    expect(hashStatementShareToken(token)).toHaveLength(64);
  });

  it("uses a scoped share link for payment requests and provider portal for paid confirmations", () => {
    const payment = providerSettlementPaymentRequestEmail(
      "Coolair", "HS-2026-0001", 100, "https://hasi.test/api/statements/share/token", "https://pay.test/1",
    );
    expect(payment).toContain("/api/statements/share/token");
    const paid = providerSettlementPaidEmail("Coolair", "HS-2026-0001", "https://hasi.test/provider/statements");
    expect(paid).toContain("/provider/statements");
    expect(paid).not.toContain("/api/statements/share/");
  });
});