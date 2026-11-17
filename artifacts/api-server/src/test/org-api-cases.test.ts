/**
 * Lucha ↔ Hasi server API: staff list, cases (create, read, catch-up, change) and case events
 * (contract hasi-lucha-v1 1.0.0-draft.6, events.md).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { eq, inArray } from "drizzle-orm";
import { db, pool } from "@workspace/db";
import {
  directAssignmentsTable, directClientOrganizationsTable, directClientOrgPropertiesTable, directClientOrgProvidersTable,
  luchaPropertiesTable, orgStaffMembersTable, providerProfilesTable,
} from "@workspace/db/schema";
import app from "../app.js";
import { signToken } from "../lib/auth.js";
import { issueOrgKey, signOrgRequest } from "../lib/orgApi.js";
import { appendCaseEvent } from "../lib/orgCases.js";

const tag = Math.random().toString(36).slice(2, 10);
const ORG = `oac-org-${tag}`, OTHER = `oac-other-${tag}`, HOME = `oac-home-${tag}`, HOME2 = `oac-home2-${tag}`;
const EXT = `0b9a3c1e-${tag}`, EXT2 = `7d1f22aa-${tag}`, PROV = `oac-prov-${tag}`, OFF = `oac-off-${tag}`;
const admin = { authorization: `Bearer ${signToken({ sub: `oac-admin-${tag}`, role: "admin", email: `oac-admin-${tag}@test.invalid` }, 300)}` };

let apiKey = "", sign = { id: "", secret: "" }, otherKey = "", otherSign = { id: "", secret: "" };
let n = 0;

function call(method: "get" | "post" | "put" | "patch", path: string, body?: unknown, who: "lucha" | "other" = "lucha") {
  const raw = body === undefined ? "" : JSON.stringify(body);
  const s = who === "lucha" ? sign : otherSign;
  const idem = method === "get" ? undefined : `t-${tag}-${++n}`;
  const h = signOrgRequest({ secret: s.secret, keyId: s.id, method, pathWithQuery: path, idempotencyKey: idem, body: raw });
  let r = request(app)[method](path).set("Authorization", `Bearer ${who === "lucha" ? apiKey : otherKey}`).set(h);
  if (raw) r = r.set("Content-Type", "application/json").send(raw);
  return r;
}

const caseBody = (over: Record<string, unknown> = {}) => ({
  luchaCaseId: `wo-${tag}-${++n}`, luchaPropertyId: EXT, propertyName: "ignored, Hasi uses its own", title: "AC leaking in bedroom",
  description: "Water drips from the unit. Call guest on +297 555 0123 if needed.", trade: "ac", area: "noord", urgency: "priority",
  reportedAt: "2026-11-16T09:00:00-04:00", workWindows: [{ from: "2026-11-17T09:00:00-04:00", to: "2026-11-17T12:00:00-04:00" }],
  instructions: "Key in lockbox; email ops@example.com", createdBy: { luchaUserId: "u-colin", displayName: "Colin" }, ...over,
});

const staffList = (version: number, people = [
  { luchaUserId: "u-colin", name: "Colin", phone: "+2975550101", role: "operations_manager", homes: [EXT, EXT2], canApproveEntry: true, canVerify: true, canConfirmPrice: true, language: "es" },
  { luchaUserId: "u-vera", name: "Vera", phone: "+2975550102", role: "agent", homes: [EXT2], language: "nl" },
]) => ({ version, staff: people });

describe("org API: staff list, cases and events", () => {
  beforeAll(async () => {
    await db.insert(directClientOrganizationsTable).values([
      { id: ORG, name: "Lucha Test", financeEmail: `${ORG}@test.invalid` },
      { id: OTHER, name: "Other Test", financeEmail: `${OTHER}@test.invalid` },
    ]);
    await db.insert(luchaPropertiesTable).values([
      { id: HOME, name: "Safir 4", address: "Safir 4, Noord", mapLink: "https://maps.example/safir4", createdBy: "test" },
      { id: HOME2, name: "Gold Coast 12", address: "Gold Coast 12", createdBy: "test" },
    ]);
    await db.insert(directClientOrgPropertiesTable).values([
      { id: `oac-rel1-${tag}`, clientOrgId: ORG, luchaPropertyId: HOME, enabled: true },
      { id: `oac-rel2-${tag}`, clientOrgId: ORG, luchaPropertyId: HOME2, enabled: true },
    ]);
    await db.insert(providerProfilesTable).values([
      { id: PROV, displayName: "Mark's Cooling", email: `${PROV}@test.invalid`, status: "active", hasDirectApproved: true },
      { id: OFF, displayName: "Not Listed", email: `${OFF}@test.invalid`, status: "active", hasDirectApproved: true },
    ]);
    await db.insert(directClientOrgProvidersTable).values({ id: `oac-op-${tag}`, clientOrgId: ORG, providerId: PROV, enabled: true });
    const k = await issueOrgKey(ORG, "api_key", "test"); apiKey = k.secret;
    const s = await issueOrgKey(ORG, "lucha_signing", "test"); sign = { id: s.id, secret: s.secret };
    const ok = await issueOrgKey(OTHER, "api_key", "test"); otherKey = ok.secret;
    const os = await issueOrgKey(OTHER, "lucha_signing", "test"); otherSign = { id: os.id, secret: os.secret };
  });

  afterAll(async () => {
    const orgs = [ORG, OTHER];
    const jobs = (await db.select({ id: directAssignmentsTable.id }).from(directAssignmentsTable).where(inArray(directAssignmentsTable.clientOrgId, orgs))).map((r) => r.id);
    if (jobs.length) {
      for (const t of ["direct_assignment_audit", "direct_assignment_media"]) await pool.query(`DELETE FROM ${t} WHERE assignment_id = ANY($1)`, [jobs]).catch(() => {});
      await pool.query("DELETE FROM notifications WHERE event_key LIKE ANY($1)", [jobs.map((j) => `%${j}%`)]).catch(() => {});
      await db.delete(directAssignmentsTable).where(inArray(directAssignmentsTable.id, jobs)).catch(() => {});
    }
    await pool.query("DELETE FROM direct_cases WHERE org_id = ANY($1)", [orgs]).catch(() => {});
    await pool.query("DELETE FROM org_staff_members WHERE org_id = ANY($1)", [orgs]).catch(() => {});
    await pool.query("DELETE FROM org_idempotency_keys WHERE org_id = ANY($1)", [orgs]).catch(() => {});
    await pool.query("DELETE FROM org_request_signatures WHERE org_id = ANY($1)", [orgs]).catch(() => {});
    await pool.query("DELETE FROM org_api_keys WHERE org_id = ANY($1)", [orgs]).catch(() => {});
    await pool.query("DELETE FROM audit_logs WHERE entity_id LIKE ANY($1)", [[`${ORG}%`]]).catch(() => {});
    await db.delete(directClientOrgProvidersTable).where(eq(directClientOrgProvidersTable.clientOrgId, ORG)).catch(() => {});
    await db.delete(directClientOrgPropertiesTable).where(inArray(directClientOrgPropertiesTable.clientOrgId, orgs)).catch(() => {});
    await db.delete(luchaPropertiesTable).where(inArray(luchaPropertiesTable.id, [HOME, HOME2])).catch(() => {});
    await db.delete(providerProfilesTable).where(inArray(providerProfilesTable.id, [PROV, OFF])).catch(() => {});
    await db.delete(directClientOrganizationsTable).where(inArray(directClientOrganizationsTable.id, orgs)).catch(() => {});
  });

  it("an admin maps Lucha's property ids to the organization's homes", async () => {
    const r = await request(app).patch(`/api/admin/direct/client-orgs/${ORG}/properties/${HOME}`).set(admin).send({ externalPropertyId: EXT });
    expect(r.status).toBe(200);
    await request(app).patch(`/api/admin/direct/client-orgs/${ORG}/properties/${HOME2}`).set(admin).send({ externalPropertyId: EXT2 });
    const dup = await request(app).patch(`/api/admin/direct/client-orgs/${ORG}/properties/${HOME2}`).set(admin).send({ externalPropertyId: EXT });
    expect(dup.status).toBe(409);
    const list = await request(app).get(`/api/admin/direct/client-orgs/${ORG}/properties`).set(admin);
    expect(list.body.find((p: any) => p.id === HOME).externalPropertyId).toBe(EXT);
  });

  it("PUT /staff stores the list, refuses an older version, and deletes people no longer listed", async () => {
    const r = await call("put", "/api/v1/org/staff", staffList(3));
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ added: 2, updated: 0, removed: 0 });
    const rows = await db.select().from(orgStaffMembersTable).where(eq(orgStaffMembersTable.orgId, ORG));
    expect(rows.find((s) => s.luchaUserId === "u-vera")!.language).toBe("en");
    expect(rows.find((s) => s.luchaUserId === "u-colin")!.language).toBe("es");
    expect((await call("put", "/api/v1/org/staff", staffList(2))).body.error).toBe("stale_state");
    expect((await call("put", "/api/v1/org/staff", { version: 4, staff: [{ luchaUserId: "x", name: "X", phone: "5550101", role: "agent", homes: [] }] })).body.error).toBe("invalid");

    await db.update(orgStaffMembersTable).set({ phoneVerifiedAt: new Date() }).where(eq(orgStaffMembersTable.orgId, ORG));
    const next = staffList(4);
    next.staff = [{ ...next.staff[0], phone: "+2975550199" }, { luchaUserId: "u-ana", name: "Ana", phone: "+2975550103", role: "property_manager", homes: [EXT], language: "en" } as any];
    const r2 = await call("put", "/api/v1/org/staff", next);
    expect(r2.body).toEqual({ added: 1, updated: 1, removed: 1 });
    const after = await db.select().from(orgStaffMembersTable).where(eq(orgStaffMembersTable.orgId, ORG));
    expect(after.map((s) => s.luchaUserId).sort()).toEqual(["u-ana", "u-colin"]);
    expect(after.find((s) => s.luchaUserId === "u-colin")!.phoneVerifiedAt).toBeNull();
    // Put Vera back for the case tests.
    expect((await call("put", "/api/v1/org/staff", staffList(5))).status).toBe(200);
  });

  it("POST /cases creates a case with its first visit, masks contact details, and records case.created", async () => {
    const body = caseBody({ agreedPrice: { amount: 150, currency: "AWG" } });
    const r = await call("post", "/api/v1/org/cases", body);
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ luchaCaseId: body.luchaCaseId, stage: "received", financialStatus: "none", sequence: 1, provider: null, visits: [] });
    expect(r.body.number).toMatch(/^HD-\d{4,}$/);
    const [a] = await db.select().from(directAssignmentsTable).where(eq(directAssignmentsTable.caseId, r.body.caseId));
    expect(a).toMatchObject({ status: "draft", propertyName: "Safir 4", luchaPropertyId: HOME, directCategoryId: "dcat-002", areaId: "area-002", priority: "high", labourPrice: 150, clientOrgId: ORG });
    expect(a.description).not.toContain("555 0123");
    expect(a.description).not.toContain("ops@example.com");
    expect(a.description).toContain("Instructions:");
    expect(a.mapLink).toBe("https://maps.example/safir4");

    const ev = await call("get", `/api/v1/org/cases/${r.body.caseId}/events?after_sequence=0`);
    expect(ev.body.events).toHaveLength(1);
    expect(ev.body.events[0]).toMatchObject({ type: "case.created", stateKind: "stage", sequence: 1, caseId: r.body.caseId, luchaCaseId: body.luchaCaseId, data: { stage: "received" } });
  });

  it("POST /cases refusals: duplicate issue 409 with the case id, another org's home 403, unknown staff 403, non-AWG 422, unlisted provider 422", async () => {
    const body = caseBody();
    const first = await call("post", "/api/v1/org/cases", body);
    const dup = await call("post", "/api/v1/org/cases", body);
    expect(dup.status).toBe(409);
    expect(dup.body).toMatchObject({ error: "conflict", details: { caseId: first.body.caseId } });

    expect((await call("post", "/api/v1/org/cases", caseBody({ luchaPropertyId: "not-mapped" }))).status).toBe(403);
    expect((await call("post", "/api/v1/org/cases", caseBody(), "other")).status).toBe(403);
    // Vera's homes do not include EXT.
    expect((await call("post", "/api/v1/org/cases", caseBody({ createdBy: { luchaUserId: "u-vera", displayName: "Vera" } }))).status).toBe(403);
    expect((await call("post", "/api/v1/org/cases", caseBody({ createdBy: { luchaUserId: "u-nobody", displayName: "N" } }))).status).toBe(403);
    const usd = await call("post", "/api/v1/org/cases", caseBody({ agreedPrice: { amount: 100, currency: "USD" } }));
    expect(usd.status).toBe(422);
    expect(usd.body.error).toBe("rule");
    expect((await call("post", "/api/v1/org/cases", caseBody({ preferredProviderId: OFF }))).status).toBe(422);
    const pre = await call("post", "/api/v1/org/cases", caseBody({ preferredProviderId: PROV }));
    expect(pre.status).toBe(201);
    expect((await call("post", "/api/v1/org/cases", caseBody({ trade: "roofing" }))).body.error).toBe("invalid");
  });

  it("GET /cases/:id is organization-scoped and maps visit states; provider shows after acceptance, never contact details", async () => {
    const r = await call("post", "/api/v1/org/cases", caseBody({ preferredProviderId: PROV }));
    const id = r.body.caseId;
    expect((await call("get", `/api/v1/org/cases/${id}`, undefined, "other")).status).toBe(404);
    let view = (await call("get", `/api/v1/org/cases/${id}`)).body;
    expect(view.provider).toBeNull();
    await db.update(directAssignmentsTable).set({ status: "invited" }).where(eq(directAssignmentsTable.caseId, id));
    expect((await call("get", `/api/v1/org/cases/${id}`)).body.stage).toBe("offered");
    await db.update(directAssignmentsTable).set({ status: "accepted" }).where(eq(directAssignmentsTable.caseId, id));
    view = (await call("get", `/api/v1/org/cases/${id}`)).body;
    expect(view.stage).toBe("assigned");
    expect(view.provider).toEqual({ providerId: PROV, displayName: "Mark's Cooling" });
    expect(view.visits[0]).toMatchObject({ status: "scheduled", kind: "normal" });
    expect(JSON.stringify(view)).not.toContain("@test.invalid");
    await db.update(directAssignmentsTable).set({
      status: "provider_marked_complete", completionSubmittedAt: new Date(), completionFinalAmount: 120,
      completionDescription: "Cleared the drain, call me 297 555 0199", completionImagesJson: JSON.stringify([{ url: "https://cdn.example/p.jpg", mediaType: "photo" }]),
    }).where(eq(directAssignmentsTable.caseId, id));
    view = (await call("get", `/api/v1/org/cases/${id}`)).body;
    expect(view.stage).toBe("work_reported");
    expect(view.financialStatus).toBe("price_to_confirm");
    expect(view.priceToConfirm).toMatchObject({ work: 120, materials: 0, total: 120, currency: "AWG", confirmedAt: null });
    expect(view.visits[0].description).not.toContain("555 0199");
    expect(view.visits[0].media).toEqual([{ url: "https://cdn.example/p.jpg", mediaType: "photo" }]);
    expect(JSON.stringify(view).replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, "<id>")).not.toMatch(/fee|earning/i);
  });

  it("PATCH /cases changes description, urgency and windows before the work is reported; 409 case_closed after", async () => {
    const r = await call("post", "/api/v1/org/cases", caseBody());
    const id = r.body.caseId;
    const p = await call("patch", `/api/v1/org/cases/${id}`, { urgency: "urgent", description: "Now also the shower drips. +297 555 0111" });
    expect(p.status).toBe(200);
    expect(p.body.sequence).toBe(2);
    const [a] = await db.select().from(directAssignmentsTable).where(eq(directAssignmentsTable.caseId, id));
    expect(a.priority).toBe("urgent");
    expect(a.description).toContain("shower");
    expect(a.description).not.toContain("555 0111");
    expect(a.description).toContain("Instructions:");
    await db.update(directAssignmentsTable).set({ status: "admin_approved" }).where(eq(directAssignmentsTable.caseId, id));
    const closed = await call("patch", `/api/v1/org/cases/${id}`, { urgency: "routine" });
    expect(closed.status).toBe(409);
    expect(closed.body.error).toBe("case_closed");
  });

  it("events: per-case sequence without gaps, run-once keys, gap fill after a sequence", async () => {
    const r = await call("post", "/api/v1/org/cases", caseBody());
    const id = r.body.caseId;
    expect(await appendCaseEvent(id, { type: "offer.sent", data: { providerDisplayName: "X", channel: "whatsapp" }, uniqueKey: `offer:${id}:1` })).toMatchObject({ sequence: 2 });
    expect(await appendCaseEvent(id, { type: "offer.sent", uniqueKey: `offer:${id}:1` })).toBeNull();
    const parallel = await Promise.all([1, 2, 3, 4].map((i) => appendCaseEvent(id, { type: "message.created", data: { i } })));
    expect(parallel.map((e) => e!.sequence).sort()).toEqual([3, 4, 5, 6]);
    const ev = await call("get", `/api/v1/org/cases/${id}/events?after_sequence=2`);
    expect(ev.body.events.map((e: any) => e.sequence)).toEqual([3, 4, 5, 6]);
    expect((await call("get", `/api/v1/org/cases/${id}`)).body.sequence).toBe(6);
  });

  it("GET /cases?updated_since pages through changed cases with a cursor", async () => {
    const since = new Date(Date.now() - 60_000).toISOString();
    const all = await call("get", `/api/v1/org/cases?updated_since=${encodeURIComponent(since)}&limit=500`);
    const total = all.body.cases.length;
    expect(total).toBeGreaterThanOrEqual(5);
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const q: string = `/api/v1/org/cases?updated_since=${encodeURIComponent(since)}&limit=2${cursor ? `&cursor=${cursor}` : ""}`;
      const page = await call("get", q);
      expect(page.status).toBe(200);
      seen.push(...page.body.cases.map((c: any) => c.caseId));
      cursor = page.body.nextCursor;
    } while (cursor);
    expect(new Set(seen).size).toBe(total);
    expect((await call("get", `/api/v1/org/cases?updated_since=${encodeURIComponent(since)}`, undefined, "other")).body.cases).toEqual([]);
    expect((await call("get", "/api/v1/org/cases")).body.error).toBe("invalid");
  });
});
