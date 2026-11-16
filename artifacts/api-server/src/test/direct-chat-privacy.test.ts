/**
 * Hasi Direct: one chat shared by the provider, the organization (Lucha) and Hasi. Contact goes
 * through Hasi (Michael, 16 Nov 2026): a phone number or email address that the provider or an
 * organization user types is hidden from the others; Hasi keeps the original as an internal note,
 * which the organization never sees.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { inArray } from "drizzle-orm";
import { db, pool } from "@workspace/db";
import {
  directAssignmentInvitesTable, directAssignmentsTable, directClientOrganizationsTable, orgAccountsTable, providerProfilesTable,
} from "@workspace/db/schema";
import app from "../app.js";
import { signToken } from "../lib/auth.js";
import { openJobConversation } from "../lib/chatService.js";

const tag = Math.random().toString(36).slice(2, 10);
const PROV = `dcp-prov-${tag}`, ORG = `dcp-org-${tag}`, COLIN = `dcp-colin-${tag}`, JOB = `dcp-job-${tag}`;
const provider = { authorization: `Bearer ${signToken({ sub: PROV, role: "provider", email: `${PROV}@test.invalid`, providerId: PROV }, 300)}` };
const org = { authorization: `Bearer ${signToken({ sub: COLIN, role: "org_user", email: `${COLIN}@test.invalid`, orgId: ORG, orgRole: "manager" }, 300)}` };
let conv = "";

const rows = async () => (await pool.query(
  "SELECT sender_type, message_type, body FROM job_messages WHERE conversation_id = $1 ORDER BY created_at", [conv],
)).rows as Array<{ sender_type: string; message_type: string; body: string }>;

describe("Hasi Direct chat: contact details stay with Hasi", () => {
  beforeAll(async () => {
    await db.insert(providerProfilesTable).values({ id: PROV, displayName: PROV, email: `${PROV}@test.invalid`, status: "active", hasDirectApproved: true });
    await db.insert(directClientOrganizationsTable).values({ id: ORG, name: "Lucha Test", financeEmail: `${ORG}@test.invalid` });
    await db.insert(orgAccountsTable).values({ id: COLIN, orgId: ORG, email: `${COLIN}@test.invalid`, name: "Colin", role: "manager" });
    await db.insert(directAssignmentsTable).values({
      id: JOB, assignmentNumber: `HD-${JOB}`, clientOrgId: ORG, assignmentType: "direct", status: "in_progress", assignedProviderId: PROV,
      propertyName: "Safir 4", title: "AC leaking", description: "Water drips", labourPrice: 150, createdBy: "dcp@test.invalid",
    });
    await db.insert(directAssignmentInvitesTable).values({ id: `inv-${JOB}`, assignmentId: JOB, providerId: PROV, status: "accepted" });
    conv = await openJobConversation({
      jobType: "direct", directAssignmentId: JOB, providerId: PROV, conversationType: "direct",
      providerUserId: PROV, orgAccountIds: [COLIN], organizationId: ORG,
    });
  });

  afterAll(async () => {
    await pool.query("DELETE FROM notifications WHERE event_key LIKE 'chat:%' AND created_at > now() - interval '1 hour' AND body LIKE 'Someone wrote a phone number%'").catch(() => {});
    await pool.query("DELETE FROM notifications WHERE recipient_id = ANY($1) OR event_key LIKE $2", [[PROV, COLIN], `%${JOB}%`]).catch(() => {});
    await pool.query("DELETE FROM job_messages WHERE conversation_id = $1", [conv]).catch(() => {});
    await pool.query("DELETE FROM job_conversation_participants WHERE conversation_id = $1", [conv]).catch(() => {});
    await pool.query("DELETE FROM job_conversations WHERE id = $1", [conv]).catch(() => {});
    await db.delete(directAssignmentInvitesTable).where(inArray(directAssignmentInvitesTable.assignmentId, [JOB])).catch(() => {});
    await db.delete(directAssignmentsTable).where(inArray(directAssignmentsTable.id, [JOB])).catch(() => {});
    await db.delete(orgAccountsTable).where(inArray(orgAccountsTable.id, [COLIN])).catch(() => {});
    await db.delete(directClientOrganizationsTable).where(inArray(directClientOrganizationsTable.id, [ORG])).catch(() => {});
    await db.delete(providerProfilesTable).where(inArray(providerProfilesTable.id, [PROV])).catch(() => {});
  });

  it("a number or email the provider types is hidden from the organization; Hasi keeps the original", async () => {
    const res = await request(app).post(`/api/jobs/${conv}/messages`).set(provider)
      .send({ body: "Done by Friday. Call me directly: 564-3480 or mark.cooling@example.invalid" });
    expect(res.status).toBe(201);
    expect(res.body.body).not.toMatch(/564-?3480|mark\.cooling/);

    const all = await rows();
    const shown = all.find((r) => r.message_type === "text")!;
    expect(shown.body).toContain("Done by Friday.");
    expect(shown.body).not.toMatch(/564-?3480|mark\.cooling/);
    const note = all.find((r) => r.message_type === "internal_note")!;
    expect(note.body).toContain("564-3480");

    const seen = await request(app).get(`/api/org/conversations/${conv}/messages`).set(org);
    expect(seen.status).toBe(200);
    const text = JSON.stringify(seen.body);
    expect(text).toContain("Done by Friday.");
    expect(text).not.toMatch(/564-?3480|mark\.cooling|internal_note/);
  });

  it("a number the organization types is hidden from the provider too", async () => {
    const res = await request(app).post(`/api/org/conversations/${conv}/messages`).set(org)
      .send({ body: "Guests arrive Friday. My cell is +297 592 1234" });
    expect(res.status).toBe(201);
    expect(res.body.body).not.toMatch(/592 ?1234/);
    const seen = await request(app).get(`/api/jobs/${conv}/messages`).set(provider);
    expect(JSON.stringify(seen.body)).not.toMatch(/592 ?1234/);
    expect((await rows()).some((r) => r.message_type === "internal_note" && r.body.includes("592 1234"))).toBe(true);
  });

  it("an ordinary message is stored as written", async () => {
    await request(app).post(`/api/jobs/${conv}/messages`).set(provider).send({ body: "Needs a 9000 BTU unit, about AWG 1250, Friday 14:00-16:00" });
    expect((await rows()).at(-1)!.body).toBe("Needs a 9000 BTU unit, about AWG 1250, Friday 14:00-16:00");
  });
});
