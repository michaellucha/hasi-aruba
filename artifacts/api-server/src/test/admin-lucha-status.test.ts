/**
 * Admin "Lucha connection" card: GET /api/admin/direct/client-orgs/:id/lucha-status (events waiting to
 * be sent to the organization and the latest delivery error). Admin only.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { inArray } from "drizzle-orm";
import { db, pool } from "@workspace/db";
import { directCaseEventsTable, directCasesTable, directClientOrganizationsTable } from "@workspace/db/schema";
import app from "../app.js";
import { signToken } from "../lib/auth.js";

const tag = Math.random().toString(36).slice(2, 10);
const ORG = `lst-org-${tag}`, EMPTY = `lst-empty-${tag}`;
const CASE_A = `lst-case-a-${tag}`, CASE_B = `lst-case-b-${tag}`;
const admin = { authorization: `Bearer ${signToken({ sub: `lst-admin-${tag}`, role: "admin", email: `lst-admin-${tag}@test.invalid` }, 300)}` };
const staff = { authorization: `Bearer ${signToken({ sub: `lst-staff-${tag}`, role: "staff", email: `lst-staff-${tag}@test.invalid` }, 300)}` };
const path = (org: string) => `/api/admin/direct/client-orgs/${org}/lucha-status`;
const minutes = (n: number) => new Date(Date.now() + n * 60_000);

describe("admin Lucha connection status", () => {
  beforeAll(async () => {
    await db.insert(directClientOrganizationsTable).values([
      { id: ORG, name: "Lucha Status Test", financeEmail: `${ORG}@test.invalid` },
      { id: EMPTY, name: "Empty Status Test", financeEmail: `${EMPTY}@test.invalid` },
    ]);
    const base = { orgId: ORG, externalPropertyId: `lst-home-${tag}`, trade: "plumbing", area: "kitchen", urgency: "normal", reportedAt: minutes(-120) };
    await db.insert(directCasesTable).values([
      { id: CASE_A, luchaCaseId: `lst-lucha-a-${tag}`, ...base },
      { id: CASE_B, luchaCaseId: `lst-lucha-b-${tag}`, ...base },
    ]);
    await db.insert(directCaseEventsTable).values([
      // delivered
      { id: `lst-ev1-${tag}`, caseId: CASE_A, sequence: 1, type: "case.created", occurredAt: minutes(-100), deliveredAt: minutes(-99) },
      { id: `lst-ev2-${tag}`, caseId: CASE_A, sequence: 2, type: "case.stage_changed", occurredAt: minutes(-90), deliveredAt: minutes(-89) },
      // waiting: one failed twice (older retry), one failed once with the latest error, one never tried
      { id: `lst-ev3-${tag}`, caseId: CASE_A, sequence: 3, type: "case.stage_changed", occurredAt: minutes(-60), attempts: 2, lastError: "HTTP 502", nextAttemptAt: minutes(-30) },
      { id: `lst-ev4-${tag}`, caseId: CASE_B, sequence: 1, type: "case.created", occurredAt: minutes(-20), attempts: 1, lastError: "fetch failed", nextAttemptAt: minutes(1) },
      { id: `lst-ev5-${tag}`, caseId: CASE_B, sequence: 2, type: "case.stage_changed", occurredAt: minutes(-10) },
    ]);
  });

  afterAll(async () => {
    await db.delete(directCaseEventsTable).where(inArray(directCaseEventsTable.caseId, [CASE_A, CASE_B])).catch(() => {});
    await db.delete(directCasesTable).where(inArray(directCasesTable.id, [CASE_A, CASE_B])).catch(() => {});
    await pool.query("DELETE FROM audit_logs WHERE entity_id = ANY($1)", [[ORG, EMPTY]]).catch(() => {});
    await db.delete(directClientOrganizationsTable).where(inArray(directClientOrganizationsTable.id, [ORG, EMPTY])).catch(() => {});
  });

  it("counts the events waiting to be sent and shows the latest delivery error", async () => {
    const r = await request(app).get(path(ORG)).set(admin);
    expect(r.status).toBe(200);
    expect(r.body.pendingEvents).toBe(3);
    expect(new Date(r.body.oldestPendingAt).getTime()).toBeCloseTo(minutes(-60).getTime(), -4);
    expect(new Date(r.body.lastDeliveredAt).getTime()).toBeCloseTo(minutes(-89).getTime(), -4);
    expect(r.body.lastError).toBe("fetch failed");
    expect(r.body.lastErrorAttempts).toBe(1);
    expect(r.body.nextAttemptAt).toBeTruthy();
  });

  it("reports nothing waiting for an organization without events", async () => {
    const r = await request(app).get(path(EMPTY)).set(admin);
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ pendingEvents: 0, oldestPendingAt: null, lastDeliveredAt: null, lastError: null, lastErrorAttempts: null, nextAttemptAt: null });
  });

  it("is for admins only and 404s for an unknown organization", async () => {
    expect((await request(app).get(path(ORG)).set(staff)).status).toBe(403);
    expect((await request(app).get(path(ORG))).status).toBe(401);
    expect((await request(app).get(path(`lst-missing-${tag}`)).set(admin)).status).toBe(404);
  });
});
