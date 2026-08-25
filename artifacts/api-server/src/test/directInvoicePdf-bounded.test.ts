import { describe, expect, it } from "vitest";
import { generateInvoicePdf, type InvoicePdfData } from "../lib/directInvoicePdf.js";

describe("generateInvoicePdf — bounded invoice summaries", () => {
  it("does not lay out an oversized completion narrative in full", async () => {
    const pdf = await generateInvoicePdf({
      companyName: "Test Provider",
      invoiceNumber: "INV-TEST-001",
      invoiceDate: "2026-08-25",
      currency: "AWG",
      clientOrgName: "Test Client",
      clientFinanceEmail: "finance@example.test",
      language: "en",
      lineItems: [{
        assignmentNumber: "HD-TEST-001",
        propertyName: "Test Property",
        serviceDate: "2026-08-25",
        description: `${"Completed repair work and verified operation. ".repeat(3_000)}Final verification completed.`,
        labourAmount: 100,
        materialsAmount: 0,
        amount: 100,
      }],
      labourSubtotal: 100,
      materialsSubtotal: 0,
      subtotal: 100,
      taxAmount: 0,
      totalAmount: 100,
    } satisfies InvoicePdfData);

    expect(Buffer.isBuffer(pdf)).toBe(true);
    expect(pdf.length).toBeGreaterThan(1_000);
    expect(pdf.length).toBeLessThan(50_000);
  });
});