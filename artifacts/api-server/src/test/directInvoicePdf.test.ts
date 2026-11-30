/**
 * Tests for directInvoicePdf.ts layout correctness.
 *
 * These tests guard against two classes of regression that have been caught
 * visually in the past:
 *   1. Column overlap — amount strings (e.g. "AWG 200.00") bleeding into the
 *      description column when a long description pushes row height up.
 *   2. Vertical mis-alignment — single-value columns (labour, materials, total)
 *      not centring within the row, causing them to drift outside their row.
 *
 * Strategy: generate real PDFs via pdfkit, extract the text with pdf-parse,
 * then assert:
 *   - Every expected string is present.
 *   - Every amount string appears *exactly* the expected number of times
 *     (duplication indicates the value was rendered into two columns).
 *   - Key structural labels (LABOUR, MATERIALS, TOTAL) appear exactly once per
 *     table header (or twice if the table spans two pages).
 */

import { describe, it, expect } from "vitest";
import { createRequire } from "module";
import {
  generateInvoicePdf,
  type InvoicePdfData,
  type InvoiceLineItem,
} from "../lib/directInvoicePdf.js";

const require = createRequire(import.meta.url);
// pdf-parse v2 is a CommonJS module loaded via createRequire.
// The v2 API uses a class: new PDFParse({ data: buffer }).getText()
const { PDFParse } = require("pdf-parse") as {
  PDFParse: new (opts: { data: Buffer; verbosity?: number }) => {
    getText(): Promise<{ text: string }>;
  };
};

// ─── Fixtures ────────────────────────────────────────────────────────────────

const BASE_INVOICE: Omit<InvoicePdfData, "lineItems" | "labourSubtotal" | "materialsSubtotal" | "subtotal" | "taxAmount" | "totalAmount"> = {
  companyName: "Test Provider BV",
  contactPerson: "Jane Doe",
  invoiceNumber: "INV-2024-001",
  invoiceDate: "2024-01-15",
  currency: "AWG",
  clientOrgName: "Hasi Properties NV",
  clientFinanceEmail: "finance@hasi.aw",
  language: "en",
};

/** Build a complete InvoicePdfData from one or more line items. */
function buildInvoice(items: InvoiceLineItem[]): InvoicePdfData {
  const labourSubtotal = items.reduce((s, i) => s + i.labourAmount, 0);
  const materialsSubtotal = items.reduce((s, i) => s + i.materialsAmount, 0);
  const subtotal = labourSubtotal + materialsSubtotal;
  const taxAmount = 0;
  return {
    ...BASE_INVOICE,
    lineItems: items,
    labourSubtotal,
    materialsSubtotal,
    subtotal,
    taxAmount,
    totalAmount: subtotal + taxAmount,
  };
}

const SHORT_ITEM: InvoiceLineItem = {
  assignmentNumber: "DA-0001",
  propertyName: "Sunrise Villa",
  serviceDate: "2024-01-10",
  serviceCategory: "General Maintenance",
  description: "Fixed leaking tap.",
  labourAmount: 75,
  materialsAmount: 25,
  amount: 100,
};

const LONG_ITEM: InvoiceLineItem = {
  assignmentNumber: "DA-0002",
  propertyName: "Ocean Breeze Apartment",
  serviceDate: "2024-01-12",
  serviceCategory: "General Maintenance",
  description:
    "Performed a comprehensive inspection and repair of the entire plumbing " +
    "system throughout the property. Replaced two corroded gate valves under " +
    "the kitchen sink, re-sealed the bathroom shower tray, and cleared a " +
    "partial blockage in the main drain. All work carried out to code and " +
    "tested before sign-off. Customer was present and confirmed satisfaction " +
    "with the completed repairs.",
  labourAmount: 200,
  materialsAmount: 80,
  amount: 280,
};

/** Extract text from a PDF buffer using pdf-parse v2. */
async function extractText(pdfBuffer: Buffer): Promise<string> {
  const parser = new PDFParse({ data: pdfBuffer, verbosity: 0 });
  const result = await parser.getText();
  return result.text;
}

/**
 * Normalize extracted PDF text: collapse all whitespace sequences (including
 * newlines introduced by word-wrap) into a single space so multi-word phrases
 * that happen to land across a line boundary can still be found with a simple
 * `includes` / `indexOf` check.
 */
function normalizeText(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/**
 * Count non-overlapping occurrences of `needle` in `haystack`.
 * Case-sensitive.
 */
function countOccurrences(haystack: string, needle: string): number {
  let count = 0;
  let pos = 0;
  while ((pos = haystack.indexOf(needle, pos)) !== -1) {
    count++;
    pos += needle.length;
  }
  return count;
}

// ─── Tests ────────────────────────────────────────────────────────────────────

describe("generateInvoicePdf — short description", () => {
  it("generates a non-empty PDF buffer", async () => {
    const pdf = await generateInvoicePdf(buildInvoice([SHORT_ITEM]));
    expect(Buffer.isBuffer(pdf)).toBe(true);
    expect(pdf.length).toBeGreaterThan(1000);
  });

  it("contains all expected structural text", async () => {
    const pdf = await generateInvoicePdf(buildInvoice([SHORT_ITEM]));
    const text = await extractText(pdf);

    expect(text).toContain("INV-2024-001");
    expect(text).toContain("Test Provider BV");
    expect(text).toContain("Hasi Properties NV");
    expect(text).toContain("DA-0001");
    expect(text).toContain("Sunrise Villa");
    expect(text).toContain("Fixed leaking tap");
  });

  it("amount strings appear the correct number of times — no column bleed", async () => {
    const pdf = await generateInvoicePdf(buildInvoice([SHORT_ITEM]));
    const text = await extractText(pdf);

    // Labour (75.00): line item + subtotal row = 2 occurrences
    expect(countOccurrences(text, "AWG 75.00")).toBe(2);

    // Materials (25.00): line item + subtotal row = 2 occurrences
    expect(countOccurrences(text, "AWG 25.00")).toBe(2);

    // Total (100.00): line item + invoice total row = 2 occurrences
    expect(countOccurrences(text, "AWG 100.00")).toBe(2);
  });

  it("table header labels each appear exactly once", async () => {
    const pdf = await generateInvoicePdf(buildInvoice([SHORT_ITEM]));
    const text = await extractText(pdf);

    // Header is only drawn once for a single-page invoice
    expect(countOccurrences(text, "LABOUR")).toBe(1);
    expect(countOccurrences(text, "MATERIALS")).toBe(1);
  });
});

describe("generateInvoicePdf — long multi-sentence description", () => {
  it("generates a non-empty PDF buffer", async () => {
    const pdf = await generateInvoicePdf(buildInvoice([LONG_ITEM]));
    expect(Buffer.isBuffer(pdf)).toBe(true);
    expect(pdf.length).toBeGreaterThan(1000);
  });

  it("contains the full description text", async () => {
    const pdf = await generateInvoicePdf(buildInvoice([LONG_ITEM]));
    // normalizeText collapses newlines introduced by word-wrap so multi-word
    // phrases that span a line break are still found by a simple includes check.
    const text = normalizeText(await extractText(pdf));

    // Spot-check a unique phrase from the middle of the long description
    expect(text).toContain("corroded gate valves");
    expect(text).toContain("Ocean Breeze Apartment");
    expect(text).toContain("DA-0002");
  });

  it("amount strings appear the correct number of times — no column bleed from tall row", async () => {
    const pdf = await generateInvoicePdf(buildInvoice([LONG_ITEM]));
    const text = await extractText(pdf);

    // Labour (200.00): line item cell + Labour subtotal row = 2
    expect(countOccurrences(text, "AWG 200.00")).toBe(2);

    // Materials (80.00): line item cell + Materials subtotal row = 2
    expect(countOccurrences(text, "AWG 80.00")).toBe(2);

    // Total (280.00): line item cell + INVOICE TOTAL row = 2
    expect(countOccurrences(text, "AWG 280.00")).toBe(2);
  });

  it("table header labels each appear exactly once", async () => {
    const pdf = await generateInvoicePdf(buildInvoice([LONG_ITEM]));
    const text = await extractText(pdf);

    expect(countOccurrences(text, "LABOUR")).toBe(1);
    expect(countOccurrences(text, "MATERIALS")).toBe(1);
  });
});

describe("generateInvoicePdf — mixed short and long items in one invoice", () => {
  it("generates a PDF containing both items", async () => {
    const pdf = await generateInvoicePdf(buildInvoice([SHORT_ITEM, LONG_ITEM]));
    const text = normalizeText(await extractText(pdf));

    expect(text).toContain("DA-0001");
    expect(text).toContain("DA-0002");
    expect(text).toContain("Fixed leaking tap");
    // Multi-word phrase that word-wraps in the PDF; normalizeText collapses newlines
    expect(text).toContain("corroded gate valves");
  });

  it("combined totals are correct and appear exactly the right number of times", async () => {
    // labourSubtotal = 75 + 200 = 275; materialsSubtotal = 25 + 80 = 105; total = 380
    const pdf = await generateInvoicePdf(buildInvoice([SHORT_ITEM, LONG_ITEM]));
    const text = await extractText(pdf);

    // AWG 275.00 appears only in the Labour subtotal row (once)
    expect(countOccurrences(text, "AWG 275.00")).toBe(1);

    // AWG 105.00 appears only in the Materials subtotal row (once)
    expect(countOccurrences(text, "AWG 105.00")).toBe(1);

    // AWG 380.00 appears only in the INVOICE TOTAL row (once)
    expect(countOccurrences(text, "AWG 380.00")).toBe(1);
  });

  it("per-item amounts are not duplicated across columns", async () => {
    const pdf = await generateInvoicePdf(buildInvoice([SHORT_ITEM, LONG_ITEM]));
    const text = await extractText(pdf);

    // AWG 75.00 (short item labour) appears once as a line item only
    // (subtotal is 275.00, so 75.00 only comes from the table row)
    expect(countOccurrences(text, "AWG 75.00")).toBe(1);

    // AWG 200.00 (long item labour) appears once as a line item only
    expect(countOccurrences(text, "AWG 200.00")).toBe(1);
  });

  it("table header LABOUR/MATERIALS labels appear exactly once", async () => {
    const pdf = await generateInvoicePdf(buildInvoice([SHORT_ITEM, LONG_ITEM]));
    const text = await extractText(pdf);

    expect(countOccurrences(text, "LABOUR")).toBe(1);
    expect(countOccurrences(text, "MATERIALS")).toBe(1);
  });
});

describe("generateInvoicePdf — long service category name does not overlap description", () => {
  const LONG_CAT_ITEM: InvoiceLineItem = {
    assignmentNumber: "DA-0010",
    propertyName: "Palm Beach Estate",
    serviceDate: "2024-02-01",
    serviceCategory: "General Handyman & Maintenance",
    description: "Replaced broken door handle and patched wall above entrance.",
    labourAmount: 120,
    materialsAmount: 30,
    amount: 150,
  };

  it("generates a non-empty PDF buffer with a long category name", async () => {
    const pdf = await generateInvoicePdf(buildInvoice([LONG_CAT_ITEM]));
    expect(Buffer.isBuffer(pdf)).toBe(true);
    expect(pdf.length).toBeGreaterThan(1000);
  });

  it("description text is present and amounts are not duplicated when category wraps", async () => {
    const pdf = await generateInvoicePdf(buildInvoice([LONG_CAT_ITEM]));
    const text = normalizeText(await extractText(pdf));

    // Both the category and the description must appear
    expect(text).toContain("GENERAL HANDYMAN");
    expect(text).toContain("Replaced broken door handle");

    // Amounts: line item + subtotal row = 2 each
    expect(countOccurrences(text, "AWG 120.00")).toBe(2); // labour
    expect(countOccurrences(text, "AWG 30.00")).toBe(2);  // materials
    expect(countOccurrences(text, "AWG 150.00")).toBe(2); // total
  });

  it("table header labels appear exactly once", async () => {
    const pdf = await generateInvoicePdf(buildInvoice([LONG_CAT_ITEM]));
    const text = await extractText(pdf);
    expect(countOccurrences(text, "LABOUR")).toBe(1);
    expect(countOccurrences(text, "MATERIALS")).toBe(1);
  });
});

describe("generateInvoicePdf — description text does not bleed into amount columns", () => {
  it("amount strings are not mixed into the description text in the raw text stream", async () => {
    // Layout regression guard: if amounts were incorrectly rendered at the
    // description column's X coordinate, pdf-parse would emit them immediately
    // adjacent to the description text in the raw stream.
    //
    // Strategy: locate a short word that only appears inside the long description
    // ("re-sealed") and verify that none of the item amount strings appear within
    // the 40 characters immediately before or after that anchor.
    //
    // Note: the duplicate-count tests already catch this regression numerically.
    // This test adds a positional sanity check using the raw (non-normalised) text.
    const pdf = await generateInvoicePdf(buildInvoice([LONG_ITEM]));
    const text = await extractText(pdf);

    // "re-sealed" is a single token that cannot be split by word-wrap and is
    // unique to the description text (not present in any amount or label).
    const anchor = "re-sealed";
    const anchorIdx = text.indexOf(anchor);
    expect(anchorIdx).toBeGreaterThan(-1);

    // Inspect a 40-char window centred on the anchor word.
    const windowStart = Math.max(0, anchorIdx - 10);
    const windowEnd = anchorIdx + anchor.length + 30;
    const window = text.slice(windowStart, windowEnd);

    expect(window).not.toContain("AWG 280.00");
    expect(window).not.toContain("AWG 200.00");
    expect(window).not.toContain("AWG 80.00");
  });
});

describe("generateInvoicePdf — provider work lines split the labour", () => {
  const AC_ITEM: InvoiceLineItem = {
    assignmentNumber: "DA-0020",
    propertyName: "Gold Coast Villa",
    serviceDate: "2026-11-28",
    serviceCategory: "Air Conditioning",
    description: "Troubleshot the AC unit and installed a new AC unit.",
    labourAmount: 375,
    materialsAmount: 0,
    amount: 375,
    workLines: [
      { label: "Troubleshooting", amount: 100 },
      { label: "Installation", amount: 275 },
    ],
  };

  it("prints each work line with its price under the description", async () => {
    const pdf = await generateInvoicePdf(buildInvoice([AC_ITEM]));
    const text = normalizeText(await extractText(pdf));
    expect(text).toContain("Labour: Troubleshooting");
    expect(text).toContain("Labour: Installation");
    expect(countOccurrences(text, "AWG 100.00")).toBe(1);
    expect(countOccurrences(text, "AWG 275.00")).toBe(1);
    // Labour column + labour subtotal + row total + invoice total: unchanged by the split.
    expect(countOccurrences(text, "AWG 375.00")).toBeGreaterThanOrEqual(3);
  });
});
