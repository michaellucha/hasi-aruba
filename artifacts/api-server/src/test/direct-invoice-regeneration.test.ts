import { describe, expect, it } from "vitest";
import { Readable } from "node:stream";
import {
  ADMIN_DIRECT_INVOICE_REGEN_STATUSES,
  ADMIN_INVOICE_FINALIZATION_STALE_MS,
  PROVIDER_DIRECT_INVOICE_REGEN_STATUSES,
  finishInvoiceRegeneration,
  getActiveProofPageUrl,
  isAdminInvoiceFinalizationStale,
  getStoredInvoiceFinancials,
  mapWithRegenerationConcurrency,
  startInvoiceRegeneration,
  withRegenerationTimeout,
} from "../lib/directInvoiceRegeneration.js";
import { ObjectStorageService } from "../lib/objectStorage.js";
import { generateWorkReportPdf } from "../lib/directInvoicePdf.js";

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

  it("rejects a duplicate regeneration for the same invoice until the first one finishes", () => {
    const invoiceId = "invoice-regeneration-lock-test";
    finishInvoiceRegeneration(invoiceId);

    expect(startInvoiceRegeneration(invoiceId)).toBe(true);
    expect(startInvoiceRegeneration(invoiceId)).toBe(false);

    finishInvoiceRegeneration(invoiceId);
    expect(startInvoiceRegeneration(invoiceId)).toBe(true);
    finishInvoiceRegeneration(invoiceId);
  });

  it("fails a stalled regeneration operation instead of waiting indefinitely", async () => {
    await expect(withRegenerationTimeout(
      new Promise<never>(() => {}),
      5,
      "Object storage download",
    )).rejects.toThrow("Object storage download timed out");
  });

  it("treats missing or expired finalization attempts as recoverable", () => {
    const now = Date.now();
    expect(isAdminInvoiceFinalizationStale(null, now)).toBe(true);
    expect(isAdminInvoiceFinalizationStale(
      new Date(now - ADMIN_INVOICE_FINALIZATION_STALE_MS + 1),
      now,
    )).toBe(false);
    expect(isAdminInvoiceFinalizationStale(
      new Date(now - ADMIN_INVOICE_FINALIZATION_STALE_MS),
      now,
    )).toBe(true);
  });

  it("keeps the property heading on the first job page", async () => {
    const pdf = await generateWorkReportPdf({
      invoiceType: "general_maintenance",
      providerCompanyName: "Provider",
      clientOrgName: "Client",
      invoiceNumber: "INV-1",
      invoiceDate: "2026-08-25",
      currency: "AWG",
      jobs: [{
        assignmentNumber: "A-1",
        propertyName: "One Property",
        serviceDate: "2026-08-25",
        description: "Completed work",
        breakdownItems: [],
        completionPhotoBuffers: [],
      }],
    });

    const pageCount = (pdf.toString("latin1").match(/\/Type \/Page\b/g) ?? []).length;
    expect(pageCount).toBe(2);
  });

  it("limits media preparation concurrency while preserving invoice-job order", async () => {
    let active = 0;
    let maximumActive = 0;
    const result = await mapWithRegenerationConcurrency([1, 2, 3], 1, async value => {
      active += 1;
      maximumActive = Math.max(maximumActive, active);
      await Promise.resolve();
      active -= 1;
      return value * 2;
    });

    expect(maximumActive).toBe(1);
    expect(result).toEqual([2, 4, 6]);
  });

  it("admin finalization prepares at most three jobs' media at once, in invoice-job order", async () => {
    const { ADMIN_FINALIZE_MEDIA_CONCURRENCY } = await import("../lib/directInvoiceAdmin.js");
    expect(ADMIN_FINALIZE_MEDIA_CONCURRENCY).toBe(3);
    let active = 0;
    let maximumActive = 0;
    const result = await mapWithRegenerationConcurrency([1, 2, 3, 4, 5, 6, 7], ADMIN_FINALIZE_MEDIA_CONCURRENCY, async value => {
      active += 1;
      maximumActive = Math.max(maximumActive, active);
      await new Promise(r => setTimeout(r, 5 * (8 - value)));
      active -= 1;
      return value * 2;
    });
    expect(maximumActive).toBe(3);
    expect(result).toEqual([2, 4, 6, 8, 10, 12, 14]);
  });

  it("stops a media stream when it exceeds the regeneration byte budget", async () => {
    const file = {
      getMetadata: async () => [{ size: "4" }],
      createReadStream: () => Readable.from([Buffer.from("abc"), Buffer.from("def")]),
    };

    await expect(new ObjectStorageService().downloadFileToBuffer(file as never, {
      maxBytes: 5,
      timeoutMs: 100,
    })).rejects.toThrow("regeneration limit");
  });
});