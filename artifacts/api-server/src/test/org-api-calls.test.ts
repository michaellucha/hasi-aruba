/**
 * Lucha ↔ Hasi, slice E: calls and night dispatch (contract hasi-lucha-v1 1.0.0-draft.8, tag Calls, Privacy;
 * events.md call.*, dispatch_call.result, offer.*, provider.confirmed via night_call, escalation.raised).
 * A fake Lucha answers /api/integrations/hasi/calls and /dispatch-calls (signature checked) and posts outcomes
 * back through the real API; WhatsApp runs through the real front door and bot with the harness fakes
 * (nothing leaves the machine; numbers 2975550231–239). The keypad accept runs the provider's real accept
 * endpoint over the loopback, as the WhatsApp Accept button does.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { and, eq, inArray } from "drizzle-orm";
import { db, pool } from "@workspace/db";
import {
  directAssignmentAuditTable, directAssignmentInvitesTable, directAssignmentsTable, directCaseCallsTable, directCaseEventsTable,
  directCaseStaffActionsTable, directCasesTable, directClientOrganizationsTable, directClientOrgPropertiesTable, directClientOrgProvidersTable,
  luchaPropertiesTable, providerAccountsTable, providerProfilesTable,
} from "@workspace/db/schema";
import app from "../app.js";
import { canonicalString, computeSignature, issueOrgKey, signOrgRequest } from "../lib/orgApi.js";
import { CALLS_PATH, DISPATCH_CALLS_PATH, setCallOutcomeWaitForTests, setCallsFetcherForTests } from "../lib/orgCalls.js";
import { arubaMinutes, nightDispatchIdle, nightDispatchTick } from "../lib/orgNightDispatch.js";
import { providerBearer } from "../lib/whatsapp/internalApi.js";
import { getFrontDoor } from "../lib/whatsapp/service.js";
import { handleHasiPayload } from "../lib/whatsapp/bot/index.js";
import type { WaPayload } from "../lib/whatsapp/frontDoor.js";
import { buttonIds, configure, h, inbound, startHarness, stopHarness, textOf } from "./whatsapp/harness.js";

const tag = Math.random().toString(36).slice(2, 10);
const ORG = `ocl-org-${tag}`, HOME = `ocl-home-${tag}`, HOME2 = `ocl-home2-${tag}`;
const EXT = `7b6c5d4e-${tag}`, EXT2 = `2a3b4c5d-${tag}`;
const MARK_WA = "2975550231", RUIZ_WA = "2975550232", ANA_WA = "2975550233", OPT_WA = "2975550234", UNV_WA = "2975550235", ADMIN_WA = "2975550239";
const NUMBERS = [MARK_WA, RUIZ_WA, ANA_WA, OPT_WA, UNV_WA, ADMIN_WA];
const P = {
  mark: { id: `ocl-mark-${tag}`, name: "Mark's Cooling", wa: MARK_WA, lang: "en", night: true, verified: true },
  ruiz: { id: `ocl-ruiz-${tag}`, name: "Ruiz Plumbing", wa: RUIZ_WA, lang: "es", night: true, verified: true },
  ana: { id: `ocl-ana-${tag}`, name: "Ana Fix", wa: ANA_WA, lang: "pap", night: true, verified: true },
  opt: { id: `ocl-opt-${tag}`, name: "Opted Out", wa: OPT_WA, lang: "en", night: false, verified: true },
  unv: { id: `ocl-unv-${tag}`, name: "Not Verified", wa: UNV_WA, lang: "en", night: true, verified: false },
};
const PROVIDERS = Object.values(P);
let apiKey = "", sign = { id: "", secret: "" }, hasiSign = { id: "", secret: "" };
let n = 0;

const STAFF = [
  { luchaUserId: "u-pam", name: "Pam Lee", phone: "+2975550241", role: "property_manager", homes: [EXT], canApproveEntry: true, canVerify: true, canConfirmPrice: true },
  { luchaUserId: "u-olga", name: "Olga Ruiz", phone: "+2975550242", role: "operations_manager", homes: [EXT], canApproveEntry: true, canVerify: true, canConfirmPrice: true },
  { luchaUserId: "u-alan", name: "Alan", phone: "+2975550243", role: "agent", homes: [EXT] },
  { luchaUserId: "u-otto", name: "Otto", phone: "+2975550244", role: "property_manager", homes: [EXT2], canApproveEntry: true, canVerify: true, canConfirmPrice: true },
];
const PAM = { luchaUserId: "u-pam", displayName: "Pam" };

async function call(method: "get" | "post" | "put", path: string, body?: unknown, idem?: string) {
  const raw = body === undefined ? "" : JSON.stringify(body);
  const key = method === "get" ? undefined : idem ?? `c-${tag}-${++n}`;
  const hd = signOrgRequest({ secret: sign.secret, keyId: sign.id, method, pathWithQuery: path, idempotencyKey: key, body: raw });
  let r = request(app)[method](path).set("Authorization", `Bearer ${apiKey}`).set(hd);
  if (raw) r = r.set("Content-Type", "application/json").send(raw);
  return r;
}

// ─── WhatsApp through the real front door and bot, in this process ───────────
const forwarded: { svc: string; body: string }[] = [];
async function deliver(payload: ReturnType<typeof inbound>) {
  const door = getFrontDoor();
  door.forward = async (svc, body) => { forwarded.push({ svc: svc.id, body }); };
  await door.handleChange(payload.object, payload.entry[0].id, payload.entry[0].changes[0] as never);
  while (forwarded.length) {
    const f = forwarded.shift()!;
    if (f.svc === "hasi") await handleHasiPayload(JSON.parse(f.body) as WaPayload);
  }
}
const tap = (wa: string, id: string) => deliver(inbound(wa, { type: "interactive", interactive: { type: "button_reply", button_reply: { id, title: "x" } } }, "Prov"));
const say = (wa: string, body: string) => deliver(inbound(wa, { type: "text", text: { body } }, "Prov"));
const toWa = (wa: string) => h.sent.filter((s) => s.to === wa);
const textsTo = (wa: string) => toWa(wa).map((s) => textOf(s.body));

// ─── Fake Lucha ──────────────────────────────────────────────────────────────
type Seen = { path: string; body: Record<string, any>; idem: string; signatureOk: boolean };
const seen: Seen[] = [];
let callsMode: "day" | "night" | "limit" = "day";
let dispatchMode: "ok" | "refuse" = "ok";
let callSeq = 0;
async function fakeLucha(input: string | URL | Request, init: RequestInit = {}): Promise<Response> {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url);
  const hd = init.headers as Record<string, string>;
  const raw = String(init.body ?? "");
  const idem = hd["Idempotency-Key"] ?? "";
  const expected = computeSignature(hasiSign.secret, canonicalString(hd["X-Hasi-Timestamp"], "POST", url.pathname, idem, raw));
  const body = JSON.parse(raw) as Record<string, any>;
  seen.push({ path: url.pathname, body, idem, signatureOk: hd["X-Hasi-Signature"] === `v1=${expected}` });
  const json = (o: unknown, status: number) => new Response(JSON.stringify(o), { status });
  if (url.pathname === CALLS_PATH) {
    if (callsMode === "limit") return json({ error: "rate_limited", message: "3 per hour" }, 429);
    const callId = `lc_${tag}_${++callSeq}`;
    // Outside 08:00–17:00 Lucha answers 202 and posts the outcome (not answered) at once — here even first.
    if (callsMode === "night") {
      const r = await call("post", `/api/v1/org/cases/${body.caseId}/calls/${callId}/outcome`, { direction: "provider_to_lucha", answered: false });
      expect(r.status).toBe(204);
    }
    return json({ callId }, 202);
  }
  if (url.pathname === DISPATCH_CALLS_PATH) {
    if (dispatchMode === "refuse") return json({ error: "conflict", message: "outside the window" }, 409);
    return new Response(null, { status: 202 });
  }
  return json({}, 404);
}
const dispatched = () => seen.filter((s) => s.path === DISPATCH_CALLS_PATH);

// ─── Helpers ─────────────────────────────────────────────────────────────────
async function newCase(over: Record<string, unknown> = {}) {
  const r = await call("post", "/api/v1/org/cases", {
    luchaCaseId: `wo-${tag}-${++n}`, luchaPropertyId: EXT, title: "Pipe burst under the sink", description: "Water everywhere under the kitchen sink",
    trade: "plumbing", area: "noord", urgency: "urgent", reportedAt: new Date().toISOString(), createdBy: { luchaUserId: "u-pam", displayName: "Pam Lee" }, ...over,
  });
  expect(r.status).toBe(201);
  const [c] = await db.select().from(directCasesTable).where(eq(directCasesTable.id, r.body.caseId));
  const [a] = await db.select().from(directAssignmentsTable).where(eq(directAssignmentsTable.caseId, c.id));
  return { c, a };
}
/** A visit the provider accepted (invite + status), as after a normal accept. */
async function giveTo(visitId: string, providerId: string, status = "accepted") {
  await db.update(directAssignmentsTable).set({ status, assignedProviderId: providerId }).where(eq(directAssignmentsTable.id, visitId));
  await db.insert(directAssignmentInvitesTable).values({ id: `ocl-inv-${visitId}-${providerId}`.slice(0, 90), assignmentId: visitId, providerId, status: "accepted" });
}
const visit = async (id: string) => (await db.select().from(directAssignmentsTable).where(eq(directAssignmentsTable.id, id)))[0];
const eventsOf = async (caseId: string, type?: string) => db.select().from(directCaseEventsTable)
  .where(and(eq(directCaseEventsTable.caseId, caseId), ...(type ? [eq(directCaseEventsTable.type, type)] : []))).orderBy(directCaseEventsTable.sequence);
const attempts = async (visitId: string) => db.select().from(directCaseCallsTable)
  .where(and(eq(directCaseCallsTable.assignmentId, visitId), eq(directCaseCallsTable.direction, "night_dispatch"))).orderBy(directCaseCallsTable.createdAt);
const dispatchOutcome = (caseId: string, attemptId: string, body: unknown, idem?: string) => call("post", `/api/v1/org/cases/${caseId}/dispatch-calls/${attemptId}/outcome`, body, idem);
/** No phone number (any form) of a test provider in a text. */
function noNumbers(text: string) {
  for (const p of PROVIDERS) {
    expect(text).not.toContain(p.wa);
    expect(text).not.toContain(p.wa.slice(3));
  }
}
async function allEventText() {
  const cases = (await db.select({ id: directCasesTable.id }).from(directCasesTable).where(eq(directCasesTable.orgId, ORG))).map((c) => c.id);
  const rows = cases.length ? await db.select().from(directCaseEventsTable).where(inArray(directCaseEventsTable.caseId, cases)) : [];
  return JSON.stringify(rows.map((r) => r.data));
}
const allNight = () => { process.env.NIGHT_DISPATCH_HOURS = "00:00-00:00"; };
/** A window that does not contain now (Aruba time), starting `fromIn` minutes from now. */
function windowNotNow(fromIn = 120) {
  const m = arubaMinutes(new Date());
  const f = (x: number) => `${String(Math.floor(((x + 1440) % 1440) / 60)).padStart(2, "0")}:${String(((x + 1440) % 1440) % 60).padStart(2, "0")}`;
  process.env.NIGHT_DISPATCH_HOURS = `${f(m + fromIn)}-${f(m + fromIn + 60)}`;
}

describe("org API slice E: calls and night dispatch", () => {
  beforeAll(async () => {
    await startHarness();
    configure(false);
    setCallsFetcherForTests(fakeLucha as typeof fetch);
    setCallOutcomeWaitForTests(500);
    for (const wa of NUMBERS) {
      for (const t of ["wa_contacts", "wa_messages", "wa_router_assignments", "wa_router_menus", "wa_router_held"]) await pool.query(`DELETE FROM ${t} WHERE wa_id = $1`, [wa]);
    }
    await pool.query("UPDATE provider_profiles SET whatsapp = NULL, whatsapp_verified_number = NULL WHERE regexp_replace(coalesce(whatsapp, ''), '\\D', '', 'g') = ANY($1) OR whatsapp_verified_number = ANY($1)", [[...NUMBERS, ...NUMBERS.map((x) => x.slice(3))]]);
    await db.insert(directClientOrganizationsTable).values({ id: ORG, name: "Lucha Test", financeEmail: `${ORG}@test.invalid`, integrationBaseUrl: "https://lucha.test" });
    await db.insert(luchaPropertiesTable).values([
      { id: HOME, name: "Safir 4", address: "Safir 4, Noord", createdBy: "test" },
      { id: HOME2, name: "Gold Coast 12", address: "Gold Coast 12", createdBy: "test" },
    ]);
    await db.insert(directClientOrgPropertiesTable).values([
      { id: `ocl-rel1-${tag}`, clientOrgId: ORG, luchaPropertyId: HOME, enabled: true, externalPropertyId: EXT },
      { id: `ocl-rel2-${tag}`, clientOrgId: ORG, luchaPropertyId: HOME2, enabled: true, externalPropertyId: EXT2 },
    ]);
    for (const p of PROVIDERS) {
      await db.insert(providerAccountsTable).values({ id: `acct-${p.id}`, email: `${p.id}@test.invalid` });
      await db.insert(providerProfilesTable).values({
        id: p.id, accountId: `acct-${p.id}`, displayName: p.name, email: `${p.id}@test.invalid`, status: "active", hasDirectApproved: true,
        whatsapp: `+${p.wa}`, whatsappVerifiedNumber: p.verified ? p.wa : null, nightCallsAt: p.night ? new Date() : null,
      });
      await db.insert(directClientOrgProvidersTable).values({ id: `ocl-op-${p.id}`, clientOrgId: ORG, providerId: p.id, enabled: true });
      await pool.query(
        `INSERT INTO wa_contacts (wa_id, provider_id, language, last_inbound_at, state, profile_name) VALUES ($1, $2, $3, now(), '{"langSet":true}'::jsonb, $4)`,
        [p.wa, p.id, p.lang, p.name]);
    }
    // Ana serves Noord (area fit ranks her up).
    await pool.query("INSERT INTO provider_areas (id, provider_id, area_id) VALUES ($1, $2, 'area-002')", [`ocl-area-${tag}`, P.ana.id]);
    apiKey = (await issueOrgKey(ORG, "api_key", "test")).secret;
    const s = await issueOrgKey(ORG, "lucha_signing", "test"); sign = { id: s.id, secret: s.secret };
    const hs = await issueOrgKey(ORG, "hasi_signing", "test"); hasiSign = { id: hs.id, secret: hs.secret };
    expect((await call("put", "/api/v1/org/staff", { version: 1, staff: STAFF })).status).toBe(200);
  });

  beforeEach(() => {
    h.sent = []; seen.length = 0; callsMode = "day"; dispatchMode = "ok"; configure(false);
    allNight();
    process.env.HASI_ADMIN_WHATSAPP = ADMIN_WA;
  });

  afterAll(async () => {
    setCallsFetcherForTests();
    setCallOutcomeWaitForTests();
    for (const k of ["NIGHT_DISPATCH_HOURS", "HASI_ADMIN_WHATSAPP"]) delete process.env[k];
    await nightDispatchIdle();
    const jobs = (await db.select({ id: directAssignmentsTable.id }).from(directAssignmentsTable).where(eq(directAssignmentsTable.clientOrgId, ORG))).map((r) => r.id);
    const cases = (await db.select({ id: directCasesTable.id }).from(directCasesTable).where(eq(directCasesTable.orgId, ORG))).map((r) => r.id);
    const acts = (await db.select({ id: directCaseStaffActionsTable.id }).from(directCaseStaffActionsTable).where(eq(directCaseStaffActionsTable.orgId, ORG))).map((r) => r.id);
    const pids = PROVIDERS.map((p) => p.id);
    for (const t of ["direct_case_calls", "direct_case_staff_actions", "ai_coordination_requests", "ai_coordination_proposals"]) {
      await pool.query(`DELETE FROM ${t} WHERE org_id = $1`, [ORG]).catch(() => {});
    }
    if (jobs.length) {
      await pool.query("DELETE FROM job_conversations WHERE direct_assignment_id = ANY($1)", [jobs]).catch(() => {});
      for (const t of ["direct_assignment_audit", "direct_assignment_media", "direct_assignment_invites"]) {
        await pool.query(`DELETE FROM ${t} WHERE assignment_id = ANY($1)`, [jobs]).catch(() => {});
      }
      await db.delete(directAssignmentsTable).where(inArray(directAssignmentsTable.id, jobs)).catch(() => {});
    }
    await pool.query("DELETE FROM notifications WHERE event_key LIKE ANY($1)", [[...jobs, ...cases, ...acts, ORG, ...pids].map((j) => `%${j}%`)]).catch(() => {});
    await pool.query("DELETE FROM notifications WHERE recipient_id = ANY($1)", [pids]).catch(() => {});
    await pool.query("DELETE FROM audit_logs WHERE entity_id = ANY($1)", [pids]).catch(() => {});
    for (const wa of NUMBERS) {
      for (const t of ["wa_contacts", "wa_messages", "wa_router_assignments", "wa_router_menus", "wa_router_held"]) await pool.query(`DELETE FROM ${t} WHERE wa_id = $1`, [wa]).catch(() => {});
    }
    for (const t of ["direct_cases", "org_staff_members", "org_idempotency_keys", "org_request_signatures", "org_api_keys"]) {
      await pool.query(`DELETE FROM ${t} WHERE org_id = $1`, [ORG]).catch(() => {});
    }
    await pool.query("DELETE FROM provider_areas WHERE provider_id = ANY($1)", [pids]).catch(() => {});
    await db.delete(directClientOrgProvidersTable).where(eq(directClientOrgProvidersTable.clientOrgId, ORG)).catch(() => {});
    await db.delete(directClientOrgPropertiesTable).where(eq(directClientOrgPropertiesTable.clientOrgId, ORG)).catch(() => {});
    await db.delete(luchaPropertiesTable).where(inArray(luchaPropertiesTable.id, [HOME, HOME2])).catch(() => {});
    await db.delete(providerProfilesTable).where(inArray(providerProfilesTable.id, pids)).catch(() => {});
    await db.delete(providerAccountsTable).where(inArray(providerAccountsTable.id, pids.map((p) => `acct-${p}`))).catch(() => {});
    await db.delete(directClientOrganizationsTable).where(eq(directClientOrganizationsTable.id, ORG)).catch(() => {});
    await stopHarness();
  });

  // ─── call-target ───────────────────────────────────────────────────────────

  it("call-target: actor checks, no provider yet, then the verified number once (120 s), audited, never stored or in events", async () => {
    const { c, a } = await newCase({ urgency: "priority" });
    const path = `/api/v1/org/cases/${c.id}/call-target`;
    expect((await call("post", path, { actor: { luchaUserId: "u-ghost", displayName: "Ghost" } })).status).toBe(403);
    expect((await call("post", path, { actor: { luchaUserId: "u-otto", displayName: "Otto" } })).body.error).toBe("forbidden");
    expect((await call("post", path, {})).status).toBe(400);
    const none = await call("post", path, { actor: PAM });
    expect([none.status, none.body.error]).toEqual([409, "conflict"]);

    await giveTo(a.id, P.mark.id);
    const key = `ct-key-${tag}`;
    const r = await call("post", path, { actor: { luchaUserId: "u-alan", displayName: "Alan" } }, key);
    expect(r.status).toBe(200);
    expect(r.body.providerNumber).toBe(`+${MARK_WA}`);
    expect(r.body.providerDisplayName).toBe("Mark's Cooling");
    expect(r.body.callTargetId).toMatch(/^ct_/);
    const left = Date.parse(r.body.expiresAt) - Date.now();
    expect(left).toBeGreaterThan(110_000);
    expect(left).toBeLessThanOrEqual(120_000);
    // The same Idempotency-Key (Lucha retrying, signed again) gets the same target; not from the store.
    await new Promise((res) => setTimeout(res, 1100));
    const again = await call("post", path, { actor: { luchaUserId: "u-alan", displayName: "Alan" } }, key);
    expect([again.status, again.body.callTargetId, again.body.expiresAt]).toEqual([200, r.body.callTargetId, r.body.expiresAt]);
    expect(again.headers["idempotent-replayed"]).toBeUndefined();
    const stored = await pool.query("SELECT 1 FROM org_idempotency_keys WHERE org_id = $1 AND response_body::text LIKE $2", [ORG, `%${MARK_WA.slice(3)}%`]);
    expect(stored.rowCount).toBe(0);
    const [row] = await db.select().from(directCaseCallsTable).where(eq(directCaseCallsTable.id, r.body.callTargetId));
    expect(row).toMatchObject({ direction: "staff_to_provider", status: "target_issued", numberLast4: MARK_WA.slice(-4), requestedByLuchaUserId: "u-alan", providerId: P.mark.id });
    noNumbers(JSON.stringify({ ...row, numberLast4: null }));
    const audit = await db.select().from(directAssignmentAuditTable).where(and(eq(directAssignmentAuditTable.assignmentId, a.id), eq(directAssignmentAuditTable.action, "org_call_target")));
    expect(audit).toHaveLength(1);
    expect(audit[0].actor).toBe("lucha:u-alan Alan");
    expect(audit[0].description).toContain(`…${MARK_WA.slice(-4)}`);
    noNumbers(audit[0].description);
    noNumbers(await allEventText());

    // After 120 s the same key is refused; a new key is needed.
    await db.update(directCaseCallsTable).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(directCaseCallsTable.id, r.body.callTargetId));
    await new Promise((res) => setTimeout(res, 1100)); // signed again with a new timestamp
    const late = await call("post", path, { actor: { luchaUserId: "u-alan", displayName: "Alan" } }, key);
    expect([late.status, late.body.error]).toEqual([409, "conflict"]);
  });

  it("call-target: 10 per case per hour (429 with Retry-After); unverified number and a closed case are refused", async () => {
    const { c, a } = await newCase({ urgency: "priority" });
    await giveTo(a.id, P.mark.id);
    const path = `/api/v1/org/cases/${c.id}/call-target`;
    for (let i = 0; i < 10; i++) expect((await call("post", path, { actor: PAM })).status).toBe(200);
    const over = await call("post", path, { actor: PAM });
    expect([over.status, over.body.error]).toEqual([429, "rate_limited"]);
    expect(Number(over.headers["retry-after"])).toBeGreaterThan(3000);

    const second = await newCase({ urgency: "priority" });
    await giveTo(second.a.id, P.unv.id);
    const unv = await call("post", `/api/v1/org/cases/${second.c.id}/call-target`, { actor: PAM });
    expect([unv.status, unv.body.error]).toEqual([409, "conflict"]);
    expect(unv.body.message).toMatch(/not verified/);

    await db.update(directCasesTable).set({ cancelledAt: new Date() }).where(eq(directCasesTable.id, second.c.id));
    const closed = await call("post", `/api/v1/org/cases/${second.c.id}/call-target`, { actor: PAM });
    expect([closed.status, closed.body.error]).toEqual([409, "case_closed"]);
  });

  it("call outcome (staff → provider): uses the call target once, call.started + call.completed without numbers, USD cost kept", async () => {
    const { c, a } = await newCase({ urgency: "priority" });
    await giveTo(a.id, P.mark.id);
    const t = await call("post", `/api/v1/org/cases/${c.id}/call-target`, { actor: PAM });
    const callId = `lc_staff_${tag}`;
    const bad = await call("post", `/api/v1/org/cases/${c.id}/calls/${callId}/outcome`, { direction: "sideways", answered: true });
    expect(bad.status).toBe(400);
    expect((await call("post", `/api/v1/org/cases/${c.id}/calls/${callId}/outcome`, { direction: "staff_to_provider", answered: true, cost: { amount: 0.123, currency: "USD" } })).status).toBe(400);
    expect((await call("post", `/api/v1/org/cases/cs_nope/calls/${callId}/outcome`, { direction: "staff_to_provider", answered: true })).status).toBe(404);
    const r = await call("post", `/api/v1/org/cases/${c.id}/calls/${callId}/outcome`, { direction: "staff_to_provider", answered: true, durationSeconds: 95, cost: { amount: 0.12, currency: "USD" } });
    expect(r.status).toBe(204);
    const [row] = await db.select().from(directCaseCallsTable).where(eq(directCaseCallsTable.id, t.body.callTargetId));
    expect(row).toMatchObject({ luchaCallId: callId, status: "completed", answered: true, durationSeconds: 95, costAmount: 0.12, costCurrency: "USD" });
    // A repeat (another key) is the same call: no second set of events.
    expect((await call("post", `/api/v1/org/cases/${c.id}/calls/${callId}/outcome`, { direction: "staff_to_provider", answered: true, durationSeconds: 95 })).status).toBe(204);
    const started = await eventsOf(c.id, "call.started");
    const completed = await eventsOf(c.id, "call.completed");
    expect(started.map((e) => e.data)).toEqual([{ callId, direction: "staff_to_provider" }]);
    expect(completed).toHaveLength(1);
    expect(completed[0].data).toMatchObject({ callId, direction: "staff_to_provider", answered: true, durationSeconds: 95, cost: { amount: 0.12, currency: "USD" } });
    // A second call needs a second target: the used one is not linked again.
    const other = `lc_staff2_${tag}`;
    expect((await call("post", `/api/v1/org/cases/${c.id}/calls/${other}/outcome`, { direction: "staff_to_provider", answered: false })).status).toBe(204);
    const [row2] = await db.select().from(directCaseCallsTable).where(eq(directCaseCallsTable.luchaCallId, other));
    expect(row2.id).not.toBe(t.body.callTargetId);
    expect((await eventsOf(c.id, "call.failed"))[0].data).toMatchObject({ callId: other, answered: false });
    // The same call id cannot change direction.
    expect((await call("post", `/api/v1/org/cases/${c.id}/calls/${callId}/outcome`, { direction: "provider_to_lucha", answered: true })).status).toBe(409);
    noNumbers(await allEventText());
  });

  // ─── Call Lucha ────────────────────────────────────────────────────────────

  it("Call Lucha (day): the job card offers it, Hasi posts /calls signed with the verified number, the provider hears 'Lucha is calling you now'", async () => {
    const { c, a } = await newCase({ urgency: "priority" });
    await giveTo(a.id, P.mark.id);
    await tap(MARK_WA, `dj:view:${a.id}`);
    expect(buttonIds(toWa(MARK_WA).at(-1)!.body)).toEqual([`dj:start:${a.id}`, `dj:prob:${a.id}`, `dj:call:${a.id}`]);
    // Report problem offers it too.
    await tap(MARK_WA, `dj:prob:${a.id}`);
    expect(buttonIds(toWa(MARK_WA).at(-1)!.body)).toEqual([`dj:call:${a.id}`]);
    h.sent = [];
    await tap(MARK_WA, `dj:call:${a.id}`);
    const sent = seen.filter((s) => s.path === CALLS_PATH);
    expect(sent).toHaveLength(1);
    expect(sent[0].signatureOk).toBe(true);
    expect(sent[0].body).toEqual({ requestId: sent[0].idem, caseId: c.id, providerNumber: `+${MARK_WA}`, providerDisplayName: "Mark's Cooling" });
    expect(textsTo(MARK_WA)).toEqual([`📞 Lucha is calling you now about ${a.assignmentNumber}. Please answer your phone.`]);
    const [row] = await db.select().from(directCaseCallsTable).where(eq(directCaseCallsTable.id, sent[0].idem));
    expect(row).toMatchObject({ direction: "provider_to_lucha", status: "started", luchaCallId: `lc_${tag}_${callSeq}`, providerId: P.mark.id });
    expect((await eventsOf(c.id, "call.started"))[0].data).toEqual({ callId: row.luchaCallId, direction: "provider_to_lucha" });
    // Lucha's outcome: answered by Pam.
    expect((await call("post", `/api/v1/org/cases/${c.id}/calls/${row.luchaCallId}/outcome`, { direction: "provider_to_lucha", answered: true, answeredBy: "u-pam", durationSeconds: 61 })).status).toBe(204);
    expect((await eventsOf(c.id, "call.completed"))[0].data).toMatchObject({ callId: row.luchaCallId, direction: "provider_to_lucha", answered: true, durationSeconds: 61 });
    expect((await db.select().from(directCaseCallsTable).where(eq(directCaseCallsTable.id, row.id)))[0]).toMatchObject({ answeredBy: "u-pam", status: "completed" });
    expect(await db.select().from(directCaseStaffActionsTable).where(and(eq(directCaseStaffActionsTable.caseId, c.id), eq(directCaseStaffActionsTable.kind, "call_back")))).toHaveLength(0);
    noNumbers(await allEventText());
  });

  it("Call Lucha (night): Lucha answers 202 and posts 'not answered' at once → one 'Lucha will call you back', a call_back staff action, call.failed", async () => {
    callsMode = "night";
    const { c, a } = await newCase({ urgency: "priority" });
    await giveTo(a.id, P.mark.id);
    await tap(MARK_WA, `dj:call:${a.id}`);
    expect(textsTo(MARK_WA)).toEqual([`Lucha's team cannot take your call right now. They will call you back about ${a.assignmentNumber}.`]);
    const [sa] = await db.select().from(directCaseStaffActionsTable).where(and(eq(directCaseStaffActionsTable.caseId, c.id), eq(directCaseStaffActionsTable.kind, "call_back")));
    expect(sa).toMatchObject({ status: "open", ownerLuchaUserId: "u-pam", assignmentId: a.id });
    expect((await eventsOf(c.id, "staff_action.required"))[0].data).toMatchObject({ staffActionId: sa.id, kind: "call_back", forLuchaUserId: "u-pam" });
    const failed = await eventsOf(c.id, "call.failed");
    expect(failed[0].data).toMatchObject({ direction: "provider_to_lucha", answered: false });
    // The request row got Lucha's call id (the outcome came before the 202).
    const rows = await db.select().from(directCaseCallsTable).where(and(eq(directCaseCallsTable.caseId, c.id), eq(directCaseCallsTable.direction, "provider_to_lucha")));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: "failed", answered: false, luchaCallId: failed[0].data && (failed[0].data as { callId: string }).callId });
    expect(rows[0].providerToldAt).toBeTruthy();
    // A call that gets through later resolves the call-back.
    callsMode = "day";
    h.sent = [];
    await tap(MARK_WA, `dj:call:${a.id}`);
    const later = (await db.select().from(directCaseCallsTable).where(and(eq(directCaseCallsTable.caseId, c.id), eq(directCaseCallsTable.status, "started"))))[0];
    expect((await call("post", `/api/v1/org/cases/${c.id}/calls/${later.luchaCallId}/outcome`, { direction: "provider_to_lucha", answered: true, answeredBy: "u-olga" })).status).toBe(204);
    expect((await db.select().from(directCaseStaffActionsTable).where(eq(directCaseStaffActionsTable.id, sa.id)))[0]).toMatchObject({ status: "resolved", outcome: "talked" });
  });

  it("Call Lucha: Lucha's 3-per-hour limit and an unverified provider get a clear WhatsApp answer; the portal endpoint answers the same way", async () => {
    const { a } = await newCase({ urgency: "priority" });
    await giveTo(a.id, P.mark.id);
    callsMode = "limit";
    await tap(MARK_WA, `dj:call:${a.id}`);
    expect(textsTo(MARK_WA).at(-1)).toBe(`Lucha cannot take more calls about ${a.assignmentNumber} this hour. Please write here instead.`);

    const second = await newCase({ urgency: "priority" });
    await giveTo(second.a.id, P.unv.id);
    seen.length = 0;
    await tap(UNV_WA, `dj:call:${second.a.id}`);
    expect(textsTo(UNV_WA).at(-1)).toMatch(/^Lucha calls only a confirmed WhatsApp number/);
    expect(seen).toHaveLength(0);
    // Another provider cannot call about this job.
    const bearer = providerBearer({ accountId: `acct-${P.ruiz.id}`, email: `${P.ruiz.id}@test.invalid`, providerId: P.ruiz.id });
    const other = await request(app).post(`/api/provider/direct/assignments/${second.a.id}/call-lucha`).set("Authorization", `Bearer ${bearer}`);
    expect([other.status, other.body.code]).toEqual([404, "not_found"]);
  });

  // ─── Night calls consent ───────────────────────────────────────────────────

  it("night calls: the provider turns them off and on on WhatsApp or in the provider API (audited)", async () => {
    await say(OPT_WA, "night calls on");
    expect(textsTo(OPT_WA).at(-1)).toMatch(/^🌙 Night calls are ON/);
    expect((await db.select().from(providerProfilesTable).where(eq(providerProfilesTable.id, P.opt.id)))[0].nightCallsAt).toBeTruthy();
    await say(OPT_WA, "Night calls off");
    expect(textsTo(OPT_WA).at(-1)).toBe("Night calls are OFF. You still get new jobs here on WhatsApp.");
    expect((await db.select().from(providerProfilesTable).where(eq(providerProfilesTable.id, P.opt.id)))[0].nightCallsAt).toBeNull();
    // Spanish and an unverified number.
    await say(UNV_WA, "llamadas de noche no");
    await say(UNV_WA, "night calls on");
    expect(textsTo(UNV_WA).at(-1)).toMatch(/^Your WhatsApp number is not confirmed yet/);
    const bearer = providerBearer({ accountId: `acct-${P.opt.id}`, email: `${P.opt.id}@test.invalid`, providerId: P.opt.id });
    const get = await request(app).get("/api/provider/direct/night-calls").set("Authorization", `Bearer ${bearer}`);
    expect(get.body).toMatchObject({ nightCalls: false, numberVerified: true });
    const bad = await request(app).put("/api/provider/direct/night-calls").set("Authorization", `Bearer ${bearer}`).send({ enabled: "yes" });
    expect(bad.status).toBe(400);
    const audits = await pool.query("SELECT action FROM audit_logs WHERE entity_id = $1 ORDER BY created_at", [P.opt.id]);
    expect(audits.rows.map((x: { action: string }) => x.action)).toEqual(["night_calls_on", "night_calls_off"]);
  });

  // ─── Night dispatch ────────────────────────────────────────────────────────

  it("night dispatch: decline → no answer → accept assigns through the real accept path within 3 s; WhatsApp job card; opted-out and unverified never dialled", async () => {
    const { c, a } = await newCase({ preferredProviderId: P.ruiz.id });
    // Not ready during the day: a window that does not contain now dials nobody.
    windowNotNow();
    expect(await nightDispatchTick(new Date(), { orgId: ORG })).toEqual({ dialed: 0, exhausted: 0 });
    allNight();

    expect((await nightDispatchTick(new Date(), { orgId: ORG })).dialed).toBe(1);
    expect(await nightDispatchTick(new Date(), { orgId: ORG })).toEqual({ dialed: 0, exhausted: 0 }); // one live call per case
    let tries = await attempts(a.id);
    expect(tries.map((x) => [x.providerId, x.status, x.attempt])).toEqual([[P.ruiz.id, "dialing", 1]]);
    expect(dispatched()[0]).toMatchObject({
      idem: tries[0].id, signatureOk: true,
      body: { caseId: c.id, attemptId: tries[0].id, providerNumber: `+${RUIZ_WA}`, language: "es", trade: "plumbing", area: "noord" },
    });
    expect((await eventsOf(c.id, "offer.sent"))[0].data).toEqual({ providerDisplayName: "Ruiz Plumbing", channel: "call" });

    // 2 = decline → the next provider at once (Ana: area fit; Papiamento → Spanish voice).
    const d1 = await dispatchOutcome(c.id, tries[0].id, { result: "decline", durationSeconds: 14 });
    expect([d1.status, d1.body]).toEqual([200, {}]);
    await nightDispatchIdle();
    tries = await attempts(a.id);
    expect(tries.map((x) => [x.providerId, x.status, x.result])).toEqual([[P.ruiz.id, "done", "decline"], [P.ana.id, "dialing", null]]);
    expect(dispatched()[1].body).toMatchObject({ providerNumber: `+${ANA_WA}`, language: "es" });

    const d2 = await dispatchOutcome(c.id, tries[1].id, { result: "no_answer", durationSeconds: 50 });
    expect(d2.status).toBe(200);
    await nightDispatchIdle();
    tries = await attempts(a.id);
    expect(tries[2]).toMatchObject({ providerId: P.mark.id, status: "dialing", attempt: 3 });
    expect(dispatched()[2].body).toMatchObject({ providerNumber: `+${MARK_WA}`, language: "en" });

    // 1 = accept: the real accept path, answered within 3 s.
    h.sent = [];
    const t0 = Date.now();
    const acc = await dispatchOutcome(c.id, tries[2].id, { result: "accept", durationSeconds: 31 });
    expect(Date.now() - t0).toBeLessThan(3000);
    expect([acc.status, acc.body]).toEqual([200, { accepted: true }]);
    const v = await visit(a.id);
    expect([v.status, v.assignedProviderId]).toEqual(["accepted", P.mark.id]);
    const invites = await db.select().from(directAssignmentInvitesTable).where(eq(directAssignmentInvitesTable.assignmentId, a.id));
    expect(invites.map((i) => [i.providerId, i.status])).toEqual([[P.mark.id, "accepted"]]);
    const audit = await db.select().from(directAssignmentAuditTable).where(eq(directAssignmentAuditTable.assignmentId, a.id));
    expect(audit.map((x) => x.action)).toEqual(expect.arrayContaining(["night_dispatch_invite", "accept"]));
    expect(audit.find((x) => x.action === "accept")).toMatchObject({ actor: P.mark.id, actorRole: "provider" });
    await nightDispatchIdle();
    // The job card with the place, as after a normal accept.
    const card = toWa(MARK_WA).at(-1)!.body;
    expect(textOf(card)).toContain("🏠 Safir 4, Noord");
    expect(buttonIds(card)).toEqual([`dj:start:${a.id}`, `dj:prob:${a.id}`, `dj:call:${a.id}`]);
    // Events: results, offers and provider.confirmed via night_call.
    expect((await eventsOf(c.id, "dispatch_call.result")).map((e) => (e.data as { result: string }).result)).toEqual(["decline", "no_answer", "accept"]);
    expect((await eventsOf(c.id, "offer.declined"))[0].data).toEqual({ providerDisplayName: "Ruiz Plumbing", channel: "call" });
    expect((await eventsOf(c.id, "offer.expired"))[0].data).toEqual({ providerDisplayName: "Ana Fix", channel: "call", reason: "no_answer" });
    expect((await eventsOf(c.id, "provider.confirmed"))[0].data).toEqual({ providerId: P.mark.id, providerDisplayName: "Mark's Cooling", via: "night_call" });
    // Nobody else is called; opted-out and unverified providers never were.
    expect(await nightDispatchTick(new Date(), { orgId: ORG })).toEqual({ dialed: 0, exhausted: 0 });
    const numbers = dispatched().map((s) => s.body.providerNumber);
    expect(numbers).toEqual([`+${RUIZ_WA}`, `+${ANA_WA}`, `+${MARK_WA}`]);
    // The cost may come later on its own; the same accept again gets the same answer.
    const cost = await dispatchOutcome(c.id, tries[2].id, { cost: { amount: 0.18, currency: "USD" } });
    expect([cost.status, cost.body]).toEqual([200, { accepted: true }]);
    expect((await attempts(a.id))[2]).toMatchObject({ costAmount: 0.18, costCurrency: "USD", accepted: true, durationSeconds: 31 });
    expect((await dispatchOutcome(c.id, tries[2].id, { result: "accept" })).body).toEqual({ accepted: true });
    expect((await dispatchOutcome(c.id, tries[2].id, { result: "decline" })).status).toBe(409);
    expect((await dispatchOutcome(c.id, "dc_nope", { result: "accept" })).status).toBe(404);
    noNumbers(await allEventText());
  });

  it("night dispatch race: someone else already has the job → accepted:false, nothing changes, the provider hears it on WhatsApp too", async () => {
    // Mark is on an urgent job now: he is not called.
    const { c, a } = await newCase();
    expect((await nightDispatchTick(new Date(), { orgId: ORG })).dialed).toBe(1);
    const [first] = await attempts(a.id);
    expect(first.providerId).toBe(P.ana.id);
    // Meanwhile the job went to another provider (an admin invite accepted on WhatsApp).
    await giveTo(a.id, P.ruiz.id);
    h.sent = [];
    const r = await dispatchOutcome(c.id, first.id, { result: "accept" });
    expect([r.status, r.body]).toEqual([200, { accepted: false }]);
    const v = await visit(a.id);
    expect([v.status, v.assignedProviderId]).toEqual(["accepted", P.ruiz.id]);
    await nightDispatchIdle();
    expect(textsTo(ANA_WA).at(-1)).toBe(`${a.assignmentNumber}: danki. Un otro persona a tuma e trabou aki caba.`);
    expect((await eventsOf(c.id, "offer.withdrawn"))[0].data).toEqual({ providerDisplayName: "Ana Fix", channel: "call", reason: "taken" });
    expect((await attempts(a.id))[0]).toMatchObject({ result: "accept", accepted: false });
    expect(await nightDispatchTick(new Date(), { orgId: ORG })).toEqual({ dialed: 0, exhausted: 0 });
  });

  it("night dispatch exhausted: everyone declines or does not answer → escalation.raised dispatch_exhausted, admin bell and WhatsApp, no call to Lucha staff", async () => {
    // Mark and Ruiz are on urgent jobs now; Ana is the only one left.
    const { c, a } = await newCase();
    expect((await nightDispatchTick(new Date(), { orgId: ORG })).dialed).toBe(1);
    const [only] = await attempts(a.id);
    expect(only.providerId).toBe(P.ana.id);
    h.sent = [];
    expect((await dispatchOutcome(c.id, only.id, { result: "voicemail" })).status).toBe(200);
    await nightDispatchIdle();
    const esc = await eventsOf(c.id, "escalation.raised");
    expect(esc.map((e) => e.data)).toEqual([{ reason: "dispatch_exhausted", visitId: a.id, called: 1 }]);
    const bell = await pool.query("SELECT title, body FROM notifications WHERE event_key = $1", [`night-dispatch-exhausted:${a.id}`]);
    expect(bell.rows[0].title).toBe("Night calls: nobody took the job");
    expect(toWa(ADMIN_WA)).toHaveLength(1); // template: the admin has not written in 24 h
    expect(toWa(ADMIN_WA)[0].body.type).toBe("template");
    // Nobody at Lucha is called; the case stays open (not blocked) for the morning.
    expect(dispatched().map((s) => s.body.providerNumber)).toEqual([`+${ANA_WA}`]);
    expect(seen.filter((s) => s.path === CALLS_PATH)).toHaveLength(0);
    expect((await db.select().from(directCasesTable).where(eq(directCasesTable.id, c.id)))[0].blockedReason).toBeNull();
    expect((await visit(a.id)).status).toBe("draft");
    expect(await nightDispatchTick(new Date(), { orgId: ORG })).toEqual({ dialed: 0, exhausted: 0 });
    expect(await eventsOf(c.id, "escalation.raised")).toHaveLength(1);
  });

  it("night dispatch: daytime and earlier-in-the-day visits, routine cases and Lucha refusing a call are never (re)dialled", async () => {
    // Free Mark and Ruiz so candidates exist.
    await pool.query("UPDATE direct_assignments SET status = 'admin_approved' WHERE client_org_id = $1 AND status = 'accepted'", [ORG]);
    windowNotNow();
    const day = await newCase();
    expect(await nightDispatchTick(new Date(), { orgId: ORG })).toEqual({ dialed: 0, exhausted: 0 });
    // The window opens one minute ago, but the visit was made before it: still not dialled.
    const m = arubaMinutes(new Date());
    const f = (x: number) => `${String(Math.floor(((x + 1440) % 1440) / 60)).padStart(2, "0")}:${String(((x + 1440) % 1440) % 60).padStart(2, "0")}`;
    process.env.NIGHT_DISPATCH_HOURS = `${f(m - 1)}-${f(m + 120)}`;
    await db.update(directAssignmentsTable).set({ createdAt: new Date(Date.now() - 10 * 60_000) }).where(eq(directAssignmentsTable.id, day.a.id));
    const routine = await newCase({ urgency: "routine" });
    expect(await nightDispatchTick(new Date(), { orgId: ORG })).toEqual({ dialed: 0, exhausted: 0 });
    expect(await attempts(day.a.id)).toHaveLength(0);
    expect(await attempts(routine.a.id)).toHaveLength(0);

    // Lucha refuses the call (e.g. outside its window): stop, tell Hasi admins, never redial.
    allNight();
    dispatchMode = "refuse";
    const refused = await newCase();
    expect((await nightDispatchTick(new Date(), { orgId: ORG })).dialed).toBe(0);
    expect((await attempts(refused.a.id)).map((x) => x.status)).toEqual(["refused"]);
    const bell = await pool.query("SELECT body FROM notifications WHERE event_key = $1", [`night-dispatch-refused:${refused.a.id}`]);
    expect(bell.rows[0].body).toContain("HTTP 409");
    dispatchMode = "ok";
    await nightDispatchTick(new Date(), { orgId: ORG });
    expect(await attempts(refused.a.id)).toHaveLength(1);
    expect(await eventsOf(refused.c.id, "offer.sent")).toHaveLength(0);
    // The daytime case of this test was not dialled by the all-night run either (made before tonight's start… here: today).
    expect(dispatched().every((s) => s.body.caseId !== routine.c.id)).toBe(true);
  });
});
