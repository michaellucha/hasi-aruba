/**
 * Package 0 (openbot/p0-allowlist): an organization's Hasi Direct provider list is enforced. A
 * provider not on it gets no new work (invite, assign, accept, start); work already done can still
 * be submitted and is flagged to the admin.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { inArray } from "drizzle-orm";
import { db, pool } from "@workspace/db";
import {
  directAssignmentInvitesTable, directAssignmentsTable, directClientOrganizationsTable, directClientOrgProvidersTable,
  mediaUploadTokensTable, providerProfilesTable,
} from "@workspace/db/schema";
import app from "../app.js";
import { signToken } from "../lib/auth.js";
import { providerEnabledForOrg } from "../lib/directAccess.js";

const tag = Math.random().toString(36).slice(2, 10);
const ON = `p0a-on-${tag}`, OFF = `p0a-off-${tag}`, ORG = `p0a-org-${tag}`;
const J = { draft: `p0a-draft-${tag}`, invited: `p0a-inv-${tag}`, accepted: `p0a-acc-${tag}`, working: `p0a-work-${tag}` };
const jobs = Object.values(J);
const tokenIds: string[] = [];
const created: string[] = [];
const providerToken = (id: string) => signToken({ sub: id, role: "provider", email: `${id}@test.invalid`, providerId: id }, 300);
const admin = { authorization: `Bearer ${signToken({ sub: `p0a-admin-${tag}`, role: "admin", email: `p0a-admin-${tag}@test.invalid` }, 300)}` };

async function job(id: string, status: string, provider: string | null, inviteStatus?: string) {
  await db.insert(directAssignmentsTable).values({
    id, assignmentNumber: `HD-${id}`, clientOrgId: ORG, assignmentType: "direct", status, assignedProviderId: provider,
    propertyName: "Villa Test", title: "Fix the tap", description: "Kitchen tap drips", labourPrice: 100, createdBy: "p0a@test.invalid",
  });
  if (provider && inviteStatus) {
    await db.insert(directAssignmentInvitesTable).values({ id: `inv-${id}`, assignmentId: id, providerId: provider, status: inviteStatus });
  }
}

describe("Package 0: an organization's provider list is enforced", () => {
  beforeAll(async () => {
    for (const id of [ON, OFF]) {
      await db.insert(providerProfilesTable).values({ id, displayName: id, email: `${id}@test.invalid`, status: "active", hasDirectApproved: true });
    }
    await db.insert(directClientOrganizationsTable).values({ id: ORG, name: "Lucha Test", financeEmail: `${ORG}@test.invalid` });
    await db.insert(directClientOrgProvidersTable).values([
      { id: `cop-on-${tag}`, clientOrgId: ORG, providerId: ON, enabled: true },
      { id: `cop-off-${tag}`, clientOrgId: ORG, providerId: OFF, enabled: false }, // was on the list, then removed
    ]);
    await job(J.draft, "draft", null);
    await job(J.invited, "invited", OFF, "invited");
    await job(J.accepted, "accepted", OFF, "accepted");
    await job(J.working, "in_progress", OFF, "accepted");
  });

  afterAll(async () => {
    jobs.push(...created.filter(Boolean));
    await pool.query("DELETE FROM direct_assignment_audit WHERE assignment_id = ANY($1)", [jobs]).catch(() => {});
    await pool.query("DELETE FROM direct_assignment_media WHERE assignment_id = ANY($1)", [jobs]).catch(() => {});
    await pool.query("DELETE FROM notifications WHERE event_key LIKE ANY($1)", [jobs.map((j) => `%${j}%`)]).catch(() => {});
    await db.delete(directAssignmentInvitesTable).where(inArray(directAssignmentInvitesTable.assignmentId, jobs)).catch(() => {});
    await db.delete(directAssignmentsTable).where(inArray(directAssignmentsTable.id, jobs)).catch(() => {});
    await db.delete(directClientOrgProvidersTable).where(inArray(directClientOrgProvidersTable.clientOrgId, [ORG])).catch(() => {});
    await db.delete(directClientOrganizationsTable).where(inArray(directClientOrganizationsTable.id, [ORG])).catch(() => {});
    await db.delete(providerProfilesTable).where(inArray(providerProfilesTable.id, [ON, OFF])).catch(() => {});
    if (tokenIds.length) await db.delete(mediaUploadTokensTable).where(inArray(mediaUploadTokensTable.id, tokenIds)).catch(() => {});
  });

  it("the list decides; jobs without an organization are not limited", async () => {
    expect(await providerEnabledForOrg(ON, ORG)).toBe(true);
    expect(await providerEnabledForOrg(OFF, ORG)).toBe(false);
    expect(await providerEnabledForOrg(`p0a-never-${tag}`, ORG)).toBe(false);
    expect(await providerEnabledForOrg(OFF, null)).toBe(true);
  });

  it("an admin cannot invite or assign a provider who is not on the list", async () => {
    const bad = await request(app).post(`/api/admin/direct/assignments/${J.draft}/invite`).set(admin).send({ providerIds: [OFF] });
    expect(bad.status).toBe(400);
    expect(bad.body.code).toBe("provider_not_enabled");
    const patch = await request(app).patch(`/api/admin/direct/assignments/${J.draft}`).set(admin).send({ assignedProviderId: OFF });
    expect(patch.status).toBe(400);
    const ok = await request(app).post(`/api/admin/direct/assignments/${J.draft}/invite`).set(admin).send({ providerIds: [ON] });
    expect(ok.status).toBe(200);
  });

  it("creating a job: explicit providers must be on the list, and 'send to all' reaches only the list", async () => {
    const base = { clientOrgId: ORG, propertyName: "Villa Test", title: "Fix the gate", description: "The gate does not close" };
    const bad = await request(app).post("/api/admin/direct/assignments").set(admin).send({ ...base, providerIds: [OFF] });
    expect(bad.status).toBe(400);
    expect(bad.body.code).toBe("provider_not_enabled");
    const all = await request(app).post("/api/admin/direct/assignments").set(admin).send({ ...base, sendToAll: true });
    expect(all.status).toBe(201);
    created.push(all.body.id ?? all.body.assignment?.id);
    const invited = (await pool.query("SELECT provider_id FROM direct_assignment_invites WHERE assignment_id = $1", [created[created.length - 1]])).rows.map((r) => r.provider_id);
    expect(invited).toEqual([ON]);
  });

  it("a removed provider cannot accept an earlier invite or start accepted work", async () => {
    const auth = { authorization: `Bearer ${providerToken(OFF)}` };
    const acc = await request(app).post(`/api/provider/direct/assignments/${J.invited}/accept`).set(auth).send({});
    expect(acc.status).toBe(403);
    expect(acc.body.code).toBe("provider_not_enabled");
    const start = await request(app).post(`/api/provider/direct/assignments/${J.accepted}/start`).set(auth).send({});
    expect(start.status).toBe(403);
    expect((await pool.query("SELECT status FROM direct_assignments WHERE id = ANY($1) ORDER BY id", [[J.invited, J.accepted]])).rows.map((r) => r.status).sort())
      .toEqual(["accepted", "invited"]);
  });

  it("a removed provider can still submit work already done; the admin is told to review it", async () => {
    const tid = `p0a-tok-${tag}`;
    tokenIds.push(tid);
    await db.insert(mediaUploadTokensTable).values({
      id: tid, objectPath: `/objects/uploads/${tid}`, contentType: "image/jpeg", sizeBytes: 3,
      expiresAt: new Date(Date.now() + 3600e3), issuerType: "provider", issuerId: OFF,
    });
    const res = await request(app).post(`/api/provider/direct/assignments/${J.working}/complete`)
      .set({ authorization: `Bearer ${providerToken(OFF)}` })
      .send({
        finalAmount: 120, completionDate: "2026-11-15",
        description: "Replaced the kitchen mixer tap and checked that nothing leaks under the sink.",
        imageUrls: [`/objects/uploads/${tid}`], imageUploadTokenIds: [tid],
      });
    expect(res.status).toBe(200);
    const audit = await pool.query("SELECT description FROM direct_assignment_audit WHERE assignment_id = $1 AND action = 'submit_completion'", [J.working]);
    expect(audit.rows[0]?.description).toContain("no longer enabled");
  });
});
