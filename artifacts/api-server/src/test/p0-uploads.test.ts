/**
 * Package 0 security fixes (openbot/p0-uploads): who may attach and see Direct job files, and
 * property access ending with the job.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { eq, inArray } from "drizzle-orm";
import { db, pool } from "@workspace/db";
import {
  directAssignmentInvitesTable, directAssignmentMediaTable, directAssignmentsTable, directClientOrganizationsTable,
  jobConversationsTable, jobMessagesTable, jobPropertyAccessGrantsTable, luchaPropertiesTable, mediaUploadTokensTable,
  providerProfilesTable,
} from "@workspace/db/schema";
import app from "../app.js";
import { signToken } from "../lib/auth.js";
import { tokenFresh, tokenUsableBy } from "../lib/uploadTokens.js";

const tag = Math.random().toString(36).slice(2, 10);
const P1 = `p0u-prov1-${tag}`, P2 = `p0u-prov2-${tag}`, P3 = `p0u-prov3-${tag}`;
const ORG_A = `p0u-orgA-${tag}`, ORG_B = `p0u-orgB-${tag}`;
const JOB_A = `p0u-jobA-${tag}`, JOB_B = `p0u-jobB-${tag}`, JOB_C = `p0u-jobC-${tag}`, JOB_D = `p0u-jobD-${tag}`;
const tokenIds: string[] = [];
const providerToken = (id: string) => signToken({ sub: id, role: "provider", email: `${id}@test.invalid`, providerId: id }, 300);
const adminToken = () => signToken({ sub: `p0u-admin-${tag}`, role: "admin", email: `p0u-admin-${tag}@test.invalid` }, 300);

async function token(issuer: string | null, extra: Partial<{ usedAt: Date; expiresAt: Date }> = {}) {
  const id = `p0u-tok-${tokenIds.length}-${tag}`;
  tokenIds.push(id);
  await db.insert(mediaUploadTokensTable).values({
    id, objectPath: `/objects/uploads/${id}`, contentType: "image/jpeg", sizeBytes: 3,
    expiresAt: extra.expiresAt ?? new Date(Date.now() + 3600e3), usedAt: extra.usedAt ?? null,
    issuerType: issuer ? "provider" : null, issuerId: issuer,
  });
  return `/objects/uploads/${id}`;
}

async function job(id: string, org: string, provider: string, status: string) {
  await db.insert(directAssignmentsTable).values({
    id, assignmentNumber: `HD-${id}`, clientOrgId: org, assignmentType: "direct", status, assignedProviderId: provider,
    propertyName: "Villa Test", title: "Fix the tap", description: "Kitchen tap drips", labourPrice: 100, createdBy: "p0u@test.invalid",
  });
  await db.insert(directAssignmentInvitesTable).values({ id: `inv-${id}`, assignmentId: id, providerId: provider, status: "accepted" });
}

const progress = (provider: string, jobId: string, imageUrls: string[]) =>
  request(app).post(`/api/provider/direct/assignments/${jobId}/progress`)
    .set("authorization", `Bearer ${providerToken(provider)}`).send({ text: "Working on it", imageUrls });

describe("Package 0: upload ownership and access", () => {
  beforeAll(async () => {
    for (const id of [P1, P2, P3]) {
      await db.insert(providerProfilesTable).values({ id, displayName: id, email: `${id}@test.invalid`, status: "active", hasDirectApproved: true });
    }
    for (const id of [ORG_A, ORG_B]) await db.insert(directClientOrganizationsTable).values({ id, name: id, financeEmail: `${id}@test.invalid` });
    await job(JOB_A, ORG_A, P1, "in_progress");
    await job(JOB_B, ORG_B, P2, "in_progress");
    await job(JOB_C, ORG_A, P1, "accepted");
  });

  afterAll(async () => {
    const jobs = [JOB_A, JOB_B, JOB_C, JOB_D];
    await db.delete(jobPropertyAccessGrantsTable).where(inArray(jobPropertyAccessGrantsTable.jobId, jobs)).catch(() => {});
    await pool.query("DELETE FROM job_conversations WHERE direct_assignment_id = ANY($1)", [jobs]).catch(() => {});
    await db.delete(luchaPropertiesTable).where(eq(luchaPropertiesTable.id, `p0u-prop-${tag}`)).catch(() => {});
    await db.delete(directAssignmentMediaTable).where(inArray(directAssignmentMediaTable.assignmentId, jobs)).catch(() => {});
    await pool.query("DELETE FROM direct_assignment_audit WHERE assignment_id = ANY($1)", [jobs]).catch(() => {});
    await db.delete(directAssignmentInvitesTable).where(inArray(directAssignmentInvitesTable.assignmentId, jobs)).catch(() => {});
    await pool.query("DELETE FROM notifications WHERE event_key LIKE ANY($1)", [jobs.map((j) => `%${j}%`)]).catch(() => {});
    await db.delete(directAssignmentsTable).where(inArray(directAssignmentsTable.id, jobs)).catch(() => {});
    await db.delete(directClientOrganizationsTable).where(inArray(directClientOrganizationsTable.id, [ORG_A, ORG_B])).catch(() => {});
    await db.delete(providerProfilesTable).where(inArray(providerProfilesTable.id, [P1, P2, P3])).catch(() => {});
    if (tokenIds.length) await db.delete(mediaUploadTokensTable).where(inArray(mediaUploadTokensTable.id, tokenIds)).catch(() => {});
  });

  it("an upload token is usable only by whoever it was issued to, and only once", () => {
    expect(tokenUsableBy({ issuerType: null, issuerId: null }, { type: "provider", id: "a" })).toBe(true);
    expect(tokenUsableBy({ issuerType: "provider", issuerId: "a" }, { type: "provider", id: "a" })).toBe(true);
    expect(tokenUsableBy({ issuerType: "provider", issuerId: "a" }, { type: "provider", id: "b" })).toBe(false);
    expect(tokenUsableBy({ issuerType: "provider", issuerId: "a" }, { type: "org_user", id: "a" })).toBe(false);
    expect(tokenFresh({ usedAt: null, expiresAt: new Date(Date.now() + 1000) })).toBe(true);
    expect(tokenFresh({ usedAt: new Date(), expiresAt: new Date(Date.now() + 1000) })).toBe(false);
    expect(tokenFresh({ usedAt: null, expiresAt: new Date(Date.now() - 1000) })).toBe(false);
  });

  it("a progress note cannot attach another organization's file", async () => {
    const theirs = await token(P2, { usedAt: new Date() });
    await db.insert(directAssignmentMediaTable).values({ id: `m-${tag}-b`, assignmentId: JOB_B, url: theirs, mediaType: "photo" });
    const res = await progress(P1, JOB_A, [theirs]);
    expect(res.status).toBe(400);
    const onA = await db.select().from(directAssignmentMediaTable).where(eq(directAssignmentMediaTable.assignmentId, JOB_A));
    expect(onA.map((m) => m.url)).not.toContain(theirs);
  });

  it("a progress note takes the provider's own fresh upload once, and the same photo again later", async () => {
    const mine = await token(P1);
    expect((await progress(P1, JOB_A, [mine])).status).toBe(200);
    const [tok] = await db.select().from(mediaUploadTokensTable).where(eq(mediaUploadTokensTable.objectPath, mine));
    expect(tok.usedAt).not.toBeNull();
    // Already on this job: may be referenced again.
    expect((await progress(P1, JOB_A, [mine])).status).toBe(200);
    // Generic (no issuer) uploads still work, as the portal and older flows use them.
    expect((await progress(P1, JOB_A, [await token(null)])).status).toBe(200);
  });

  it("a progress note refuses another provider's token, a used token and an unknown path", async () => {
    expect((await progress(P1, JOB_A, [await token(P2)])).status).toBe(400);
    expect((await progress(P1, JOB_A, [await token(P1, { usedAt: new Date() })])).status).toBe(400);
    expect((await progress(P1, JOB_A, ["/objects/uploads/never-issued"])).status).toBe(400);
  });

  it("a job's file is shown to its provider only", async () => {
    const file = await token(null, { usedAt: new Date() });
    await db.insert(directAssignmentMediaTable).values({ id: `m-${tag}-s1`, assignmentId: JOB_B, url: file, mediaType: "photo" });
    const get = (p: string) => request(app).get(`/api/storage${file}`).set("authorization", `Bearer ${providerToken(p)}`);
    expect((await get(P2)).status).not.toBe(403); // the file itself is not in test storage; access was allowed
    expect((await get(P1)).status).toBe(403);
  });

  it("a provider who declines loses the property access shared while the job was offered", async () => {
    const prop = `p0u-propd-${tag}`, conv = `p0u-convd-${tag}`, msg = `p0u-msgd-${tag}`, grant = `p0u-grantd-${tag}`;
    await db.insert(directAssignmentsTable).values({
      id: JOB_D, assignmentNumber: `HD-${JOB_D}`, clientOrgId: ORG_A, assignmentType: "direct", status: "invited", assignedProviderId: P1,
      propertyName: "Villa Test", title: "Fix the tap", description: "Kitchen tap drips", labourPrice: 100, createdBy: "p0u@test.invalid",
    });
    await db.insert(directAssignmentInvitesTable).values({ id: `inv-${JOB_D}`, assignmentId: JOB_D, providerId: P1, status: "invited" });
    await db.insert(luchaPropertiesTable).values({ id: prop, name: "Villa Test", address: "Test 2", createdBy: "p0u@test.invalid" });
    await db.insert(jobConversationsTable).values({ id: conv, jobType: "direct", directAssignmentId: JOB_D, conversationSide: "provider", conversationStatus: "active" });
    await db.insert(jobMessagesTable).values({ id: msg, conversationId: conv, senderType: "admin", messageType: "property_access", body: "{}" });
    await db.insert(jobPropertyAccessGrantsTable).values({
      id: grant, conversationId: conv, messageId: msg, jobId: JOB_D, propertyId: prop, sharedByAdminId: "p0u@test.invalid",
      assignedProviderId: P1, expiresAt: new Date(Date.now() + 86400e3),
    });
    const res = await request(app).post(`/api/provider/direct/assignments/${JOB_D}/decline`)
      .set("authorization", `Bearer ${providerToken(P1)}`).send({ reason: "busy" });
    expect(res.status).toBe(200);
    const [g] = await db.select().from(jobPropertyAccessGrantsTable).where(eq(jobPropertyAccessGrantsTable.id, grant));
    expect(g.revokedAt).not.toBeNull();
    await db.delete(luchaPropertiesTable).where(eq(luchaPropertiesTable.id, prop)).catch(() => {});
  });

  it("cancelling a job revokes its property access grants", async () => {
    const prop = `p0u-prop-${tag}`, conv = `p0u-conv-${tag}`, msg = `p0u-msg-${tag}`, grant = `p0u-grant-${tag}`;
    await db.insert(luchaPropertiesTable).values({ id: prop, name: "Villa Test", address: "Test 1", createdBy: "p0u@test.invalid" });
    await db.insert(jobConversationsTable).values({ id: conv, jobType: "direct", directAssignmentId: JOB_C, conversationSide: "provider", conversationStatus: "active" });
    await db.insert(jobMessagesTable).values({ id: msg, conversationId: conv, senderType: "admin", messageType: "property_access", body: "{}" });
    await db.insert(jobPropertyAccessGrantsTable).values({
      id: grant, conversationId: conv, messageId: msg, jobId: JOB_C, propertyId: prop, sharedByAdminId: "p0u@test.invalid",
      assignedProviderId: P1, expiresAt: new Date(Date.now() + 86400e3),
    });
    const res = await request(app).patch(`/api/admin/direct/assignments/${JOB_C}`)
      .set("authorization", `Bearer ${adminToken()}`).send({ status: "cancelled" });
    expect(res.status).toBe(200);
    const [g] = await db.select().from(jobPropertyAccessGrantsTable).where(eq(jobPropertyAccessGrantsTable.id, grant));
    expect(g.revokedAt).not.toBeNull();
  });
});
