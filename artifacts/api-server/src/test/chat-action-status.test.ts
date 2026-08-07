/**
 * Integration tests: POST /api/jobs/:conversationId/actions/status
 *
 * Assertions:
 * 1. Unauthenticated → 401
 * 2. Provider not in conversation → 403
 * 3. Direct-assignment conversation (no requestId) → 400 for both provider and admin
 * 4. Provider sends status not in allowlist → 400
 * 5. Admin sends status not in allowlist → 400
 * 6. Provider sends valid status → 200, job.status updated in DB
 * 7. Admin sends valid status → 200, customer_request.status updated in DB
 * 8. Customer (guest token) → 403
 */

import { describe, it, expect, afterAll, beforeAll } from "vitest";
import request from "supertest";
import { eq, and, inArray } from "drizzle-orm";
import { db, pool } from "@workspace/db";
import {
  customerRequestsTable,
  serviceCategoriesTable,
  arubaAreasTable,
  providerAccountsTable,
  providerProfilesTable,
  jobConversationsTable,
  jobConversationParticipantsTable,
  jobsTable,
  jobStatusHistoryTable,
  requestStatusHistoryTable,
  directClientOrganizationsTable,
  directAssignmentsTable,
} from "@workspace/db/schema";
import app from "../app.js";
import { signToken } from "../lib/auth.js";

// ─── helpers ──────────────────────────────────────────────────────────────────

function uid() {
  return Math.random().toString(36).slice(2, 10);
}

function providerJwt(sub: string, providerId: string) {
  return signToken({ sub, role: "provider", email: `${sub}@test.invalid`, providerId }, 300);
}

function adminJwt(sub: string) {
  return signToken({ sub, role: "admin", email: `${sub}@test.invalid` }, 300);
}

// ─── fixtures ─────────────────────────────────────────────────────────────────

const tag = uid();

const PROVIDER_ACCOUNT_ID = `test-cas-prov-acc-${tag}`;
const PROVIDER_ID = `test-cas-prov-${tag}`;
const OTHER_PROVIDER_ACCOUNT_ID = `test-cas-other-acc-${tag}`;
const OTHER_PROVIDER_ID = `test-cas-other-${tag}`;
const ADMIN_ID = `test-cas-admin-${tag}`;

let categoryId: string;
let areaId: string;

// Marketplace request + conversation (provider participant)
let mktRequestId: string;
let mktConvId: string;
let mktProviderPartId: string;
let mktAdminPartId: string;
let mktJobId: string;

// Direct-assignment conversation (no requestId)
let directOrgId: string;
let directAssignmentId: string;
let directConvId: string;
let directProviderPartId: string;
let directAdminPartId: string;

// Customer request for guest-token test
let guestRequestId: string;
let guestConvId: string;

// ─── setup ────────────────────────────────────────────────────────────────────

beforeAll(async () => {
  const [cat] = await db.select({ id: serviceCategoriesTable.id }).from(serviceCategoriesTable).limit(1);
  const [area] = await db.select({ id: arubaAreasTable.id }).from(arubaAreasTable).limit(1);
  expect(cat, "Need at least one seeded category").toBeTruthy();
  expect(area, "Need at least one seeded area").toBeTruthy();
  categoryId = cat.id;
  areaId = area.id;

  mktRequestId = `test-cas-req-mkt-${tag}`;
  mktConvId = `test-cas-conv-mkt-${tag}`;
  mktProviderPartId = `test-cas-part-mkt-prov-${tag}`;
  mktAdminPartId = `test-cas-part-mkt-admin-${tag}`;
  mktJobId = `test-cas-job-${tag}`;
  directOrgId = `test-cas-org-${tag}`;
  directAssignmentId = `test-cas-da-${tag}`;
  directConvId = `test-cas-conv-dir-${tag}`;
  directProviderPartId = `test-cas-part-dir-prov-${tag}`;
  directAdminPartId = `test-cas-part-dir-admin-${tag}`;
  guestRequestId = `test-cas-req-guest-${tag}`;
  guestConvId = `test-cas-conv-guest-${tag}`;

  // Provider accounts
  await db.insert(providerAccountsTable).values([
    { id: PROVIDER_ACCOUNT_ID, email: `cas-prov-${tag}@test.invalid`, passwordHash: "x" },
    { id: OTHER_PROVIDER_ACCOUNT_ID, email: `cas-other-${tag}@test.invalid`, passwordHash: "x" },
  ]).onConflictDoNothing();

  await db.insert(providerProfilesTable).values([
    { id: PROVIDER_ID, accountId: PROVIDER_ACCOUNT_ID, displayName: `CAS Provider ${tag}`, whatsapp: `+1-${tag.slice(0, 7)}` },
    { id: OTHER_PROVIDER_ID, accountId: OTHER_PROVIDER_ACCOUNT_ID, displayName: `CAS Other ${tag}`, whatsapp: `+1-${tag.slice(0, 5)}x` },
  ]).onConflictDoNothing();

  // Marketplace customer request
  await db.insert(customerRequestsTable).values({
    id: mktRequestId,
    requestNumber: `HA-CAS-MKT-${tag}`,
    fullName: `CAS Customer ${tag}`,
    email: `cas-cust-${tag}@test.invalid`,
    whatsapp: `+1-${tag.slice(0, 6)}`,
    categoryId,
    areaId,
    title: `CAS test marketplace ${tag}`,
    description: "chat action status test",
    status: "provider_selected",
    statusToken: `st-cas-${tag}`,
    preferredLanguage: "en",
  });

  // Job linking request to provider
  await db.insert(jobsTable).values({
    id: mktJobId,
    jobNumber: `JOB-CAS-${tag}`,
    requestId: mktRequestId,
    providerId: PROVIDER_ID,
    status: "selected",
  });

  // Marketplace conversation (provider-side)
  await db.insert(jobConversationsTable).values({
    id: mktConvId,
    jobType: "marketplace",
    requestId: mktRequestId,
    providerId: PROVIDER_ID,
    conversationSide: "provider",
    conversationStatus: "active",
  });

  await db.insert(jobConversationParticipantsTable).values([
    {
      id: mktProviderPartId,
      conversationId: mktConvId,
      participantType: "provider",
      userId: PROVIDER_ID,
      unreadCount: 0,
    },
    {
      id: mktAdminPartId,
      conversationId: mktConvId,
      participantType: "admin",
      userId: ADMIN_ID,
      unreadCount: 0,
    },
  ]);

  // Direct client org + assignment (required for the FK constraint on job_conversations)
  await db.insert(directClientOrganizationsTable).values({
    id: directOrgId,
    name: `CAS Test Org ${tag}`,
    financeEmail: `cas-org-${tag}@test.invalid`,
  }).onConflictDoNothing();

  await db.insert(directAssignmentsTable).values({
    id: directAssignmentId,
    assignmentNumber: `HD-CAS-${tag}`,
    clientOrgId: directOrgId,
    propertyName: `CAS Test Property ${tag}`,
    title: "CAS direct test",
    description: "chat action status test — direct",
    status: "accepted",
    createdBy: ADMIN_ID,
  }).onConflictDoNothing();

  // Direct-assignment conversation (no requestId) — provider + admin participants
  await db.insert(jobConversationsTable).values({
    id: directConvId,
    jobType: "direct",
    directAssignmentId,
    conversationSide: "provider",
    conversationStatus: "active",
  });

  await db.insert(jobConversationParticipantsTable).values([
    {
      id: directProviderPartId,
      conversationId: directConvId,
      participantType: "provider",
      userId: PROVIDER_ID,
      unreadCount: 0,
    },
    {
      id: directAdminPartId,
      conversationId: directConvId,
      participantType: "admin",
      userId: ADMIN_ID,
      unreadCount: 0,
    },
  ]);

  // Guest customer request + conversation (for guest-token test)
  await db.insert(customerRequestsTable).values({
    id: guestRequestId,
    requestNumber: `HA-CAS-GUEST-${tag}`,
    fullName: `CAS Guest Customer ${tag}`,
    email: `cas-guest-${tag}@test.invalid`,
    whatsapp: `+1-${tag.slice(0, 4)}gg`,
    categoryId,
    areaId,
    title: `CAS guest test ${tag}`,
    description: "chat action status guest test",
    status: "provider_selected",
    statusToken: `st-cas-guest-${tag}`,
    preferredLanguage: "en",
  });

  await db.insert(jobConversationsTable).values({
    id: guestConvId,
    jobType: "marketplace",
    requestId: guestRequestId,
    conversationSide: "customer",
    conversationStatus: "active",
  });

  await db.insert(jobConversationParticipantsTable).values({
    id: `test-cas-part-guest-${tag}`,
    conversationId: guestConvId,
    participantType: "customer",
    userId: guestRequestId,
    unreadCount: 0,
  });
});

// ─── cleanup ──────────────────────────────────────────────────────────────────

afterAll(async () => {
  const convIds = [mktConvId, directConvId, guestConvId];
  const requestIds = [mktRequestId, guestRequestId];

  await db.delete(jobConversationParticipantsTable).where(
    inArray(jobConversationParticipantsTable.conversationId, convIds),
  );
  await db.delete(jobConversationsTable).where(inArray(jobConversationsTable.id, convIds));
  // Delete history rows referencing the job/request before deleting the job/request itself
  await db.delete(jobStatusHistoryTable).where(eq(jobStatusHistoryTable.jobId, mktJobId));
  await db.delete(requestStatusHistoryTable).where(eq(requestStatusHistoryTable.requestId, mktRequestId));
  await db.delete(jobsTable).where(eq(jobsTable.id, mktJobId));
  await db.delete(customerRequestsTable).where(inArray(customerRequestsTable.id, requestIds));
  await db.delete(directAssignmentsTable).where(eq(directAssignmentsTable.id, directAssignmentId));
  await db.delete(directClientOrganizationsTable).where(eq(directClientOrganizationsTable.id, directOrgId));
  await db.delete(providerProfilesTable).where(
    inArray(providerProfilesTable.id, [PROVIDER_ID, OTHER_PROVIDER_ID]),
  );
  await db.delete(providerAccountsTable).where(
    inArray(providerAccountsTable.id, [PROVIDER_ACCOUNT_ID, OTHER_PROVIDER_ACCOUNT_ID]),
  );
  await pool.end();
});

// ─── tests ────────────────────────────────────────────────────────────────────

describe("POST /api/jobs/:conversationId/actions/status — authentication & authorization", () => {
  it("returns 401 without any auth", async () => {
    const res = await request(app)
      .post(`/api/jobs/${mktConvId}/actions/status`)
      .send({ status: "on_my_way" });
    expect(res.status).toBe(401);
  });

  it("returns 403 when provider is not a participant in the conversation", async () => {
    // OTHER_PROVIDER is not a participant in mktConvId
    const jwt = providerJwt(OTHER_PROVIDER_ACCOUNT_ID, OTHER_PROVIDER_ID);
    const res = await request(app)
      .post(`/api/jobs/${mktConvId}/actions/status`)
      .set("Authorization", `Bearer ${jwt}`)
      .send({ status: "on_my_way" });
    expect(res.status).toBe(403);
  });

  it("returns 403 when customer uses guest token", async () => {
    const res = await request(app)
      .post(`/api/jobs/${guestConvId}/actions/status`)
      .set("x-guest-token", `st-cas-guest-${tag}`)
      .send({ status: "on_my_way" });
    expect(res.status).toBe(403);
  });
});

describe("POST /api/jobs/:conversationId/actions/status — direct assignment conversations", () => {
  it("returns 400 for provider on a direct-assignment conversation", async () => {
    const jwt = providerJwt(PROVIDER_ACCOUNT_ID, PROVIDER_ID);
    const res = await request(app)
      .post(`/api/jobs/${directConvId}/actions/status`)
      .set("Authorization", `Bearer ${jwt}`)
      .send({ status: "on_my_way" });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/marketplace/i);
  });

  it("returns 400 for admin on a direct-assignment conversation", async () => {
    const jwt = adminJwt(ADMIN_ID);
    const res = await request(app)
      .post(`/api/jobs/${directConvId}/actions/status`)
      .set("Authorization", `Bearer ${jwt}`)
      .send({ status: "under_review" });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/marketplace/i);
  });
});

describe("POST /api/jobs/:conversationId/actions/status — allowlist enforcement", () => {
  it("returns 400 when provider sends a status not in the allowlist (e.g. completed)", async () => {
    const jwt = providerJwt(PROVIDER_ACCOUNT_ID, PROVIDER_ID);
    const res = await request(app)
      .post(`/api/jobs/${mktConvId}/actions/status`)
      .set("Authorization", `Bearer ${jwt}`)
      .send({ status: "completed" });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/on_my_way|arrived|work_started/);
  });

  it("returns 400 when provider sends cancelled (terminal state, blocked)", async () => {
    const jwt = providerJwt(PROVIDER_ACCOUNT_ID, PROVIDER_ID);
    const res = await request(app)
      .post(`/api/jobs/${mktConvId}/actions/status`)
      .set("Authorization", `Bearer ${jwt}`)
      .send({ status: "cancelled" });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/cannot be set from chat/i);
  });

  it("returns 400 when admin sends completed (terminal state, blocked)", async () => {
    const jwt = adminJwt(ADMIN_ID);
    const res = await request(app)
      .post(`/api/jobs/${mktConvId}/actions/status`)
      .set("Authorization", `Bearer ${jwt}`)
      .send({ status: "completed" });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/cannot be set from chat/i);
  });

  it("returns 400 when admin sends an arbitrary string", async () => {
    const jwt = adminJwt(ADMIN_ID);
    const res = await request(app)
      .post(`/api/jobs/${mktConvId}/actions/status`)
      .set("Authorization", `Bearer ${jwt}`)
      .send({ status: "totally_fake_status" });
    expect(res.status).toBe(400);
  });
});

describe("POST /api/jobs/:conversationId/actions/status — valid updates", () => {
  it("provider can set on_my_way → 200 and job status is updated in DB", async () => {
    const jwt = providerJwt(PROVIDER_ACCOUNT_ID, PROVIDER_ID);
    const res = await request(app)
      .post(`/api/jobs/${mktConvId}/actions/status`)
      .set("Authorization", `Bearer ${jwt}`)
      .send({ status: "on_my_way" });
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.status).toBe("on_my_way");

    // Verify DB updated
    const [job] = await db.select({ status: jobsTable.status }).from(jobsTable).where(eq(jobsTable.id, mktJobId)).limit(1);
    expect(job?.status).toBe("on_my_way");
  });

  it("provider can set arrived → 200 and job status is updated", async () => {
    const jwt = providerJwt(PROVIDER_ACCOUNT_ID, PROVIDER_ID);
    const res = await request(app)
      .post(`/api/jobs/${mktConvId}/actions/status`)
      .set("Authorization", `Bearer ${jwt}`)
      .send({ status: "arrived" });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("arrived");

    const [job] = await db.select({ status: jobsTable.status }).from(jobsTable).where(eq(jobsTable.id, mktJobId)).limit(1);
    expect(job?.status).toBe("arrived");
  });

  it("admin can set under_review → 200 and request status is updated in DB", async () => {
    const jwt = adminJwt(ADMIN_ID);
    const res = await request(app)
      .post(`/api/jobs/${mktConvId}/actions/status`)
      .set("Authorization", `Bearer ${jwt}`)
      .send({ status: "under_review" });
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.status).toBe("under_review");

    const [req] = await db.select({ status: customerRequestsTable.status }).from(customerRequestsTable).where(eq(customerRequestsTable.id, mktRequestId)).limit(1);
    expect(req?.status).toBe("under_review");
  });

  it("admin can set work_in_progress → 200 and request status is updated", async () => {
    const jwt = adminJwt(ADMIN_ID);
    const res = await request(app)
      .post(`/api/jobs/${mktConvId}/actions/status`)
      .set("Authorization", `Bearer ${jwt}`)
      .send({ status: "work_in_progress" });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("work_in_progress");

    const [req] = await db.select({ status: customerRequestsTable.status }).from(customerRequestsTable).where(eq(customerRequestsTable.id, mktRequestId)).limit(1);
    expect(req?.status).toBe("work_in_progress");
  });
});
