/** How providers write amounts on WhatsApp (price after the work, receipts, quotes). */
import { describe, expect, it } from "vitest";
import { parseAwg } from "../lib/whatsapp/bot/util.js";

describe("parseAwg", () => {
  it("reads the usual ways of writing florins", () => {
    for (const s of ["150", "AWG 150", "awg150", "Afl. 150", "afl 150", "ƒ150", "150 florin", "150 florins", "150 fl", "150 fl.", "150 AWG", "150,-", "150.-", "Afl. 150,-", "150,–", "150,—", "150 florins.", "150.", "AWG 150."]) {
      expect(parseAwg(s), s).toBe(150);
    }
    expect(parseAwg("1.250,50")).toBe(1250.5);
    expect(parseAwg("95,50")).toBe(95.5);
    expect(parseAwg("1,250")).toBe(1250);
  });
  it("refuses words and mixed text", () => {
    for (const s of ["abc", "a fair price", "150 or 200", "-5", ""]) expect(parseAwg(s), s).toBeNull();
  });
});
