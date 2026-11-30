import { describe, expect, it } from "vitest";
import {
  invoiceWorkLines,
  parseDirectWorkLines,
  validateDirectWorkLines,
} from "../lib/directInvoiceReconciliation.js";

describe("validateDirectWorkLines", () => {
  it("accepts no work lines", () => {
    expect(validateDirectWorkLines(undefined, 375)).toEqual({ ok: true, lines: [] });
    expect(validateDirectWorkLines([], 375)).toEqual({ ok: true, lines: [] });
  });

  it("accepts lines that add up to the labour amount", () => {
    const result = validateDirectWorkLines(
      [{ label: " Troubleshooting ", amount: 100 }, { label: "Installation", amount: 275 }],
      375,
    );
    expect(result).toEqual({
      ok: true,
      lines: [{ label: "Troubleshooting", amount: 100 }, { label: "Installation", amount: 275 }],
    });
  });

  it("tolerates cent rounding", () => {
    const result = validateDirectWorkLines(
      [{ label: "AC 1", amount: 33.33 }, { label: "AC 2", amount: 33.33 }, { label: "AC 3", amount: 33.34 }],
      100,
    );
    expect(result.ok).toBe(true);
  });

  it("rejects lines that do not add up to the labour amount", () => {
    const result = validateDirectWorkLines([{ label: "AC 1", amount: 100 }], 375);
    expect(result).toEqual({ ok: false, error: "The work lines must add up to the labour amount" });
  });

  it("rejects a line without a description or without a price", () => {
    expect(validateDirectWorkLines([{ label: "", amount: 375 }], 375).ok).toBe(false);
    expect(validateDirectWorkLines([{ label: "Installation", amount: 0 }], 0).ok).toBe(false);
    expect(validateDirectWorkLines([{ label: "Installation", amount: -5 }], -5).ok).toBe(false);
  });

  it("rejects bad shapes and too many lines", () => {
    expect(validateDirectWorkLines("nope", 1).ok).toBe(false);
    const many = Array.from({ length: 31 }, (_, i) => ({ label: `Unit ${i}`, amount: 1 }));
    expect(validateDirectWorkLines(many, 31).ok).toBe(false);
  });
});

describe("invoiceWorkLines", () => {
  const stored = JSON.stringify([{ label: "Troubleshooting", amount: 100 }, { label: "Installation", amount: 275 }]);

  it("prints the lines when they match the invoiced labour", () => {
    expect(invoiceWorkLines(stored, 375)).toEqual([
      { label: "Troubleshooting", amount: 100 },
      { label: "Installation", amount: 275 },
    ]);
  });

  it("leaves them off when the invoiced labour differs (agreed price or override)", () => {
    expect(invoiceWorkLines(stored, 300)).toBeUndefined();
  });

  it("handles empty and malformed data", () => {
    expect(invoiceWorkLines("[]", 375)).toBeUndefined();
    expect(invoiceWorkLines(null, 375)).toBeUndefined();
    expect(invoiceWorkLines("not json", 375)).toBeUndefined();
    expect(parseDirectWorkLines(JSON.stringify([{ label: "", amount: 5 }, { label: "ok", amount: 5 }])))
      .toEqual([{ label: "ok", amount: 5 }]);
  });
});
