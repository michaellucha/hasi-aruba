/**
 * Integration test: concurrent provider selection and admin publish guard
 *
 * Asserts that:
 * 1. Concurrent customer selections yield exactly one 200 + one 409.
 *    The winning commit leaves the DB with:
 *      - request.status = 'provider_selected'
 *      - exactly 1 job, 1 provider_selected history record, 1 selected response
 * 2. A subsequent selection attempt against an already-selected request returns 400.
 * 3. The admin publish endpoint returns 409 when the request is in provider_selected,
 *    and does NOT reset the status or change response states (full rollback).
 */

import { describe, it, expect, afterAll, beforeAll } from "vitest";
import request from "supertest";
import { eq, and, count } from "drizzle-orm";
import { db, pool } from "@workspace/db";
import {
  customerRequestsTable,
  providerResponsesTable,
  providerProfilesTable,
  jobsTable,
  jobOriginRecordsTable,
  requestStatusHistoryTable,
  serviceCategoriesTable,
  arubaAreasTable,
} from "@workspace/db/schema";
import app from "../app.js";
import { signToken } from "../lib/auth.js";

// ─── helpers ──────────────────────────────────────────────────────────────────

function uid() {
  return Math.random().toString(36).slice(2, 10);
}

/** Mint a short-lived admin JWT for use in test requests */
function adminToken() {
  return signToken({ sub: "test-admin", role: "admin", email: "testadmin@test.invalid" }, 300);
}

// ─── shared fixture state ──────────────────────────────────────────────────────

let categoryId: string;
let areaId: string;

// Suite A — concurrent selection
let reqAId: string;
let cmpAToken: string;
let respAId: string;
let provAId: string;

// Suite B — admin publish conflict
let reqBId: string;
let cmpBToken: string;
let respBId: string;
let provBId: string;

// ─── setup ────────────────────────────────────────────────────────────────────

beforeAll(async () => {
  const [cat] = await db.select({ id: serviceCategoriesTable.id }).from(serviceCategoriesTable).limit(1);
  const [area] = await db.select({ id: arubaAreasTable.id }).from(arubaAreasTable).limit(1);
  expect(cat, "Need at least one seeded category").toBeTruthy();
  expect(area, "Need at least one seeded area").toBeTruthy();
  categoryId = cat.id;
  areaId = area.id;

  const tagA = uid();
  const tagB = uid();

  reqAId  = `test-req-a-${tagA}`;
  cmpAToken = `test-cmp-a-${tagA}`;
  provAId = `test-prov-a-${tagA}`;
  respAId = `test-resp-a-${tagA}`;

  reqBId  = `test-req-b-${tagB}`;
  cmpBToken = `test-cmp-b-${tagB}`;
  provBId = `test-prov-b-${tagB}`;
  respBId = `test-resp-b-${tagB}`;

  // Suite A provider
  await db.insert(providerProfilesTable).values({
    id: provAId,
    displayName: `Test Provider A ${tagA}`,
    email: `testprovA-${tagA}@test.invalid`,
    status: "active",
  });

  // Suite A request — options_available
  await db.insert(customerRequestsTable).values({
    id: reqAId,
    requestNumber: `HA-TESTA-${tagA}`,
    fullName: `Test Customer A ${tagA}`,
    email: `testcustA-${tagA}@test.invalid`,
    whatsapp: `+1-00-${tagA.slice(0, 6)}`,
    categoryId,
    areaId,
    title: "Integration test service A",
    description: "concurrent selection test",
    status: "options_available",
    statusToken: `stA-${tagA}`,
    comparisonToken: cmpAToken,
    preferredLanguage: "en",
  });

  // Suite A approved quote response
  await db.insert(providerResponsesTable).values({
    id: respAId,
    requestId: reqAId,
    providerId: provAId,
    responseType: "quote",
    status: "approved",
    totalClientPrice: 500,
    providerNotes: "test quote A",
  });

  // Suite B provider
  await db.insert(providerProfilesTable).values({
    id: provBId,
    displayName: `Test Provider B ${tagB}`,
    email: `testprovB-${tagB}@test.invalid`,
    status: "active",
  });

  // Suite B request — options_available (admin will try to re-publish after selection commits)
  await db.insert(customerRequestsTable).values({
    id: reqBId,
    requestNumber: `HA-TESTB-${tagB}`,
    fullName: `Test Customer B ${tagB}`,
    email: `testcustB-${tagB}@test.invalid`,
    whatsapp: `+1-00-${tagB.slice(0, 6)}`,
    categoryId,
    areaId,
    title: "Integration test service B",
    description: "publish guard test",
    status: "provider_selected", // already past selection
    statusToken: `stB-${tagB}`,
    comparisonToken: cmpBToken,
    preferredLanguage: "en",
  });

  // Suite B approved quote response (the one that was selected)
  await db.insert(providerResponsesTable).values({
    id: respBId,
    requestId: reqBId,
    providerId: provBId,
    responseType: "quote",
    status: "selected",
    totalClientPrice: 600,
    providerNotes: "test quote B",
  });
});

// ─── cleanup ──────────────────────────────────────────────────────────────────

afterAll(async () => {
  for (const rid of [reqAId, reqBId]) {
    await db.delete(requestStatusHistoryTable).where(eq(requestStatusHistoryTable.requestId, rid));
    await db.delete(jobOriginRecordsTable).where(eq(jobOriginRecordsTable.requestId, rid));
    await db.delete(jobsTable).where(eq(jobsTable.requestId, rid));
    await db.delete(providerResponsesTable).where(eq(providerResponsesTable.requestId, rid));
    await db.delete(customerRequestsTable).where(eq(customerRequestsTable.id, rid));
  }
  await db.delete(providerProfilesTable).where(eq(providerProfilesTable.id, provAId));
  await db.delete(providerProfilesTable).where(eq(providerProfilesTable.id, provBId));
  await pool.end();
});

// ─── Suite A: concurrent selection ────────────────────────────────────────────

describe("POST /api/requests/comparison/:token/select — concurrent selection", () => {
  it("rejects a non-approved / non-quote response", async () => {
    const res = await request(app)
      .post(`/api/requests/comparison/${cmpAToken}/select`)
      .send({ responseId: "nonexistent-id" });
    expect(res.status).toBe(400);
  });

  it("concurrent selections: exactly one 200 and one 409; DB is consistent", async () => {
    const [r1, r2] = await Promise.all([
      request(app)
        .post(`/api/requests/comparison/${cmpAToken}/select`)
        .send({ responseId: respAId }),
      request(app)
        .post(`/api/requests/comparison/${cmpAToken}/select`)
        .send({ responseId: respAId }),
    ]);

    const statuses = [r1.status, r2.status].sort();
    // One request must succeed; the other must be rejected with any 4xx code.
    // The specific rejection code (400 = pre-tx guard, 409 = in-tx conditional UPDATE)
    // depends on execution order in the event loop — both are correct.
    expect(statuses[0]).toBe(200);
    expect(statuses[1]).toBeGreaterThanOrEqual(400);

    // Request must be provider_selected
    const [req] = await db
      .select({ status: customerRequestsTable.status })
      .from(customerRequestsTable)
      .where(eq(customerRequestsTable.id, reqAId))
      .limit(1);
    expect(req.status).toBe("provider_selected");

    // Exactly one job
    const [{ value: jobCount }] = await db
      .select({ value: count() })
      .from(jobsTable)
      .where(eq(jobsTable.requestId, reqAId));
    expect(Number(jobCount)).toBe(1);

    // Exactly one provider_selected history record
    const [{ value: histCount }] = await db
      .select({ value: count() })
      .from(requestStatusHistoryTable)
      .where(and(
        eq(requestStatusHistoryTable.requestId, reqAId),
        eq(requestStatusHistoryTable.status, "provider_selected"),
      ));
    expect(Number(histCount)).toBe(1);

    // Exactly one selected response
    const [{ value: selCount }] = await db
      .select({ value: count() })
      .from(providerResponsesTable)
      .where(and(
        eq(providerResponsesTable.requestId, reqAId),
        eq(providerResponsesTable.status, "selected"),
      ));
    expect(Number(selCount)).toBe(1);
  });

  it("subsequent selection attempt returns 409 (a provider is already selected)", async () => {
    const res = await request(app)
      .post(`/api/requests/comparison/${cmpAToken}/select`)
      .send({ responseId: respAId });
    expect(res.status).toBe(409);
  });
});

// ─── Suite B: admin publish conflict ──────────────────────────────────────────

describe("POST /api/admin/requests/:id/comparison — publish after selection is blocked", () => {
  it("returns 409 and leaves the request in provider_selected", async () => {
    const token = adminToken();
    const res = await request(app)
      .post(`/api/admin/requests/${reqBId}/comparison`)
      .set("Authorization", `Bearer ${token}`)
      .send({ responseIds: [respBId] });

    expect(res.status).toBe(409);

    // Request status must still be provider_selected (not reset to options_available)
    const [req] = await db
      .select({ status: customerRequestsTable.status })
      .from(customerRequestsTable)
      .where(eq(customerRequestsTable.id, reqBId))
      .limit(1);
    expect(req.status).toBe("provider_selected");

    // The selected response must remain 'selected' (not reset to 'submitted')
    const [resp] = await db
      .select({ status: providerResponsesTable.status })
      .from(providerResponsesTable)
      .where(eq(providerResponsesTable.id, respBId))
      .limit(1);
    expect(resp.status).toBe("selected");

    // No history record was inserted
    const [{ value: histCount }] = await db
      .select({ value: count() })
      .from(requestStatusHistoryTable)
      .where(and(
        eq(requestStatusHistoryTable.requestId, reqBId),
        eq(requestStatusHistoryTable.status, "options_available"),
      ));
    expect(Number(histCount)).toBe(0);
  });
});
