import { createHmac } from "crypto";
import { describe, expect, it } from "vitest";
import {
  calculateOperationalStatus,
  detectReviewMaintenance,
  guestsStayingFromOperationalContext,
  isHostfullyPropertyCurrentGeneration,
  normalizeHostfullyReview,
  normalizeReservation,
  webhookEventId,
  type HostfullyReservationInput,
} from "../lib/hostfully";
import { parseReviewDateBoundary } from "../lib/hostfully-reviews";
import { validHostfullySignature } from "../routes/hostfully-webhook";

const now = new Date("2026-08-26T16:00:00.000Z");
const lastUpdatedAt = new Date("2026-08-26T15:55:00.000Z");

describe("Hostfully review normalization", () => {
  it("keeps only operational review fields and detects a clear maintenance category", () => {
    const review = normalizeHostfullyReview({
      uid: "review-1",
      propertyUid: "property-1",
      rating: 2,
      reviewDate: "2026-08-25T14:00:00.000Z",
      reviewText: "The air conditioning was not cooling.",
      source: "airbnb",
      response: { text: "Thank you, our maintenance team is checking it." },
      guestName: "Must not persist",
      guestEmail: "private@example.com",
      bookingAmount: 999,
    });
    expect(review).toMatchObject({
      reviewUid: "review-1",
      propertyUid: "property-1",
      rating: 2,
      source: "airbnb",
      maintenanceMentioned: true,
      suggestedCategoryId: "cat-003",
    });
    expect(Object.keys(review ?? {})).not.toContain("guestName");
    expect(JSON.stringify(review)).not.toContain("private@example.com");
    expect(JSON.stringify(review)).not.toContain("999");
  });

  it("rejects malformed reviews and does not flag ordinary praise", () => {
    expect(normalizeHostfullyReview({ uid: "missing-fields" })).toBeNull();
    expect(detectReviewMaintenance("Wonderful location and friendly team.")).toEqual({
      maintenanceMentioned: false,
      suggestedCategoryId: null,
    });
  });

  it("preserves an explicitly reported nested booking channel without keeping the raw payload", () => {
    const review = normalizeHostfullyReview({
      uid: "review-airbnb",
      propertyUid: "property-1",
      rating: 5,
      reviewDate: "2026-08-25T14:00:00.000Z",
      channel: { name: "Airbnb", accountId: "private-channel-account" },
    });
    expect(review?.source).toBe("Airbnb");
    expect(JSON.stringify(review)).not.toContain("private-channel-account");
  });

  it.each([
    ["The shower is leaking", "cat-001"],
    ["The wall outlet has no power", "cat-002"],
    ["The dishwasher was broken", "cat-012"],
    ["The bedroom door needs repair", "cat-000"],
  ])("maps %s transparently to %s", (text, categoryId) => {
    expect(detectReviewMaintenance(text)).toEqual({
      maintenanceMentioned: true,
      suggestedCategoryId: categoryId,
    });
  });
});

describe("Hostfully review date filters", () => {
  it("builds inclusive calendar-day boundaries and rejects impossible dates", () => {
    expect(parseReviewDateBoundary("2026-08-25")?.toISOString()).toBe("2026-08-25T00:00:00.000Z");
    expect(parseReviewDateBoundary("2026-08-25", true)?.toISOString()).toBe("2026-08-26T00:00:00.000Z");
    expect(parseReviewDateBoundary("2026-02-30")).toBeUndefined();
    expect(parseReviewDateBoundary("not-a-date")).toBeUndefined();
  });
});

function reservation(
  arrivalDate: string | null,
  departureDate: string | null,
  overrides: Partial<HostfullyReservationInput> = {},
): HostfullyReservationInput {
  return {
    status: "BOOKED",
    arrivalDate,
    departureDate,
    isBlocked: false,
    ...overrides,
  };
}

describe("Hostfully operational status", () => {
  it("uses the map's vacant status instead of a contradictory caller claim for the current window", () => {
    const context = calculateOperationalStatus([], { now, lastUpdatedAt });
    expect(guestsStayingFromOperationalContext(context, new Date(now.getTime() - 60_000), new Date(now.getTime() + 60_000), now)).toBe(false);
  });

  it("does not claim a future stay from the current map status", () => {
    const context = calculateOperationalStatus([], { now, lastUpdatedAt });
    expect(guestsStayingFromOperationalContext(context, new Date(now.getTime() + 3_600_000), new Date(now.getTime() + 7_200_000), now)).toBeNull();
  });

  it("fails closed when the map data is stale or unknown", () => {
    expect(guestsStayingFromOperationalContext({ source: "hostfully", isStale: true, occupancy: "vacant" }, now, new Date(now.getTime() + 60_000), now)).toBeNull();
    expect(guestsStayingFromOperationalContext({ source: "hostfully", isStale: false, occupancy: "unknown" }, now, new Date(now.getTime() + 60_000), now)).toBeNull();
  });

  it("uses the approved Guest In House wording without exposing guest data", () => {
    const result = calculateOperationalStatus(
      [reservation("2026-08-24", "2026-08-28")],
      { now, lastUpdatedAt },
    );
    expect(result).toMatchObject({
      status: "guest_in_house",
      statusLabel: "Guest In House",
      occupancy: "occupied",
      guestInHouse: true,
      isStale: false,
    });
    expect(result.contextVersion).toMatch(/^[a-f0-9]{64}$/);
    expect(JSON.stringify(result)).not.toMatch(/guestName|email|phone|amount/i);
  });

  it("gives same-day turnover priority over separate arrival/departure labels", () => {
    const result = calculateOperationalStatus([
      reservation("2026-08-22", "2026-08-26"),
      reservation("2026-08-26", "2026-08-30"),
    ], { now, lastUpdatedAt });
    expect(result.status).toBe("turnover_today");
    expect(result.statusLabel).toBe("Checkout & New Check-in Today");
    expect(result.sameDayTurnover).toBe(true);
    expect(result.contextVersion).toMatch(/^[a-f0-9]{64}$/);
  });

  it.each([
    [[reservation("2026-08-26", "2026-08-30")], "check_in_today", "Check-in Today"],
    [[reservation("2026-08-22", "2026-08-26")], "check_out_today", "Check-out Today"],
    [[], "vacant", "Vacant"],
    [[reservation("2026-08-24", "2026-08-28", { status: "BLOCKED", isBlocked: true })], "blocked", "Blocked"],
  ] as const)("calculates %s as %s", (input, status, label) => {
    const result = calculateOperationalStatus([...input], { now, lastUpdatedAt });
    expect(result.status).toBe(status);
    expect(result.statusLabel).toBe(label);
  });

  it("ignores cancelled stays and marks old cached data stale", () => {
    const result = calculateOperationalStatus([
      reservation("2026-08-24", "2026-08-28", { status: "CANCELLED" }),
    ], {
      now,
      lastUpdatedAt: new Date("2026-08-25T00:00:00.000Z"),
    });
    expect(result.status).toBe("vacant");
    expect(result.isStale).toBe(true);
  });

  it("uses exact check-in and check-out instants for live Aruba occupancy", () => {
    const beforeCheckIn = calculateOperationalStatus([
      reservation("2026-08-26", "2026-08-28", {
        arrivalAt: new Date("2026-08-26T18:00:00.000Z"),
        departureAt: new Date("2026-08-28T15:00:00.000Z"),
      }),
    ], { now, lastUpdatedAt, timezone: "America/Aruba" });
    expect(beforeCheckIn.status).toBe("check_in_today");
    expect(beforeCheckIn.occupancy).toBe("vacant");

    const beforeCheckOut = calculateOperationalStatus([
      reservation("2026-08-24", "2026-08-26", {
        arrivalAt: new Date("2026-08-24T19:00:00.000Z"),
        departureAt: new Date("2026-08-26T18:00:00.000Z"),
      }),
    ], { now, lastUpdatedAt, timezone: "America/Aruba" });
    expect(beforeCheckOut.status).toBe("check_out_today");
    expect(beforeCheckOut.occupancy).toBe("occupied");
  });

  it("fails closed for date-only arrival and departure boundaries", () => {
    const checkIn = calculateOperationalStatus(
      [reservation("2026-08-26", "2026-08-28")],
      { now, lastUpdatedAt, timezone: "America/Aruba" },
    );
    const checkOut = calculateOperationalStatus(
      [reservation("2026-08-24", "2026-08-26")],
      { now, lastUpdatedAt, timezone: "America/Aruba" },
    );
    expect(checkIn.occupancy).toBe("occupied");
    expect(checkOut.occupancy).toBe("occupied");
  });

  it("fails closed instead of reporting vacancy when active stay timing is missing", () => {
    const result = calculateOperationalStatus(
      [reservation(null, null)],
      { now, lastUpdatedAt, timezone: "America/Aruba" },
    );
    expect(result).toMatchObject({
      status: "unknown",
      statusLabel: "Hostfully status unavailable",
      occupancy: "unknown",
      isStale: true,
    });
  });
});

describe("Hostfully v3.3 reservation normalization", () => {
  it("prefers zoned check-in and check-out fields", () => {
    const normalized = normalizeReservation({
      uid: "lead-1",
      propertyUid: "property-1",
      status: "BOOKED",
      checkInZonedDateTime: "2026-08-26T15:00:00-04:00",
      checkOutZonedDateTime: "2026-08-28T11:00:00-04:00",
      checkInLocalDateTime: "2026-08-27T15:00:00",
      checkOutLocalDateTime: "2026-08-29T11:00:00",
    });
    expect(normalized).toMatchObject({
      arrivalDate: "2026-08-26",
      departureDate: "2026-08-28",
    });
    expect(normalized?.arrivalAt?.toISOString()).toBe("2026-08-26T19:00:00.000Z");
    expect(normalized?.departureAt?.toISOString()).toBe("2026-08-28T15:00:00.000Z");
  });

  it("interprets documented local datetime fallbacks in the property timezone", () => {
    const normalized = normalizeReservation({
      uid: "lead-2",
      propertyUid: "property-1",
      status: "BOOKED",
      checkInLocalDateTime: "2026-08-26T15:00:00",
      checkOutLocalDateTime: "2026-08-28T11:00:00",
    }, undefined, "America/Aruba");
    expect(normalized).toMatchObject({
      arrivalDate: "2026-08-26",
      departureDate: "2026-08-28",
    });
    expect(normalized?.arrivalAt?.toISOString()).toBe("2026-08-26T19:00:00.000Z");
    expect(normalized?.departureAt?.toISOString()).toBe("2026-08-28T15:00:00.000Z");
  });
});

describe("Hostfully webhook idempotency", () => {
  it("uses a provider event id when supplied and a deterministic payload hash otherwise", () => {
    const payload = {
      event_type: "BOOKING_UPDATED",
      property_uid: "property-1",
      lead_uid: "lead-1",
    };
    expect(webhookEventId(payload, "event-123")).toBe("event-123");
    expect(webhookEventId(payload)).toBe(webhookEventId({ ...payload }));
    expect(webhookEventId(payload)).toMatch(/^[a-f0-9]{64}$/);
  });

  it("validates the exact raw request bytes rather than reconstructed JSON", () => {
    const secret = "test-webhook-secret";
    const raw = Buffer.from('{"event_type":"BOOKING_UPDATED","property_uid":"property-1"}');
    const signature = createHmac("sha256", secret).update(raw).digest("hex");
    expect(validHostfullySignature(secret, raw, signature)).toBe(true);
    expect(validHostfullySignature(secret, Buffer.from('{ "event_type": "BOOKING_UPDATED", "property_uid": "property-1" }'), signature)).toBe(false);
    expect(validHostfullySignature(secret, raw, "not-a-signature")).toBe(false);
  });
});

describe("Hostfully generation freshness", () => {
  it("marks a linked property omitted from a later successful generation unavailable immediately", () => {
    const priorPresence = new Date("2026-08-26T15:00:00.000Z");
    const laterSuccessfulSync = new Date("2026-08-26T16:00:00.000Z");
    expect(isHostfullyPropertyCurrentGeneration(true, priorPresence, laterSuccessfulSync)).toBe(false);
    expect(isHostfullyPropertyCurrentGeneration(false, laterSuccessfulSync, laterSuccessfulSync)).toBe(false);
    expect(isHostfullyPropertyCurrentGeneration(true, laterSuccessfulSync, laterSuccessfulSync)).toBe(true);
  });
});
