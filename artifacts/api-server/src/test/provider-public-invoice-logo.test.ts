import { describe, expect, it } from "vitest";
import { getPublicInvoiceLogoUrl } from "../lib/provider-public-invoice-logo";

const visibleProvider = {
  id: "provider-123",
  status: "active",
  isHiddenFromDirectory: false,
};

describe("public provider invoice logos", () => {
  it("returns the narrow public route for a visible provider with a stored invoice logo", () => {
    expect(getPublicInvoiceLogoUrl(visibleProvider, "/objects/invoice-logo.png"))
      .toBe("/api/providers/provider-123/invoice-logo");
  });

  it("does not expose a route when the invoice logo is missing", () => {
    expect(getPublicInvoiceLogoUrl(visibleProvider, null)).toBeNull();
  });

  it.each([
    { status: "pending", isHiddenFromDirectory: false },
    { status: "rejected", isHiddenFromDirectory: false },
    { status: "active", isHiddenFromDirectory: true },
  ])("does not expose hidden or inactive providers", ({ status, isHiddenFromDirectory }) => {
    expect(getPublicInvoiceLogoUrl(
      { ...visibleProvider, status, isHiddenFromDirectory },
      "/objects/invoice-logo.png",
    )).toBeNull();
  });

  it.each([
    "https://example.com/private-logo.png",
    "/storage/invoice-logo/private-logo.png",
    "objects/missing-leading-slash.png",
    "/objects",
  ])("rejects an unauthorized object path: %s", (objectPath) => {
    expect(getPublicInvoiceLogoUrl(visibleProvider, objectPath)).toBeNull();
  });
});