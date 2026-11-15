/** Invoice reminders follow Aruba's calendar (UTC-4) and wait for the morning. */
import { describe, expect, it } from "vitest";
import { arubaNow, reminderHour } from "../lib/directReminders.js";

describe("Direct invoice reminders: Aruba time", () => {
  it("the day turns at Aruba midnight, not at 20:00 Aruba (UTC midnight)", () => {
    // 24 Nov 2026 01:00 UTC = 23 Nov 21:00 in Aruba: still the 23rd.
    expect(arubaNow(Date.UTC(2026, 10, 24, 1, 0)).getUTCDate()).toBe(23);
    // 24 Nov 2026 12:00 UTC = 08:00 in Aruba on the 24th.
    expect(arubaNow(Date.UTC(2026, 10, 24, 12, 0)).getUTCDate()).toBe(24);
  });

  it("reminders go out from 08:00 Aruba time", () => {
    expect(reminderHour(Date.UTC(2026, 10, 24, 11, 59))).toBe(false); // 07:59 Aruba
    expect(reminderHour(Date.UTC(2026, 10, 24, 12, 0))).toBe(true); // 08:00 Aruba
    expect(reminderHour(Date.UTC(2026, 10, 25, 3, 0))).toBe(true); // 23:00 Aruba on the 24th
  });
});
