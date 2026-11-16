/**
 * The organization that reported a Hasi Direct job gets a bell (and push) when the provider
 * accepts it, starts it, and when Hasi approves the finished work, not only a chat line.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { inArray } from "drizzle-orm";
import { db, pool } from "@workspace/db";
import {
  directAssignmentInvitesTable, directAssignmentsTable, directClientOrganizationsTable, directClientOrgProvidersTable,
  orgAccountsTable, providerProfilesTable,
} from "@workspace/db/schema";
import app from "../app.js";
import { signToken } from "../lib/auth.js";

const tag = Math.random().toString(36).slice(2, 10);
const PROV = `ob-prov-${tag}`, ORG = `ob-org-${tag}`, COLIN = `ob-colin-${tag}`;
const J = { invited: `ob-inv-${tag}`, review: `ob-rev-${tag}` };
const jobs = Object.values(J);
const provider = { authorization: `Bearer ${signToken({ sub: PROV, role: "provider", email: `${PROV}@test.invalid`, providerId: PROV }, 300)}` };
const admin = { authorization: `Bearer ${signToken({ sub: `ob-admin-${tag}`, role: "admin", email: `ob-admin-${tag}@test.invalid` }, 300)}` };

const orgBells = async (job: string) => (await pool.query(
  "SELECT title FROM notifications WHERE recipient_type = 'org_user' AND recipient_id = $1 AND link_path = $2 ORDER BY created_at",
  [COLIN, `/org/requests/${job}`],
)).rows.map((r: { title: string }) => r.title);

/** notify() runs after the response; give it a moment. */
/** The bells are sent after the response; under a loaded test run wait until they land (max 5 s). */
async function bellsWhen(job: string, n: number): Promise<string[]> {
  for (let i = 0; i < 50; i++) {
    const b = await orgBells(job);
    if (b.length >= n) return b;
    await new Promise((r) => setTimeout(r, 100));
  }
  return orgBells(job);
}

describe("organization bells for a Hasi Direct job", () => {
  beforeAll(async () => {
    await db.insert(providerProfilesTable).values({ id: PROV, displayName: PROV, email: `${PROV}@test.invalid`, status: "active", hasDirectApproved: true, whatsapp: "2975550999" });
    await db.insert(directClientOrganizationsTable).values({ id: ORG, name: "Lucha Test", financeEmail: `${ORG}@test.invalid` });
    await db.insert(directClientOrgProvidersTable).values({ id: `cop-${tag}`, clientOrgId: ORG, providerId: PROV, enabled: true });
    await db.insert(orgAccountsTable).values({ id: COLIN, orgId: ORG, email: `${COLIN}@test.invalid`, name: "Colin", role: "manager" });
    for (const [id, status] of [[J.invited, "invited"], [J.review, "provider_marked_complete"]] as const) {
      await db.insert(directAssignmentsTable).values({
        id, assignmentNumber: `HD-${id}`, clientOrgId: ORG, assignmentType: "direct", status, assignedProviderId: PROV,
        propertyName: "Safir 4", title: "AC leaking", description: "Water drips from the AC", labourPrice: 150, createdBy: "ob@test.invalid",
        ...(status === "provider_marked_complete" ? { completionFinalAmount: 150, completionDate: "2026-11-16", completionDescription: "Cleared the drain" } : {}),
      });
      await db.insert(directAssignmentInvitesTable).values({ id: `inv-${id}`, assignmentId: id, providerId: PROV, status: status === "invited" ? "invited" : "accepted" });
    }
  });

  afterAll(async () => {
    await pool.query("DELETE FROM notifications WHERE event_key LIKE ANY($1) OR recipient_id = $2", [jobs.map((j) => `%${j}%`), COLIN]).catch(() => {});
    for (const t of ["direct_assignment_audit", "direct_assignment_media", "direct_eligible_jobs", "provider_fee_entries"]) {
      await pool.query(`DELETE FROM ${t} WHERE assignment_id = ANY($1)`, [jobs]).catch(() => {});
    }
    await pool.query("DELETE FROM job_messages WHERE conversation_id IN (SELECT id FROM job_conversations WHERE direct_assignment_id = ANY($1))", [jobs]).catch(() => {});
    await pool.query("DELETE FROM job_conversation_participants WHERE conversation_id IN (SELECT id FROM job_conversations WHERE direct_assignment_id = ANY($1))", [jobs]).catch(() => {});
    await pool.query("DELETE FROM job_conversations WHERE direct_assignment_id = ANY($1)", [jobs]).catch(() => {});
    await db.delete(directAssignmentInvitesTable).where(inArray(directAssignmentInvitesTable.assignmentId, jobs)).catch(() => {});
    await db.delete(directAssignmentsTable).where(inArray(directAssignmentsTable.id, jobs)).catch(() => {});
    await db.delete(orgAccountsTable).where(inArray(orgAccountsTable.id, [COLIN])).catch(() => {});
    await db.delete(directClientOrgProvidersTable).where(inArray(directClientOrgProvidersTable.clientOrgId, [ORG])).catch(() => {});
    await db.delete(directClientOrganizationsTable).where(inArray(directClientOrganizationsTable.id, [ORG])).catch(() => {});
    await db.delete(providerProfilesTable).where(inArray(providerProfilesTable.id, [PROV])).catch(() => {});
  });

  it("accept and start each ring the organization's bell", async () => {
    expect((await request(app).post(`/api/provider/direct/assignments/${J.invited}/accept`).set(provider).send({})).status).toBe(200);
    expect(await bellsWhen(J.invited, 1)).toEqual(["Provider accepted"]); // the first lands before the second
    expect((await request(app).post(`/api/provider/direct/assignments/${J.invited}/start`).set(provider).send({})).status).toBe(200);
    expect(await bellsWhen(J.invited, 2)).toEqual(["Provider accepted", "Work started"]);
  });

  it("the organization sees the provider's name but never their phone number (contact goes through Hasi)", async () => {
    const org = { authorization: `Bearer ${signToken({ sub: COLIN, role: "org_user", email: `${COLIN}@test.invalid`, orgId: ORG, orgRole: "manager" }, 300)}` };
    const res = await request(app).get(`/api/org/assignments/${J.invited}`).set(org);
    expect(res.status).toBe(200);
    expect(res.body.assignedProvider?.name).toBeTruthy();
    expect(JSON.stringify(res.body)).not.toContain("5550999");
  });

  it("approving the finished work rings the organization's bell", async () => {
    const res = await request(app).post(`/api/admin/direct/assignments/${J.review}/approve`).set(admin).send({});
    expect(res.status).toBe(200);
    expect(await bellsWhen(J.review, 1)).toEqual(["Completion approved"]);
  });
});
