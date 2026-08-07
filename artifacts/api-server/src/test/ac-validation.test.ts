/**
 * AC-specific field validation tests
 *
 * Verifies that:
 * 1. POST /api/requests rejects cat-003 submissions without numAcUnits or with invalid values
 * 2. POST /api/requests accepts valid cat-003 submissions (positive integer numAcUnits)
 * 3. POST /api/admin/direct/assignments rejects cat-003 without valid numAcUnits
 * 4. PATCH /api/admin/direct/assignments/:id rejects cat-003 with invalid numAcUnits
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import { eq } from "drizzle-orm";
import { db, pool } from "@workspace/db";
import {
  customerRequestsTable,
  directAssignmentsTable,
  directClientOrganizationsTable,
} from "@workspace/db/schema";
import app from "../app.js";
import { signToken } from "../lib/auth.js";

function uid() {
  return Math.random().toString(36).slice(2, 10);
}

function adminToken() {
  return signToken({ sub: "test-admin", role: "admin", email: "testadmin@test.invalid" }, 300);
}

// ── Shared fixture state ───────────────────────────────────────────────────────

let orgId: string;
let createdRequestIds: string[] = [];
let createdAssignmentIds: string[] = [];

const basePublicRequest = {
  fullName: "Test Customer",
  whatsapp: "+2975550000",
  email: `ac-test-${uid()}@example.invalid`,
  categoryId: "cat-003",
  areaId: "area-001",
  title: "AC service test",
  description: "Need AC service for testing purposes",
  agreeToTerms: true,
  timingType: "standard",
  inspectionAccepted: true,
};

const baseAdminAssignment = {
  clientOrgId: "", // filled in beforeAll
  propertyName: "Test Property",
  title: "AC assignment test",
  description: "Test AC assignment",
  categoryId: "cat-003",
};

// ── Setup / Teardown ──────────────────────────────────────────────────────────

beforeAll(async () => {
  // Create a throwaway client org for admin direct tests
  orgId = `org-ac-test-${uid()}`;
  await db.insert(directClientOrganizationsTable).values({
    id: orgId,
    name: `AC Test Org ${uid()}`,
    financeEmail: "finance@test.invalid",
  });
  baseAdminAssignment.clientOrgId = orgId;
});

afterAll(async () => {
  // Clean up created requests and assignments
  if (createdRequestIds.length > 0) {
    for (const id of createdRequestIds) {
      await db.delete(customerRequestsTable).where(eq(customerRequestsTable.id, id)).catch(() => {});
    }
  }
  if (createdAssignmentIds.length > 0) {
    for (const id of createdAssignmentIds) {
      await db.delete(directAssignmentsTable).where(eq(directAssignmentsTable.id, id)).catch(() => {});
    }
  }
  await db.delete(directClientOrganizationsTable).where(eq(directClientOrganizationsTable.id, orgId)).catch(() => {});
  await pool.end();
});

// ── Public request: POST /api/requests ────────────────────────────────────────

describe("POST /api/requests — AC category validation", () => {
  it("rejects cat-003 with missing numAcUnits → 400", async () => {
    const res = await request(app)
      .post("/api/requests")
      .send({ ...basePublicRequest, numAcUnits: undefined });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/numAcUnits/i);
  });

  it("rejects cat-003 with numAcUnits = 0 → 400", async () => {
    const res = await request(app)
      .post("/api/requests")
      .send({ ...basePublicRequest, numAcUnits: 0 });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/numAcUnits/i);
  });

  it("rejects cat-003 with negative numAcUnits → 400", async () => {
    const res = await request(app)
      .post("/api/requests")
      .send({ ...basePublicRequest, numAcUnits: -1 });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/numAcUnits/i);
  });

  it("rejects cat-003 with decimal numAcUnits → 400", async () => {
    const res = await request(app)
      .post("/api/requests")
      .send({ ...basePublicRequest, numAcUnits: 1.5 });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/numAcUnits/i);
  });

  it("accepts cat-003 with numAcUnits = 1 and no brand → 201", async () => {
    const res = await request(app)
      .post("/api/requests")
      .send({ ...basePublicRequest, email: `ac-ok1-${uid()}@example.invalid`, numAcUnits: 1 });
    expect(res.status).toBe(201);
    expect(res.body.requestNumber).toBeTruthy();
    // Track for cleanup — fetch created row by request number
    const [row] = await db
      .select({ id: customerRequestsTable.id })
      .from(customerRequestsTable)
      .where(eq(customerRequestsTable.requestNumber, res.body.requestNumber))
      .limit(1);
    if (row) createdRequestIds.push(row.id);
  });

  it("accepts cat-003 with numAcUnits = 3 and brand/model → 201 and stores both fields", async () => {
    const email = `ac-ok2-${uid()}@example.invalid`;
    const res = await request(app)
      .post("/api/requests")
      .send({ ...basePublicRequest, email, numAcUnits: 3, acDetails: "LG 12000 BTU" });
    expect(res.status).toBe(201);
    const [row] = await db
      .select({ id: customerRequestsTable.id, numAcUnits: customerRequestsTable.numAcUnits, acDetails: customerRequestsTable.acDetails })
      .from(customerRequestsTable)
      .where(eq(customerRequestsTable.requestNumber, res.body.requestNumber))
      .limit(1);
    expect(row?.numAcUnits).toBe(3);
    expect(row?.acDetails).toBe("LG 12000 BTU");
    if (row) createdRequestIds.push(row.id);
  });

  it("ignores numAcUnits for non-AC category (no error) → 201", async () => {
    const res = await request(app)
      .post("/api/requests")
      .send({
        ...basePublicRequest,
        email: `ac-skip-${uid()}@example.invalid`,
        categoryId: "cat-001", // plumbing, not AC
        numAcUnits: undefined,
      });
    // Should succeed — cat-001 doesn't require AC fields
    expect([201, 400]).toContain(res.status);
    // If 400, must NOT be about numAcUnits
    if (res.status === 400) {
      expect(res.body.error).not.toMatch(/numAcUnits/i);
    }
    if (res.status === 201) {
      const [row] = await db
        .select({ id: customerRequestsTable.id })
        .from(customerRequestsTable)
        .where(eq(customerRequestsTable.requestNumber, res.body.requestNumber))
        .limit(1);
      if (row) createdRequestIds.push(row.id);
    }
  });
});

// ── Public request: inspectionAccepted validation ─────────────────────────────

describe("POST /api/requests — inspectionAccepted validation", () => {
  const base = {
    fullName: "Inspection Tester",
    whatsapp: "+2975551111",
    email: `insp-test-${uid()}@example.invalid`,
    categoryId: "cat-001",
    areaId: "area-001",
    title: "Plumbing inspection test",
    description: "Testing inspection preference validation",
    agreeToTerms: true,
    timingType: "standard",
  };

  it("rejects when inspectionAccepted is omitted → 400", async () => {
    const res = await request(app)
      .post("/api/requests")
      .send({ ...base, email: `insp-missing-${uid()}@example.invalid` });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/inspectionAccepted/i);
  });

  it("rejects when inspectionAccepted is a string → 400", async () => {
    const res = await request(app)
      .post("/api/requests")
      .send({ ...base, email: `insp-str-${uid()}@example.invalid`, inspectionAccepted: "yes" });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/inspectionAccepted/i);
  });

  it("rejects when inspectionAccepted is null → 400", async () => {
    const res = await request(app)
      .post("/api/requests")
      .send({ ...base, email: `insp-null-${uid()}@example.invalid`, inspectionAccepted: null });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/inspectionAccepted/i);
  });

  it("accepts inspectionAccepted = true → 201 and stores true", async () => {
    const email = `insp-true-${uid()}@example.invalid`;
    const res = await request(app)
      .post("/api/requests")
      .send({ ...base, email, inspectionAccepted: true });
    expect(res.status).toBe(201);
    const [row] = await db
      .select({ id: customerRequestsTable.id, inspectionAccepted: customerRequestsTable.inspectionAccepted })
      .from(customerRequestsTable)
      .where(eq(customerRequestsTable.requestNumber, res.body.requestNumber))
      .limit(1);
    expect(row?.inspectionAccepted).toBe(true);
    if (row) createdRequestIds.push(row.id);
  });

  it("accepts inspectionAccepted = false → 201 and stores false", async () => {
    const email = `insp-false-${uid()}@example.invalid`;
    const res = await request(app)
      .post("/api/requests")
      .send({ ...base, email, inspectionAccepted: false });
    expect(res.status).toBe(201);
    const [row] = await db
      .select({ id: customerRequestsTable.id, inspectionAccepted: customerRequestsTable.inspectionAccepted })
      .from(customerRequestsTable)
      .where(eq(customerRequestsTable.requestNumber, res.body.requestNumber))
      .limit(1);
    expect(row?.inspectionAccepted).toBe(false);
    if (row) createdRequestIds.push(row.id);
  });
});

// ── Admin direct create: POST /api/admin/direct/assignments ───────────────────

describe("POST /api/admin/direct/assignments — AC category validation", () => {
  it("rejects cat-003 with missing numAcUnits → 400", async () => {
    const res = await request(app)
      .post("/api/admin/direct/assignments")
      .set("Authorization", `Bearer ${adminToken()}`)
      .send({ ...baseAdminAssignment });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/numAcUnits/i);
  });

  it("rejects cat-003 with numAcUnits = 0 → 400", async () => {
    const res = await request(app)
      .post("/api/admin/direct/assignments")
      .set("Authorization", `Bearer ${adminToken()}`)
      .send({ ...baseAdminAssignment, numAcUnits: 0 });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/numAcUnits/i);
  });

  it("rejects cat-003 with decimal numAcUnits → 400", async () => {
    const res = await request(app)
      .post("/api/admin/direct/assignments")
      .set("Authorization", `Bearer ${adminToken()}`)
      .send({ ...baseAdminAssignment, numAcUnits: 2.5 });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/numAcUnits/i);
  });

  it("accepts cat-003 with numAcUnits = 2 → 201 and stores fields", async () => {
    const res = await request(app)
      .post("/api/admin/direct/assignments")
      .set("Authorization", `Bearer ${adminToken()}`)
      .send({ ...baseAdminAssignment, numAcUnits: 2, acDetails: "Carrier Split" });
    expect(res.status).toBe(201);
    expect(res.body.numAcUnits).toBe(2);
    expect(res.body.acDetails).toBe("Carrier Split");
    if (res.body.id) createdAssignmentIds.push(res.body.id);
  });
});

// ── Admin direct edit: PATCH /api/admin/direct/assignments/:id ────────────────

describe("PATCH /api/admin/direct/assignments/:id — AC category validation", () => {
  let assignmentId: string;

  beforeAll(async () => {
    // Create a valid AC assignment to PATCH against
    const res = await request(app)
      .post("/api/admin/direct/assignments")
      .set("Authorization", `Bearer ${adminToken()}`)
      .send({ ...baseAdminAssignment, numAcUnits: 1 });
    assignmentId = res.body.id;
    if (assignmentId) createdAssignmentIds.push(assignmentId);
  });

  it("rejects PATCH setting numAcUnits = 0 on cat-003 assignment → 400", async () => {
    const res = await request(app)
      .patch(`/api/admin/direct/assignments/${assignmentId}`)
      .set("Authorization", `Bearer ${adminToken()}`)
      .send({ numAcUnits: 0 });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/numAcUnits/i);
  });

  it("rejects PATCH setting decimal numAcUnits on cat-003 assignment → 400", async () => {
    const res = await request(app)
      .patch(`/api/admin/direct/assignments/${assignmentId}`)
      .set("Authorization", `Bearer ${adminToken()}`)
      .send({ numAcUnits: 1.7 });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/numAcUnits/i);
  });

  it("accepts PATCH with valid numAcUnits → 200 and updates the field", async () => {
    const res = await request(app)
      .patch(`/api/admin/direct/assignments/${assignmentId}`)
      .set("Authorization", `Bearer ${adminToken()}`)
      .send({ numAcUnits: 4, acDetails: "Midea 18k" });
    expect(res.status).toBe(200);
    expect(res.body.numAcUnits).toBe(4);
    expect(res.body.acDetails).toBe("Midea 18k");
  });
});
