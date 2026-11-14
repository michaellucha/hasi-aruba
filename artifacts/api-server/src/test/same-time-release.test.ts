/**
 * Everyone sees new jobs at the same time.
 *
 * Verifies that POST /api/requests releases a new request to every matching
 * provider at once: a Hasi Preferred provider gets no head start, no
 * early-access window is set, and no invite is marked as early access.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import { and, eq, inArray } from "drizzle-orm";
import { db, pool } from "@workspace/db";
import {
  customerRequestsTable,
  providerProfilesTable,
  providerServicesTable,
  providerAreasTable,
  providerAgreementsTable,
  requestProviderInvitesTable,
  requestOpportunityEventsTable,
} from "@workspace/db/schema";
import app from "../app.js";
import { AGREEMENT_VERSION } from "../lib/agreement.js";

function uid() {
  return Math.random().toString(36).slice(2, 10);
}

const CATEGORY = "cat-003";
const AREA = "area-001";
const preferredId = `prov-pref-${uid()}`;
const regularId = `prov-reg-${uid()}`;
const providerIds = [preferredId, regularId];
let requestId: string | null = null;

beforeAll(async () => {
  for (const [id, preferred] of [[preferredId, true], [regularId, false]] as const) {
    await db.insert(providerProfilesTable).values({
      id,
      displayName: preferred ? "Same-time Preferred Test" : "Same-time Regular Test",
      status: "active",
      badgeHasiPreferred: preferred,
    });
    await db.insert(providerServicesTable).values({ id: `ps-${id}`, providerId: id, categoryId: CATEGORY });
    await db.insert(providerAreasTable).values({ id: `pa-${id}`, providerId: id, areaId: AREA });
    await db.insert(providerAgreementsTable).values({ id: `pag-${id}`, providerId: id, agreementVersion: AGREEMENT_VERSION });
  }
});

afterAll(async () => {
  if (requestId) {
    await db.delete(requestProviderInvitesTable).where(eq(requestProviderInvitesTable.requestId, requestId)).catch(() => {});
    await db.delete(requestOpportunityEventsTable).where(eq(requestOpportunityEventsTable.requestId, requestId)).catch(() => {});
    await db.delete(customerRequestsTable).where(eq(customerRequestsTable.id, requestId)).catch(() => {});
  }
  await db.delete(providerAgreementsTable).where(inArray(providerAgreementsTable.providerId, providerIds)).catch(() => {});
  await db.delete(providerServicesTable).where(inArray(providerServicesTable.providerId, providerIds)).catch(() => {});
  await db.delete(providerAreasTable).where(inArray(providerAreasTable.providerId, providerIds)).catch(() => {});
  await db.delete(providerProfilesTable).where(inArray(providerProfilesTable.id, providerIds)).catch(() => {});
  await pool.end();
});

describe("POST /api/requests — release to everyone at once", () => {
  it("invites the preferred and the regular provider together, with no early-access window", async () => {
    const res = await request(app).post("/api/requests").send({
      fullName: "Same-time Customer",
      whatsapp: "+2975550001",
      email: `same-time-${uid()}@example.invalid`,
      categoryId: CATEGORY,
      areaId: AREA,
      title: "AC not cooling",
      description: "Testing that all providers see the job at once",
      agreeToTerms: true,
      timingType: "standard",
      inspectionAccepted: true,
      numAcUnits: 1,
    });
    expect(res.status).toBe(201);

    const [row] = await db.select().from(customerRequestsTable)
      .where(eq(customerRequestsTable.requestNumber, res.body.requestNumber)).limit(1);
    expect(row).toBeTruthy();
    requestId = row.id;

    expect(row.earlyAccessExpiresAt).toBeNull();
    expect(row.earlyAccessReleased).toBe(true);

    const invites = await db.select().from(requestProviderInvitesTable)
      .where(and(eq(requestProviderInvitesTable.requestId, row.id), inArray(requestProviderInvitesTable.providerId, providerIds)));
    expect(invites.map((i) => i.providerId).sort()).toEqual([...providerIds].sort());
    expect(invites.every((i) => i.isEarlyAccess === false)).toBe(true);

    const earlyEvents = await db.select().from(requestOpportunityEventsTable)
      .where(and(eq(requestOpportunityEventsTable.requestId, row.id), eq(requestOpportunityEventsTable.eventType, "early_access_granted")));
    expect(earlyEvents).toHaveLength(0);
  });
});
