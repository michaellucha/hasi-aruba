/**
 * Lucha ↔ Hasi server API, case control, occupancy and entry (contract hasi-lucha-v1 1.0.0-draft.7):
 * cancel (the admin cancel path, undo_approval_first), reopen (a new visit under the same case),
 * occupancy (no guest names, older asOf refused, conflicts with scheduled visits) and entry approvals
 * (actor checks, access encrypted at rest, shown to the provider only through the property-access
 * card for its window, never returned to Lucha, dropped at revoke, cancel and the window's end).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { eq, inArray } from "drizzle-orm";
import { db, pool } from "@workspace/db";
import {
  directAssignmentAuditTable, directAssignmentsTable, directCaseEventsTable, directCasesTable, directClientOrganizationsTable,
  directClientOrgPropertiesTable, directClientOrgProvidersTable, directEntryApprovalsTable, jobConversationsTable, jobMessagesTable,
  jobPropertyAccessGrantsTable, jobPropertyAccessViewsTable, luchaPropertiesTable, providerProfilesTable,
} from "@workspace/db/schema";
import app from "../app.js";
import { issueOrgKey, signOrgRequest } from "../lib/orgApi.js";
import { syncCase } from "../lib/orgCaseSync.js";
import { signToken } from "../lib/auth.js";
import { decryptCredential } from "../lib/credential-crypto.js";
import { openJobConversation } from "../lib/chatService.js";
import { entryApprovalTick, ENTRY_ACCESS_LEAD_MS } from "../lib/entryApprovals.js";
import { revokeJobAccessGrants } from "../lib/propertyAccess.js";

const tag = Math.random().toString(36).slice(2, 10);
const ORG = `occ-org-${tag}`, OTHER = `occ-other-${tag}`, HOME = `occ-home-${tag}`, HOME2 = `occ-home2-${tag}`;
const EXT = `5c1d2e30-${tag}`, EXT2 = `8f7e6d50-${tag}`, PROV = `occ-prov-${tag}`;
const PROV_EMAIL = `${PROV}@test.invalid`;
// Distinctive codes, so a random id or time in a response can never match one by chance.
const CODE = `KB-${tag}`, CODE2 = `SL-${tag}`, CODE3 = `PU-${tag}`, CODE4 = `RL-${tag}`, CODE5 = `AP-${tag}`;
let apiKey = "", sign = { id: "", secret: "" }, otherKey = "", otherSign = { id: "", secret: "" };
let n = 0;
const bodies: string[] = [];

type Method = "get" | "post" | "put" | "delete";
async function call(method: Method, path: string, body?: unknown, who: "lucha" | "other" = "lucha") {
  const raw = body === undefined ? "" : JSON.stringify(body);
  const s = who === "lucha" ? sign : otherSign;
  const idem = method === "get" ? undefined : `c-${tag}-${++n}`;
  const h = signOrgRequest({ secret: s.secret, keyId: s.id, method, pathWithQuery: path, idempotencyKey: idem, body: raw });
  let r = request(app)[method](path).set("Authorization", `Bearer ${who === "lucha" ? apiKey : otherKey}`).set(h);
  if (raw) r = r.set("Content-Type", "application/json").send(raw);
  const res = await r;
  bodies.push(JSON.stringify(res.body ?? null));
  return res;
}

const pam = { luchaUserId: "u-pam", displayName: "Pam" };     // property manager, EXT, canApproveEntry
const ava = { luchaUserId: "u-ava", displayName: "Ava" };     // agent, EXT, canApproveEntry
const vera = { luchaUserId: "u-vera", displayName: "Vera" };  // agent, EXT, no permissions
const otto = { luchaUserId: "u-otto", displayName: "Otto" };  // property manager of EXT2 only

async function newCase(over: Record<string, unknown> = {}) {
  const r = await call("post", "/api/v1/org/cases", {
    luchaCaseId: `wo-${tag}-${++n}`, luchaPropertyId: EXT, propertyName: "x", title: "AC not cooling", description: "Bedroom AC blows warm air",
    trade: "ac", area: "noord", urgency: "priority", reportedAt: "2026-11-16T09:00:00-04:00", preferredProviderId: PROV,
    agreedPrice: { amount: 150, currency: "AWG" }, createdBy: pam, ...over,
  });
  expect(r.status).toBe(201);
  const [c] = await db.select().from(directCasesTable).where(eq(directCasesTable.id, r.body.caseId));
  const [a] = await db.select().from(directAssignmentsTable).where(eq(directAssignmentsTable.caseId, c.id));
  return { c, a };
}
const setVisit = (id: string, v: Partial<typeof directAssignmentsTable.$inferInsert>) => db.update(directAssignmentsTable).set(v).where(eq(directAssignmentsTable.id, id));
const visit = async (id: string) => (await db.select().from(directAssignmentsTable).where(eq(directAssignmentsTable.id, id)))[0];
const fresh = async (id: string) => (await db.select().from(directCasesTable).where(eq(directCasesTable.id, id)))[0];
const events = async (caseId: string) => (await db.select().from(directCaseEventsTable).where(eq(directCaseEventsTable.caseId, caseId)).orderBy(directCaseEventsTable.sequence));
const approval = async (id: string) => (await db.select().from(directEntryApprovalsTable).where(eq(directEntryApprovalsTable.id, id)))[0];
const grant = async (id: string) => (await db.select().from(jobPropertyAccessGrantsTable).where(eq(jobPropertyAccessGrantsTable.id, id)))[0];
const iso = (ms: number) => new Date(Date.now() + ms).toISOString();
const H = 3600_000;
const accepted = () => ({ status: "accepted", assignedProviderId: PROV });
const providerToken = () => signToken({ sub: PROV, role: "provider", email: PROV_EMAIL, providerId: PROV }, 300);
const credentials = (conv: string, grantId: string) => request(app).get(`/api/jobs/${conv}/chat/property-access/${grantId}/credentials`).set("authorization", `Bearer ${providerToken()}`);
/** Occupancy Lucha just synced: an empty home now, guests from tomorrow-ish. */
const occupancy = (over: Record<string, unknown> = {}) => ({
  asOf: new Date().toISOString(), feedStatus: "ok", guestsStaying: false,
  stays: [{ checkIn: iso(3 * 24 * H), checkOut: iso(5 * 24 * H) }], freeWindows: [{ from: iso(0), to: iso(3 * 24 * H) }], ...over,
});
const providerChat = async (visitId: string): Promise<(typeof jobMessagesTable.$inferSelect)[]> => {
  const [conv] = await db.select().from(jobConversationsTable).where(eq(jobConversationsTable.directAssignmentId, visitId));
  return conv ? db.select().from(jobMessagesTable).where(eq(jobMessagesTable.conversationId, conv.id)) : [];
};
const openChat = (visitId: string) => openJobConversation({ jobType: "direct", directAssignmentId: visitId, providerId: PROV, conversationType: "direct", providerUserId: PROV, organizationId: ORG });

describe("org API: case control, occupancy and entry", () => {
  beforeAll(async () => {
    await db.insert(directClientOrganizationsTable).values([
      { id: ORG, name: "Lucha Test", financeEmail: `${ORG}@test.invalid` },
      { id: OTHER, name: "Other Test", financeEmail: `${OTHER}@test.invalid` },
    ]);
    await db.insert(luchaPropertiesTable).values([
      { id: HOME, name: "Safir 4", address: "Safir 4", createdBy: "test" },
      { id: HOME2, name: "Gold Coast 12", address: "Gold Coast 12", createdBy: "test" },
    ]);
    await db.insert(directClientOrgPropertiesTable).values([
      { id: `occ-rel1-${tag}`, clientOrgId: ORG, luchaPropertyId: HOME, enabled: true, externalPropertyId: EXT },
      { id: `occ-rel2-${tag}`, clientOrgId: ORG, luchaPropertyId: HOME2, enabled: true, externalPropertyId: EXT2 },
    ]);
    await db.insert(providerProfilesTable).values({ id: PROV, displayName: "Cool Air", email: PROV_EMAIL, whatsapp: "+2975550178", status: "active", hasDirectApproved: true });
    await db.insert(directClientOrgProvidersTable).values({ id: `occ-op-${tag}`, clientOrgId: ORG, providerId: PROV, enabled: true });
    apiKey = (await issueOrgKey(ORG, "api_key", "test")).secret;
    const s = await issueOrgKey(ORG, "lucha_signing", "test"); sign = { id: s.id, secret: s.secret };
    otherKey = (await issueOrgKey(OTHER, "api_key", "test")).secret;
    const os = await issueOrgKey(OTHER, "lucha_signing", "test"); otherSign = { id: os.id, secret: os.secret };
    const staff = await call("put", "/api/v1/org/staff", { version: 1, staff: [
      { luchaUserId: "u-pam", name: "Pam", phone: "+2975550111", role: "property_manager", homes: [EXT], canApproveEntry: true },
      { luchaUserId: "u-ava", name: "Ava", phone: "+2975550112", role: "agent", homes: [EXT], canApproveEntry: true },
      { luchaUserId: "u-vera", name: "Vera", phone: "+2975550113", role: "agent", homes: [EXT] },
      { luchaUserId: "u-otto", name: "Otto", phone: "+2975550114", role: "property_manager", homes: [EXT2], canApproveEntry: true },
    ] });
    expect(staff.status).toBe(200);
  });

  afterAll(async () => {
    const orgs = [ORG, OTHER];
    const jobs = (await db.select({ id: directAssignmentsTable.id }).from(directAssignmentsTable).where(inArray(directAssignmentsTable.clientOrgId, orgs))).map((r) => r.id);
    const cases = (await db.select({ id: directCasesTable.id }).from(directCasesTable).where(inArray(directCasesTable.orgId, orgs))).map((r) => r.id);
    await pool.query("DELETE FROM direct_entry_approvals WHERE org_id = ANY($1)", [orgs]).catch(() => {});
    if (jobs.length) {
      await pool.query("DELETE FROM job_property_access_grants WHERE job_id = ANY($1)", [jobs]).catch(() => {});
      await pool.query("DELETE FROM job_conversations WHERE direct_assignment_id = ANY($1)", [jobs]).catch(() => {});
      for (const t of ["direct_assignment_audit", "direct_assignment_media", "direct_assignment_invites"]) await pool.query(`DELETE FROM ${t} WHERE assignment_id = ANY($1)`, [jobs]).catch(() => {});
      await pool.query("DELETE FROM notifications WHERE event_key LIKE ANY($1)", [[...jobs, ...cases].map((j) => `%${j}%`)]).catch(() => {});
      await db.delete(directAssignmentsTable).where(inArray(directAssignmentsTable.id, jobs)).catch(() => {});
    }
    await pool.query("DELETE FROM notifications WHERE recipient_id = $1", [PROV]).catch(() => {});
    for (const t of ["direct_cases", "org_staff_members", "org_idempotency_keys", "org_request_signatures", "org_api_keys"]) {
      await pool.query(`DELETE FROM ${t} WHERE org_id = ANY($1)`, [orgs]).catch(() => {});
    }
    await db.delete(directClientOrgProvidersTable).where(eq(directClientOrgProvidersTable.clientOrgId, ORG)).catch(() => {});
    await db.delete(directClientOrgPropertiesTable).where(inArray(directClientOrgPropertiesTable.clientOrgId, orgs)).catch(() => {});
    await db.delete(luchaPropertiesTable).where(inArray(luchaPropertiesTable.id, [HOME, HOME2])).catch(() => {});
    await db.delete(providerProfilesTable).where(eq(providerProfilesTable.id, PROV)).catch(() => {});
    await db.delete(directClientOrganizationsTable).where(inArray(directClientOrganizationsTable.id, orgs)).catch(() => {});
  });

  // ─── Cancel ────────────────────────────────────────────────────────────────

  it("cancel: reason and actor required, home in scope, other organization 404", async () => {
    const { c } = await newCase();
    const path = `/api/v1/org/cases/${c.id}/cancel`;
    expect((await call("post", path, { actor: pam })).body.error).toBe("invalid");
    expect((await call("post", path, { reason: "Owner fixed it" })).body.error).toBe("invalid");
    expect((await call("post", path, { reason: "x".repeat(1001), actor: pam })).body.error).toBe("invalid");
    expect((await call("post", path, { reason: "Owner fixed it", actor: otto })).status).toBe(403);
    expect((await call("post", path, { reason: "Owner fixed it", actor: { luchaUserId: "u-nobody", displayName: "X" } })).status).toBe(403);
    const other = await call("post", path, { reason: "Owner fixed it", actor: pam }, "other");
    expect([other.status, other.body.error]).toEqual([404, "not_found"]);
    expect((await call("post", `/api/v1/org/cases/cs_nope${tag}/cancel`, { reason: "x", actor: pam })).status).toBe(404);
  });

  it("cancel: the admin cancel path (visit cancelled, provider told), cancelled_at set, one case.cancelled with the masked reason", async () => {
    const { c, a } = await newCase();
    await setVisit(a.id, accepted());
    await syncCase(await fresh(c.id));
    const r = await call("post", `/api/v1/org/cases/${c.id}/cancel`, { reason: "Owner fixed it. Call +297 555 0123", actor: vera });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ caseId: c.id, cancelled: true, case: { stage: "cancelled" } });
    expect((await visit(a.id)).status).toBe("cancelled");
    expect((await fresh(c.id)).cancelledAt).not.toBeNull();
    const audit = (await db.select().from(directAssignmentAuditTable).where(eq(directAssignmentAuditTable.assignmentId, a.id))).find((x) => x.action === "cancel")!;
    expect([audit.actor, audit.actorRole]).toEqual(["lucha:u-vera Vera", "org_api"]);
    expect(audit.description).not.toContain("555 0123");
    const told = await pool.query("SELECT event_key FROM notifications WHERE recipient_type = 'provider' AND recipient_id = $1 AND event_key LIKE $2", [PROV, `direct:${a.id}:cancelled:%`]);
    expect(told.rows.length).toBe(1);
    await syncCase(await fresh(c.id));
    const cancelled = (await events(c.id)).filter((e) => e.type === "case.cancelled");
    expect(cancelled.length).toBe(1);
    expect(cancelled[0].stateKind).toBe("stage");
    expect(cancelled[0].data).toMatchObject({ from: "assigned", to: "cancelled", by: "Vera" });
    expect(JSON.stringify(cancelled[0].data)).not.toContain("555 0123");
    const again = await call("post", `/api/v1/org/cases/${c.id}/cancel`, { reason: "again", actor: pam });
    expect([again.status, again.body.error]).toEqual([409, "case_closed"]);
  });

  it("cancel: approved work is refused with undo_approval_first; invoiced work with case_closed; nothing changes", async () => {
    const { c, a } = await newCase();
    await setVisit(a.id, { ...accepted(), status: "admin_approved", adminApprovedAt: new Date(), adminApprovedAmount: 150 });
    const r = await call("post", `/api/v1/org/cases/${c.id}/cancel`, { reason: "No longer needed", actor: pam });
    expect([r.status, r.body.error]).toEqual([409, "undo_approval_first"]);
    expect((await visit(a.id)).status).toBe("admin_approved");
    expect((await fresh(c.id)).cancelledAt).toBeNull();
    await setVisit(a.id, { status: "invoiced" });
    const inv = await call("post", `/api/v1/org/cases/${c.id}/cancel`, { reason: "No longer needed", actor: pam });
    expect([inv.status, inv.body.error]).toEqual([409, "case_closed"]);
  });

  // ─── Reopen ────────────────────────────────────────────────────────────────

  it("reopen: an open case is refused; a cancelled case gets its visit again (normal, agreed price kept)", async () => {
    const { c, a } = await newCase();
    const path = `/api/v1/org/cases/${c.id}/reopen`;
    expect((await call("post", path, { actor: pam })).body.error).toBe("invalid");
    const open = await call("post", path, { reason: "Again", actor: pam });
    expect([open.status, open.body.error]).toEqual([409, "conflict"]);
    expect((await call("post", path, { reason: "Again", actor: otto })).status).toBe(403);
    expect((await call("post", path, { reason: "Again", actor: pam }, "other")).status).toBe(404);

    expect((await call("post", `/api/v1/org/cases/${c.id}/cancel`, { reason: "Guest left early", actor: pam })).status).toBe(200);
    const r = await call("post", path, { reason: "Still broken, guest +297 555 0199 complained", actor: vera });
    expect(r.status).toBe(200);
    expect(r.body.case.stage).toBe("received");
    expect((await fresh(c.id)).cancelledAt).toBeNull();
    const v2 = await visit(r.body.visitId);
    expect(v2).toMatchObject({ caseId: c.id, status: "draft", visitKind: "normal", followsAssignmentId: null, labourPrice: 150, assignedProviderId: PROV, directCategoryId: a.directCategoryId });
    expect(v2.description).toContain("Reopened by Lucha");
    expect(v2.description).not.toContain("555 0199");
    expect((await visit(a.id)).status).toBe("cancelled");
    await syncCase(await fresh(c.id));
    const reopened = (await events(c.id)).filter((e) => e.type === "case.reopened");
    expect(reopened.length).toBe(1);
    expect(reopened[0]).toMatchObject({ stateKind: "stage", data: { from: "cancelled", to: "received", by: "Vera", visitId: v2.id } });
    expect(JSON.stringify(reopened[0].data)).not.toContain("555 0199");
    expect((await events(c.id)).filter((e) => e.type === "case.stage_changed" && (e.data as any).to === "received").length).toBe(0);
  });

  it("reopen: a closed case gets a corrective visit after the approved one; its money is untouched", async () => {
    const { c, a } = await newCase();
    await setVisit(a.id, { ...accepted(), status: "admin_approved", adminApprovedAt: new Date(), adminApprovedAmount: 150, orgVerification: "confirmed" });
    await syncCase(await fresh(c.id));
    expect((await call("get", `/api/v1/org/cases/${c.id}`)).body.stage).toBe("closed");
    const r = await call("post", `/api/v1/org/cases/${c.id}/reopen`, { reason: "Warm air again after two days", actor: pam });
    expect(r.status).toBe(200);
    const corr = await visit(r.body.visitId);
    expect(corr).toMatchObject({ visitKind: "corrective", followsAssignmentId: a.id, labourPrice: null, assignedProviderId: PROV, status: "draft" });
    expect((await visit(a.id))).toMatchObject({ status: "admin_approved", adminApprovedAmount: 150, orgVerification: "confirmed" });
    expect(r.body.case.stage).toBe("received");
    expect((await events(c.id)).some((e) => e.type === "case.reopened" && (e.data as any).from === "closed")).toBe(true);
    // A second reopen of the now open case is refused.
    expect((await call("post", `/api/v1/org/cases/${c.id}/reopen`, { reason: "again", actor: pam })).status).toBe(409);
  });

  // ─── Occupancy ─────────────────────────────────────────────────────────────

  it("occupancy: validated, stored without guest names, an older asOf refused (409 stale_state)", async () => {
    const { c } = await newCase();
    const path = `/api/v1/org/cases/${c.id}/occupancy`;
    expect((await call("post", path, { feedStatus: "ok" })).body.error).toBe("invalid");
    expect((await call("post", path, { asOf: new Date().toISOString(), feedStatus: "fine" })).body.error).toBe("invalid");
    expect((await call("post", path, occupancy({ stays: [{ checkIn: iso(5 * H), checkOut: iso(H) }] }))).body.error).toBe("invalid");
    expect((await call("post", path, occupancy(), "other")).status).toBe(404);

    const asOf = new Date(Date.now() - 60_000).toISOString();
    const ok = await call("post", path, occupancy({ asOf, stays: [{ checkIn: iso(H), checkOut: iso(30 * H), guestName: "Maria Lopez", phone: "+1 305 555 0100" }], guestsStaying: true }));
    expect(ok.status).toBe(204);
    const stored = (await fresh(c.id)).occupancy as any;
    expect(stored).toMatchObject({ asOf, feedStatus: "ok", guestsStaying: true });
    expect(Object.keys(stored.stays[0]).sort()).toEqual(["checkIn", "checkOut"]);
    expect(JSON.stringify(stored)).not.toMatch(/Maria|555 0100/);

    const older = await call("post", path, occupancy({ asOf: new Date(Date.now() - 3600_000).toISOString() }));
    expect([older.status, older.body.error]).toEqual([409, "stale_state"]);
    expect(((await fresh(c.id)).occupancy as any).asOf).toBe(asOf);
    expect((await call("post", path, occupancy({ asOf, feedStatus: "error" }))).status).toBe(204);   // same asOf replaces
    expect(((await fresh(c.id)).occupancy as any).feedStatus).toBe("error");
    // Case create keeps only the contract fields too.
    const created = await newCase({ occupancy: occupancy({ stays: [{ checkIn: iso(H), checkOut: iso(2 * H), guestName: "Maria" }] }) });
    expect(JSON.stringify(created.c.occupancy)).not.toContain("Maria");
  });

  it("occupancy: a scheduled visit inside a stay is a conflict (once), with entry_approval.needed and a line to the provider", async () => {
    const { c, a } = await newCase();
    const at = new Date(Date.now() + 26 * H);
    const local = new Date(at.getTime() - 4 * H).toISOString().slice(0, 16);   // datetime-local, Aruba time
    await setVisit(a.id, { ...accepted(), appointmentDatetime: local });
    await openChat(a.id);
    const path = `/api/v1/org/cases/${c.id}/occupancy`;
    expect((await call("post", path, occupancy())).status).toBe(204);
    expect((await events(c.id)).some((e) => e.type === "occupancy.conflict")).toBe(false);

    const busy = occupancy({ stays: [{ checkIn: iso(20 * H), checkOut: iso(40 * H) }] });
    expect((await call("post", path, busy)).status).toBe(204);
    expect((await call("post", path, { ...busy, asOf: new Date().toISOString() })).status).toBe(204);   // repeated push
    const conflicts = (await events(c.id)).filter((e) => e.type === "occupancy.conflict");
    expect(conflicts.length).toBe(1);
    expect(conflicts[0].data).toMatchObject({ visitId: a.id });
    expect(String((conflicts[0].data as any).detail)).toContain("Guests are staying");
    const needed = (await events(c.id)).filter((e) => e.type === "entry_approval.needed");
    expect(needed.length).toBe(1);
    const minute = new Date(Math.floor(at.getTime() / 60_000) * 60_000);
    expect(needed[0].data).toMatchObject({ visitId: a.id, guestsStaying: true, window: { from: minute.toISOString(), to: new Date(minute.getTime() + 2 * H).toISOString() } });
    const lines = (await providerChat(a.id)).map((m) => m.body ?? "");
    expect(lines.some((b) => b.includes("Guests are staying") && b.includes("Lucha's approval"))).toBe(true);
    expect(lines.join(" ")).not.toMatch(/guest is inside/i);
  });

  // ─── Entry approvals ───────────────────────────────────────────────────────

  it("entry approval: validation, canApproveEntry with the home, other organization 404", async () => {
    const { c, a } = await newCase();
    await setVisit(a.id, accepted());
    await call("post", `/api/v1/org/cases/${c.id}/occupancy`, occupancy());
    const path = `/api/v1/org/visits/${a.id}/entry-approvals`;
    const window = { from: iso(H), to: iso(3 * H) };
    expect((await call("post", path, { window })).body.error).toBe("invalid");
    expect((await call("post", path, { window: { from: iso(3 * H), to: iso(H) }, actor: pam })).body.error).toBe("invalid");
    expect((await call("post", path, { window: { from: iso(-3 * H), to: iso(-H) }, actor: pam })).body.error).toBe("invalid");
    expect((await call("post", path, { window, access: { method: "drone" }, actor: pam })).body.error).toBe("invalid");
    expect((await call("post", path, { window, actor: vera })).status).toBe(403);
    expect((await call("post", path, { window, actor: otto })).status).toBe(403);
    expect((await call("post", path, { window, actor: pam }, "other")).status).toBe(404);
    expect((await call("post", `/api/v1/org/visits/nope-${tag}/entry-approvals`, { window, actor: pam })).status).toBe(404);
    // Empty home, fresh occupancy: an agent with canApproveEntry may approve.
    const ok = await call("post", path, { window, actor: ava });
    expect(ok.status).toBe(201);
    expect(Object.keys(ok.body)).toEqual(["approvalId"]);
    expect(await approval(ok.body.approvalId)).toMatchObject({ guestsStaying: false, approvedByLuchaUserId: "u-ava", accessEnc: null, endedAt: null });
  });

  it("entry approval: guests staying, or occupancy stale or missing, needs a property or operations manager", async () => {
    const { c, a } = await newCase();
    await setVisit(a.id, accepted());
    const path = `/api/v1/org/visits/${a.id}/entry-approvals`;
    const window = { from: iso(2 * H), to: iso(4 * H) };
    // No occupancy at all: Hasi cannot tell the home is empty.
    expect((await call("post", path, { window, actor: ava })).status).toBe(403);
    await call("post", `/api/v1/org/cases/${c.id}/occupancy`, occupancy({ asOf: new Date(Date.now() - 7 * H).toISOString() }));
    expect((await call("post", path, { window, actor: ava })).status).toBe(403);   // older than the freshness limit
    await call("post", `/api/v1/org/cases/${c.id}/occupancy`, occupancy({ stays: [{ checkIn: iso(H), checkOut: iso(30 * H) }] }));
    const agent = await call("post", path, { window, actor: ava });
    expect([agent.status, agent.body.error]).toEqual([403, "forbidden"]);
    expect((await call("post", path, { window, guestsStaying: true, actor: ava })).status).toBe(403);
    const pm = await call("post", path, { window, actor: pam });
    expect(pm.status).toBe(201);
    expect((await approval(pm.body.approvalId)).guestsStaying).toBe(true);
    // Access needs a provider who confirmed the visit.
    const invited = await newCase();
    await setVisit(invited.a.id, { status: "invited", assignedProviderId: PROV });
    const early = await call("post", `/api/v1/org/visits/${invited.a.id}/entry-approvals`, { window, access: { method: "keybox", code: "1111" }, actor: pam });
    expect([early.status, early.body.error]).toEqual([409, "conflict"]);
  });

  it("entry approval with missing or stale occupancy: still manager-only, never claims guests are staying unless confirmed", async () => {
    const { c, a } = await newCase();
    await setVisit(a.id, accepted());
    await openChat(a.id);
    // Stale same-day occupancy (> 30 min) with no guests, plus explicit guestsStaying: false from Lucha.
    await call("post", `/api/v1/org/cases/${c.id}/occupancy`, occupancy({ asOf: new Date(Date.now() - 45 * 60_000).toISOString(), stays: [], guestsStaying: false }));
    const path = `/api/v1/org/visits/${a.id}/entry-approvals`;
    const openWin = { from: iso(-5 * 60_000), to: iso(2 * H) };
    expect((await call("post", path, { window: openWin, guestsStaying: false, actor: ava })).status).toBe(403);
    const pm = await call("post", path, { window: openWin, guestsStaying: false, access: { method: "keybox", code: CODE }, actor: pam });
    expect(pm.status).toBe(201);
    expect((await approval(pm.body.approvalId)).guestsStaying).toBe(false);

    let chat: (typeof jobMessagesTable.$inferSelect)[] = [];
    for (let i = 0; i < 20; i++) {
      chat = await providerChat(a.id);
      if (chat.some((m) => (m.body ?? "").includes("Lucha approved entry for"))) break;
      await new Promise((r) => setTimeout(r, 25));
    }
    const notice = chat.find((m) => (m.body ?? "").includes("Lucha approved entry for"));
    expect(notice).toBeTruthy();
    expect(notice!.body).not.toContain("Guests are staying");
    const card = chat.find((m) => m.messageType === "property_access");
    expect(card).toBeTruthy();
    expect(JSON.parse(card!.body!).accessInstructions).not.toContain("Guests are staying");
    const audits = await db.select().from(directAssignmentAuditTable).where(eq(directAssignmentAuditTable.assignmentId, a.id));
    expect(audits.some((x) => x.action === "org_entry_approved" && !(x.description ?? "").includes("guests staying"))).toBe(true);

    // When Lucha explicitly confirms guests are staying, the notice keeps the knock-first guidance.
    const pmGuests = await call("post", path, { window: { from: iso(2 * H), to: iso(4 * H) }, guestsStaying: true, actor: pam });
    expect(pmGuests.status).toBe(201);
    expect((await approval(pmGuests.body.approvalId)).guestsStaying).toBe(true);
    let chat2: (typeof jobMessagesTable.$inferSelect)[] = [];
    for (let i = 0; i < 20; i++) {
      chat2 = await providerChat(a.id);
      if (chat2.some((m) => (m.body ?? "").includes("Guests are staying: knock first and keep noise low."))) break;
      await new Promise((r) => setTimeout(r, 25));
    }
    expect(chat2.some((m) => (m.body ?? "").includes("Guests are staying: knock first and keep noise low."))).toBe(true);
  });

  it("entry approval with access: encrypted at rest, shown to the provider only through the card for the window, revoked → gone", async () => {
    const { c, a } = await newCase();
    await setVisit(a.id, accepted());
    await call("post", `/api/v1/org/cases/${c.id}/occupancy`, occupancy());
    const r = await call("post", `/api/v1/org/visits/${a.id}/entry-approvals`, {
      window: { from: iso(-5 * 60_000), to: iso(2 * H) },
      access: { method: "keybox", code: CODE, instructions: "Box left of the door. Questions: +297 555 0123" }, actor: pam,
    });
    expect(r.status).toBe(201);
    expect(JSON.stringify(r.body)).not.toContain(CODE);
    const ap = await approval(r.body.approvalId);
    expect(ap.accessMethod).toBe("keybox");
    expect(ap.accessEnc).toBeTruthy();
    expect(ap.accessEnc).not.toContain(CODE);
    expect(decryptCredential(ap.accessEnc)).toContain(CODE);
    expect(decryptCredential(ap.accessEnc)).not.toContain("555 0123");
    // The window is open: the card is in the provider's job chat (no code in the message).
    expect(ap.grantId).toBeTruthy();
    const g = await grant(ap.grantId!);
    expect(g).toMatchObject({ jobId: a.id, assignedProviderId: PROV, revokedAt: null, propertyId: HOME });
    expect(g.expiresAt.getTime()).toBe(ap.windowTo.getTime());
    const chat = await providerChat(a.id);
    const card = chat.find((m) => m.messageType === "property_access")!;
    expect(JSON.parse(card.body!)).toMatchObject({ grantId: g.id, propertyName: "Safir 4" });
    expect(chat.map((m) => m.body).join(" ")).not.toContain(CODE);

    const view = await credentials(g.conversationId, g.id);
    expect(view.status).toBe(200);
    expect(view.body).toMatchObject({ keyboxCode: CODE, smartLockCode: null, alarmCode: null });
    expect(view.body.sensitiveNotes).toContain("Box left of the door");
    expect((await db.select().from(jobPropertyAccessViewsTable).where(eq(jobPropertyAccessViewsTable.grantId, g.id))).length).toBe(1);

    // Never in Lucha's view of the case, its events or the audit trail.
    expect(JSON.stringify((await call("get", `/api/v1/org/cases/${c.id}`)).body)).not.toContain(CODE);
    expect(JSON.stringify(await events(c.id))).not.toContain(CODE);
    expect(JSON.stringify(await db.select().from(directAssignmentAuditTable).where(eq(directAssignmentAuditTable.assignmentId, a.id)))).not.toContain(CODE);

    const del = `/api/v1/org/visits/${a.id}/entry-approvals/${ap.id}`;
    expect((await call("delete", del)).body.error).toBe("invalid");
    expect((await call("delete", `${del}?actorLuchaUserId=u-vera`)).status).toBe(403);
    expect((await call("delete", `${del}?actorLuchaUserId=u-otto`)).status).toBe(403);
    expect((await call("delete", `${del}?actorLuchaUserId=u-pam`, undefined, "other")).status).toBe(404);
    expect((await call("delete", `/api/v1/org/visits/${a.id}/entry-approvals/ea_nope?actorLuchaUserId=u-pam`)).status).toBe(404);
    const gone = await call("delete", `${del}?actorLuchaUserId=u-pam`);
    expect(gone.status).toBe(204);
    const after = await approval(ap.id);
    expect(after).toMatchObject({ endReason: "revoked", accessEnc: null, endedBy: "lucha:u-pam Pam" });
    expect(after.accessDroppedAt).not.toBeNull();
    expect((await grant(g.id)).revokedAt).not.toBeNull();
    const denied = await credentials(g.conversationId, g.id);
    expect([denied.status, denied.body.reason]).toEqual([403, "revoked"]);
    // The provider had seen the code: Lucha is asked to change it (never the code itself).
    const change = (await events(c.id)).filter((e) => e.type === "access.code_change_needed");
    expect(change.length).toBe(1);
    expect(JSON.stringify(change[0].data)).not.toContain(CODE);
    expect((await call("delete", `${del}?actorLuchaUserId=u-pam`)).status).toBe(204);   // already revoked
  });

  it("entry approval with access for a later window: no card until the window opens; cancel drops it", async () => {
    const { c, a } = await newCase();
    await setVisit(a.id, accepted());
    await call("post", `/api/v1/org/cases/${c.id}/occupancy`, occupancy());
    const from = Date.now() + 5 * H;
    const r = await call("post", `/api/v1/org/visits/${a.id}/entry-approvals`, {
      window: { from: new Date(from).toISOString(), to: new Date(from + 2 * H).toISOString() }, access: { method: "smart_lock", code: CODE2 }, actor: pam,
    });
    expect(r.status).toBe(201);
    expect((await approval(r.body.approvalId)).grantId).toBeNull();
    await entryApprovalTick(new Date(from - ENTRY_ACCESS_LEAD_MS - 60_000));
    expect((await approval(r.body.approvalId)).grantId).toBeNull();
    await entryApprovalTick(new Date(from - ENTRY_ACCESS_LEAD_MS + 60_000));
    const ap = await approval(r.body.approvalId);
    expect(ap.grantId).toBeTruthy();
    const g = await grant(ap.grantId!);
    expect((await credentials(g.conversationId, g.id)).body.smartLockCode).toBe(CODE2);

    const cancel = await call("post", `/api/v1/org/cases/${c.id}/cancel`, { reason: "Guest cancelled the stay", actor: pam });
    expect(cancel.status).toBe(200);
    expect(await approval(ap.id)).toMatchObject({ endReason: "cancelled", accessEnc: null });
    expect((await grant(g.id)).revokedAt).not.toBeNull();
    expect((await credentials(g.conversationId, g.id)).status).toBe(403);
    const ended = (await events(c.id)).filter((e) => e.type === "entry_approval.ended");
    expect(ended.map((e) => (e.data as any).reason)).toEqual(["cancelled"]);
    expect((await events(c.id)).some((e) => e.type === "access.code_change_needed")).toBe(true);
    // A cancelled case takes no new approvals.
    const late = await call("post", `/api/v1/org/visits/${a.id}/entry-approvals`, { window: { from: iso(H), to: iso(2 * H) }, actor: pam });
    expect([late.status, late.body.error]).toEqual([409, "case_closed"]);
  });

  it("entry approval ends at the window's end and when the visit is approved or the provider changes", async () => {
    const { c, a } = await newCase();
    await setVisit(a.id, accepted());
    await call("post", `/api/v1/org/cases/${c.id}/occupancy`, occupancy());
    const mk = async (code: string) => (await call("post", `/api/v1/org/visits/${a.id}/entry-approvals`, {
      window: { from: iso(-60_000), to: iso(H) }, access: { method: "key_pickup", code, instructions: "Reception desk" }, actor: pam,
    })).body.approvalId as string;
    const first = await mk(CODE3);
    const g1 = (await approval(first)).grantId!;
    const view = await credentials((await grant(g1)).conversationId, g1);
    expect(view.body.sensitiveNotes).toContain(`Key pick-up: ${CODE3}`);
    await db.update(directEntryApprovalsTable).set({ windowTo: new Date(Date.now() - 1000) }).where(eq(directEntryApprovalsTable.id, first));
    await entryApprovalTick();
    expect(await approval(first)).toMatchObject({ endReason: "expired", accessEnc: null });
    expect((await grant(g1)).revokedAt).not.toBeNull();

    const second = await mk(CODE4);
    await setVisit(a.id, { assignedProviderId: null });
    await entryApprovalTick();
    expect(await approval(second)).toMatchObject({ endReason: "released", accessEnc: null });

    await setVisit(a.id, accepted());
    const third = await mk(CODE5);
    // The admin approval path revokes the job's property access (lib/propertyAccess); the approval ends with it.
    await revokeJobAccessGrants(a.id, "completion approved");
    expect(await approval(third)).toMatchObject({ endReason: "visit_approved", accessEnc: null });
    const reasons = (await events(c.id)).filter((e) => e.type === "entry_approval.ended").map((e) => (e.data as any).reason).sort();
    expect(reasons).toEqual(["expired", "released", "visit_approved"]);
  });

  it("no response to Lucha carries an access code, a guest name or the provider's phone or email", () => {
    const all = bodies.join("\n");
    for (const code of [CODE, CODE2, CODE3, CODE4, CODE5]) expect(all).not.toContain(code);
    expect(all).not.toContain("Maria");
    expect(all).not.toContain(PROV_EMAIL);
    expect(all).not.toContain("5550178");
    expect(bodies.length).toBeGreaterThan(60);
  });
});
