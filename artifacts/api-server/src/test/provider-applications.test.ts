/**
 * Autonomy round (Michael, 17 Nov 2026), audit A7, no money: a new application rings the admin bell; the
 * provider sees where it stands and can send it again after "changes requested"; applications waiting more
 * than 48 hours are summed up once a day. Approval itself stays with an admin.
 */
import { afterAll, describe, expect, it } from "vitest";
import request from "supertest";
import { eq, inArray, like } from "drizzle-orm";
import { db, pool } from "@workspace/db";
import { notificationsTable, providerAccountsTable, providerProfilesTable } from "@workspace/db/schema";
import app from "../app.js";
import { signToken } from "../lib/auth.js";
import { AGREEMENT_VERSION } from "../lib/agreement.js";
import { applicationDigest } from "../lib/providerApplications.js";

const tag = Math.random().toString(36).slice(2, 10);
const admin = { authorization: `Bearer ${signToken({ sub: `pap-admin-${tag}`, role: "admin", email: `pap-admin-${tag}@test.invalid` }, 600)}` };
const asProvider = (accountId: string, providerId: string) => ({ authorization: `Bearer ${signToken({ sub: accountId, role: "provider", email: `${providerId}@test.invalid`, providerId }, 600)}` });
const made: { accountId: string; providerId: string }[] = [];

async function apply(name: string) {
  const r = await request(app).post("/api/providers/apply").send({
    email: `pap-${tag}-${made.length}@test.invalid`, password: "long-enough-1", companyName: name, legalFirstName: "Ana", legalLastName: "Test",
    agreementVersion: AGREEMENT_VERSION, preferredLanguage: "en",
  });
  expect(r.status).toBe(201);
  const [p] = await db.select().from(providerProfilesTable).where(eq(providerProfilesTable.id, r.body.providerId));
  made.push({ accountId: p.accountId!, providerId: p.id });
  return p;
}
const settle = () => new Promise((r) => setTimeout(r, 150));

describe("provider applications without dead ends", () => {
  afterAll(async () => {
    const ids = made.map((m) => m.providerId);
    if (!ids.length) return;
    await pool.query("DELETE FROM notifications WHERE event_key LIKE ANY($1)", [ids.map((i) => `%${i}%`)]).catch(() => {});
    await pool.query("DELETE FROM notifications WHERE event_key LIKE 'provider-applications-waiting:%' AND body LIKE $1", [`%${tag}%`]).catch(() => {});
    await pool.query("DELETE FROM audit_logs WHERE entity_id = ANY($1)", [ids]).catch(() => {});
    await pool.query("DELETE FROM email_outbox WHERE \"to\" LIKE $1", [`pap-${tag}-%`]).catch(() => {});
    for (const t of ["provider_agreements", "provider_services", "provider_areas"]) await pool.query(`DELETE FROM ${t} WHERE provider_id = ANY($1)`, [ids]).catch(() => {});
    await db.delete(providerProfilesTable).where(inArray(providerProfilesTable.id, ids)).catch(() => {});
    await db.delete(providerAccountsTable).where(inArray(providerAccountsTable.id, made.map((m) => m.accountId))).catch(() => {});
  });

  it("a new application rings the admin bell; the provider's dashboard says it is under review", async () => {
    const p = await apply(`Bell Fix ${tag}`);
    await settle();
    const bells = await db.select().from(notificationsTable).where(like(notificationsTable.eventKey, `provider-application:new:${p.id}:%`));
    expect(bells).toHaveLength(1);
    expect(bells[0].body).toContain(`Bell Fix ${tag}`);
    const view = await request(app).get("/api/provider/me/application").set(asProvider(p.accountId!, p.id));
    expect(view.status).toBe(200);
    expect(view.body).toMatchObject({ status: "application_submitted", note: null });
    // Nothing to send again while it is under review.
    expect((await request(app).post("/api/provider/me/application/resubmit").set(asProvider(p.accountId!, p.id))).status).toBe(409);
  });

  it("changes requested: the provider sees the admin's note, sends it again, and admins get a bell", async () => {
    const p = await apply(`Change Me ${tag}`);
    const patch = await request(app).patch(`/api/admin/providers/${p.id}/status`).set(admin).send({ status: "pending_changes", notes: "Please add a profile photo and your KVK number." });
    expect(patch.status).toBe(200);
    const me = asProvider(p.accountId!, p.id);
    const view = await request(app).get("/api/provider/me/application").set(me);
    expect(view.body).toMatchObject({ status: "pending_changes", note: "Please add a profile photo and your KVK number." });
    const r = await request(app).post("/api/provider/me/application/resubmit").set(me);
    expect(r.status).toBe(200);
    expect((await db.select().from(providerProfilesTable).where(eq(providerProfilesTable.id, p.id)))[0].status).toBe("application_submitted");
    const bells = await db.select().from(notificationsTable).where(like(notificationsTable.eventKey, `provider-application:resubmitted:${p.id}:%`));
    expect(bells).toHaveLength(1);
    expect((await request(app).post("/api/provider/me/application/resubmit").set(me)).status).toBe(409);
  });

  it("applications waiting more than 48 hours: one admin bell a day, from 08:00 Aruba time", async () => {
    const p = await apply(`Waiting Long ${tag}`);
    await pool.query("UPDATE provider_profiles SET created_at = now() - interval '3 days' WHERE id = $1", [p.id]);
    await pool.query("UPDATE audit_logs SET created_at = now() - interval '3 days' WHERE entity_id = $1 AND action = 'provider_apply'", [p.id]);
    // 07:00 Aruba (11:00 UTC): too early.
    const early = new Date(); early.setUTCHours(11, 0, 0, 0);
    expect(await applicationDigest(early)).toBe(0);
    const noon = new Date(); noon.setUTCHours(16, 0, 0, 0);
    expect(await applicationDigest(noon)).toBeGreaterThan(0);
    const day = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Aruba" }).format(noon);
    const [bell] = await db.select().from(notificationsTable).where(eq(notificationsTable.eventKey, `provider-applications-waiting:${day}`));
    expect(bell).toBeTruthy();
    // A second run the same day adds no second bell.
    await applicationDigest(noon);
    expect(await db.select().from(notificationsTable).where(eq(notificationsTable.eventKey, `provider-applications-waiting:${day}`))).toHaveLength(1);
  });
});
