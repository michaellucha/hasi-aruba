/**
 * Lucha ↔ Hasi, slice D: Lucha staff on the Hasi WhatsApp number (contract hasi-lucha-v1 1.0.0-draft.8, S6;
 * events.md draft 8). Runs through the real webhook and front door with the WhatsApp fakes (harness:
 * nothing leaves the machine; numbers 2975550xxx), a fake Lucha coordinator and a fake events receiver.
 * Covers: the one-time code (issue, hash only, same answer for a retried key, wrong phone, expiry,
 * verify), routing priority (a verified staff number reaches the staff flow before anything else;
 * unverified or unlisted numbers get nothing staff-related), notices inside / outside the 24-hour window
 * (template; a refused template or an unverified owner leaves it to Lucha's bell), button decisions with
 * the API's actor checks, free questions to Hasi AI (case from the context) with the answer sent back,
 * `ai.staff_exchange` and its text removed once Lucha stored it, and the AI-message proposal check.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import crypto from "node:crypto";
import request from "supertest";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { db, pool } from "@workspace/db";
import {
  aiCoordinationProposalsTable, directAssignmentsTable, directCaseEventsTable, directCaseStaffActionsTable, directCasesTable,
  directClientOrganizationsTable, directClientOrgPropertiesTable, directClientOrgProvidersTable, directEntryApprovalsTable,
  luchaPropertiesTable, orgStaffMembersTable, providerProfilesTable,
} from "@workspace/db/schema";
import app from "../app.js";
import { canonicalString, computeSignature, issueOrgKey, signOrgRequest } from "../lib/orgApi.js";
import { registerStaffActionNotifier, requestVerification, requireStaffAction } from "../lib/orgStaffActions.js";
import { setCoordinatorFetcherForTests } from "../lib/orgCoordination.js";
import { deliverForOrg, setEventFetcherForTests } from "../lib/orgEventDelivery.js";
import { notifyStaffOnWhatsapp } from "../lib/whatsapp/staffNotify.js";
import { getFrontDoor } from "../lib/whatsapp/service.js";
import { handleHasiPayload } from "../lib/whatsapp/bot/index.js";
import { isStaffCodeMessage } from "../lib/whatsapp/bot/staff.js";
import { FrontDoor, type WaPayload } from "../lib/whatsapp/frontDoor.js";
import { buttonIds, configure, h, inbound, lastTo, startHarness, stopHarness, textOf } from "./whatsapp/harness.js";

const tag = Math.random().toString(36).slice(2, 10);
const ORG = `osw-org-${tag}`, HOME = `osw-home-${tag}`, HOME2 = `osw-home2-${tag}`;
const EXT = `6a5b4c3d-${tag}`, EXT2 = `1f2e3d4c-${tag}`, PROV = `osw-prov-${tag}`;
const PAM_WA = "2975550161", OLGA_WA = "2975550162", VERA_WA = "2975550163", STRANGER_WA = "2975550164", OTTO_WA = "2975550165";
const NUMBERS = [PAM_WA, OLGA_WA, VERA_WA, STRANGER_WA, OTTO_WA];
let apiKey = "", sign = { id: "", secret: "" }, hasiSign = { id: "", secret: "" };
let n = 0;

const STAFF = [
  { luchaUserId: "u-pam", name: "Pam Lee", phone: `+${PAM_WA}`, role: "property_manager", homes: [EXT], canApproveEntry: true, canVerify: true, canConfirmPrice: true, language: "en" },
  { luchaUserId: "u-olga", name: "Olga Ruiz", phone: `+${OLGA_WA}`, role: "operations_manager", homes: [EXT], canApproveEntry: true, canVerify: true, canConfirmPrice: true, language: "es" },
  { luchaUserId: "u-vera", name: "Vera", phone: `+${VERA_WA}`, role: "agent", homes: [EXT], language: "nl" },
  { luchaUserId: "u-otto", name: "Otto", phone: `+${OTTO_WA}`, role: "property_manager", homes: [EXT2], canApproveEntry: true, canVerify: true, canConfirmPrice: true },
];
/**
 * Messages go through the real front door (routing rules, priority claim) and the real Hasi bot, but
 * in this process: the front door's shared delivery queue is not used, because whatsapp.test.ts may run
 * at the same time and would deliver this file's messages (and this file its).
 */
const forwarded: { svc: string; body: string }[] = [];
const atDeliveries: { body: string }[] = [];
/** What Hasi's handler told the front door for each payload it handled (forget = keep no copy). */
const handled: { body: string; forget: boolean }[] = [];
async function deliver(payload: ReturnType<typeof inbound>) {
  const door = getFrontDoor();
  door.forward = async (svc, body) => { forwarded.push({ svc: svc.id, body }); };
  await door.handleChange(payload.object, payload.entry[0].id, payload.entry[0].changes[0] as never);
  while (forwarded.length) {
    const f = forwarded.shift()!;
    if (f.svc === "hasi") handled.push({ body: f.body, forget: (await handleHasiPayload(JSON.parse(f.body) as WaPayload)).forget });
    else atDeliveries.push({ body: f.body });
  }
}
const lastHandled = () => handled.at(-1)!;
function person(wa: string, name: string) {
  return {
    say: (body: string) => deliver(inbound(wa, { type: "text", text: { body } }, name)),
    tap: (id: string, title = "x") => deliver(inbound(wa, { type: "interactive", interactive: { type: "button_reply", button_reply: { id, title } } }, name)),
    send: (msg: Record<string, unknown>) => deliver(inbound(wa, msg, name)),
    last: () => lastTo(wa),
  };
}
const pam = person(PAM_WA, "Pam"), olga = person(OLGA_WA, "Olga"), vera = person(VERA_WA, "Vera"), stranger = person(STRANGER_WA, "Someone"), otto = person(OTTO_WA, "Otto");

async function call(method: "get" | "post" | "put", path: string, body?: unknown, idem?: string) {
  const raw = body === undefined ? "" : JSON.stringify(body);
  const key = method === "get" ? undefined : idem ?? `w-${tag}-${++n}`;
  const hd = signOrgRequest({ secret: sign.secret, keyId: sign.id, method, pathWithQuery: path, idempotencyKey: key, body: raw });
  let r = request(app)[method](path).set("Authorization", `Bearer ${apiKey}`).set(hd);
  if (raw) r = r.set("Content-Type", "application/json").send(raw);
  return r;
}

// ─── Fake Lucha: the coordinator and the events receiver ─────────────────────
const asked: { body: Record<string, any>; signatureOk: boolean }[] = [];
let answer = "Mark arrives at 3 PM.";
/** When set, the fake coordinator also returns a decision for staff questions (built from the request). */
let decisionFor: ((body: Record<string, any>) => Record<string, unknown>) | null = null;
/** Optional full reply override for staff_question (e.g. { answer, caseId, decision }). */
let replyFor: ((body: Record<string, any>) => Record<string, unknown>) | null = null;
async function fakeLucha(input: string | URL | Request, init: RequestInit = {}): Promise<Response> {
  const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
  const headers = init.headers as Record<string, string>;
  const raw = String(init.body ?? "");
  const expected = computeSignature(hasiSign.secret, canonicalString(headers["X-Hasi-Timestamp"], "POST", new URL(url).pathname, "", raw));
  const body = JSON.parse(raw) as Record<string, any>;
  if (body.mode === "staff_question") {
    asked.push({ body, signatureOk: headers["X-Hasi-Signature"] === `v1=${expected}` });
    const payload = replyFor ? replyFor(body) : decisionFor ? { answer, decision: decisionFor(body) } : { answer };
    return new Response(JSON.stringify(payload), { status: 200 });
  }
  return new Response("{}", { status: 202 });
}
const delivered: string[] = [];
async function fakeEvents(_url: string | URL | Request, init: RequestInit = {}): Promise<Response> {
  delivered.push(String(init.body ?? ""));
  return new Response("{}", { status: 200 });
}

// ─── Helpers ─────────────────────────────────────────────────────────────────
let failTemplates = false;
const toWa = (wa: string) => h.sent.filter((s) => s.to === wa);
const lastText = (wa: string) => { const m = toWa(wa).at(-1); return m ? textOf(m.body) : ""; };
async function newCase(home = EXT) {
  const r = await call("post", "/api/v1/org/cases", {
    luchaCaseId: `wo-${tag}-${++n}`, luchaPropertyId: home, propertyName: "x", title: "AC not cooling", description: "Bedroom AC blows warm air",
    trade: "ac", area: "noord", urgency: "priority", reportedAt: "2026-11-16T09:00:00-04:00", createdBy: home === EXT ? { luchaUserId: "u-pam", displayName: "Pam Lee" } : { luchaUserId: "u-otto", displayName: "Otto" },
  });
  expect(r.status).toBe(201);
  const [c] = await db.select().from(directCasesTable).where(eq(directCasesTable.id, r.body.caseId));
  const [a] = await db.select().from(directAssignmentsTable).where(eq(directAssignmentsTable.caseId, c.id));
  return { c, a };
}
const setVisit = (id: string, v: Partial<typeof directAssignmentsTable.$inferInsert>) => db.update(directAssignmentsTable).set(v).where(eq(directAssignmentsTable.id, id));
const visit = async (id: string) => (await db.select().from(directAssignmentsTable).where(eq(directAssignmentsTable.id, id)))[0];
const fresh = async (id: string) => (await db.select().from(directCasesTable).where(eq(directCasesTable.id, id)))[0];
const action = async (id: string) => (await db.select().from(directCaseStaffActionsTable).where(eq(directCaseStaffActionsTable.id, id)))[0];
const eventsOf = async (caseId: string, type: string) => (await db.select().from(directCaseEventsTable)
  .where(and(eq(directCaseEventsTable.caseId, caseId), eq(directCaseEventsTable.type, type))).orderBy(directCaseEventsTable.sequence));
const staffRow = async (luchaUserId: string) => (await db.select().from(orgStaffMembersTable)
  .where(and(eq(orgStaffMembersTable.orgId, ORG), eq(orgStaffMembersTable.luchaUserId, luchaUserId))))[0];
const window = () => ({ from: new Date(Date.now() + 3600_000).toISOString(), to: new Date(Date.now() + 3 * 3600_000).toISOString() });
const setInbound = (wa: string, hoursAgo: number) => pool.query("UPDATE wa_contacts SET last_inbound_at = now() - make_interval(hours => $2) WHERE wa_id = $1", [wa, hoursAgo]);
const resetContext = (wa: string) => pool.query(`UPDATE wa_contacts SET state = '{"flow":"staff","langSet":true}'::jsonb WHERE wa_id = $1`, [wa]);
async function code(luchaUserId: string, idem?: string) {
  const r = await call("post", `/api/v1/org/staff/${luchaUserId}/whatsapp-code`, undefined, idem);
  expect(r.status).toBe(200);
  return r;
}
async function verifyNumber(who: ReturnType<typeof person>, luchaUserId: string) {
  const r = await code(luchaUserId);
  await who.say(r.body.sendText);
  expect((await staffRow(luchaUserId)).phoneVerifiedAt).toBeTruthy();
}

describe("org API slice D: Lucha staff on the Hasi WhatsApp number", () => {
  beforeAll(async () => {
    await startHarness();
    registerStaffActionNotifier(notifyStaffOnWhatsapp);
    setCoordinatorFetcherForTests(fakeLucha as typeof fetch);
    setEventFetcherForTests(fakeEvents as typeof fetch);
    for (const wa of NUMBERS) {
      for (const t of ["wa_contacts", "wa_messages", "wa_router_assignments", "wa_router_menus", "wa_router_held"]) await pool.query(`DELETE FROM ${t} WHERE wa_id = $1`, [wa]);
    }
    await pool.query("UPDATE provider_profiles SET whatsapp = NULL WHERE regexp_replace(coalesce(whatsapp, ''), '\\D', '', 'g') = ANY($1)", [[...NUMBERS, ...NUMBERS.map((x) => x.slice(3))]]);
    await db.insert(directClientOrganizationsTable).values({ id: ORG, name: "Lucha Test", financeEmail: `${ORG}@test.invalid`, integrationBaseUrl: "https://lucha.test", aiCoordinationMode: "supervised" });
    await db.insert(luchaPropertiesTable).values([
      { id: HOME, name: "Safir 4", address: "Safir 4", createdBy: "test" },
      { id: HOME2, name: "Gold Coast 12", address: "Gold Coast 12", createdBy: "test" },
    ]);
    await db.insert(directClientOrgPropertiesTable).values([
      { id: `osw-rel1-${tag}`, clientOrgId: ORG, luchaPropertyId: HOME, enabled: true, externalPropertyId: EXT },
      { id: `osw-rel2-${tag}`, clientOrgId: ORG, luchaPropertyId: HOME2, enabled: true, externalPropertyId: EXT2 },
    ]);
    await db.insert(providerProfilesTable).values({ id: PROV, displayName: "Mark's Cooling", email: `${PROV}@test.invalid`, status: "active", hasDirectApproved: true });
    await db.insert(directClientOrgProvidersTable).values({ id: `osw-op-${tag}`, clientOrgId: ORG, providerId: PROV, enabled: true });
    apiKey = (await issueOrgKey(ORG, "api_key", "test")).secret;
    const s = await issueOrgKey(ORG, "lucha_signing", "test"); sign = { id: s.id, secret: s.secret };
    const hs = await issueOrgKey(ORG, "hasi_signing", "test"); hasiSign = { id: hs.id, secret: hs.secret };
    expect((await call("put", "/api/v1/org/staff", { version: 1, staff: STAFF })).status).toBe(200);
    h.extra = (url, init) => {
      if (failTemplates && url.includes("graph.facebook.com") && url.endsWith("/messages") && JSON.parse(String(init.body)).type === "template") {
        return Promise.resolve(new Response(JSON.stringify({ error: { message: "Template name does not exist in the translation", code: 132001 } }), { status: 400 }));
      }
      return null;
    };
  });

  beforeEach(() => { h.sent = []; atDeliveries.length = 0; failTemplates = false; configure(true); });

  afterAll(async () => {
    h.extra = null;
    registerStaffActionNotifier(null);
    setCoordinatorFetcherForTests();
    setEventFetcherForTests();
    const staffIds = (await db.select({ id: orgStaffMembersTable.id }).from(orgStaffMembersTable).where(eq(orgStaffMembersTable.orgId, ORG))).map((r) => r.id);
    const jobs = (await db.select({ id: directAssignmentsTable.id }).from(directAssignmentsTable).where(eq(directAssignmentsTable.clientOrgId, ORG))).map((r) => r.id);
    const cases = (await db.select({ id: directCasesTable.id }).from(directCasesTable).where(eq(directCasesTable.orgId, ORG))).map((r) => r.id);
    const acts = (await db.select({ id: directCaseStaffActionsTable.id }).from(directCaseStaffActionsTable).where(eq(directCaseStaffActionsTable.orgId, ORG))).map((r) => r.id);
    for (const t of ["ai_coordination_proposals", "ai_coordination_requests", "direct_case_staff_actions", "direct_entry_approvals"]) {
      await pool.query(`DELETE FROM ${t} WHERE org_id = $1`, [ORG]).catch(() => {});
    }
    if (jobs.length) {
      await pool.query("DELETE FROM job_property_access_grants WHERE job_id = ANY($1)", [jobs]).catch(() => {});
      await pool.query("DELETE FROM job_conversations WHERE direct_assignment_id = ANY($1)", [jobs]).catch(() => {});
      for (const t of ["direct_assignment_audit", "direct_assignment_media", "direct_assignment_invites"]) {
        await pool.query(`DELETE FROM ${t} WHERE assignment_id = ANY($1)`, [jobs]).catch(() => {});
      }
      await db.delete(directAssignmentsTable).where(inArray(directAssignmentsTable.id, jobs)).catch(() => {});
    }
    await pool.query("DELETE FROM notifications WHERE event_key LIKE ANY($1)", [[...jobs, ...cases, ...acts, ORG].map((j) => `%${j}%`)]).catch(() => {});
    await pool.query("DELETE FROM notifications WHERE recipient_id = $1", [PROV]).catch(() => {});
    if (staffIds.length) {
      await pool.query("DELETE FROM secure_tokens WHERE entity_type = 'org_staff_wa_verify' AND entity_id = ANY($1)", [staffIds]).catch(() => {});
      await pool.query("DELETE FROM audit_logs WHERE entity_id = ANY($1)", [staffIds]).catch(() => {});
    }
    for (const wa of NUMBERS) {
      for (const t of ["wa_contacts", "wa_messages", "wa_router_assignments", "wa_router_menus", "wa_router_held"]) await pool.query(`DELETE FROM ${t} WHERE wa_id = $1`, [wa]).catch(() => {});
    }
    for (const t of ["direct_cases", "org_staff_members", "org_idempotency_keys", "org_request_signatures", "org_api_keys"]) {
      await pool.query(`DELETE FROM ${t} WHERE org_id = $1`, [ORG]).catch(() => {});
    }
    await db.delete(directClientOrgProvidersTable).where(eq(directClientOrgProvidersTable.clientOrgId, ORG)).catch(() => {});
    await db.delete(directClientOrgPropertiesTable).where(eq(directClientOrgPropertiesTable.clientOrgId, ORG)).catch(() => {});
    await db.delete(luchaPropertiesTable).where(inArray(luchaPropertiesTable.id, [HOME, HOME2])).catch(() => {});
    await db.delete(providerProfilesTable).where(eq(providerProfilesTable.id, PROV)).catch(() => {});
    await db.delete(directClientOrganizationsTable).where(eq(directClientOrganizationsTable.id, ORG)).catch(() => {});
    await stopHarness();
  });

  // ─── The code ──────────────────────────────────────────────────────────────

  it("code: 30 minutes, contract shape, only a hash kept (also not in the idempotency store), same key → same code; unlisted 404", async () => {
    const r = await code("u-pam", `code-key-${tag}`);
    expect(r.body.code).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
    expect(r.body.sendText).toBe(`Hasi: staff ${r.body.code}`);
    const left = Date.parse(r.body.expiresAt) - Date.now();
    expect(left).toBeGreaterThan(29 * 60_000);
    expect(left).toBeLessThanOrEqual(30 * 60_000 + 5_000);
    if (r.body.waLink) expect(r.body.waLink).toContain(encodeURIComponent(r.body.sendText));
    await new Promise((r) => setTimeout(r, 1100)); // a retry is signed again (a new timestamp), as Lucha does
    const again = await code("u-pam", `code-key-${tag}`);
    expect([again.body.code, again.body.expiresAt]).toEqual([r.body.code, r.body.expiresAt]);
    const row = await staffRow("u-pam");
    const tokens = (await pool.query("SELECT token FROM secure_tokens WHERE entity_type = 'org_staff_wa_verify' AND entity_id = $1", [row.id])).rows as { token: string }[];
    expect(tokens.map((x) => x.token)).toEqual([crypto.createHash("sha256").update(`org_staff_wa_verify:${r.body.code}`).digest("hex")]);
    const stored = await pool.query("SELECT 1 FROM org_idempotency_keys WHERE org_id = $1 AND response_body::text LIKE $2", [ORG, `%${r.body.code}%`]);
    expect(stored.rowCount).toBe(0);
    const ghost = await call("post", "/api/v1/org/staff/u-ghost/whatsapp-code");
    expect([ghost.status, ghost.body.error]).toEqual([404, "not_found"]);
    expect(row.phoneVerifiedAt).toBeNull();
  });

  it("code: from another phone or after 30 minutes it does nothing (one generic answer); from the listed phone it verifies", async () => {
    const first = await code("u-pam");
    await stranger.say(first.body.sendText);
    expect(lastText(STRANGER_WA)).toMatch(/does not work from this number/);
    // A code message is the staff flow: the front door keeps no copy of it (review M2).
    expect(lastHandled()).toMatchObject({ forget: true });
    // The audit row keeps only the last 4 digits of the number (review nice-to-have 2).
    const mismatch = (await pool.query("SELECT actor, description FROM audit_logs WHERE entity_id = $1 AND action = 'org_staff_whatsapp_mismatch'", [(await staffRow("u-pam")).id])).rows;
    expect(mismatch).toHaveLength(1);
    expect(mismatch[0].actor).toBe(`whatsapp:…${STRANGER_WA.slice(-4)}`);
    expect(JSON.stringify(mismatch)).not.toContain(STRANGER_WA);
    // The code was used up by the wrong phone.
    await pam.say(first.body.sendText);
    expect(lastText(PAM_WA)).toMatch(/does not work from this number/);
    expect((await staffRow("u-pam")).phoneVerifiedAt).toBeNull();

    const late = await code("u-pam");
    await pool.query("UPDATE secure_tokens SET expires_at = now() - interval '1 minute' WHERE entity_type = 'org_staff_wa_verify' AND entity_id = $1", [(await staffRow("u-pam")).id]);
    await pam.say(late.body.sendText);
    expect(lastText(PAM_WA)).toMatch(/does not work from this number/);
    expect((await staffRow("u-pam")).phoneVerifiedAt).toBeNull();

    const ok = await code("u-pam");
    await pam.say(`hasi: STAFF ${ok.body.code.toLowerCase()}`);
    expect(lastText(PAM_WA)).toMatch(/This number is now confirmed for Lucha cases/);
    expect((await staffRow("u-pam")).phoneVerifiedAt).toBeTruthy();
    const verified = (await pool.query("SELECT actor FROM audit_logs WHERE entity_id = $1 AND action = 'org_staff_whatsapp_verified'", [(await staffRow("u-pam")).id])).rows;
    expect(verified.map((r) => r.actor)).toEqual([`whatsapp:…${PAM_WA.slice(-4)}`]);
    // Spanish for Olga (Lucha's language es); Vera's nl is English on Hasi.
    await verifyNumber(olga, "u-olga");
    expect(lastText(OLGA_WA)).toMatch(/Este número ya está confirmado/);
    await verifyNumber(vera, "u-vera");
    expect(lastText(VERA_WA)).toMatch(/This number is now confirmed/);
  });

  // ─── Routing ───────────────────────────────────────────────────────────────

  it("routing: a verified staff number reaches the staff flow before the menu, an earlier choice or customer intake; others get nothing staff-related", async () => {
    // Pam chose the other bot on this number earlier: as verified staff she still reaches Hasi's staff flow.
    await pool.query("INSERT INTO wa_router_assignments (wa_id, service_id, updated_at) VALUES ($1, 'aruba-theory', now()) ON CONFLICT (wa_id) DO UPDATE SET service_id = 'aruba-theory', updated_at = now()", [PAM_WA]);
    await pam.say("hello");
    expect(atDeliveries.filter((d) => d.body.includes(PAM_WA))).toHaveLength(0);
    expect(lastHandled()).toMatchObject({ forget: true });
    expect(textOf(pam.last())).toMatch(/Write a question for Hasi AI/);
    expect(buttonIds(pam.last())).toEqual(["ls:cases", "ls:new"]);
    // A problem description is not a new customer request for a staff member.
    await resetContext(PAM_WA);
    await pam.say("My AC is broken and leaking water");
    const state = (await pool.query("SELECT state FROM wa_contacts WHERE wa_id = $1", [PAM_WA])).rows[0].state as { flow?: string };
    expect(state.flow).toBe("staff");
    expect(asked.at(-1)?.body.staff).toMatchObject({ luchaUserId: "u-pam", question: "My AC is broken and leaking water" });
    expect((await pool.query("SELECT 1 FROM customer_requests WHERE whatsapp = $1 OR whatsapp = $2", [`+${PAM_WA}`, PAM_WA])).rowCount).toBe(0);

    // Otto is listed but never proved his number; a stranger is not listed: the normal front door, no staff flow.
    await pool.query("INSERT INTO wa_router_assignments (wa_id, service_id, updated_at) VALUES ($1, 'aruba-theory', now()) ON CONFLICT (wa_id) DO UPDATE SET service_id = 'aruba-theory', updated_at = now()", [OTTO_WA]);
    await otto.say("cases");
    // Went to the bot he chose, as before.
    expect(atDeliveries.filter((d) => d.body.includes(OTTO_WA) && d.body.includes("cases"))).toHaveLength(1);
    expect(toWa(OTTO_WA)).toHaveLength(0);
    handled.length = 0;
    await stranger.say("cases");
    expect(JSON.stringify(toWa(STRANGER_WA))).not.toMatch(/ls:|Lucha/);
    // Not the staff flow: the front door's queue row is kept as before (review M2 is staff-only).
    const strangers = handled.filter((x) => x.body.includes(STRANGER_WA));
    expect(strangers.length).toBeGreaterThan(0);
    expect(strangers.every((x) => !x.forget)).toBe(true);
    // "staff member" / "staff please" from anyone is not a staff code (review nice-to-have 1).
    for (const words of ["staff member", "Staff please", "staff abcdefgh"]) expect(isStaffCodeMessage(words)).toBe(false);
    for (const words of ["Hasi: staff ABCDEFGH", "hasi staff abcd2345", "staff ab3cdefg", "STAFF AB3CDEFG"]) expect(isStaffCodeMessage(words)).toBe(true);
    handled.length = 0;
    await stranger.say("staff member");
    expect(lastText(STRANGER_WA)).not.toMatch(/does not work from this number/);
    expect(handled.every((x) => !x.forget)).toBe(true);
  });

  // ─── Notices ───────────────────────────────────────────────────────────────

  it("notices inside the 24-hour window: a card with the buttons the plan allows; money only as a link to Lucha Portal; channel whatsapp", async () => {
    const { c, a } = await newCase();
    await setVisit(a.id, { status: "admin_approved", assignedProviderId: PROV });
    await requestVerification(await fresh(c.id), await visit(a.id));
    const [sa] = await db.select().from(directCaseStaffActionsTable).where(and(eq(directCaseStaffActionsTable.caseId, c.id), eq(directCaseStaffActionsTable.kind, "verification")));
    const card = pam.last();
    expect(textOf(card)).toMatch(/Lucha decision needed\nSafir 4 · HD-\d{4,} · AC not cooling\nHasi approved the provider's work. Is it fixed\?/);
    expect(buttonIds(card)).toEqual([`ls:vf:${sa.id}`, `ls:vn:${sa.id}`, `ls:ve:${sa.id}`]);
    const [req] = await eventsOf(c.id, "staff_action.required");
    expect(req.data).toMatchObject({ staffActionId: sa.id, channel: "whatsapp", whatsappLuchaUserIds: ["u-pam"], forLuchaUserId: "u-pam" });

    h.sent = [];
    const { action: price } = await requireStaffAction(await fresh(c.id), {
      kind: "price_confirmation", subjectKey: `price:${a.id}:${tag}`, visitId: a.id,
      data: { text: "The provider's price is AWG 160.00 (work and materials). Confirm it.", total: 160, currency: "AWG" },
    });
    const msg = textOf(pam.last());
    expect(msg).toMatch(/waiting for your confirmation/);
    expect(msg).toContain("Open Lucha Portal: https://lucha.test");
    expect(msg).not.toMatch(/AWG|160/);
    expect(buttonIds(pam.last())).toEqual([]);
    expect((await eventsOf(c.id, "staff_action.required")).find((e) => (e.data as any).staffActionId === price.id)?.data).toMatchObject({ channel: "whatsapp" });
  });

  it("notices outside the window: the approved Utility template (Show me opens the card); a refused template or an unverified owner leaves it to Lucha's bell", async () => {
    const { c, a } = await newCase();
    await setVisit(a.id, { status: "accepted", assignedProviderId: PROV });
    await setInbound(PAM_WA, 30);
    const { action: ho } = await requireStaffAction(await fresh(c.id), {
      kind: "handover", subjectKey: `handover:${a.id}:${tag}`, visitId: a.id, data: { text: "The provider has not arrived.", reason: "missed_arrival", providerId: PROV },
    });
    const tpl = pam.last();
    expect(tpl.type).toBe("template");
    const template = tpl.template as { name: string; components: Array<{ type: string; parameters: Array<{ text?: string; payload?: string }> }> };
    expect(template.name).toBe("hasi_update");
    expect(template.components[0].parameters[0].text).toMatch(/^Lucha case HD-\d{4,} needs a decision$/);
    expect(template.components.filter((x) => x.type === "button").map((x) => x.parameters[0].payload)).toEqual([`ls:open:${ho.id}`]);
    expect((await eventsOf(c.id, "staff_action.required")).at(-1)?.data).toMatchObject({ staffActionId: ho.id, channel: "whatsapp" });

    // "Show me": the card with the handover buttons.
    await pam.send({ type: "button", button: { text: "Show me", payload: `ls:open:${ho.id}` } });
    expect(buttonIds(pam.last())).toEqual([`ls:hk:${ho.id}`, `ls:hr:${ho.id}`]);

    // Meta refuses the template (not approved): nothing reached Pam on WhatsApp, the event says portal.
    await setInbound(PAM_WA, 30);
    failTemplates = true;
    h.sent = [];
    const { action: cc } = await requireStaffAction(await fresh(c.id), { kind: "code_change", subjectKey: `code_change:${tag}`, visitId: a.id, data: { text: "Change the code." } });
    const ev = (await eventsOf(c.id, "staff_action.required")).find((e) => (e.data as any).staffActionId === cc.id)!;
    expect(ev.data).toMatchObject({ channel: "portal" });
    expect((ev.data as any).whatsappLuchaUserIds).toBeUndefined();
    // A resolved notice is never a paid template.
    failTemplates = false;
    h.sent = [];
    await db.update(directCaseStaffActionsTable).set({ status: "open" }).where(eq(directCaseStaffActionsTable.id, cc.id));
    const { resolveStaffAction } = await import("../lib/orgStaffActions.js");
    await resolveStaffAction(await action(cc.id), { outcome: "completed", by: "Olga Ruiz", luchaUserId: "u-olga" });
    expect(toWa(PAM_WA)).toHaveLength(0);
    await pam.say("cases"); // reopens the window

    // Otto (home EXT2) never proved his number: nothing on WhatsApp, Lucha's bell covers it.
    const other = await newCase(EXT2);
    h.sent = [];
    const { action: q } = await requireStaffAction(await fresh(other.c.id), { kind: "code_change", subjectKey: `code_change:otto:${tag}`, data: { text: "x" } });
    expect(q.assignedLuchaUserId).toBe("u-otto");
    expect(toWa(OTTO_WA)).toHaveLength(0);
    expect((await eventsOf(other.c.id, "staff_action.required"))[0].data).toMatchObject({ channel: "portal" });
  });

  // ─── Button decisions ──────────────────────────────────────────────────────

  it("buttons run the API's decisions with the verified staff member as the actor, and the API's actor checks", async () => {
    // Verification: Vera (agent, no canVerify) is refused; Pam's tap confirms the work.
    const { c, a } = await newCase();
    await setVisit(a.id, { status: "admin_approved", assignedProviderId: PROV });
    await requestVerification(await fresh(c.id), await visit(a.id));
    const [ver] = await db.select().from(directCaseStaffActionsTable).where(and(eq(directCaseStaffActionsTable.caseId, c.id), eq(directCaseStaffActionsTable.kind, "verification")));
    await vera.tap(`ls:vf:${ver.id}`);
    expect(lastText(VERA_WA)).toMatch(/can't take this decision/);
    expect((await visit(a.id)).orgVerification).toBeNull();
    await pam.tap(`ls:vf:${ver.id}`);
    expect(lastText(PAM_WA)).toMatch(/The work is confirmed/);
    expect((await visit(a.id)).orgVerification).toBe("confirmed");
    expect(await action(ver.id)).toMatchObject({ status: "resolved", outcome: "confirmed", resolvedBy: "Pam Lee", resolvedByLuchaUserId: "u-pam" });
    expect((await eventsOf(c.id, "staff_action.resolved")).at(-1)?.data).toMatchObject({ staffActionId: ver.id, channel: "whatsapp" });
    expect((await eventsOf(c.id, "verification.confirmed"))[0]).toMatchObject({ actorKind: "staff", actorId: "u-pam" });
    await pam.tap(`ls:vf:${ver.id}`);
    expect(lastText(PAM_WA)).toMatch(/already done \(confirmed\)/);

    // Not fixed: the reason comes in the next message; a corrective visit follows (same function as the API).
    const two = await newCase();
    await setVisit(two.a.id, { status: "admin_approved", assignedProviderId: PROV });
    await requestVerification(await fresh(two.c.id), await visit(two.a.id));
    const [ver2] = await db.select().from(directCaseStaffActionsTable).where(and(eq(directCaseStaffActionsTable.caseId, two.c.id), eq(directCaseStaffActionsTable.kind, "verification")));
    await pam.tap(`ls:vn:${ver2.id}`);
    expect(lastText(PAM_WA)).toMatch(/What is still wrong/);
    await pam.say("Still leaking under the sink");
    expect(lastText(PAM_WA)).toMatch(/return visit/);
    expect((await visit(two.a.id)).orgVerification).toBe("not_fixed");
    expect((await eventsOf(two.c.id, "verification.not_fixed"))[0].data).toMatchObject({ reason: "Still leaking under the sink", by: "Pam Lee" });

    // Entry with guests staying: approved for the action's window, without any access; Vera may not.
    const three = await newCase();
    await setVisit(three.a.id, { status: "accepted", assignedProviderId: PROV });
    const w = window();
    const { action: entry } = await requireStaffAction(await fresh(three.c.id), {
      kind: "entry_approval", subjectKey: `entry:${three.a.id}:${tag}`, visitId: three.a.id, data: { text: "Guests are staying.", window: w, guestsStaying: true },
    });
    expect(buttonIds(pam.last())).toEqual([`ls:ea:${entry.id}`, `ls:eo:${entry.id}`]);
    await vera.tap(`ls:ea:${entry.id}`);
    expect(lastText(VERA_WA)).toMatch(/can't take this decision/);
    await pam.tap(`ls:ea:${entry.id}`);
    expect(lastText(PAM_WA)).toMatch(/Entry approved for .*Access codes are never sent on WhatsApp/s);
    const [ap] = await db.select().from(directEntryApprovalsTable).where(eq(directEntryApprovalsTable.assignmentId, three.a.id));
    expect(ap).toMatchObject({ approvedByLuchaUserId: "u-pam", guestsStaying: true, accessEnc: null, accessMethod: null });
    expect([ap.windowFrom.toISOString(), ap.windowTo.toISOString()]).toEqual([w.from, w.to]);
    expect(await action(entry.id)).toMatchObject({ status: "resolved", outcome: "approved" });

    // Handover: Otto (another home) is refused; Release asks first; Keep provider decides.
    const { action: ho } = await requireStaffAction(await fresh(three.c.id), {
      kind: "handover", subjectKey: `handover:${three.a.id}:${tag}`, visitId: three.a.id, data: { text: "Late.", providerId: PROV },
    });
    await verifyNumber(otto, "u-otto");
    await otto.tap(`ls:hk:${ho.id}`);
    expect(lastText(OTTO_WA)).toMatch(/can't take this decision/);
    expect((await action(ho.id)).status).toBe("open");
    await pam.tap(`ls:hr:${ho.id}`);
    expect(buttonIds(pam.last())).toEqual([`ls:hy:${ho.id}`, `ls:hk:${ho.id}`]);
    expect((await visit(three.a.id)).status).toBe("accepted");
    await pam.tap(`ls:hk:${ho.id}`);
    expect(lastText(PAM_WA)).toMatch(/stays on the job/);
    expect(await action(ho.id)).toMatchObject({ status: "resolved", outcome: "keep_provider", resolvedByLuchaUserId: "u-pam" });

    // Code changed: marks the action done, as POST /staff-actions completed.
    const { action: cc } = await requireStaffAction(await fresh(three.c.id), { kind: "code_change", subjectKey: `code_change:btn:${tag}`, visitId: three.a.id, data: { text: "Change the code." } });
    await pam.tap(`ls:cc:${cc.id}`);
    expect(await action(cc.id)).toMatchObject({ status: "resolved", outcome: "completed", resolvedBy: "Pam Lee" });
  });

  // ─── Free questions ────────────────────────────────────────────────────────

  it("free questions: the case from the text, else the open staff action's case, else none; the answer comes back; ai.staff_exchange; no copy in Hasi's WhatsApp log", async () => {
    const { c, a } = await newCase();
    await setVisit(a.id, { status: "accepted", assignedProviderId: PROV });
    const number = (await visit(a.id)).assignmentNumber;
    asked.length = 0;
    await resetContext(PAM_WA);
    await pam.say(`When is the provider coming to ${number.toLowerCase()}?`);
    expect(asked).toHaveLength(1);
    expect(asked[0].signatureOk).toBe(true);
    expect(asked[0].body).toMatchObject({ mode: "staff_question", caseId: c.id, staff: { luchaUserId: "u-pam", question: `When is the provider coming to ${number.toLowerCase()}?` } });
    expect(asked[0].body.snapshot).toBeTruthy();
    expect(lastText(PAM_WA)).toBe(`Hasi AI · Safir 4 · ${number}\nMark arrives at 3 PM.`);
    expect(lastHandled()).toMatchObject({ forget: true });
    const [ex] = await eventsOf(c.id, "ai.staff_exchange");
    expect(ex.data).toMatchObject({ luchaUserId: "u-pam", question: `When is the provider coming to ${number.toLowerCase()}?`, answer: "Mark arrives at 3 PM." });
    const log = (await pool.query("SELECT direction, body FROM wa_messages WHERE wa_id = $1 ORDER BY id DESC LIMIT 2", [PAM_WA])).rows as { direction: string; body: string }[];
    expect(log.map((x) => x.body).sort()).toEqual(["[Hasi AI answer]", "[question to Hasi AI]"]);

    // No number, no picked case: the case of the open staff action that is with Pam.
    const two = await newCase();
    await pool.query("UPDATE direct_case_staff_actions SET status = 'resolved' WHERE org_id = $1 AND status = 'open'", [ORG]);
    await requireStaffAction(await fresh(two.c.id), { kind: "code_change", subjectKey: `code_change:q:${tag}`, data: { text: "x" } });
    await resetContext(PAM_WA);
    await pam.say("Is anything else waiting on this one?");
    expect(asked.at(-1)?.body.caseId).toBe(two.c.id);

    // Olga has nothing open and no context: caseId and snapshot null (draft 8); no event for a case.
    await resetContext(OLGA_WA);
    answer = "Hoy hay dos casos abiertos.";
    await olga.say("¿Qué casos hay abiertos hoy?");
    expect(asked.at(-1)?.body).toMatchObject({ caseId: null, snapshot: null, staff: { luchaUserId: "u-olga" } });
    expect(lastText(OLGA_WA)).toBe("Hasi AI\nHoy hay dos casos abiertos.");
    answer = "Mark arrives at 3 PM.";

    // The coordinator's question to Pam: Answer → her next message goes to Hasi AI for that case, and the action is done.
    const { action: q } = await requireStaffAction(await fresh(c.id), {
      kind: "question", subjectKey: `question:${c.id}:${tag}`, ownerLuchaUserId: "u-pam", data: { text: "Can the provider come before noon?", proposalId: `p-${tag}` },
    });
    expect(textOf(pam.last())).toMatch(/Hasi AI asks: Can the provider come before noon\?/);
    await pam.tap(`ls:qa:${q.id}`);
    await pam.say("Yes, guests leave at 10");
    expect(asked.at(-1)?.body).toMatchObject({ caseId: c.id, staff: { question: "Yes, guests leave at 10" } });
    expect(await action(q.id)).toMatchObject({ status: "resolved", outcome: "completed", resolvedByLuchaUserId: "u-pam" });
  });

  it("new job on WhatsApp (18 Nov): 'I want to open a new case' → home, problem, type, when → a draft job with a case (hands-off); never sent to Hasi AI", async () => {
    await db.update(directClientOrganizationsTable).set({ handsOff: true }).where(eq(directClientOrganizationsTable.id, ORG));
    try {
      await resetContext(PAM_WA);
      asked.length = 0;
      await pam.say("I want to open a new case");
      expect(asked).toHaveLength(0);
      expect(lastText(PAM_WA)).toMatch(/^New job\. Which home is it for\?/);
      // Only her homes: Gold Coast 12 is Otto's.
      await pam.say("gold coast");
      expect(lastText(PAM_WA)).toContain('I can\'t find a home called "gold coast"');
      await pam.say("safir");
      expect(lastText(PAM_WA)).toBe("Safir 4: what needs to be done? Describe it in one message.");
      await pam.say("Replace all front lights, call me on +297 555 1234");
      const types = toWa(PAM_WA).at(-1)!.body;
      expect(JSON.stringify(types)).toContain("ls:nt:electrical");
      await pam.tap("ls:nt:electrical", "Electrical");
      expect(JSON.stringify(toWa(PAM_WA).at(-1)!.body)).toContain("ls:nu:urgent");
      await pam.tap("ls:nu:urgent", "Today");
      // Who should do it: Lucha's providers or "Hasi chooses".
      const who = JSON.stringify(toWa(PAM_WA).at(-1)!.body);
      expect(who).toContain("ls:np:any");
      expect(who).toContain(`ls:np:${PROV}`);
      await pam.tap("ls:np:any", "Hasi chooses");
      expect(asked).toHaveLength(0);
      const msg = lastText(PAM_WA);
      const number = /^(HD-\d{4,}) opened for Safir 4: /.exec(msg)?.[1];
      expect(number).toBeTruthy();
      expect(msg).toContain("Hasi offers it to a provider now");
      const [job] = await db.select().from(directAssignmentsTable).where(eq(directAssignmentsTable.assignmentNumber, number!));
      expect(job).toMatchObject({ clientOrgId: ORG, status: "draft", luchaPropertyId: HOME, directCategoryId: "dcat-004", priority: "urgent", propertyName: "Safir 4" });
      expect(job.description).not.toContain("555 1234");
      expect(job.requestedCompletionDate).toBe(new Intl.DateTimeFormat("en-CA", { timeZone: "America/Aruba" }).format(new Date()));
      const cs = await fresh(job.caseId!);
      expect(cs).toMatchObject({ luchaCaseId: `hasi:${job.id}`, externalPropertyId: EXT, urgency: "urgent", trade: "electrical", createdByLuchaUserId: "u-pam" });
      expect((await eventsOf(cs.id, "case.created"))[0]).toMatchObject({ actorKind: "staff", actorId: "u-pam" });
      expect((await eventsOf(cs.id, "case.created"))[0].data).toMatchObject({
        origin: "staff_whatsapp", luchaPropertyId: EXT, reportedAt: job.createdAt.toISOString(), createdBy: { luchaUserId: "u-pam", name: "Pam Lee" },
      });
      // Her next question is about the new case.
      await pam.say("Who is coming?");
      expect(asked.at(-1)?.body.caseId).toBe(cs.id);

      // "cancel" midway opens nothing; the menu offers New job.
      await resetContext(PAM_WA);
      await pam.say("new job");
      await pam.say("cancel");
      expect(lastText(PAM_WA)).toBe("OK, no job was opened.");
      await pam.say("hi");
      expect(JSON.stringify(toWa(PAM_WA).at(-1)!.body)).toContain("ls:new");
    } finally {
      await db.update(directClientOrganizationsTable).set({ handsOff: false }).where(eq(directClientOrganizationsTable.id, ORG));
    }
  });

  it("naming the provider (18 Nov): 'give it to …' on a case → one confirm tap → offered to that provider at once; new job can name one too", async () => {
    await db.update(directClientOrganizationsTable).set({ handsOff: true }).where(eq(directClientOrganizationsTable.id, ORG));
    try {
      const { matchProviders } = await import("../lib/orgStaffAssign.js");
      const list = [{ id: "p1", name: "The Handyman" }, { id: "p2", name: "Coolair Solution and Cleaning services" }, { id: "p3", name: "Antwan Jacobs" }];
      expect(matchProviders(list, "gomes handymen").map((p) => p.id)).toEqual(["p1"]);
      expect(matchProviders(list, "coolair").map((p) => p.id)).toEqual(["p2"]);
      expect(matchProviders(list, "someone else")).toEqual([]);

      const { c, a } = await newCase();
      await resetContext(PAM_WA);
      asked.length = 0;
      await pam.say(`Give ${a.assignmentNumber} to marks cooling`);
      expect(asked).toHaveLength(0); // not sent to Hasi AI
      expect(lastText(PAM_WA)).toContain(`to Mark's Cooling now?`);
      expect(buttonIds(pam.last())).toEqual([`ls:as:${c.id}:${PROV}`, "ls:ax"]);
      await pam.tap(`ls:as:${c.id}:${PROV}`, "Yes, offer it");
      expect(lastText(PAM_WA)).toBe(`Offered ${a.assignmentNumber} to Mark's Cooling on WhatsApp. You'll hear here when they accept.`);
      expect((await visit(a.id)).status).toBe("invited");
      expect((await eventsOf(c.id, "offer.sent"))[0].data).toMatchObject({ providerId: PROV, visitId: a.id });
      // Again: already offered to that provider.
      await pam.tap(`ls:as:${c.id}:${PROV}`, "Yes, offer it");
      expect(lastText(PAM_WA)).toContain("is already offered to Mark's Cooling");
      // Vera (an agent) may not send work to a provider.
      const two = await newCase();
      await resetContext(VERA_WA);
      await vera.tap(`ls:as:${two.c.id}:${PROV}`, "Yes, offer it");
      expect((await visit(two.a.id)).status).toBe("draft");
      // An unknown name lists Lucha's providers; no case in context asks which job.
      await resetContext(PAM_WA);
      await pam.say(`assign ${two.a.assignmentNumber} to nobody special`);
      expect(lastText(PAM_WA)).toContain("Mark's Cooling");
      await resetContext(PAM_WA);
      await pam.say("give it to marks cooling");
      expect(lastText(PAM_WA)).toMatch(/^Which job\?/);

      // New job: pick the provider in the flow → offered right away.
      await resetContext(PAM_WA);
      await pam.say("new job");
      await pam.say("safir");
      await pam.say("Pool pump is noisy");
      await pam.tap("ls:nt:pool", "Pool & garden");
      await pam.tap("ls:nu:priority", "In 2-3 days");
      await pam.tap(`ls:np:${PROV}`, "Mark's Cooling");
      const done = lastText(PAM_WA);
      expect(done).toMatch(/^HD-\d{4,} opened for Safir 4: Pool pump is noisy\. Offered to Mark's Cooling on WhatsApp now/);
      const number = /^(HD-\d{4,})/.exec(done)![1];
      const [job] = await db.select().from(directAssignmentsTable).where(eq(directAssignmentsTable.assignmentNumber, number));
      expect(job.status).toBe("invited");
    } finally {
      await db.update(directClientOrganizationsTable).set({ handsOff: false }).where(eq(directClientOrganizationsTable.id, ORG));
    }
  });

  it("a Lucha staff phone can also connect as a Hasi provider: 'Hasi: verify CODE' is not sent to Hasi AI (18 Nov)", async () => {
    const { signToken } = await import("../lib/auth.js");
    const provAuth = { authorization: `Bearer ${signToken({ sub: PROV, role: "provider", email: `${PROV}@test.invalid`, providerId: PROV }, 300)}` };
    const r = await request(app).post("/api/provider/me/whatsapp/verify-code").set(provAuth).send({});
    expect(r.status).toBe(200); // no number on the profile needed: it comes from WhatsApp
    await resetContext(PAM_WA);
    asked.length = 0;
    await pam.say(r.body.message);
    expect(asked).toHaveLength(0);
    const [p] = await db.select().from(providerProfilesTable).where(eq(providerProfilesTable.id, PROV));
    expect(p.whatsappVerifiedNumber).toBe(PAM_WA);
    expect(p.whatsapp).toBe(`+297 ${PAM_WA.slice(3, 6)} ${PAM_WA.slice(6)}`);
    await db.update(providerProfilesTable).set({ whatsapp: null, whatsappVerifiedNumber: null }).where(eq(providerProfilesTable.id, PROV));
    await pool.query("UPDATE wa_contacts SET provider_id = NULL, provider_alerts_opt_in = NULL WHERE wa_id = $1", [PAM_WA]);
  });

  it("asking Hasi AI to give a job to a provider: the AI's offer is approved in the manager's name at once; an agent's still waits (18 Nov)", async () => {
    await db.update(directClientOrganizationsTable).set({ handsOff: true, aiCoordinationMode: "routine" }).where(eq(directClientOrganizationsTable.id, ORG));
    let n2 = 0;
    decisionFor = (body) => ({ basedOnSequence: body.snapshot.sequence, proposals: [{ proposalId: `p-offer-${tag}-${++n2}`, action: "offer_next_provider", params: { providerId: PROV }, reason: "Asked by staff" }] });
    try {
      const { c, a } = await newCase();
      await resetContext(PAM_WA);
      answer = "I'll have Hasi offer it to Mark's Cooling.";
      await pam.say(`Can Mark do ${a.assignmentNumber} please`);
      expect((await visit(a.id)).status).toBe("invited");
      expect((await eventsOf(c.id, "offer.sent"))[0].data).toMatchObject({ providerId: PROV });
      const [prop] = await db.select().from(aiCoordinationProposalsTable).where(eq(aiCoordinationProposalsTable.caseId, c.id));
      expect(prop).toMatchObject({ status: "applied", decision: "approve", decidedByLuchaUserId: "u-pam" });
      expect(lastText(PAM_WA)).toContain(`✓ Offered ${a.assignmentNumber} to Mark's Cooling on WhatsApp.`);

      // An agent (no manager role) asking the same: the offer waits for a manager.
      const two = await newCase();
      await resetContext(VERA_WA);
      await vera.say(`Can Mark do ${two.a.assignmentNumber} please`);
      expect((await visit(two.a.id)).status).toBe("draft");
      const [waiting] = await db.select().from(aiCoordinationProposalsTable).where(eq(aiCoordinationProposalsTable.caseId, two.c.id));
      expect(waiting?.status).toBe("queued_for_approval");
      // This test's exchanges are not part of the later outbox check.
      await pool.query("DELETE FROM direct_case_events WHERE case_id = ANY($1) AND type = 'ai.staff_exchange'", [[c.id, two.c.id]]);
    } finally {
      decisionFor = null;
      answer = "Mark arrives at 3 PM.";
      await db.update(directClientOrganizationsTable).set({ handsOff: false, aiCoordinationMode: "supervised" }).where(eq(directClientOrganizationsTable.id, ORG));
    }
  });

  it("staff_question with caseId: null where Lucha resolves caseId and proposes set_deadline + schedule_visit: applies, remembers context, and prints confirmations/refusals", async () => {
    await db.update(directClientOrganizationsTable).set({ aiCoordinationMode: "routine" }).where(eq(directClientOrganizationsTable.id, ORG));
    await pool.query("UPDATE direct_case_staff_actions SET status = 'resolved' WHERE org_id = $1 AND status = 'open'", [ORG]);
    const createdIds: string[] = [];
    try {
      const { c, a } = await newCase();
      createdIds.push(c.id);
      await setVisit(a.id, { status: "accepted", assignedProviderId: PROV });
      expect((await call("post", `/api/v1/org/cases/${c.id}/occupancy`, { asOf: new Date().toISOString(), feedStatus: "ok", guestsStaying: false, stays: [] })).status).toBe(204);
      const seq1 = (await fresh(c.id)).lastSequence;
      const dueIso = new Date(Date.now() + 48 * 3600_000).toISOString();
      const fromIso = new Date(Date.now() + 40 * 3600_000).toISOString();
      const toIso = new Date(Date.now() + 45 * 3600_000).toISOString();
      replyFor = () => ({
        answer: "I'm setting the deadline and scheduling Mark's Cooling.",
        caseId: c.id,
        decision: {
          basedOnSequence: seq1,
          proposals: [
            { proposalId: `p-wa-due-${tag}`, action: "set_deadline", params: { completeBy: dueIso } },
            { proposalId: `p-wa-vis-${tag}`, action: "schedule_visit", params: { window: { from: fromIso, to: toIso } } },
          ],
        },
      });
      await resetContext(PAM_WA);
      asked.length = 0;
      await pam.say("Gold goat needs to finish by then and let him know");
      expect(asked.at(-1)?.body.caseId).toBeNull();
      const reply1 = lastText(PAM_WA);
      expect(reply1).toContain(`Hasi AI · Safir 4 · ${a.assignmentNumber}`);
      expect(reply1).toContain("✓ Deadline set for ");
      expect(reply1).toContain("The provider has been told.");
      expect(reply1).toContain("✓ Visit scheduled for ");
      expect((await visit(a.id)).appointmentDatetime).toBe(new Date(Date.parse(fromIso) - 4 * 3600_000).toISOString().slice(0, 16));

      // Follow-up message uses the remembered caseId from Lucha's resolved case.
      replyFor = null;
      await pam.say("Ok did you tell him?");
      expect(asked.at(-1)?.body.caseId).toBe(c.id);

      // Missing occupancy: schedule_visit is refused with the real reason printed in Spanish; stale decision shows Spanish decisionError; agent sees waiting line.
      const two = await newCase();
      createdIds.push(two.c.id);
      await setVisit(two.a.id, { status: "accepted", assignedProviderId: PROV });
      const seq2 = (await fresh(two.c.id)).lastSequence;
      replyFor = () => ({
        answer: "Trying to schedule.",
        caseId: two.c.id,
        decision: {
          basedOnSequence: seq2,
          proposals: [{ proposalId: `p-wa-ref-${tag}`, action: "schedule_visit", params: { window: { from: fromIso, to: toIso } } }],
        },
      });
      await resetContext(OLGA_WA);
      await olga.say("Programa la visita para mañana");
      expect(lastText(OLGA_WA)).toContain("✗ No se pudo programar la visita: Hasi no sabe si hay huéspedes en ese horario");

      replyFor = () => ({
        answer: "Trying stale.",
        caseId: two.c.id,
        decision: {
          basedOnSequence: Math.max(0, seq2 - 1),
          proposals: [{ proposalId: `p-wa-stale-${tag}`, action: "set_deadline", params: { completeBy: dueIso } }],
        },
      });
      await olga.say("Pon la fecha límite");
      expect(lastText(OLGA_WA)).toContain("✗ No se guardó ningún cambio: El caso cambió mientras Hasi AI respondía");

      replyFor = () => ({
        answer: "I'll ask to set that deadline.",
        caseId: two.c.id,
        decision: {
          basedOnSequence: seq2,
          proposals: [{ proposalId: `p-wa-wait-${tag}`, action: "set_deadline", params: { completeBy: dueIso } }],
        },
      });
      await resetContext(VERA_WA);
      await vera.say("Set deadline please");
      expect(lastText(VERA_WA)).toContain("⏳ Deadline for ");
      expect(lastText(VERA_WA)).toContain("a manager needs to approve it in Lucha Portal.");

      // Exact unambiguous home name in text resolves the single open case directly; two open cases stay null for Lucha to ask.
      await db.update(directCasesTable).set({ cancelledAt: new Date() }).where(and(eq(directCasesTable.orgId, ORG), eq(directCasesTable.externalPropertyId, EXT2), isNull(directCasesTable.cancelledAt)));
      const gc = await newCase(EXT2);
      createdIds.push(gc.c.id);
      replyFor = null;
      await resetContext(OTTO_WA);
      asked.length = 0;
      await otto.say("Any update on Gold Coast 12?");
      expect(asked.at(-1)?.body.caseId).toBe(gc.c.id);

      const gc2 = await newCase(EXT2);
      createdIds.push(gc2.c.id);
      await resetContext(OTTO_WA);
      await otto.say("Any update on Gold Coast 12?");
      expect(asked.at(-1)?.body.caseId).toBeNull();
    } finally {
      replyFor = null;
      if (createdIds.length) {
        await pool.query("DELETE FROM direct_case_events WHERE case_id = ANY($1) AND type = 'ai.staff_exchange'", [createdIds]);
      }
      await db.update(directClientOrganizationsTable).set({ aiCoordinationMode: "supervised" }).where(eq(directClientOrganizationsTable.id, ORG));
    }
  });

  it("open cases list: each row says what the job is, not only the home (18 Nov)", async () => {
    const { a } = await newCase();
    await resetContext(PAM_WA);
    await pam.say("cases");
    const list = JSON.stringify(toWa(PAM_WA).at(-1)!.body);
    expect(list).toContain(`${a.assignmentNumber} Safir 4`);
    expect(list).toContain("AC not cooling · received");
  });

  it("a question without a case carries the person's open cases (operations managers: all)", async () => {
    const { c } = await newCase();
    await resetContext(OLGA_WA);
    asked.length = 0;
    await olga.say("¿Qué casos tengo hoy?");
    const sent = asked.at(-1)!.body;
    expect(sent.caseId).toBeNull();
    const ids = (sent.staff.openCases as Array<{ caseId: string; home: string; stage: string }>).map((x) => x.caseId);
    expect(ids).toContain(c.id);
    expect(sent.staff.openCases.find((x: { caseId: string }) => x.caseId === c.id)).toMatchObject({ home: "Safir 4", stage: "received" });
  });

  it("ai.staff_exchange: the question and answer text is removed once Lucha stored the event (200); who and when stay", async () => {
    delivered.length = 0;
    for (let i = 0; i < 20; i++) {
      const r = await deliverForOrg(ORG, "https://lucha.test");
      expect(r.failed).toBe(0);
      if (r.sent === 0) break;
    }
    expect(delivered.join("\n")).toContain("Mark arrives at 3 PM.");
    const rows = await db.select().from(directCaseEventsTable)
      .innerJoin(directCasesTable, eq(directCasesTable.id, directCaseEventsTable.caseId))
      .where(and(eq(directCasesTable.orgId, ORG), eq(directCaseEventsTable.type, "ai.staff_exchange")));
    expect(rows.length).toBeGreaterThanOrEqual(2);
    for (const { direct_case_events: e } of rows) {
      expect(e.deliveredAt).toBeTruthy();
      expect(e.data).toMatchObject({ luchaUserId: "u-pam", question: null, answer: null, textRemoved: true });
    }
    // Other events keep their data.
    const other = await db.select().from(directCaseEventsTable)
      .innerJoin(directCasesTable, eq(directCasesTable.id, directCaseEventsTable.caseId))
      .where(and(eq(directCasesTable.orgId, ORG), eq(directCaseEventsTable.type, "staff_action.required")));
    expect((other[0].direct_case_events.data as any).textRemoved).toBeUndefined();
  });

  // ─── AI messages need a proposal ───────────────────────────────────────────

  it("POST /messages as the AI: only for a message_provider proposal of the case that a person approved or the mode runs at once", async () => {
    const { c, a } = await newCase();
    await setVisit(a.id, { status: "accepted", assignedProviderId: PROV });
    const other = await newCase();
    const prop = async (pid: string, v: Partial<typeof aiCoordinationProposalsTable.$inferInsert>) => db.insert(aiCoordinationProposalsTable).values({
      id: `osw-acp-${pid}`, orgId: ORG, caseId: c.id, proposalId: pid, action: "message_provider", params: { text: "x" }, status: "queued_for_approval", ...v,
    });
    const send = (pid: string) => call("post", `/api/v1/org/cases/${c.id}/messages`, { text: "Please confirm your arrival time.", subject: "arrival", author: { kind: "ai", proposalId: pid } });
    await prop(`q-${tag}`, {});
    await prop(`ok-${tag}`, { status: "applied", decision: "approve", decidedByLuchaUserId: "u-pam", decidedByName: "Pam Lee" });
    await prop(`no-${tag}`, { status: "refused", refusal: "x" });
    await prop(`ev-${tag}`, { action: "request_evidence", status: "applied", decision: "approve" });
    await prop(`oc-${tag}`, { caseId: other.c.id, status: "applied", decision: "approve" });

    // Supervised: a waiting proposal is refused; an approved one goes through.
    const waiting = await send(`q-${tag}`);
    expect([waiting.status, waiting.body.error]).toEqual([403, "forbidden"]);
    expect((await send(`ok-${tag}`)).status).toBe(201);
    for (const pid of [`no-${tag}`, `ev-${tag}`, `oc-${tag}`, `missing-${tag}`]) expect((await send(pid)).status).toBe(403);
    // Routine: message_provider runs at once, so the waiting one is allowed; a refused one never.
    await db.update(directClientOrganizationsTable).set({ aiCoordinationMode: "routine" }).where(eq(directClientOrganizationsTable.id, ORG));
    expect((await send(`q-${tag}`)).status).toBe(201);
    expect((await send(`no-${tag}`)).status).toBe(403);
    // Off: nothing.
    await db.update(directClientOrganizationsTable).set({ aiCoordinationMode: "off" }).where(eq(directClientOrganizationsTable.id, ORG));
    expect((await send(`ok-${tag}`)).status).toBe(403);
    await db.update(directClientOrganizationsTable).set({ aiCoordinationMode: "supervised" }).where(eq(directClientOrganizationsTable.id, ORG));
  });

  // ─── Leaving the list ──────────────────────────────────────────────────────

  it("a changed phone needs a new proof; until then the old number gets nothing staff-related", async () => {
    const changed = STAFF.map((s) => (s.luchaUserId === "u-pam" ? { ...s, phone: "+2975550169" } : s));
    expect((await call("put", "/api/v1/org/staff", { version: 2, staff: changed })).status).toBe(200);
    expect((await staffRow("u-pam")).phoneVerifiedAt).toBeNull();
    await pool.query("DELETE FROM wa_router_assignments WHERE wa_id = $1", [PAM_WA]);
    await pam.say("cases");
    expect(JSON.stringify(toWa(PAM_WA))).not.toMatch(/ls:case|Lucha/);
  });

  // ─── Review fixes ──────────────────────────────────────────────────────────

  it("the front door's queue row of a staff-flow message is blanked once handled; other rows keep their body (review M2)", async () => {
    const door = new FrontDoor({
      cfg: { appSecret: "x", services: [] } as never,
      internal: { [`staff-${tag}`]: async () => ({ forget: true }), [`other-${tag}`]: async () => undefined },
    });
    const body = JSON.stringify({ object: "whatsapp_business_account", entry: [{ changes: [{ value: { messages: [{ from: PAM_WA, text: { body: "When is the provider coming?" } }] } }] }] });
    // next_attempt_at NULL: no delivery loop picks these rows; deliverOne is the step deliverDue runs per row.
    const insert = async (svc: string) => Number((await pool.query(
      "INSERT INTO wa_router_outbox (service_id, url, body, next_attempt_at) VALUES ($1, 'internal:test', $2, NULL) RETURNING id", [svc, body])).rows[0].id);
    const staffRowId = await insert(`staff-${tag}`), otherRowId = await insert(`other-${tag}`);
    try {
      expect(await door.deliverOne({ id: staffRowId, serviceId: `staff-${tag}`, url: "internal:test", body, attempts: 0 })).toBe(true);
      expect(await door.deliverOne({ id: otherRowId, serviceId: `other-${tag}`, url: "internal:test", body, attempts: 0 })).toBe(true);
      const rows = (await pool.query("SELECT id, body, delivered_at FROM wa_router_outbox WHERE id = ANY($1)", [[staffRowId, otherRowId]])).rows as { id: string; body: string; delivered_at: Date | null }[];
      const byId = new Map(rows.map((r) => [Number(r.id), r]));
      expect(byId.get(staffRowId)).toMatchObject({ body: "" });
      expect(byId.get(staffRowId)!.delivered_at).toBeTruthy();
      expect(byId.get(otherRowId)).toMatchObject({ body });
      expect(byId.get(otherRowId)!.delivered_at).toBeTruthy();
    } finally {
      await pool.query("DELETE FROM wa_router_outbox WHERE id = ANY($1)", [[staffRowId, otherRowId]]);
    }
  });

  it("without a server secret no staff code is issued (503 unavailable) or accepted; never a fixed fallback (review nice-to-have 6)", async () => {
    const saved = { SESSION_SECRET: process.env.SESSION_SECRET, JWT_SECRET: process.env.JWT_SECRET };
    delete process.env.SESSION_SECRET;
    delete process.env.JWT_SECRET;
    try {
      const r = await call("post", "/api/v1/org/staff/u-olga/whatsapp-code");
      expect([r.status, r.body.error]).toEqual([503, "unavailable"]);
      expect(JSON.stringify(r.body)).not.toMatch(/"code"/);
      await olga.say("Hasi: staff ABCD2345");
      expect(lastText(OLGA_WA)).toMatch(/Hasi no puede comprobar códigos de personal ahora/);
    } finally {
      if (saved.SESSION_SECRET !== undefined) process.env.SESSION_SECRET = saved.SESSION_SECRET;
      if (saved.JWT_SECRET !== undefined) process.env.JWT_SECRET = saved.JWT_SECRET;
    }
    expect((await call("post", "/api/v1/org/staff/u-olga/whatsapp-code")).status).toBe(200);
  });
});
