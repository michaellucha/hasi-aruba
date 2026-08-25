import { describe, expect, it } from "vitest";
import {
  ADMIN_DIRECT_INVOICE_REGEN_STATUSES,
  PROVIDER_DIRECT_INVOICE_REGEN_STATUSES,
  getActiveProofPageUrl,
  getStoredInvoiceFinancials,
} from "../lib/directInvoiceRegeneration.js";

describe("Direct invoice PDF regeneration safeguards", () => {
  it("keeps the already-issued financial values instead of recalculating them", () => {
    const issuedFinancials = getStoredInvoiceFinancials({
      subtotal: 140,
      taxAmount: 0,
      totalAmount: 140,
    });

    expect(issuedFinancials).toEqual({
      subtotal: 140,
      taxAmount: 0,
      totalAmount: 140,
    });
  });

  it("can recover missing subtotal data without changing a stored total", () => {
    expect(getStoredInvoiceFinancials({
      subtotal: null,
      taxAmount: 10,
      totalAmount: 125,
    })).toEqual({
      subtotal: 115,
      taxAmount: 10,
      totalAmount: 125,
    });
  });

  it("permits paid re-exports for admins but not providers", () => {
    expect(ADMIN_DIRECT_INVOICE_REGEN_STATUSES).toContain("paid");
    expect(PROVIDER_DIRECT_INVOICE_REGEN_STATUSES).not.toContain("paid");
  });

  it("omits proof links when access has been revoked or does not exist", () => {
    expect(getActiveProofPageUrl("https://hasiaruba.com", "assignment", null)).toBeUndefined();
    expect(getActiveProofPageUrl("https://hasiaruba.com", "invoice", undefined)).toBeUndefined();
    expect(getActiveProofPageUrl("https://hasiaruba.com", "invoice", "active-token"))
      .toBe("https://hasiaruba.com/proof/invoice/active-token");
  });
});