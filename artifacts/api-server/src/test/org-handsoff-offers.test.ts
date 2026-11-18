/**
 * Hands-off offers (Michael, 17 Nov 2026, part 1): per organization, Hasi offers a case's draft visit to
 * one provider at a time through the admin invite path (WhatsApp job card with Accept / Decline), moves on
 * after a decline or a timeout, stops on an accept, and raises dispatch_exhausted with a staff action for
 * Lucha's property manager when nobody is left. WhatsApp runs through the real front door and bot with the
 * harness fakes (nothing leaves the machine; numbers 2975550801–812).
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
import { issueOrgKey, signOrgRequest } from "../lib/orgApi.js";
import { signToken } from "../lib/auth.js";
import { setCallsFetcherForTests } from "../lib/orgCalls.js";
import { arubaMinutes, nightDispatchIdle, nightDispatchTick, recordDispatchOutcome } from "../lib/orgNightDispatch.js";
import { HANDS_OFF_NOTICE, handsOffTick, offerFromProposal } from "../lib/orgHandsOff.js";
import { syncCase } from "../lib/orgCaseSync.js";
import { providerBearer } from "../lib/whatsapp/internalApi.js";
import { getFrontDoor } from "../lib/whatsapp/service.js";
import { handleHasiPayload } from "../lib/whatsapp/bot/index.js";
import type { WaPayload } from "../lib/whatsapp/frontDoor.js";
import { buttonIds, configure, h, inbound, startHarness, stopHarness, textOf } from "./whatsapp/harness.js";

const tag = Math.random().toString(36).slice(2, 10);
const ORG = `hof-org-${tag}`, HOME = `hof-home-${tag}`, EXT = `9c8b7a6d-${tag}`;
const ANA_WA = "2975550801", MARK_WA = "2975550802", RUIZ_WA = "2975550803", UNV_WA = "2975550804";
const NUMBERS = [ANA_WA, MARK_WA, RUIZ_WA, UNV_WA];
const P = {
  ana: { id: `hof-ana-${tag}`, name: "Ana Fix", wa: ANA_WA, lang: "en", verified: true },
  mark: { id: `hof-mark-${tag}`, name: "Mark's Cooling", wa: MARK_WA, lang: "en", verified: true },
  ruiz: { id: `hof-ruiz-${tag}`, name: "Ruiz Plumbing", wa: RUIZ_WA, lang: "es", verified: true },
  unv: { id: `hof-unv-${tag}`, name: "Aaron Unverified", wa: UNV_WA, lang: "en", verified: false },
};
const PROVIDERS = Object.values(P);
const STAFF = [
  { luchaUserId: "u-pam", name: "Pam Lee", phone: "+2975550811", role: "property_manager", homes: [EXT], canApproveEntry: true, canVerify: true, canConfirmPrice: true },
  { luchaUserId: "u-olga", name: "Olga Ruiz", phone: "+2975550812", role: "operations_manager", homes: [EXT], canApproveEntry: true, canVerify: true, canConfirmPrice: true },
];
const pam = { luchaUserId: "u-pam", displayName: "Pam" };
const MIN = 60_000, H = 60 * MIN;
let apiKey = "", sign = { id: "", secret: "" };
let n = 0;

const admin = { authorization: `Bearer ${signToken({ sub: `hof-admin-${tag}`, role: "admin", email: `hof-admin-${tag}@test.invalid` }, 600)}` };
const staffUser = { authorization: `Bearer ${signToken({ sub: `hof-staff-${tag}`, role: "staff", email: `hof-staff-${tag}@test.invalid` }, 600)}` };

async function call(method: "get" | "post" | "put", path: string, body?: unknown) {
  const raw = body === undefined ? "" : JSON.stringify(body);
  const key = method === "get" ? undefined : `h-${tag}-${++n}`;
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
const toWa = (wa: string) => h.sent.filter((s) => s.to === wa);
/** The WhatsApp job card with Accept / Decline for this visit (the invite's mirror is fire-and-forget). */
async function offerCard(wa: string, visitId: string) {
  for (let i = 0; i < 100; i++) {
    const card = toWa(wa).find((s) => buttonIds(s.body).includes(`dj:acc:${visitId}`));
    if (card) return card.body;
    await new Promise((r) => setTimeout(r, 30));
  }
  return null;
}
const settle = () => new Promise((r) => setTimeout(r, 250));

// ─── Helpers ─────────────────────────────────────────────────────────────────
async function newCase(over: Record<string, unknown> = {}) {
  const r = await call("post", "/api/v1/org/cases", {
    luchaCaseId: `wo-${tag}-${++n}`, luchaPropertyId: EXT, title: "Kitchen tap leaking", description: "The kitchen tap drips all the time",
    trade: "plumbing", area: "noord", urgency: "priority", reportedAt: new Date().toISOString(), createdBy: { luchaUserId: "u-pam", displayName: "Pam Lee" }, ...over,
  });
  expect(r.status).toBe(201);
  const [c] = await db.select().from(directCasesTable).where(eq(directCasesTable.id, r.body.caseId));
  const [a] = await db.select().from(directAssignmentsTable).where(eq(directAssignmentsTable.caseId, c.id));
  return { c, a };
}
const visit = async (id: string) => (await db.select().from(directAssignmentsTable).where(eq(directAssignmentsTable.id, id)))[0];
const visitsOf = async (caseId: string) => db.select().from(directAssignmentsTable).where(eq(directAssignmentsTable.caseId, caseId)).orderBy(directAssignmentsTable.createdAt);
const invitesOf = async (id: string) => db.select().from(directAssignmentInvitesTable).where(eq(directAssignmentInvitesTable.assignmentId, id)).orderBy(directAssignmentInvitesTable.invitedAt);
const eventsOf = async (caseId: string, type?: string) => db.select().from(directCaseEventsTable)
  .where(and(eq(directCaseEventsTable.caseId, caseId), ...(type ? [eq(directCaseEventsTable.type, type)] : []))).orderBy(directCaseEventsTable.sequence);
const offerTrail = async (caseId: string) => (await eventsOf(caseId)).filter((e) => e.type.startsWith("offer."))
  .map((e) => [e.type, (e.data as { providerDisplayName?: string }).providerDisplayName, (e.data as { reason?: string }).reason ?? null]);
const tick = (at = Date.now()) => handsOffTick(new Date(at), { orgId: ORG });
async function giveTo(visitId: string, providerId: string, status = "accepted") {
  await db.update(directAssignmentsTable).set({ status, assignedProviderId: providerId }).where(eq(directAssignmentsTable.id, visitId));
  await db.insert(directAssignmentInvitesTable).values({ id: `hof-inv-${visitId}-${providerId}`.slice(0, 90), assignmentId: visitId, providerId, status: "accepted" });
}
const bearerOf = (p: { id: string }) => providerBearer({ accountId: `acct-${p.id}`, email: `${p.id}@test.invalid`, providerId: p.id });
const acceptAs = (p: { id: string }, visitId: string) => request(app).post(`/api/provider/direct/assignments/${visitId}/accept`).set("authorization", `Bearer ${bearerOf(p)}`).send({});
const setHandsOff = (on: boolean) => db.update(directClientOrganizationsTable).set({ handsOff: on }).where(eq(directClientOrganizationsTable.id, ORG));
const fmt = (x: number) => `${String(Math.floor(((x + 1440) % 1440) / 60)).padStart(2, "0")}:${String(((x + 1440) % 1440) % 60).padStart(2, "0")}`;
/** Daytime for the next ten hours: the night window starts ten hours from now. */
const day = () => { const m = arubaMinutes(new Date()); process.env.NIGHT_DISPATCH_HOURS = `${fmt(m + 600)}-${fmt(m + 660)}`; };
const allNight = () => { process.env.NIGHT_DISPATCH_HOURS = "00:00-00:00"; };

describe("hands-off offers (automatic daytime offers on WhatsApp)", () => {
  beforeAll(async () => {
    await startHarness();
    configure(false);
    setCallsFetcherForTests((async () => new Response(null, { status: 202 })) as unknown as typeof fetch);
    for (const wa of NUMBERS) {
      for (const t of ["wa_contacts", "wa_messages", "wa_router_assignments", "wa_router_menus", "wa_router_held"]) await pool.query(`DELETE FROM ${t} WHERE wa_id = $1`, [wa]);
    }
    await pool.query("UPDATE provider_profiles SET whatsapp = NULL, whatsapp_verified_number = NULL WHERE regexp_replace(coalesce(whatsapp, ''), '\\D', '', 'g') = ANY($1) OR whatsapp_verified_number = ANY($1)", [[...NUMBERS, ...NUMBERS.map((x) => x.slice(3))]]);
    await db.insert(directClientOrganizationsTable).values({ id: ORG, name: "Lucha Hands-off Test", financeEmail: `${ORG}@test.invalid`, integrationBaseUrl: "https://lucha.test" });
    await db.insert(luchaPropertiesTable).values({ id: HOME, name: "Safir 4", address: "Safir 4, Noord", createdBy: "test" });
    await db.insert(directClientOrgPropertiesTable).values({ id: `hof-rel-${tag}`, clientOrgId: ORG, luchaPropertyId: HOME, enabled: true, externalPropertyId: EXT });
    for (const p of PROVIDERS) {
      await db.insert(providerAccountsTable).values({ id: `acct-${p.id}`, email: `${p.id}@test.invalid` });
      await db.insert(providerProfilesTable).values({
        id: p.id, accountId: `acct-${p.id}`, displayName: p.name, email: `${p.id}@test.invalid`, status: "active", hasDirectApproved: true,
        whatsapp: `+${p.wa}`, whatsappVerifiedNumber: p.verified ? p.wa : null, nightCallsAt: new Date(),
      });
      await db.insert(directClientOrgProvidersTable).values({ id: `hof-op-${p.id}`, clientOrgId: ORG, providerId: p.id, enabled: true });
      await pool.query(
        `INSERT INTO wa_contacts (wa_id, provider_id, language, last_inbound_at, provider_alerts_opt_in, state, profile_name) VALUES ($1, $2, $3, now(), now(), '{"langSet":true}'::jsonb, $4)`,
        [p.wa, p.id, p.lang, p.name]);
    }
    // Ana serves Noord: the area ranks her first when nothing else decides.
    await pool.query("INSERT INTO provider_areas (id, provider_id, area_id) VALUES ($1, $2, 'area-002')", [`hof-area-${tag}`, P.ana.id]);
    apiKey = (await issueOrgKey(ORG, "api_key", "test")).secret;
    const s = await issueOrgKey(ORG, "lucha_signing", "test"); sign = { id: s.id, secret: s.secret };
    await issueOrgKey(ORG, "hasi_signing", "test");
    expect((await call("put", "/api/v1/org/staff", { version: 1, staff: STAFF })).status).toBe(200);
  });

  beforeEach(async () => {
    h.sent = []; configure(false); day();
    for (const k of ["HANDS_OFF_OFFER_MINUTES_URGENT", "HANDS_OFF_OFFER_MINUTES_PRIORITY", "HANDS_OFF_OFFER_MINUTES_ROUTINE", "HANDS_OFF_MAX_OFFERS"]) delete process.env[k];
    // Each test starts clean: earlier jobs no longer count as open work, past trade jobs or live offers.
    await pool.query("UPDATE direct_cases SET cancelled_at = now() WHERE org_id = $1 AND cancelled_at IS NULL", [ORG]);
    await pool.query("UPDATE direct_assignments SET status = 'cancelled' WHERE client_org_id = $1 AND status <> 'cancelled'", [ORG]);
    await setHandsOff(true);
  });

  afterAll(async () => {
    setCallsFetcherForTests();
    delete process.env.NIGHT_DISPATCH_HOURS;
    await nightDispatchIdle();
    await settle();
    const jobs = (await db.select({ id: directAssignmentsTable.id }).from(directAssignmentsTable).where(eq(directAssignmentsTable.clientOrgId, ORG))).map((r) => r.id);
    const cases = (await db.select({ id: directCasesTable.id }).from(directCasesTable).where(eq(directCasesTable.orgId, ORG))).map((r) => r.id);
    const acts = (await db.select({ id: directCaseStaffActionsTable.id }).from(directCaseStaffActionsTable).where(eq(directCaseStaffActionsTable.orgId, ORG))).map((r) => r.id);
    const pids = PROVIDERS.map((p) => p.id);
    for (const t of ["direct_case_calls", "direct_case_staff_actions", "ai_coordination_requests", "ai_coordination_proposals"]) {
      await pool.query(`DELETE FROM ${t} WHERE org_id = $1`, [ORG]).catch(() => {});
    }
    if (jobs.length) {
      await pool.query("DELETE FROM job_conversation_participants WHERE conversation_id IN (SELECT id FROM job_conversations WHERE direct_assignment_id = ANY($1))", [jobs]).catch(() => {});
      await pool.query("DELETE FROM job_messages WHERE conversation_id IN (SELECT id FROM job_conversations WHERE direct_assignment_id = ANY($1))", [jobs]).catch(() => {});
      await pool.query("DELETE FROM job_conversations WHERE direct_assignment_id = ANY($1)", [jobs]).catch(() => {});
      for (const t of ["direct_assignment_audit", "direct_assignment_media", "direct_assignment_invites", "job_property_access_grants"]) {
        await pool.query(`DELETE FROM ${t} WHERE assignment_id = ANY($1)`, [jobs]).catch(() => {});
      }
      await db.delete(directAssignmentsTable).where(inArray(directAssignmentsTable.id, jobs)).catch(() => {});
    }
    await pool.query("DELETE FROM notifications WHERE event_key LIKE ANY($1)", [[...jobs, ...cases, ...acts, ORG, ...pids].map((j) => `%${j}%`)]).catch(() => {});
    await pool.query("DELETE FROM notifications WHERE recipient_id = ANY($1)", [pids]).catch(() => {});
    await pool.query("DELETE FROM audit_logs WHERE entity_id = ANY($1)", [[ORG, ...pids]]).catch(() => {});
    for (const wa of NUMBERS) {
      for (const t of ["wa_contacts", "wa_messages", "wa_router_assignments", "wa_router_menus", "wa_router_held"]) await pool.query(`DELETE FROM ${t} WHERE wa_id = $1`, [wa]).catch(() => {});
    }
    for (const t of ["direct_cases", "org_staff_members", "org_idempotency_keys", "org_request_signatures", "org_api_keys"]) {
      await pool.query(`DELETE FROM ${t} WHERE org_id = $1`, [ORG]).catch(() => {});
    }
    await pool.query("DELETE FROM provider_areas WHERE provider_id = ANY($1)", [pids]).catch(() => {});
    await db.delete(directClientOrgProvidersTable).where(eq(directClientOrgProvidersTable.clientOrgId, ORG)).catch(() => {});
    await db.delete(directClientOrgPropertiesTable).where(eq(directClientOrgPropertiesTable.clientOrgId, ORG)).catch(() => {});
    await db.delete(luchaPropertiesTable).where(eq(luchaPropertiesTable.id, HOME)).catch(() => {});
    await db.delete(providerProfilesTable).where(inArray(providerProfilesTable.id, pids)).catch(() => {});
    await db.delete(providerAccountsTable).where(inArray(providerAccountsTable.id, pids.map((p) => `acct-${p}`))).catch(() => {});
    await db.delete(directClientOrganizationsTable).where(eq(directClientOrganizationsTable.id, ORG)).catch(() => {});
    await stopHarness();
  });

  it("switch off: nothing is offered (drafts wait for a Hasi admin as before); the admin switch is admins only and boolean", async () => {
    await setHandsOff(false);
    const { c, a } = await newCase({ urgency: "urgent" });
    expect(await tick()).toEqual({ offered: 0, expired: 0, exhausted: 0 });
    expect(await tick(Date.now() + 5 * H)).toEqual({ offered: 0, expired: 0, exhausted: 0 });
    expect((await visit(a.id)).status).toBe("draft");
    expect(await invitesOf(a.id)).toHaveLength(0);
    expect(await offerTrail(c.id)).toEqual([]);
    await settle();
    expect(h.sent).toHaveLength(0);

    const path = `/api/admin/direct/client-orgs/${ORG}`;
    expect((await request(app).patch(path).set(staffUser).send({ handsOff: true })).status).toBe(403);
    expect((await request(app).patch(path).set(admin).send({ handsOff: "yes" })).status).toBe(400);
    const on = await request(app).patch(path).set(admin).send({ handsOff: true });
    expect([on.status, on.body.handsOff]).toEqual([200, true]);
    const audit = await pool.query("SELECT description FROM audit_logs WHERE entity_id = $1 AND action = 'update_direct_client_org' ORDER BY created_at DESC LIMIT 1", [ORG]);
    expect(audit.rows[0].description).toContain("hands-off offers: on");
    // Switched on, the same draft is offered at the next tick.
    expect((await tick()).offered).toBe(1);
    expect((await visit(a.id)).status).toBe("invited");
  });

  it("a new case is offered to the best provider only, through the admin invite path, with the WhatsApp job card", async () => {
    const { c, a } = await newCase();
    expect(await tick()).toEqual({ offered: 1, expired: 0, exhausted: 0 });
    const v = await visit(a.id);
    expect([v.status, v.assignedProviderId]).toEqual(["invited", P.ana.id]);
    expect((await invitesOf(a.id)).map((i) => [i.providerId, i.status])).toEqual([[P.ana.id, "invited"]]);
    const audit = await db.select().from(directAssignmentAuditTable).where(eq(directAssignmentAuditTable.assignmentId, a.id));
    expect(audit.find((x) => x.action === "invite_providers")).toMatchObject({ actor: "system:hands_off", actorRole: "system" });
    const [sent] = await eventsOf(c.id, "offer.sent");
    expect(sent.data).toEqual({ providerDisplayName: "Ana Fix", channel: "whatsapp", visitId: a.id, providerId: P.ana.id });
    // The provider's bell and the WhatsApp job card with Accept / Decline (the same as an admin invite).
    const card = await offerCard(ANA_WA, a.id);
    expect(card && buttonIds(card)).toEqual([`dj:acc:${a.id}`, `dj:dec:${a.id}`]);
    const bell = await pool.query("SELECT title FROM notifications WHERE event_key = $1", [`direct:${a.id}:invite:${P.ana.id}`]);
    expect(bell.rows[0].title).toBe("New Hasi Direct Assignment");
    // One at a time: nobody else gets it while Ana's offer is live; an unverified number never does.
    expect(await tick()).toEqual({ offered: 0, expired: 0, exhausted: 0 });
    await settle();
    expect([...toWa(MARK_WA), ...toWa(RUIZ_WA), ...toWa(UNV_WA)]).toHaveLength(0);

    // Lucha's preferred provider comes first.
    const pref = await newCase({ preferredProviderId: P.ruiz.id });
    await tick();
    expect((await visit(pref.a.id)).assignedProviderId).toBe(P.ruiz.id);
    // A draft a Hasi admin invited by hand is left alone.
    const manual = await newCase();
    expect((await request(app).post(`/api/admin/direct/assignments/${manual.a.id}/invite`).set(admin).send({ providerIds: [P.mark.id] })).status).toBe(200);
    await tick(Date.now() + 5 * H);
    expect((await invitesOf(manual.a.id)).map((i) => [i.providerId, i.status])).toEqual([[P.mark.id, "invited"]]);
    expect(await offerTrail(manual.c.id)).toEqual([]);
  });

  it("decline on WhatsApp → offer.declined and the next provider gets it", async () => {
    const { c, a } = await newCase();
    await tick();
    expect(await offerCard(ANA_WA, a.id)).not.toBeNull();
    await tap(ANA_WA, `dj:dec:${a.id}`);
    await tap(ANA_WA, "djr:busy");
    expect((await visit(a.id)).status).toBe("declined");
    expect(await tick()).toEqual({ offered: 1, expired: 0, exhausted: 0 });
    const v = await visit(a.id);
    expect([v.status, v.assignedProviderId]).toEqual(["invited", P.mark.id]);
    expect((await invitesOf(a.id)).map((i) => [i.providerId, i.status])).toEqual([[P.ana.id, "declined"], [P.mark.id, "invited"]]);
    expect(await offerTrail(c.id)).toEqual([
      ["offer.sent", "Ana Fix", null], ["offer.declined", "Ana Fix", null], ["offer.sent", "Mark's Cooling", null],
    ]);
    expect(await offerCard(MARK_WA, a.id)).not.toBeNull();
  });

  it("no answer in time → the offer is withdrawn (admin remove-invite path) and the next provider gets it; timeouts per urgency", async () => {
    const urgent = await newCase({ urgency: "urgent" });
    const t0 = Date.now();
    await tick(t0);
    expect((await visit(urgent.a.id)).assignedProviderId).toBe(P.ana.id);
    expect(await tick(t0 + 14 * MIN)).toEqual({ offered: 0, expired: 0, exhausted: 0 });
    h.sent = [];
    expect(await tick(t0 + 16 * MIN)).toEqual({ offered: 1, expired: 1, exhausted: 0 });
    const v = await visit(urgent.a.id);
    expect([v.status, v.assignedProviderId]).toEqual(["invited", P.mark.id]);
    expect((await invitesOf(urgent.a.id)).map((i) => [i.providerId, i.status])).toEqual([[P.mark.id, "invited"]]);
    expect(await offerTrail(urgent.c.id)).toEqual([
      ["offer.sent", "Ana Fix", null], ["offer.expired", "Ana Fix", "no_answer"], ["offer.sent", "Mark's Cooling", null],
    ]);
    const audit = await db.select().from(directAssignmentAuditTable).where(and(eq(directAssignmentAuditTable.assignmentId, urgent.a.id), eq(directAssignmentAuditTable.action, "remove_invite")));
    expect(audit[0]).toMatchObject({ actor: "system:hands_off", actorRole: "system" });
    // Ana is told (inside the 24-hour window); her old card no longer works and her chat carries on.
    expect(toWa(ANA_WA).map((s) => textOf(s.body))).toContain(`${urgent.a.assignmentNumber}: That job is not open for you anymore.`);
    h.sent = [];
    await tap(ANA_WA, `dj:acc:${urgent.a.id}`);
    expect(toWa(ANA_WA).map((s) => textOf(s.body))).toContain("That job is not open for you anymore.");
    expect((await visit(urgent.a.id)).assignedProviderId).toBe(P.mark.id);

    // Routine: four hours by default; the settings change it. (The urgent case is cancelled first: its
    // offer to Mark is then recorded as withdrawn, not expired.)
    expect((await call("post", `/api/v1/org/cases/${urgent.c.id}/cancel`, { reason: "The guest fixed it", actor: pam })).status).toBe(200);
    const routine = await newCase({ urgency: "routine" });
    await tick(t0);
    expect((await offerTrail(urgent.c.id)).at(-1)).toEqual(["offer.withdrawn", "Mark's Cooling", "cancelled"]);
    expect(await tick(t0 + 3 * H + 55 * MIN)).toMatchObject({ expired: 0 });
    expect(await tick(t0 + 4 * H + MIN)).toMatchObject({ expired: 1 });
    process.env.HANDS_OFF_OFFER_MINUTES_PRIORITY = "5";
    const priority = await newCase({ urgency: "priority" });
    await tick(t0);
    expect((await tick(t0 + 4 * MIN)).expired).toBe(0);
    expect((await tick(t0 + 6 * MIN)).expired).toBe(1);
    expect((await offerTrail(priority.c.id)).map((x) => x[0])).toEqual(["offer.sent", "offer.expired", "offer.sent"]);
    expect((await offerTrail(routine.c.id)).slice(0, 2).map((x) => x[0])).toEqual(["offer.sent", "offer.expired"]);
  });

  it("an accept (WhatsApp) ends the sequence: no expiry, no further offers; provider.confirmed as before", async () => {
    const { c, a } = await newCase();
    const t0 = Date.now();
    await tick(t0);
    expect(await offerCard(ANA_WA, a.id)).not.toBeNull();
    await tap(ANA_WA, `dj:acc:${a.id}`);
    const v = await visit(a.id);
    expect([v.status, v.assignedProviderId]).toEqual(["accepted", P.ana.id]);
    expect(await tick(t0 + 6 * H)).toEqual({ offered: 0, expired: 0, exhausted: 0 });
    expect((await invitesOf(a.id)).map((i) => [i.providerId, i.status])).toEqual([[P.ana.id, "accepted"]]);
    expect(await offerTrail(c.id)).toEqual([["offer.sent", "Ana Fix", null]]);
    await syncCase((await db.select().from(directCasesTable).where(eq(directCasesTable.id, c.id)))[0]);
    expect((await eventsOf(c.id, "provider.confirmed"))[0].data).toMatchObject({ providerId: P.ana.id, providerDisplayName: "Ana Fix" });
  });

  it("nobody left → escalation.raised dispatch_exhausted, a no_provider staff action for the property manager, a notice-only bell; then nothing more", async () => {
    const { c, a } = await newCase({ urgency: "urgent" });
    const t0 = Date.now();
    await tick(t0);
    await tick(t0 + 16 * MIN);
    await tick(t0 + 32 * MIN);
    expect(await tick(t0 + 48 * MIN)).toEqual({ offered: 0, expired: 1, exhausted: 1 });
    expect((await offerTrail(c.id)).filter((x) => x[0] === "offer.sent").map((x) => x[1])).toEqual(["Ana Fix", "Mark's Cooling", "Ruiz Plumbing"]);
    const v = await visit(a.id);
    expect([v.status, v.assignedProviderId]).toEqual(["draft", null]);
    const [sa] = await db.select().from(directCaseStaffActionsTable).where(and(eq(directCaseStaffActionsTable.caseId, c.id), eq(directCaseStaffActionsTable.kind, "no_provider")));
    expect(sa).toMatchObject({ status: "open", assignmentId: a.id, ownerLuchaUserId: "u-pam", assignedLuchaUserId: "u-pam" });
    const [esc] = await eventsOf(c.id, "escalation.raised");
    expect(esc.data).toEqual({ reason: "dispatch_exhausted", visitId: a.id, offered: 3, channel: "whatsapp", staffActionId: sa.id, forLuchaUserIds: ["u-pam"] });
    const [required] = (await eventsOf(c.id, "staff_action.required")).filter((e) => (e.data as { kind: string }).kind === "no_provider");
    expect(required.data).toMatchObject({ staffActionId: sa.id, kind: "no_provider", forLuchaUserId: "u-pam" });
    const bell = await pool.query("SELECT title, body FROM notifications WHERE event_key = $1", [`hands-off-exhausted:${a.id}`]);
    expect(bell.rows[0].title).toBe("Nobody took a Lucha job");
    expect(bell.rows[0].body).toContain("nothing to do here");
    // Nothing more by itself, day or night.
    expect(await tick(t0 + 3 * H)).toEqual({ offered: 0, expired: 0, exhausted: 0 });
    allNight();
    expect((await nightDispatchTick(new Date(), { orgId: ORG })).dialed).toBe(0);
    expect(await eventsOf(c.id, "escalation.raised")).toHaveLength(1);
    // Lucha's coordinator can still name someone: offered at once (already-offered providers are refused).
    expect(await offerFromProposal(c, a.id, P.ana.id)).toEqual({ ok: false, reason: "That provider was already offered this visit." });
  });

  it("night: a non-urgent draft waits until the window ends; an urgent one goes to the night calls (also one from before the window), then the offers carry on by day", async () => {
    allNight();
    const routine = await newCase({ urgency: "routine" });
    expect(await tick()).toEqual({ offered: 0, expired: 0, exhausted: 0 });
    expect((await visit(routine.a.id)).status).toBe("draft");

    // An urgent draft from the day before (not made in tonight's window) on a hands-off organization.
    const urgent = await newCase({ urgency: "urgent" });
    await db.update(directAssignmentsTable).set({ createdAt: new Date(Date.now() - 30 * H) }).where(eq(directAssignmentsTable.id, urgent.a.id));
    expect(await tick()).toEqual({ offered: 0, expired: 0, exhausted: 0 });
    expect((await nightDispatchTick(new Date(), { orgId: ORG })).dialed).toBe(1);
    const [call1] = await db.select().from(directCaseCallsTable).where(eq(directCaseCallsTable.assignmentId, urgent.a.id));
    expect(call1.providerId).toBe(P.ana.id);
    await settle();
    expect(toWa(ANA_WA)).toHaveLength(0); // a call, not a WhatsApp offer
    // Ana presses 2 (decline). Morning: the WhatsApp offers go on without her; the routine draft is offered too.
    expect((await recordDispatchOutcome(urgent.c, call1.id, { result: "decline" })).status).toBe(200);
    day();
    await nightDispatchIdle();
    expect(await eventsOf(urgent.c.id, "escalation.raised")).toHaveLength(0);
    expect((await tick()).offered).toBe(2);
    expect((await visit(urgent.a.id)).assignedProviderId).toBe(P.mark.id);
    expect((await visit(routine.a.id)).assignedProviderId).toBe(P.ana.id);
  });

  it("autonomy C2: a night with nobody accepting does not stop the morning WhatsApp offers; admins get a notice, no WhatsApp", async () => {
    allNight();
    process.env.NIGHT_DISPATCH_MAX_ATTEMPTS = "1";
    try {
      const urgent = await newCase({ urgency: "urgent" });
      expect((await nightDispatchTick(new Date(), { orgId: ORG })).dialed).toBe(1);
      const [call1] = await db.select().from(directCaseCallsTable).where(eq(directCaseCallsTable.assignmentId, urgent.a.id));
      expect((await recordDispatchOutcome(urgent.c, call1.id, { result: "decline" })).status).toBe(200);
      await nightDispatchIdle();
      await nightDispatchTick(new Date(), { orgId: ORG });
      // Nobody (left) tonight: no escalation for a hands-off organization, only a notice for Hasi admins.
      expect(await eventsOf(urgent.c.id, "escalation.raised")).toHaveLength(0);
      const bell = await pool.query("SELECT body FROM notifications WHERE event_key = $1", [`night-dispatch-exhausted:${urgent.a.id}`]);
      expect(bell.rows[0].body).toContain("nothing to do");
      // Morning: the WhatsApp offers take it, without the provider who declined on the call.
      day();
      expect((await tick()).offered).toBe(1);
      expect((await visit(urgent.a.id)).assignedProviderId).toBe(P.mark.id);
    } finally {
      delete process.env.NIGHT_DISPATCH_MAX_ATTEMPTS;
    }
  });

  it("corrective (not fixed), reopened and released visits are offered by themselves; the admin bells are notices only", async () => {
    // Not fixed: the corrective visit goes to the same provider first (Ruiz), ahead of Ana's area.
    const nf = await newCase();
    await giveTo(nf.a.id, P.ruiz.id, "admin_approved");
    const r1 = await call("post", `/api/v1/org/visits/${nf.a.id}/verification`, { result: "not_fixed", reason: "Still dripping", actor: pam });
    expect(r1.status).toBe(200);
    const corrective = r1.body.correctiveVisitId as string;
    const bell1 = await pool.query("SELECT body FROM notifications WHERE event_key = $1", [`org-api:not-fixed:${nf.a.id}:${corrective}`]);
    expect(bell1.rows[0].body).toContain(HANDS_OFF_NOTICE);
    expect(bell1.rows[0].body).not.toContain("send it");
    // Reopened (closed case): the return visit, same provider (Mark).
    const ro = await newCase();
    await giveTo(ro.a.id, P.mark.id, "ready_for_invoice");
    const r2 = await call("post", `/api/v1/org/cases/${ro.c.id}/reopen`, { reason: "Leaking again", actor: pam });
    expect(r2.status).toBe(200);
    const bell2 = await pool.query("SELECT body FROM notifications WHERE event_key = $1", [`org-api:case-reopened:${ro.c.id}:${r2.body.visitId}`]);
    expect(bell2.rows[0].body).toContain(HANDS_OFF_NOTICE);
    // Released: the new visit goes to someone else than the released provider (Ana).
    const rl = await newCase();
    await giveTo(rl.a.id, P.ana.id);
    const r3 = await call("post", `/api/v1/org/cases/${rl.c.id}/handover-decisions`, { decision: "released", reason: "No show", actor: pam });
    expect(r3.status).toBe(200);
    const bell3 = await pool.query("SELECT body FROM notifications WHERE event_key = $1", [`org-api:provider-released:${rl.a.id}`]);
    expect(bell3.rows[0].body).toContain(HANDS_OFF_NOTICE);

    expect((await tick()).offered).toBe(3);
    expect(await visit(corrective)).toMatchObject({ status: "invited", assignedProviderId: P.ruiz.id });
    expect(await visit(r2.body.visitId)).toMatchObject({ status: "invited", assignedProviderId: P.mark.id });
    const [, released] = await visitsOf(rl.c.id);
    expect(released).toMatchObject({ id: r3.body.visitId, status: "invited" });
    expect(released.assignedProviderId).not.toBe(P.ana.id);
    expect(await offerCard(RUIZ_WA, corrective)).not.toBeNull();
    // With the switch off, the same bells still ask an admin to send the draft.
    await setHandsOff(false);
    const off = await newCase();
    await giveTo(off.a.id, P.ruiz.id, "ready_for_invoice");
    const r4 = await call("post", `/api/v1/org/cases/${off.c.id}/reopen`, { reason: "Again", actor: pam });
    const bell4 = await pool.query("SELECT body FROM notifications WHERE event_key = $1", [`org-api:case-reopened:${off.c.id}:${r4.body.visitId}`]);
    expect(bell4.rows[0].body).toContain("send it.");
  });

  it("race: an accept at the moment the offer expires, and two accepts at once, end with exactly one provider", async () => {
    const t0 = Date.now();
    // Ana accepts while the timeout withdraws her offer: one of the two wins, never both.
    const first = await newCase({ urgency: "routine" });
    await tick(t0);
    const [acc] = await Promise.all([acceptAs(P.ana, first.a.id), tick(t0 + 4 * H + MIN)]);
    const v1 = await visit(first.a.id);
    const live1 = (await invitesOf(first.a.id)).filter((i) => i.status === "invited" || i.status === "accepted");
    if (acc.status === 200) {
      expect([v1.status, v1.assignedProviderId]).toEqual(["accepted", P.ana.id]);
      expect(live1.map((i) => [i.providerId, i.status])).toEqual([[P.ana.id, "accepted"]]);
      expect((await offerTrail(first.c.id)).map((x) => x[0])).toEqual(["offer.sent"]);
    } else {
      expect([404, 409]).toContain(acc.status);
      expect(v1.status).toBe("invited");
      expect(live1).toHaveLength(1);
      expect(live1[0].providerId).not.toBe(P.ana.id);
      expect((await offerTrail(first.c.id)).map((x) => x[0])).toEqual(["offer.sent", "offer.expired", "offer.sent"]);
    }
    expect((await call("post", `/api/v1/org/cases/${first.c.id}/cancel`, { reason: "Test done", actor: pam })).status).toBe(200);

    // Ana's stale accept (her offer expired) and Mark's accept (his offer is live) at once: only Mark gets it.
    const { c, a } = await newCase({ urgency: "urgent" });
    await tick(t0);
    expect((await visit(a.id)).assignedProviderId).toBe(P.ana.id);
    await tick(t0 + 16 * MIN);
    expect((await visit(a.id)).assignedProviderId).toBe(P.mark.id);
    const [ana, mark] = await Promise.all([acceptAs(P.ana, a.id), acceptAs(P.mark, a.id)]);
    expect(mark.status).toBe(200);
    expect(ana.status).not.toBe(200);
    const v = await visit(a.id);
    expect([v.status, v.assignedProviderId]).toEqual(["accepted", P.mark.id]);
    expect((await invitesOf(a.id)).map((i) => [i.providerId, i.status])).toEqual([[P.mark.id, "accepted"]]);
    expect(await tick(t0 + 5 * H)).toMatchObject({ offered: 0 });
    expect((await offerTrail(c.id)).map((x) => x[0])).toEqual(["offer.sent", "offer.expired", "offer.sent"]);
  });

  it("Lucha's coordinator offer_next_provider sends the offer itself (even at night), the named provider or the next one", async () => {
    allNight();
    const { c, a } = await newCase({ urgency: "routine" });
    expect((await tick()).offered).toBe(0);
    const r = await offerFromProposal(c, a.id, P.ruiz.id);
    expect(r).toEqual({ ok: true, result: { visitId: a.id, providerId: P.ruiz.id, handledBy: "hasi_hands_off" } });
    expect(await visit(a.id)).toMatchObject({ status: "invited", assignedProviderId: P.ruiz.id });
    expect(await offerCard(RUIZ_WA, a.id)).not.toBeNull();
    expect(await offerFromProposal(c, a.id, null)).toEqual({ ok: false, reason: "The visit changed meanwhile." });
  });
});
