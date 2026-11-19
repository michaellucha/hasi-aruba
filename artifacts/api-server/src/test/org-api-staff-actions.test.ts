/**
 * Lucha ↔ Hasi server API, staff actions, scope and handover decisions, coordinator context (contract
 * hasi-lucha-v1 1.0.0-draft.7, slice C2): staff actions from each trigger (price to confirm,
 * verification after Hasi's approval, entry needed, code change, scope change, missed arrival), the
 * reminder → backup → staff-silent steps on injected time, complete / reassign with their refusals,
 * scope decisions through the admin labour-price path, handover keep / release, and the context
 * (contents and privacy: no fee or earnings, no provider contact, no internal notes or codes).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { and, eq, inArray } from "drizzle-orm";
import { db, pool } from "@workspace/db";
import {
  directAssignmentAuditTable, directAssignmentsTable, directCaseEventsTable, directCaseStaffActionsTable, directCasesTable,
  directClientOrganizationsTable, directClientOrgPropertiesTable, directClientOrgProvidersTable, directEntryApprovalsTable,
  directJobReceiptsTable, directLabourPriceRequestsTable, jobMessagesTable, jobPropertyAccessGrantsTable, luchaPropertiesTable,
  orgAccountsTable, providerProfilesTable,
} from "@workspace/db/schema";
import app from "../app.js";
import { issueOrgKey, signOrgRequest } from "../lib/orgApi.js";
import { syncCase } from "../lib/orgCaseSync.js";
import { signToken } from "../lib/auth.js";
import { openJobConversation } from "../lib/chatService.js";
import {
  MISSED_ARRIVAL_GRACE_MS, addWorkingDay, registerStaffActionNotifier, staffActionDeadline, staffActionTick, type StaffActionNotice,
} from "../lib/orgStaffActions.js";

const tag = Math.random().toString(36).slice(2, 10);
const ORG = `osa-org-${tag}`, OTHER = `osa-other-${tag}`, HOME = `osa-home-${tag}`, HOME2 = `osa-home2-${tag}`;
const EXT = `6b2c4d80-${tag}`, EXT2 = `1a9e8f70-${tag}`, PROV = `osa-prov-${tag}`;
const PROV_EMAIL = `${PROV}@test.invalid`, PROV_WA = "+2975550179";
const ORG_USER = `osa-user-${tag}`;
const CODE = `KB-${tag}`, SECRET_NOTE = `INTERNAL-${tag}`;
let apiKey = "", sign = { id: "", secret: "" }, otherKey = "", otherSign = { id: "", secret: "" };
let n = 0;
const bodies: string[] = [];
const pcrIds: string[] = [];

type Method = "get" | "post" | "put" | "delete";
async function call(method: Method, path: string, body?: unknown, who: "lucha" | "other" = "lucha") {
  const raw = body === undefined ? "" : JSON.stringify(body);
  const s = who === "lucha" ? sign : otherSign;
  const idem = method === "get" ? undefined : `s-${tag}-${++n}`;
  const h = signOrgRequest({ secret: s.secret, keyId: s.id, method, pathWithQuery: path, idempotencyKey: idem, body: raw });
  let r = request(app)[method](path).set("Authorization", `Bearer ${who === "lucha" ? apiKey : otherKey}`).set(h);
  if (raw) r = r.set("Content-Type", "application/json").send(raw);
  const res = await r;
  bodies.push(JSON.stringify(res.body ?? null));
  return res;
}

const pam = { luchaUserId: "u-pam", displayName: "Pam" };     // property manager, EXT, every permission (owner)
const olga = { luchaUserId: "u-olga", displayName: "Olga" };  // operations manager, EXT, every permission (backup 1)
const vera = { luchaUserId: "u-vera", displayName: "Vera" };  // agent, EXT, no permissions
const otto = { luchaUserId: "u-otto", displayName: "Otto" };  // property manager of EXT2 only
const STAFF = [
  { luchaUserId: "u-pam", name: "Pam", phone: "+2975550121", role: "property_manager", homes: [EXT], canApproveEntry: true, canVerify: true, canConfirmPrice: true },
  { luchaUserId: "u-olga", name: "Olga", phone: "+2975550122", role: "operations_manager", homes: [EXT, EXT2], canApproveEntry: true, canVerify: true, canConfirmPrice: true },
  { luchaUserId: "u-oscar", name: "Oscar", phone: "+2975550123", role: "operations_manager", homes: [EXT], canApproveEntry: true, canVerify: true, canConfirmPrice: true },
  { luchaUserId: "u-vera", name: "Vera", phone: "+2975550124", role: "agent", homes: [EXT] },
  { luchaUserId: "u-otto", name: "Otto", phone: "+2975550125", role: "property_manager", homes: [EXT2], canApproveEntry: true, canVerify: true, canConfirmPrice: true },
];

async function newCase(over: Record<string, unknown> = {}) {
  const r = await call("post", "/api/v1/org/cases", {
    luchaCaseId: `wo-${tag}-${++n}`, luchaPropertyId: EXT, propertyName: "x", title: "AC not cooling", description: "Bedroom AC blows warm air",
    trade: "ac", area: "noord", urgency: "priority", reportedAt: "2026-11-16T09:00:00-04:00", preferredProviderId: PROV, createdBy: pam, ...over,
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
const ofType = async (caseId: string, type: string) => (await events(caseId)).filter((e) => e.type === type);
const actions = async (caseId: string) => db.select().from(directCaseStaffActionsTable).where(eq(directCaseStaffActionsTable.caseId, caseId)).orderBy(directCaseStaffActionsTable.createdAt);
const action = async (id: string) => (await db.select().from(directCaseStaffActionsTable).where(eq(directCaseStaffActionsTable.id, id)))[0];
const tick = (at: number | Date) => staffActionTick(at instanceof Date ? at : new Date(at), { orgId: ORG });
const adminNote = async (like: string) => (await pool.query("SELECT title, body FROM notifications WHERE recipient_type = 'admin' AND event_key LIKE $1", [like])).rows as { title: string; body: string }[];
const iso = (ms: number) => new Date(Date.now() + ms).toISOString();
const MIN = 60_000, H = 3600_000;
const accepted = () => ({ status: "accepted", assignedProviderId: PROV });
/** datetime-local in Aruba time (UTC−4), as the provider portal stores the visit time. */
const arubaLocal = (at: number) => new Date(at - 4 * H).toISOString().slice(0, 16);
const reported = (extra: Partial<typeof directAssignmentsTable.$inferInsert> = {}) => ({
  ...accepted(), status: "provider_marked_complete", completionSubmittedAt: new Date(Date.now() - 60_000), completionFinalAmount: 100,
  completionDescription: "Cleaned the coil", ...extra,
});
const openChat = (visitId: string) => openJobConversation({ jobType: "direct", directAssignmentId: visitId, providerId: PROV, conversationType: "direct", providerUserId: PROV, organizationId: ORG });
const adminToken = () => signToken({ sub: `osa-admin-${tag}`, role: "admin", email: "admin@hasi.test" }, 300);
const providerToken = () => signToken({ sub: PROV, role: "provider", email: PROV_EMAIL, providerId: PROV }, 300);
async function addPcr(visitId: string, over: Partial<typeof directLabourPriceRequestsTable.$inferInsert> = {}) {
  const id = `osa-pcr-${tag}-${++n}`;
  pcrIds.push(id);
  await db.insert(directLabourPriceRequestsTable).values({
    id, assignmentId: visitId, requestedByProviderId: PROV, status: "pending", currentLabourPrice: 150, additionalAmount: 50, proposedTotal: 200,
    reason: "The second unit is broken too. Call me +297 555 0123", extraWorkDescription: "Repair the living room AC as well", ...over,
  });
  return id;
}

describe("org API: staff actions, decisions and context", () => {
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
      { id: `osa-rel1-${tag}`, clientOrgId: ORG, luchaPropertyId: HOME, enabled: true, externalPropertyId: EXT },
      { id: `osa-rel2-${tag}`, clientOrgId: ORG, luchaPropertyId: HOME2, enabled: true, externalPropertyId: EXT2 },
    ]);
    await db.insert(providerProfilesTable).values({ id: PROV, displayName: "Cool Air", email: PROV_EMAIL, whatsapp: PROV_WA, status: "active", hasDirectApproved: true });
    await db.insert(directClientOrgProvidersTable).values({ id: `osa-op-${tag}`, clientOrgId: ORG, providerId: PROV, enabled: true });
    await db.insert(orgAccountsTable).values({ id: ORG_USER, orgId: ORG, email: `${ORG_USER}@test.invalid`, name: "Lisa Front Desk", passwordHash: "x" } as never);
    apiKey = (await issueOrgKey(ORG, "api_key", "test")).secret;
    const s = await issueOrgKey(ORG, "lucha_signing", "test"); sign = { id: s.id, secret: s.secret };
    otherKey = (await issueOrgKey(OTHER, "api_key", "test")).secret;
    const os = await issueOrgKey(OTHER, "lucha_signing", "test"); otherSign = { id: os.id, secret: os.secret };
    expect((await call("put", "/api/v1/org/staff", { version: 1, staff: STAFF })).status).toBe(200);
  });

  afterAll(async () => {
    registerStaffActionNotifier(null);
    const orgs = [ORG, OTHER];
    const jobs = (await db.select({ id: directAssignmentsTable.id }).from(directAssignmentsTable).where(inArray(directAssignmentsTable.clientOrgId, orgs))).map((r) => r.id);
    const cases = (await db.select({ id: directCasesTable.id }).from(directCasesTable).where(inArray(directCasesTable.orgId, orgs))).map((r) => r.id);
    const acts = (await db.select({ id: directCaseStaffActionsTable.id }).from(directCaseStaffActionsTable).where(inArray(directCaseStaffActionsTable.orgId, orgs))).map((r) => r.id);
    await pool.query("DELETE FROM direct_case_staff_actions WHERE org_id = ANY($1)", [orgs]).catch(() => {});
    await pool.query("DELETE FROM direct_entry_approvals WHERE org_id = ANY($1)", [orgs]).catch(() => {});
    if (jobs.length) {
      await pool.query("DELETE FROM job_property_access_grants WHERE job_id = ANY($1)", [jobs]).catch(() => {});
      await pool.query("DELETE FROM job_conversations WHERE direct_assignment_id = ANY($1)", [jobs]).catch(() => {});
      for (const t of ["direct_assignment_audit", "direct_assignment_media", "direct_assignment_invites", "direct_job_receipts", "direct_labour_price_requests"]) {
        await pool.query(`DELETE FROM ${t} WHERE assignment_id = ANY($1)`, [jobs]).catch(() => {});
      }
      await db.delete(directAssignmentsTable).where(inArray(directAssignmentsTable.id, jobs)).catch(() => {});
    }
    await pool.query("DELETE FROM notifications WHERE event_key LIKE ANY($1)", [[...jobs, ...cases, ...acts, ...pcrIds].map((j) => `%${j}%`)]).catch(() => {});
    await pool.query("DELETE FROM notifications WHERE recipient_id = $1", [PROV]).catch(() => {});
    for (const t of ["direct_cases", "org_staff_members", "org_idempotency_keys", "org_request_signatures", "org_api_keys"]) {
      await pool.query(`DELETE FROM ${t} WHERE org_id = ANY($1)`, [orgs]).catch(() => {});
    }
    await db.delete(orgAccountsTable).where(eq(orgAccountsTable.id, ORG_USER)).catch(() => {});
    await db.delete(directClientOrgProvidersTable).where(eq(directClientOrgProvidersTable.clientOrgId, ORG)).catch(() => {});
    await db.delete(directClientOrgPropertiesTable).where(inArray(directClientOrgPropertiesTable.clientOrgId, orgs)).catch(() => {});
    await db.delete(luchaPropertiesTable).where(inArray(luchaPropertiesTable.id, [HOME, HOME2])).catch(() => {});
    await db.delete(providerProfilesTable).where(eq(providerProfilesTable.id, PROV)).catch(() => {});
    await db.delete(directClientOrganizationsTable).where(inArray(directClientOrganizationsTable.id, orgs)).catch(() => {});
  });

  // ─── Deadlines ─────────────────────────────────────────────────────────────

  it("deadlines per urgency (D1): staff action 15 min / 2 h / 1 working day; verification 4 h / 24 h / 48 h", () => {
    const t = new Date("2026-11-18T14:00:00-04:00");   // a Wednesday
    expect(staffActionDeadline("price_confirmation", "urgent", t).getTime() - t.getTime()).toBe(15 * MIN);
    expect(staffActionDeadline("entry_approval", "priority", t).getTime() - t.getTime()).toBe(2 * H);
    expect(staffActionDeadline("handover", "routine", t).getTime() - t.getTime()).toBe(24 * H);
    expect(staffActionDeadline("verification", "urgent", t).getTime() - t.getTime()).toBe(4 * H);
    expect(staffActionDeadline("verification", "priority", t).getTime() - t.getTime()).toBe(24 * H);
    expect(staffActionDeadline("verification", "routine", t).getTime() - t.getTime()).toBe(48 * H);
    // Friday 16:00 → Monday 16:00; Saturday → Monday.
    expect(addWorkingDay(new Date("2026-11-20T16:00:00-04:00")).toISOString()).toBe(new Date("2026-11-23T16:00:00-04:00").toISOString());
    expect(addWorkingDay(new Date("2026-11-21T10:00:00-04:00")).toISOString()).toBe(new Date("2026-11-23T10:00:00-04:00").toISOString());
  });

  // ─── Triggers ──────────────────────────────────────────────────────────────

  it("price to confirm: a staff action for the property manager (backups the operations managers); the price confirmation resolves it", async () => {
    const notices: StaffActionNotice[] = [];
    registerStaffActionNotifier((x) => { notices.push(x); });
    const { c, a } = await newCase();
    await setVisit(a.id, reported());
    await syncCase(await fresh(c.id));
    const [sa] = await actions(c.id);
    expect(sa).toMatchObject({ kind: "price_confirmation", assignmentId: a.id, ownerLuchaUserId: "u-pam", assignedLuchaUserId: "u-pam", status: "open", backupLuchaUserIds: ["u-olga", "u-oscar"] });
    expect(sa.dueAt.getTime() - sa.createdAt.getTime()).toBe(2 * H);
    expect(sa.remindAt!.getTime() - sa.createdAt.getTime()).toBe(H);
    const [req] = await ofType(c.id, "staff_action.required");
    expect(req.data).toMatchObject({ staffActionId: sa.id, kind: "price_confirmation", visitId: a.id, forLuchaUserId: "u-pam", dueAt: sa.dueAt.toISOString(), channel: "portal" });
    expect(String((req.data as any).text)).toContain("AWG 100.00");
    expect(notices.map((x) => [x.step, x.action.id, x.forLuchaUserIds])).toEqual([["required", sa.id, ["u-pam"]]]);
    // A second sync makes nothing new.
    await syncCase(await fresh(c.id));
    expect((await actions(c.id)).length).toBe(1);

    const early = await call("post", `/api/v1/org/cases/${c.id}/staff-actions/${sa.id}`, { result: "completed", actor: pam });
    expect([early.status, early.body.error]).toEqual([409, "conflict"]);
    expect(early.body.message).toContain(`/visits/${a.id}/price-confirmation`);

    expect((await call("post", `/api/v1/org/visits/${a.id}/price-confirmation`, { total: 100, actor: olga })).status).toBe(200);
    expect(await action(sa.id)).toMatchObject({ status: "resolved", outcome: "confirmed", resolvedBy: "Olga", resolvedByLuchaUserId: "u-olga" });
    const [res] = await ofType(c.id, "staff_action.resolved");
    expect(res.data).toMatchObject({ staffActionId: sa.id, kind: "price_confirmation", resolvedBy: "Olga", outcome: "confirmed", channel: "portal" });
    expect(notices.map((x) => x.step)).toEqual(["required", "resolved"]);
    registerStaffActionNotifier(null);
  });

  it("a changed price replaces the open action; a price confirmed in the org portal is seen by the tick", async () => {
    const { c, a } = await newCase();
    await setVisit(a.id, reported());
    await syncCase(await fresh(c.id));
    await db.insert(directJobReceiptsTable).values({ id: `osa-rc-${tag}-${++n}`, assignmentId: a.id, amountLocal: 20, supplier: "Ace", storageKey: "https://cdn.example.test/r.jpg", mimeType: "image/jpeg" });
    await syncCase(await fresh(c.id));
    const list = await actions(c.id);
    expect(list.map((x) => [x.status, x.outcome, (x.data as any).total])).toEqual([["resolved", "superseded", 100], ["open", null, 120]]);
    // Confirmed another way (the org portal records the same audit row): the tick resolves it.
    await db.insert(directAssignmentAuditTable).values({ id: `osa-au-${tag}-${++n}`, assignmentId: a.id, actor: "lisa@lucha.test", actorRole: "org", action: "org_price_confirmed:120.00", description: "confirmed" });
    await tick(Date.now());
    expect(await action(list[1].id)).toMatchObject({ status: "resolved", outcome: "confirmed", resolvedBy: "lisa@lucha.test" });
  });

  it("verification after Hasi's approval: verification.requested with the staff action; more evidence restarts the clock; confirm resolves", async () => {
    const { c, a } = await newCase({ agreedPrice: { amount: 150, currency: "AWG" } });
    await setVisit(a.id, { ...accepted(), status: "admin_approved", adminApprovedAt: new Date(), adminApprovedAmount: 150 });
    await syncCase(await fresh(c.id));
    const [sa] = await actions(c.id);
    expect(sa).toMatchObject({ kind: "verification", assignmentId: a.id, ownerLuchaUserId: "u-pam" });
    expect(sa.dueAt.getTime() - sa.createdAt.getTime()).toBe(24 * H);
    const [vr] = await ofType(c.id, "verification.requested");
    expect(vr.data).toEqual({ visitId: a.id, staffActionId: sa.id, dueAt: sa.dueAt.toISOString() });
    await syncCase(await fresh(c.id));
    expect((await ofType(c.id, "verification.requested")).length).toBe(1);

    await tick(sa.remindAt!.getTime() + 1000);
    expect((await action(sa.id)).reminderCount).toBe(1);
    const ev = await call("post", `/api/v1/org/visits/${a.id}/verification`, { result: "request_evidence", evidenceItems: ["Photo of the outdoor unit"], actor: pam });
    expect(ev.status).toBe(200);
    const restarted = await action(sa.id);
    expect(restarted).toMatchObject({ status: "open", generation: 2, reminderCount: 0, escalationCount: 0 });
    expect(restarted.dueAt.getTime()).toBeGreaterThan(sa.dueAt.getTime());
    expect((await call("post", `/api/v1/org/visits/${a.id}/verification`, { result: "confirm", actor: pam })).status).toBe(200);
    expect(await action(sa.id)).toMatchObject({ status: "resolved", outcome: "confirmed", resolvedBy: "Pam" });
  });

  it("entry needed (guests staying at the visit time): a staff action for a manager; an entry approval for that window resolves it", async () => {
    const { c, a } = await newCase();
    const at = Date.now() + 26 * H;
    await setVisit(a.id, { ...accepted(), appointmentDatetime: arubaLocal(at) });
    await openChat(a.id);
    const occ = { asOf: new Date().toISOString(), feedStatus: "ok", guestsStaying: false, stays: [{ checkIn: iso(20 * H), checkOut: iso(40 * H) }] };
    expect((await call("post", `/api/v1/org/cases/${c.id}/occupancy`, occ)).status).toBe(204);
    const [sa] = await actions(c.id);
    expect(sa).toMatchObject({ kind: "entry_approval", assignmentId: a.id, ownerLuchaUserId: "u-pam", data: { guestsStaying: true } });
    const [needed] = await ofType(c.id, "entry_approval.needed");
    expect(needed.data).toMatchObject({ visitId: a.id, guestsStaying: true, staffActionId: sa.id, dueAt: sa.dueAt.toISOString() });
    const minute = Math.floor(at / MIN) * MIN;
    const ok = await call("post", `/api/v1/org/visits/${a.id}/entry-approvals`, { window: { from: new Date(minute - 30 * MIN).toISOString(), to: new Date(minute + 3 * H).toISOString() }, actor: pam });
    expect(ok.status).toBe(201);
    expect(await action(sa.id)).toMatchObject({ status: "resolved", outcome: "approved", resolvedBy: "Pam" });
  });

  it("autonomy C6 (hands-off): entry closed without approval → the provider is asked for another time and Lucha's property manager gets a new entry approval; Hasi admins only a notice", async () => {
    await db.update(directClientOrganizationsTable).set({ handsOff: true }).where(eq(directClientOrganizationsTable.id, ORG));
    try {
      const { c, a } = await newCase();
      const at = Date.now() + 26 * H;
      await setVisit(a.id, { ...accepted(), appointmentDatetime: arubaLocal(at) });
      await openChat(a.id);
      const occ = { asOf: new Date().toISOString(), feedStatus: "ok", guestsStaying: false, stays: [{ checkIn: iso(20 * H), checkOut: iso(40 * H) }] };
      expect((await call("post", `/api/v1/org/cases/${c.id}/occupancy`, occ)).status).toBe(204);
      const [sa] = await actions(c.id);
      const closed = await call("post", `/api/v1/org/cases/${c.id}/staff-actions/${sa.id}`, { result: "completed", note: "Guests until Friday", actor: pam });
      expect(closed.status).toBe(200);
      const next = (await actions(c.id)).find((x) => x.subjectKey === `entry_retime:${a.id}:${sa.id}`);
      expect(next).toMatchObject({ kind: "entry_approval", status: "open", ownerLuchaUserId: "u-pam", data: { reason: "time_refused" } });
      const bell = await pool.query("SELECT body FROM notifications WHERE event_key = $1", [`org-api:entry-closed:${sa.id}`]);
      expect(bell.rows[0].body).toContain("nothing to do");
      const prov = await pool.query("SELECT title FROM notifications WHERE event_key = $1", [`direct:${a.id}:entry-retime:${sa.id}`]);
      expect(prov.rows[0].title).toBe("Choose another visit time");
      const msg = await pool.query("SELECT m.body FROM job_messages m JOIN job_conversations jc ON jc.id = m.conversation_id WHERE jc.direct_assignment_id = $1 AND m.body LIKE 'Lucha could not approve entry%'", [a.id]);
      expect(msg.rows).toHaveLength(1);
    } finally {
      await db.update(directClientOrganizationsTable).set({ handsOff: false }).where(eq(directClientOrganizationsTable.id, ORG));
    }
  });

  it("nice-to-have 5 (C6): when asking for a new entry time fails, marking the entry request done still answers 200 and the Hasi admin bell asks a person", async () => {
    await db.update(directClientOrganizationsTable).set({ handsOff: true }).where(eq(directClientOrganizationsTable.id, ORG));
    const fn = `osa_fail_retime_${tag}`;
    try {
      const { c, a } = await newCase();
      const at = Date.now() + 26 * H;
      await setVisit(a.id, { ...accepted(), appointmentDatetime: arubaLocal(at) });
      await openChat(a.id);
      const occ = { asOf: new Date().toISOString(), feedStatus: "ok", guestsStaying: false, stays: [{ checkIn: iso(20 * H), checkOut: iso(40 * H) }] };
      expect((await call("post", `/api/v1/org/cases/${c.id}/occupancy`, occ)).status).toBe(204);
      const [sa] = await actions(c.id);
      // The new entry approval cannot be recorded (a database error on this visit's retime action).
      await pool.query(`CREATE FUNCTION ${fn}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
        IF NEW.subject_key LIKE 'entry_retime:${a.id}:%' THEN RAISE EXCEPTION 'test failure'; END IF; RETURN NEW; END $$`);
      await pool.query(`CREATE TRIGGER ${fn} BEFORE INSERT ON direct_case_staff_actions FOR EACH ROW EXECUTE FUNCTION ${fn}()`);
      const closed = await call("post", `/api/v1/org/cases/${c.id}/staff-actions/${sa.id}`, { result: "completed", note: "Guests until Friday", actor: pam });
      expect(closed.status).toBe(200);
      expect(closed.body.staffAction).toMatchObject({ status: "resolved", outcome: "completed" });
      const bell = await pool.query("SELECT body FROM notifications WHERE event_key = $1", [`org-api:entry-closed:${sa.id}`]);
      expect(bell.rows[0].body).toContain("agree another time with Lucha and the provider");
    } finally {
      await pool.query(`DROP TRIGGER IF EXISTS ${fn} ON direct_case_staff_actions`).catch(() => {});
      await pool.query(`DROP FUNCTION IF EXISTS ${fn}()`).catch(() => {});
      await db.update(directClientOrganizationsTable).set({ handsOff: false }).where(eq(directClientOrganizationsTable.id, ORG));
    }
  });

  it("access code change: a code_change action (never the code); staff mark it done with a masked note", async () => {
    const { c, a } = await newCase();
    await setVisit(a.id, accepted());
    await call("post", `/api/v1/org/cases/${c.id}/occupancy`, { asOf: new Date().toISOString(), feedStatus: "ok", guestsStaying: false, stays: [] });
    const r = await call("post", `/api/v1/org/visits/${a.id}/entry-approvals`, { window: { from: iso(-5 * MIN), to: iso(2 * H) }, access: { method: "keybox", code: CODE }, actor: pam });
    expect(r.status).toBe(201);
    const [ap] = await db.select().from(directEntryApprovalsTable).where(eq(directEntryApprovalsTable.id, r.body.approvalId));
    const [g] = await db.select().from(jobPropertyAccessGrantsTable).where(eq(jobPropertyAccessGrantsTable.id, ap.grantId!));
    const view = await request(app).get(`/api/jobs/${g.conversationId}/chat/property-access/${g.id}/credentials`).set("authorization", `Bearer ${providerToken()}`);
    expect(view.status).toBe(200);
    expect((await call("delete", `/api/v1/org/visits/${a.id}/entry-approvals/${ap.id}?actorLuchaUserId=u-pam`)).status).toBe(204);
    const [sa] = (await actions(c.id)).filter((x) => x.kind === "code_change");
    expect(sa).toMatchObject({ kind: "code_change", refId: ap.id, status: "open", ownerLuchaUserId: "u-pam" });
    expect(JSON.stringify(await events(c.id))).not.toContain(CODE);
    // Any listed person with the home may mark it done.
    const done = await call("post", `/api/v1/org/cases/${c.id}/staff-actions/${sa.id}`, { result: "completed", note: "Changed. Questions: +297 555 0199", actor: vera });
    expect(done.status).toBe(200);
    expect(done.body.staffAction).toMatchObject({ staffActionId: sa.id, status: "resolved", outcome: "completed", resolvedBy: "Vera" });
    const after = await action(sa.id);
    expect(after.note).not.toContain("555 0199");
    const [res] = (await ofType(c.id, "staff_action.resolved")).filter((e) => (e.data as any).staffActionId === sa.id);
    expect(res.data).toMatchObject({ resolvedBy: "Vera", outcome: "completed" });
    expect(JSON.stringify(res.data)).not.toContain("555 0199");
    const again = await call("post", `/api/v1/org/cases/${c.id}/staff-actions/${sa.id}`, { result: "completed", actor: vera });
    expect([again.status, again.body.error]).toEqual([409, "conflict"]);
  });

  // ─── Reminder and escalation timing ────────────────────────────────────────

  it("silence: reminder half-way, escalation to the backup at the deadline, then staff_silent for everyone; nothing is approved", async () => {
    const notices: StaffActionNotice[] = [];
    registerStaffActionNotifier((x) => { notices.push(x); });
    const { c, a } = await newCase();
    await setVisit(a.id, reported());
    await syncCase(await fresh(c.id));
    const [sa] = await actions(c.id);
    const t0 = sa.createdAt.getTime();
    await tick(t0 + H - MIN);
    expect((await action(sa.id)).reminderCount).toBe(0);
    await tick(t0 + H + MIN);
    await tick(t0 + H + 2 * MIN);   // no second reminder
    const reminded = await ofType(c.id, "staff_action.reminded");
    expect(reminded.length).toBe(1);
    expect(reminded[0].data).toMatchObject({ staffActionId: sa.id, forLuchaUserId: "u-pam", dueAt: sa.dueAt.toISOString() });

    const t1 = t0 + 2 * H + MIN;
    await tick(t1);
    const esc = await action(sa.id);
    expect(esc).toMatchObject({ escalationCount: 1, assignedLuchaUserId: "u-olga", status: "open" });
    expect(esc.dueAt.getTime()).toBe(t1 + 2 * H);
    const [e1] = await ofType(c.id, "staff_action.escalated");
    expect(e1.data).toMatchObject({ staffActionId: sa.id, forLuchaUserId: "u-olga", fromLuchaUserId: "u-pam", backupLuchaUserIds: ["u-olga", "u-oscar"] });
    await tick(t1 + H + MIN);   // no reminder for the backup step
    expect((await ofType(c.id, "staff_action.reminded")).length).toBe(1);

    await tick(t1 + 2 * H + MIN);
    const [silent] = await ofType(c.id, "escalation.raised");
    expect(silent.data).toMatchObject({ reason: "staff_silent", staffActionId: sa.id, kind: "price_confirmation" });
    expect(((silent.data as any).forLuchaUserIds as string[]).sort()).toEqual(["u-olga", "u-oscar", "u-pam"]);
    expect((await adminNote(`org-api:staff-silent:${sa.id}:%`)).length).toBe(1);
    await tick(t1 + 10 * H);
    expect((await ofType(c.id, "escalation.raised")).length).toBe(1);
    expect((await action(sa.id)).status).toBe("open");
    expect((await call("get", `/api/v1/org/cases/${c.id}`)).body.priceToConfirm.confirmedAt).toBeNull();
    expect(notices.filter((x) => x.action.id === sa.id).map((x) => x.step)).toEqual(["required", "reminded", "escalated", "staff_silent"]);
    expect(notices.find((x) => x.step === "escalated")!.forLuchaUserIds).toEqual(["u-olga", "u-oscar"]);
    registerStaffActionNotifier(null);
  });

  it("after downtime only the latest step runs (escalation without a late reminder); urgent cases get 15 minutes", async () => {
    const { c, a } = await newCase({ urgency: "urgent" });
    await setVisit(a.id, reported());
    await syncCase(await fresh(c.id));
    const [sa] = await actions(c.id);
    expect(sa.dueAt.getTime() - sa.createdAt.getTime()).toBe(15 * MIN);
    await tick(sa.dueAt.getTime() + 5 * MIN);
    expect((await ofType(c.id, "staff_action.reminded")).length).toBe(0);
    expect((await ofType(c.id, "staff_action.escalated")).length).toBe(1);
  });

  // ─── Complete / reassign ───────────────────────────────────────────────────

  it("staff action endpoint: validation, actor and scope checks, 404s, reassign rules", async () => {
    const { c, a } = await newCase();
    await setVisit(a.id, reported());
    await syncCase(await fresh(c.id));
    const [sa] = await actions(c.id);
    const path = `/api/v1/org/cases/${c.id}/staff-actions/${sa.id}`;
    expect((await call("post", path, { result: "done", actor: pam })).body.error).toBe("invalid");
    expect((await call("post", path, { result: "reassigned", actor: pam })).body.error).toBe("invalid");
    expect((await call("post", path, { result: "completed" })).body.error).toBe("invalid");
    expect((await call("post", path, { result: "completed", note: "x".repeat(1001), actor: pam })).body.error).toBe("invalid");
    expect((await call("post", path, { result: "completed", actor: otto })).status).toBe(403);
    expect((await call("post", path, { result: "completed", actor: { luchaUserId: "u-nobody", displayName: "X" } })).status).toBe(403);
    expect((await call("post", path, { result: "completed", actor: pam }, "other")).status).toBe(404);
    expect((await call("post", `/api/v1/org/cases/${c.id}/staff-actions/sa_nope`, { result: "completed", actor: pam })).status).toBe(404);
    const other = await newCase();
    expect((await call("post", `/api/v1/org/cases/${other.c.id}/staff-actions/${sa.id}`, { result: "completed", actor: pam })).status).toBe(404);

    // Reassign: only to a listed person with the home and the permission (canConfirmPrice here).
    const toVera = await call("post", path, { result: "reassigned", toLuchaUserId: "u-vera", actor: pam });
    expect([toVera.status, toVera.body.error]).toEqual([403, "forbidden"]);
    expect((await call("post", path, { result: "reassigned", toLuchaUserId: "u-otto", actor: pam })).status).toBe(403);
    expect((await call("post", path, { result: "reassigned", toLuchaUserId: "u-ghost", actor: pam })).status).toBe(403);
    expect((await call("post", path, { result: "reassigned", toLuchaUserId: "u-pam", actor: pam })).status).toBe(409);
    const moved = await call("post", path, { result: "reassigned", toLuchaUserId: "u-olga", note: "Pam is off today", actor: vera });
    expect(moved.status).toBe(200);
    expect(moved.body.staffAction).toMatchObject({ staffActionId: sa.id, status: "open", forLuchaUserId: "u-olga", ownerLuchaUserId: "u-pam" });
    const row = await action(sa.id);
    expect(row).toMatchObject({ assignedLuchaUserId: "u-olga", generation: 2, reminderCount: 0 });
    const req = (await ofType(c.id, "staff_action.required")).pop()!;
    expect(req.data).toMatchObject({ staffActionId: sa.id, forLuchaUserId: "u-olga", reassignedBy: "Vera", note: "Pam is off today" });
    expect((await call("post", path, { result: "reassigned", toLuchaUserId: "u-olga", actor: pam })).status).toBe(409);
    // Reminder steps start again for the new person.
    await tick(row.remindAt!.getTime() + 1000);
    expect((await ofType(c.id, "staff_action.reminded")).pop()!.data).toMatchObject({ forLuchaUserId: "u-olga" });
  });

  // ─── Scope decisions ───────────────────────────────────────────────────────

  it("scope change: the provider's request reaches Lucha (masked) with a staff action; approve runs the admin path (same price maths)", async () => {
    const { c, a } = await newCase({ agreedPrice: { amount: 150, currency: "AWG" } });
    await setVisit(a.id, { ...accepted(), status: "in_progress" });
    const pcr = await addPcr(a.id);
    await syncCase(await fresh(c.id));
    await syncCase(await fresh(c.id));
    const req = await ofType(c.id, "scope_change.requested");
    expect(req.length).toBe(1);
    expect(req[0].data).toMatchObject({ scopeId: pcr, visitId: a.id, additionalWork: { amount: 50, currency: "AWG" }, workTotal: { amount: 200, currency: "AWG" } });
    expect(String((req[0].data as any).description)).toContain("Repair the living room AC");
    expect(JSON.stringify(req[0].data)).not.toContain("555 0123");
    const [sa] = (await actions(c.id)).filter((x) => x.kind === "scope_change");
    expect(sa).toMatchObject({ refId: pcr, ownerLuchaUserId: "u-pam", status: "open" });

    const path = `/api/v1/org/cases/${c.id}/scope-decisions/${pcr}`;
    expect((await call("post", path, { decision: "yes", actor: pam })).body.error).toBe("invalid");
    expect((await call("post", path, { decision: "approve", actor: vera })).status).toBe(403);   // no canConfirmPrice
    expect((await call("post", path, { decision: "approve", actor: otto })).status).toBe(403);
    expect((await call("post", path, { decision: "approve", actor: pam }, "other")).status).toBe(404);
    expect((await call("post", `/api/v1/org/cases/${c.id}/scope-decisions/pcr_nope`, { decision: "approve", actor: pam })).status).toBe(404);
    const elsewhere = await newCase();
    expect((await call("post", `/api/v1/org/cases/${elsewhere.c.id}/scope-decisions/${pcr}`, { decision: "approve", actor: pam })).status).toBe(404);
    const early = await call("post", `/api/v1/org/cases/${c.id}/staff-actions/${sa.id}`, { result: "completed", actor: pam });
    expect([early.status, early.body.error]).toEqual([409, "conflict"]);

    const ok = await call("post", path, { decision: "approve", reason: "Fine, same visit", actor: pam });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ scopeId: pcr, decision: "approve", status: "approved" });
    const [row] = await db.select().from(directLabourPriceRequestsTable).where(eq(directLabourPriceRequestsTable.id, pcr));
    expect(row).toMatchObject({ status: "approved", resolvedByAdminEmail: "lucha:u-pam Pam" });
    expect(await visit(a.id)).toMatchObject({ approvedLabourPrice: 200, originalLabourPrice: 150, labourPrice: 150 });
    const audit = (await db.select().from(directAssignmentAuditTable).where(eq(directAssignmentAuditTable.assignmentId, a.id))).find((x) => x.action === "price_change_approved")!;
    expect([audit.actor, audit.actorRole]).toEqual(["lucha:u-pam Pam", "org_api"]);
    expect(await action(sa.id)).toMatchObject({ status: "resolved", outcome: "approved", resolvedBy: "Pam" });
    const again = await call("post", path, { decision: "decline", actor: pam });
    expect([again.status, again.body.error]).toEqual([409, "stale_state"]);
  });

  it("scope change: decline (home in scope is enough) keeps the price; an admin decision is seen by the tick", async () => {
    const { c, a } = await newCase({ agreedPrice: { amount: 150, currency: "AWG" } });
    await setVisit(a.id, { ...accepted(), status: "in_progress" });
    const pcr = await addPcr(a.id);
    await syncCase(await fresh(c.id));
    const r = await call("post", `/api/v1/org/cases/${c.id}/scope-decisions/${pcr}`, { decision: "decline", reason: "Not now; ask +297 555 0144", actor: vera });
    expect(r.status).toBe(200);
    const [row] = await db.select().from(directLabourPriceRequestsTable).where(eq(directLabourPriceRequestsTable.id, pcr));
    expect(row.status).toBe("rejected");
    expect(row.adminNotes).toContain("Not now");
    expect(row.adminNotes).not.toContain("555 0144");
    expect((await visit(a.id)).approvedLabourPrice).toBeNull();
    expect((await actions(c.id)).find((x) => x.refId === pcr)).toMatchObject({ status: "resolved", outcome: "declined", resolvedBy: "Vera" });

    // A Hasi admin decides the next request in the admin page (the same lib path, unchanged answers): the
    // staff action resolves by itself ("Hasi").
    const pcr2 = await addPcr(a.id, { additionalAmount: 30, proposedTotal: 180 });
    await syncCase(await fresh(c.id));
    const admin = (p: string) => request(app).post(`/api/admin/direct/assignments/${a.id}/price-change-request/${p}/approve`).set("authorization", `Bearer ${adminToken()}`);
    expect((await admin("pcr_nope")).status).toBe(404);
    const approved = await admin(pcr2);
    expect([approved.status, approved.body]).toEqual([200, { ok: true, approvedTotal: 180 }]);
    expect((await admin(pcr2)).body).toEqual({ error: "Price change request is no longer pending" });
    expect(await visit(a.id)).toMatchObject({ approvedLabourPrice: 180, originalLabourPrice: 150 });
    const [row2] = await db.select().from(directLabourPriceRequestsTable).where(eq(directLabourPriceRequestsTable.id, pcr2));
    expect(row2.status).toBe("approved");
    expect(row2.resolvedByAdminEmail).toMatch(/@/);   // the admin's email (actorEmail), as before
    await tick(Date.now());
    const sa2 = (await actions(c.id)).find((x) => x.refId === pcr2)!;
    expect(sa2).toMatchObject({ status: "resolved", outcome: "approved", resolvedBy: "Hasi" });
    expect(JSON.stringify(await events(c.id))).not.toContain(row2.resolvedByAdminEmail!);
  });

  // ─── Handover ──────────────────────────────────────────────────────────────

  it("missed arrival: handover.decision_needed after the grace period (once); keep_provider records it and asks the provider", async () => {
    const { c, a } = await newCase();
    const at = Date.now() - 2 * H;
    await setVisit(a.id, { ...accepted(), appointmentDatetime: arubaLocal(at) });
    await openChat(a.id);
    const late = await newCase();
    await setVisit(late.a.id, { ...accepted(), appointmentDatetime: arubaLocal(Date.now() - MISSED_ARRIVAL_GRACE_MS + 10 * MIN) });
    await tick(Date.now());
    await tick(Date.now());
    expect((await actions(late.c.id)).length).toBe(0);
    const [sa] = await actions(c.id);
    expect(sa).toMatchObject({ kind: "handover", assignmentId: a.id, ownerLuchaUserId: "u-pam", status: "open" });
    const needed = await ofType(c.id, "handover.decision_needed");
    expect(needed.length).toBe(1);
    expect(needed[0].data).toMatchObject({ staffActionId: sa.id, dueAt: sa.dueAt.toISOString(), visitId: a.id, reason: "missed_arrival" });
    expect((await visit(a.id))).toMatchObject({ status: "accepted", assignedProviderId: PROV });   // never released by itself

    const path = `/api/v1/org/cases/${c.id}/handover-decisions`;
    expect((await call("post", path, { decision: "replace", actor: pam })).body.error).toBe("invalid");
    expect((await call("post", path, { decision: "keep_provider", actor: otto })).status).toBe(403);
    expect((await call("post", path, { decision: "keep_provider", actor: pam }, "other")).status).toBe(404);
    const keep = await call("post", path, { decision: "keep_provider", reason: "He called, stuck in traffic", actor: vera });
    expect(keep.status).toBe(200);
    expect(keep.body).toMatchObject({ caseId: c.id, decision: "keep_provider" });
    expect(await action(sa.id)).toMatchObject({ status: "resolved", outcome: "keep_provider", resolvedBy: "Vera" });
    expect(await visit(a.id)).toMatchObject({ status: "accepted", assignedProviderId: PROV });
    const audit = (await db.select().from(directAssignmentAuditTable).where(eq(directAssignmentAuditTable.assignmentId, a.id))).find((x) => x.action === "org_handover_keep");
    expect(audit?.actor).toBe("lucha:u-vera Vera");
    const [conv] = await pool.query("SELECT id FROM job_conversations WHERE direct_assignment_id = $1", [a.id]).then((r) => r.rows as { id: string }[]);
    const lines = (await db.select().from(jobMessagesTable).where(eq(jobMessagesTable.conversationId, conv.id))).map((m) => m.body ?? "");
    expect(lines.some((b) => b.includes("Lucha keeps you on this job"))).toBe(true);
  });

  it("released: the visit is cancelled through the admin path, a new draft visit waits for a new offer, provider.released; started work is refused", async () => {
    const { c, a } = await newCase({ agreedPrice: { amount: 150, currency: "AWG" } });
    await setVisit(a.id, accepted());
    await syncCase(await fresh(c.id));
    const r = await call("post", `/api/v1/org/cases/${c.id}/handover-decisions`, { decision: "released", reason: "No show. Guest +297 555 0166 waited", actor: pam });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ caseId: c.id, decision: "released", case: { stage: "received", provider: null } });
    expect((await visit(a.id)).status).toBe("cancelled");
    const next = await visit(r.body.visitId);
    expect(next).toMatchObject({ caseId: c.id, status: "draft", assignedProviderId: null, labourPrice: 150, visitKind: "normal" });
    expect(next.description).not.toContain("555 0166");
    const told = await pool.query("SELECT event_key FROM notifications WHERE recipient_type = 'provider' AND recipient_id = $1 AND event_key LIKE $2", [PROV, `direct:${a.id}:cancelled:%`]);
    expect(told.rows.length).toBe(1);
    const [rel] = await ofType(c.id, "provider.released");
    expect(rel.data).toMatchObject({ visitId: a.id, providerId: PROV, providerDisplayName: "Cool Air", by: "Pam", newVisitId: next.id });
    expect(String((rel.data as any).reason)).toContain("No show");
    expect(JSON.stringify(rel.data)).not.toContain("555 0166");
    expect((await ofType(c.id, "case.stage_changed")).pop()!.data).toMatchObject({ from: "assigned", to: "received", reason: "provider_released" });
    const before = (await events(c.id)).length;
    await syncCase(await fresh(c.id));
    expect((await events(c.id)).length).toBe(before);   // no second, reason-less stage event
    expect((await adminNote(`org-api:provider-released:${a.id}`)).length).toBe(1);
    // Nobody is on the case now.
    const none = await call("post", `/api/v1/org/cases/${c.id}/handover-decisions`, { decision: "released", actor: pam });
    expect([none.status, none.body.error]).toEqual([409, "conflict"]);

    const started = await newCase();
    await setVisit(started.a.id, { ...accepted(), status: "in_progress" });
    const refused = await call("post", `/api/v1/org/cases/${started.c.id}/handover-decisions`, { decision: "released", actor: pam });
    expect([refused.status, refused.body.error]).toEqual([422, "rule"]);
    expect((await visit(started.a.id)).status).toBe("in_progress");
    expect((await call("post", `/api/v1/org/cases/${started.c.id}/handover-decisions`, { decision: "keep_provider", actor: pam })).status).toBe(200);

    const gone = await newCase();
    await setVisit(gone.a.id, accepted());
    expect((await call("post", `/api/v1/org/cases/${gone.c.id}/cancel`, { reason: "Owner fixed it", actor: pam })).status).toBe(200);
    const closed = await call("post", `/api/v1/org/cases/${gone.c.id}/handover-decisions`, { decision: "released", actor: pam });
    expect([closed.status, closed.body.error]).toEqual([409, "case_closed"]);
  });

  // ─── Context ───────────────────────────────────────────────────────────────

  it("context: case, commitments, masked messages (no internal notes or access cards), evidence, approvals, open follow-ups", async () => {
    const { c, a } = await newCase();
    const at = Date.now() + 5 * H;
    await setVisit(a.id, { ...reported(), appointmentDatetime: arubaLocal(at), requestedCompletionDate: "2026-11-20",
      completionImagesJson: JSON.stringify([{ url: "https://cdn.example.test/after.jpg", mediaType: "photo" }]), completionDescription: `Cleaned the coil. Call ${PROV_WA}` });
    await db.insert(directJobReceiptsTable).values({ id: `osa-rc-${tag}-${++n}`, assignmentId: a.id, amountLocal: 25, supplier: "Ace Hardware", storageKey: "https://cdn.example.test/receipt.jpg", mimeType: "image/jpeg" });
    const conv = await openChat(a.id);
    await db.insert(jobMessagesTable).values([
      { id: `osa-m1-${tag}`, conversationId: conv, senderType: "provider", senderUserId: PROV, body: `On my way, call me on ${PROV_WA} or ${PROV_EMAIL}`, createdAt: new Date(Date.now() - 3 * MIN) },
      { id: `osa-m2-${tag}`, conversationId: conv, senderType: "org_user", senderUserId: ORG_USER, body: "Guests leave at 10", createdAt: new Date(Date.now() - 2 * MIN) },
      { id: `osa-m3-${tag}`, conversationId: conv, senderType: "admin", senderUserId: null, messageType: "internal_note", body: SECRET_NOTE, createdAt: new Date(Date.now() - MIN) },
      { id: `osa-m4-${tag}`, conversationId: conv, senderType: "admin", senderUserId: null, messageType: "property_access", body: JSON.stringify({ grantId: "g", accessInstructions: CODE }), createdAt: new Date() },
    ]);
    await syncCase(await fresh(c.id));   // price to confirm → a staff action

    expect((await call("get", `/api/v1/org/cases/${c.id}/context`, undefined, "other")).status).toBe(404);
    const r = await call("get", `/api/v1/org/cases/${c.id}/context`);
    expect(r.status).toBe(200);
    const ctx = r.body;
    expect(ctx.case).toMatchObject({ caseId: c.id, stage: "work_reported", financialStatus: "price_to_confirm" });
    expect(ctx.case.nextAction).toMatchObject({ kind: "price_confirmation", who: "lucha_staff" });
    expect(ctx.commitments).toEqual({ arrivalBy: new Date(Math.floor(at / MIN) * MIN).toISOString(), completeBy: new Date("2026-11-20T23:59:00-04:00").toISOString() });
    // Every update in the chat (18 Nov): the price waiting for Lucha is also a Hasi line in the chat.
    expect(ctx.messages.map((m: any) => [m.author.kind, m.author.displayName])).toEqual([["provider", "Cool Air"], ["staff", "Lisa Front Desk"], ["hasi_system", "Hasi"]]);
    expect(ctx.messages[2].text).toMatch(/^Price for HD-\d+: AWG [\d.]+ \(work and materials\)\. Waiting for Lucha to confirm it\.$/);
    expect(ctx.messages[0].text).toContain("On my way");
    expect(ctx.messages[0]).toMatchObject({ messageId: `osa-m1-${tag}`, delivery: "delivered" });
    expect(ctx.evidence).toEqual(expect.arrayContaining([
      expect.objectContaining({ visitId: a.id, kind: "photo", url: "https://cdn.example.test/after.jpg" }),
      expect.objectContaining({ visitId: a.id, kind: "note" }),
      expect.objectContaining({ visitId: a.id, kind: "receipt", url: "https://cdn.example.test/receipt.jpg", note: "Ace Hardware" }),
    ]));
    expect(ctx.approvals).toEqual(expect.arrayContaining([expect.objectContaining({ kind: "price", visitId: a.id, status: "pending" })]));
    expect(ctx.openFollowUps).toEqual([expect.objectContaining({ kind: "price_confirmation", visitId: a.id, forLuchaUserId: "u-pam" })]);
    expect(ctx.openFollowUps[0].subject).toContain("AWG");
    expect(ctx.sequence).toBe((await fresh(c.id)).lastSequence);

    const all = JSON.stringify(ctx);
    expect(all).not.toContain(PROV_EMAIL);
    expect(all).not.toContain("5550179");
    expect(all).not.toContain(SECRET_NOTE);
    expect(all).not.toContain(CODE);
    expect(all).not.toMatch(/\bfee\b|hasiFee|platformFee|earning|payout/i);

    // Approvals of other kinds show up too (entry, scope, verification).
    const v2 = await newCase({ agreedPrice: { amount: 150, currency: "AWG" } });
    await setVisit(v2.a.id, { ...accepted(), status: "in_progress" });
    await call("post", `/api/v1/org/cases/${v2.c.id}/occupancy`, { asOf: new Date().toISOString(), feedStatus: "ok", guestsStaying: false, stays: [] });
    expect((await call("post", `/api/v1/org/visits/${v2.a.id}/entry-approvals`, { window: { from: iso(H), to: iso(3 * H) }, actor: pam })).status).toBe(201);
    await addPcr(v2.a.id);
    await setVisit(v2.a.id, { status: "admin_approved", adminApprovedAt: new Date(), adminApprovedAmount: 150 });
    const ctx2 = (await call("get", `/api/v1/org/cases/${v2.c.id}/context`)).body;
    expect(ctx2.approvals).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: "entry", visitId: v2.a.id, status: "approved", by: "Pam" }),
      expect.objectContaining({ kind: "scope", visitId: v2.a.id, status: "pending" }),
      expect.objectContaining({ kind: "verification", visitId: v2.a.id, status: "pending" }),
    ]));
    expect(ctx2.case.nextAction).toBeTruthy();
  });

  it("a person who left the staff list: the tick hands their open action to the next one", async () => {
    const { c, a } = await newCase();
    await setVisit(a.id, reported());
    await syncCase(await fresh(c.id));
    const [sa] = await actions(c.id);
    expect(sa.assignedLuchaUserId).toBe("u-pam");
    expect((await call("put", "/api/v1/org/staff", { version: 2, staff: STAFF.filter((s) => s.luchaUserId !== "u-pam") })).status).toBe(200);
    await tick(Date.now());
    const moved = await action(sa.id);
    expect(moved).toMatchObject({ assignedLuchaUserId: "u-olga", ownerLuchaUserId: "u-olga", status: "open" });
    const last = (await ofType(c.id, "staff_action.required")).pop()!;
    expect(last.data).toMatchObject({ staffActionId: sa.id, forLuchaUserId: "u-olga", reason: "previous_person_not_listed" });
    expect((await call("put", "/api/v1/org/staff", { version: 3, staff: STAFF })).status).toBe(200);
  });

  it("no response to Lucha carries the provider's phone or email, an access code, an internal note or Hasi's fee", () => {
    const all = bodies.join("\n");
    expect(all).not.toContain(PROV_EMAIL);
    expect(all).not.toContain("5550179");
    expect(all).not.toContain(CODE);
    expect(all).not.toContain(SECRET_NOTE);
    expect(all).not.toMatch(/\bfee\b|hasiFee|earning/i);
    expect(bodies.length).toBeGreaterThan(60);
  });
});
