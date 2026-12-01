import { describe, expect, it } from "vitest";
import { providerEarningsRange } from "../lib/earningsPeriod.js";

// 30 Nov 2026 22:04 in Aruba = 1 Dec 2026 02:04 UTC (Aruba is UTC-4 all year).
const NOV_30_10PM_ARUBA = Date.UTC(2026, 11, 1, 2, 4);

describe("providerEarningsRange (Aruba calendar)", () => {
  it("'this month' late on 30 Nov in Aruba is still November", () => {
    const { rangeStart, rangeEnd } = providerEarningsRange("this_month", { now: NOV_30_10PM_ARUBA });
    expect(rangeStart?.toISOString()).toBe("2026-11-01T04:00:00.000Z");
    expect(rangeEnd?.toISOString()).toBe("2026-12-01T03:59:59.999Z");
  });

  it("a job approved on 22 Nov falls inside November", () => {
    const { rangeStart, rangeEnd } = providerEarningsRange("this_month", { now: NOV_30_10PM_ARUBA });
    const approved = new Date("2026-11-22T19:58:51Z").getTime();
    expect(approved >= rangeStart!.getTime() && approved <= rangeEnd!.getTime()).toBe(true);
  });

  it("last month, this year, last year and custom months use Aruba midnights", () => {
    expect(providerEarningsRange("last_month", { now: NOV_30_10PM_ARUBA }).rangeStart?.toISOString()).toBe("2026-10-01T04:00:00.000Z");
    expect(providerEarningsRange("this_year", { now: NOV_30_10PM_ARUBA }).rangeEnd?.toISOString()).toBe("2027-01-01T03:59:59.999Z");
    expect(providerEarningsRange("last_year", { now: NOV_30_10PM_ARUBA }).rangeStart?.toISOString()).toBe("2025-01-01T04:00:00.000Z");
    const jan = providerEarningsRange("custom", { year: "2026", month: "1", now: NOV_30_10PM_ARUBA });
    expect(jan.rangeStart?.toISOString()).toBe("2026-01-01T04:00:00.000Z");
    expect(jan.rangeEnd?.toISOString()).toBe("2026-02-01T03:59:59.999Z");
  });

  it("last month in January is December of the year before", () => {
    const jan5 = Date.UTC(2027, 0, 5, 12);
    expect(providerEarningsRange("last_month", { now: jan5 }).rangeStart?.toISOString()).toBe("2026-12-01T04:00:00.000Z");
  });

  it("all time has no range", () => {
    expect(providerEarningsRange("all_time")).toEqual({ rangeStart: null, rangeEnd: null });
  });
});
