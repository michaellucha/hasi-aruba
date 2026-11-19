/**
 * Lucha ↔ Hasi, Lucha's AI coordinator (contract hasi-lucha-v1 1.0.0-draft.7, slice F), against a fake
 * Lucha coordinator (nothing leaves the machine): triggers and debounce (a burst is one request), the
 * signed case_update with its snapshot, 202 then the decision applied through POST /coordination
 * (commitments, next action), 409 stale_state, the action checker (money / cancel / release / entry
 * never executed, per-proposal refusals), supervised approve / override / reject with actor checks,
 * routine mode, follow-ups, staff_question (answer, short injected timeout, refusals), the outage
 * (ai.unavailable once, admins once, staff-action fallback, nothing decided by silence) and ai.restored,
 * a missed commitment raising the handover decision, and no secrets or provider contact in any payload.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { and, eq, inArray } from "drizzle-orm";
import { db, pool } from "@workspace/db";
import {
  aiCoordinationProposalsTable, aiCoordinationRequestsTable, directAssignmentsTable, directCaseEventsTable, directCaseStaffActionsTable,
  directCasesTable, directClientOrganizationsTable, directClientOrgPropertiesTable, directClientOrgProvidersTable, jobMessagesTable,
  luchaPropertiesTable, providerProfilesTable,
} from "@workspace/db/schema";
import app from "../app.js";
import { canonicalString, computeSignature, issueOrgKey, signOrgRequest } from "../lib/orgApi.js";
import { syncCase } from "../lib/orgCaseSync.js";
import { openJobConversation } from "../lib/chatService.js";
import { staffActionTick } from "../lib/orgStaffActions.js";
import {
  COORDINATE_PATH, STAFF_QUESTION_TIMEOUT_MS, askLuchaCoordinator, coordinationTick, refusalFor, setCoordinatorFetcherForTests,
} from "../lib/orgCoordination.js";

const tag = Math.random().toString(36).slice(2, 10);
const ORG = `oco-org-${tag}`, OTHER = `oco-other-${tag}`, HOME = `oco-home-${tag}`, HOME2 = `oco-home2-${tag}`;
const EXT = `5d4c3b2a-${tag}`, EXT2 = `9e8f7a6b-${tag}`, PROV = `oco-prov-${tag}`;
const PROV_EMAIL = `${PROV}@test.invalid`;
let apiKey = "", sign = { id: "", secret: "" }, hasiSign = { id: "", secret: "" };
let n = 0;
const responses: string[] = [];

type Method = "get" | "post" | "put";
async function call(method: Method, path: string, body?: unknown) {
  const raw = body === undefined ? "" : JSON.stringify(body);
  const idem = method === "get" ? undefined : `c-${tag}-${++n}`;
  const h = signOrgRequest({ secret: sign.secret, keyId: sign.id, method, pathWithQuery: path, idempotencyKey: idem, body: raw });
  let r = request(app)[method](path).set("Authorization", `Bearer ${apiKey}`).set(h);
  if (raw) r = r.set("Content-Type", "application/json").send(raw);
  const res = await r;
  responses.push(JSON.stringify(res.body ?? null));
  return res;
}

const pam = { luchaUserId: "u-pam", displayName: "Pam" };     // property manager of EXT
const olga = { luchaUserId: "u-olga", displayName: "Olga" };  // operations manager of EXT
const vera = { luchaUserId: "u-vera", displayName: "Vera" };  // agent of EXT, no permissions
const otto = { luchaUserId: "u-otto", displayName: "Otto" };  // property manager of EXT2 only
const STAFF = [
  { luchaUserId: "u-pam", name: "Pam", phone: "+2975550141", role: "property_manager", homes: [EXT], canApproveEntry: true, canVerify: true, canConfirmPrice: true },
  { luchaUserId: "u-olga", name: "Olga", phone: "+2975550142", role: "operations_manager", homes: [EXT], canApproveEntry: true, canVerify: true, canConfirmPrice: true },
  { luchaUserId: "u-vera", name: "Vera", phone: "+2975550143", role: "agent", homes: [EXT] },
  { luchaUserId: "u-otto", name: "Otto", phone: "+2975550144", role: "property_manager", homes: [EXT2], canApproveEntry: true, canVerify: true, canConfirmPrice: true },
];

// ─── The fake Lucha coordinator ──────────────────────────────────────────────

type Sent = { url: string; headers: Record<string, string>; raw: string; body: Record<string, any>; signatureOk: boolean };
const sent: Sent[] = [];
const lucha = {
  caseUpdate: "202" as "202" | "503" | "down",
  question: "answer" as "answer" | "slow" | "503",
  answer: { answer: "Mark arrives at 3 PM." } as Record<string, unknown>,
  since: "2026-11-16T14:05:00-04:00",
};
async function fakeLucha(input: string | URL | Request, init: RequestInit = {}): Promise<Response> {
  const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
  const headers = init.headers as Record<string, string>;
  const raw = String(init.body ?? "");
  const ts = headers["X-Hasi-Timestamp"];
  const expected = computeSignature(hasiSign.secret, canonicalString(ts, "POST", new URL(url).pathname, "", raw));
  const body = JSON.parse(raw) as Record<string, any>;
  sent.push({ url, headers, raw, body, signatureOk: headers["X-Hasi-Signature"] === `v1=${expected}` && headers["X-Hasi-Key-Id"] === hasiSign.id });
  const unavailable = () => new Response(JSON.stringify({ error: "unavailable", message: "Coordinator off", since: lucha.since }), { status: 503 });
  if (body.mode === "staff_question") {
    if (lucha.question === "503") return unavailable();
    if (lucha.question === "slow") {
      return new Promise((resolve, reject) => {
        const t = setTimeout(() => resolve(new Response(JSON.stringify(lucha.answer), { status: 200 })), 5_000);
        init.signal?.addEventListener("abort", () => { clearTimeout(t); reject(init.signal!.reason); });
      });
    }
    return new Response(JSON.stringify(lucha.answer), { status: 200 });
  }
  if (lucha.caseUpdate === "down") throw new TypeError("fetch failed");
  if (lucha.caseUpdate === "503") return unavailable();
  return new Response("{}", { status: 202 });
}
const sentFor = (caseId: string) => sent.filter((s) => s.body.caseId === caseId);

// ─── Helpers ─────────────────────────────────────────────────────────────────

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
const fresh = async (id: string) => (await db.select().from(directCasesTable).where(eq(directCasesTable.id, id)))[0];
const setVisit = (id: string, v: Partial<typeof directAssignmentsTable.$inferInsert>) => db.update(directAssignmentsTable).set(v).where(eq(directAssignmentsTable.id, id));
const visit = async (id: string) => (await db.select().from(directAssignmentsTable).where(eq(directAssignmentsTable.id, id)))[0];
const events = async (caseId: string) => db.select().from(directCaseEventsTable).where(eq(directCaseEventsTable.caseId, caseId)).orderBy(directCaseEventsTable.sequence);
const ofType = async (caseId: string, type: string) => (await events(caseId)).filter((e) => e.type === type);
const requests = async (caseId: string) => db.select().from(aiCoordinationRequestsTable).where(eq(aiCoordinationRequestsTable.caseId, caseId)).orderBy(aiCoordinationRequestsTable.createdAt);
const proposal = async (pid: string) => (await db.select().from(aiCoordinationProposalsTable).where(and(eq(aiCoordinationProposalsTable.orgId, ORG), eq(aiCoordinationProposalsTable.proposalId, pid))))[0];
const staffActions = async (caseId: string) => db.select().from(directCaseStaffActionsTable).where(eq(directCaseStaffActionsTable.caseId, caseId)).orderBy(directCaseStaffActionsTable.createdAt);
const adminNotes = async (like: string) => (await pool.query("SELECT title, body FROM notifications WHERE recipient_type = 'admin' AND event_key LIKE $1", [like])).rows as { title: string; body: string }[];
async function waitFor<T>(fn: () => Promise<T | null | undefined | false>, ms = 5000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error("timed out waiting");
    await new Promise((r) => setTimeout(r, 50));
  }
}
/** Admin bells are sent without waiting: wait until the expected number is there (and no more after a moment). */
async function adminNotesSettled(like: string, expected: number) {
  await waitFor(async () => (await adminNotes(like)).length >= expected);
  await new Promise((r) => setTimeout(r, 150));
  return adminNotes(like);
}
/** The outage tests look at one case: every other case of the organization is set aside. */
const setOtherCasesAside = (keep: string[] = []) => pool.query(
  "UPDATE direct_cases SET cancelled_at = coalesce(cancelled_at, now()) WHERE org_id = $1 AND NOT (id = ANY($2))", [ORG, keep]);
const PROV_PHONE = /555[\s.-]?0177/;
const tick = (offsetMs: number) => coordinationTick(new Date(Date.now() + offsetMs), { orgId: ORG });
const setOrg = (v: Partial<typeof directClientOrganizationsTable.$inferInsert>) => db.update(directClientOrganizationsTable).set(v).where(eq(directClientOrganizationsTable.id, ORG));
const orgState = async () => (await db.select({ s: directClientOrganizationsTable.aiCoordinationState }).from(directClientOrganizationsTable).where(eq(directClientOrganizationsTable.id, ORG)))[0].s as Record<string, string> | null;
const iso = (ms: number) => new Date(Date.now() + ms).toISOString();
const MIN = 60_000, H = 3600_000;
let pidSeq = 0;
const pid = (name: string) => `p-${tag}-${name}-${++pidSeq}`;

/** A case whose provider confirmed (stage assigned), synced so Lucha's view is current. */
async function acceptedCase() {
  const { c, a } = await newCase();
  await setVisit(a.id, { status: "accepted", assignedProviderId: PROV });
  await syncCase(await fresh(c.id));
  return { c: await fresh(c.id), a: await visit(a.id) };
}
async function providerSays(visitId: string, body: string) {
  const conversationId = await openJobConversation({ jobType: "direct", directAssignmentId: visitId, providerId: PROV, conversationType: "direct", providerUserId: PROV, organizationId: ORG });
  await db.insert(jobMessagesTable).values({ id: `oco-msg-${tag}-${++n}`, conversationId, senderType: "provider", senderUserId: PROV, messageType: "text", body, notificationLevel: "normal" });
}
/** Sends a case_update for the case now (its triggers are quiet) and returns the snapshot sequence. */
async function askedNow(caseId: string): Promise<number> {
  await syncCase(await fresh(caseId));
  await tick(25_000);
  const s = sentFor(caseId).filter((x) => x.body.mode === "case_update").at(-1);
  expect(s).toBeTruthy();
  return s!.body.snapshot.sequence as number;
}
const decide = (caseId: string, body: Record<string, unknown>) => call("post", `/api/v1/org/cases/${caseId}/coordination`, body);

describe("org API: Lucha's AI coordinator", () => {
  beforeAll(async () => {
    setCoordinatorFetcherForTests(fakeLucha as typeof fetch);
    await db.insert(directClientOrganizationsTable).values([
      { id: ORG, name: "Lucha Test", financeEmail: `${ORG}@test.invalid`, integrationBaseUrl: "https://lucha.test", aiCoordinationMode: "supervised" },
      { id: OTHER, name: "Other Test", financeEmail: `${OTHER}@test.invalid`, integrationBaseUrl: "https://other.test" },
    ]);
    await db.insert(luchaPropertiesTable).values([
      { id: HOME, name: "Safir 4", address: "Safir 4", createdBy: "test" },
      { id: HOME2, name: "Gold Coast 12", address: "Gold Coast 12", createdBy: "test" },
    ]);
    await db.insert(directClientOrgPropertiesTable).values([
      { id: `oco-rel1-${tag}`, clientOrgId: ORG, luchaPropertyId: HOME, enabled: true, externalPropertyId: EXT },
      { id: `oco-rel2-${tag}`, clientOrgId: ORG, luchaPropertyId: HOME2, enabled: true, externalPropertyId: EXT2 },
    ]);
    await db.insert(providerProfilesTable).values({ id: PROV, displayName: "Mark's Cooling", email: PROV_EMAIL, whatsapp: "+297 555 0177", status: "active", hasDirectApproved: true });
    await db.insert(directClientOrgProvidersTable).values({ id: `oco-op-${tag}`, clientOrgId: ORG, providerId: PROV, enabled: true });
    apiKey = (await issueOrgKey(ORG, "api_key", "test")).secret;
    const s = await issueOrgKey(ORG, "lucha_signing", "test"); sign = { id: s.id, secret: s.secret };
    const hs = await issueOrgKey(ORG, "hasi_signing", "test"); hasiSign = { id: hs.id, secret: hs.secret };
    expect((await call("put", "/api/v1/org/staff", { version: 1, staff: STAFF })).status).toBe(200);
  });

  afterAll(async () => {
    setCoordinatorFetcherForTests();
    const orgs = [ORG, OTHER];
    const jobs = (await db.select({ id: directAssignmentsTable.id }).from(directAssignmentsTable).where(inArray(directAssignmentsTable.clientOrgId, orgs))).map((r) => r.id);
    const cases = (await db.select({ id: directCasesTable.id }).from(directCasesTable).where(inArray(directCasesTable.orgId, orgs))).map((r) => r.id);
    const acts = (await db.select({ id: directCaseStaffActionsTable.id }).from(directCaseStaffActionsTable).where(inArray(directCaseStaffActionsTable.orgId, orgs))).map((r) => r.id);
    for (const t of ["ai_coordination_proposals", "ai_coordination_requests", "direct_case_staff_actions", "direct_entry_approvals"]) {
      await pool.query(`DELETE FROM ${t} WHERE org_id = ANY($1)`, [orgs]).catch(() => {});
    }
    if (jobs.length) {
      await pool.query("DELETE FROM job_property_access_grants WHERE job_id = ANY($1)", [jobs]).catch(() => {});
      await pool.query("DELETE FROM job_conversations WHERE direct_assignment_id = ANY($1)", [jobs]).catch(() => {});
      for (const t of ["direct_assignment_audit", "direct_assignment_media", "direct_assignment_invites", "direct_job_receipts", "direct_labour_price_requests"]) {
        await pool.query(`DELETE FROM ${t} WHERE assignment_id = ANY($1)`, [jobs]).catch(() => {});
      }
      await db.delete(directAssignmentsTable).where(inArray(directAssignmentsTable.id, jobs)).catch(() => {});
    }
    await pool.query("DELETE FROM notifications WHERE event_key LIKE ANY($1)", [[...jobs, ...cases, ...acts, ORG, `p-${tag}-`].map((j) => `%${j}%`)]).catch(() => {});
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

  // ─── Triggers, debounce, the signed request ────────────────────────────────

  it("a burst of provider messages is one signed case_update with the snapshot, after the case is quiet", async () => {
    const { c, a } = await acceptedCase();
    await tick(25_000); // the acceptance itself (provider.confirmed, stage) is a trigger
    const first = sentFor(c.id);
    expect(first.map((s) => [s.body.mode, s.body.trigger])).toEqual([["case_update", "case.stage_changed"]]);

    await providerSays(a.id, "On my way, 20 minutes.");
    await providerSays(a.id, "Traffic. Call me on +297 555 0177 or mail " + PROV_EMAIL);
    await providerSays(a.id, "Here now.");
    await syncCase(await fresh(c.id));
    // Lucha is still thinking about the first request: not asked again yet.
    await tick(25_000);
    expect(sentFor(c.id).length).toBe(1);
    // Later, the burst was quiet just now: still waiting for 20 s of quiet.
    await db.update(aiCoordinationRequestsTable).set({ sentAt: new Date(Date.now() - 10 * MIN) }).where(eq(aiCoordinationRequestsTable.caseId, c.id));
    await tick(0);
    expect(sentFor(c.id).length).toBe(1);
    await tick(25_000);
    const all = sentFor(c.id);
    expect(all.length).toBe(2);
    const s = all[1];
    expect(s.url).toBe(`https://lucha.test${COORDINATE_PATH}`);
    expect(s.signatureOk).toBe(true);
    expect(s.headers["Idempotency-Key"]).toBeUndefined(); // exempt (contract)
    expect(s.body).toMatchObject({ caseId: c.id, mode: "case_update", trigger: "message.created" });
    expect(s.body.snapshot.case).toMatchObject({ caseId: c.id, stage: "assigned" });
    expect(s.body.snapshot.messages.map((m: any) => m.text)).toEqual(["On my way, 20 minutes.", expect.stringContaining("[🔒"), "Here now."]);
    expect(s.body.snapshot.sequence).toBe((await fresh(c.id)).lastSequence);
    const [, req] = await requests(c.id);
    expect(req).toMatchObject({ status: "sent", mode: "case_update", basedOnSequence: s.body.snapshot.sequence, attempts: 1 });
    expect(req.inputHash).toMatch(/^[0-9a-f]{64}$/);
    // Nothing new: no further request.
    await db.update(aiCoordinationRequestsTable).set({ sentAt: new Date(Date.now() - 10 * MIN) }).where(eq(aiCoordinationRequestsTable.caseId, c.id));
    await tick(60_000);
    expect(sentFor(c.id).length).toBe(2);
    // Privacy: no provider contact, no secrets, no Hasi fee in what went to Lucha.
    for (const x of all) {
      expect(x.raw).not.toContain(PROV_EMAIL);
      expect(x.raw).not.toMatch(PROV_PHONE);
      for (const secret of [hasiSign.secret, sign.secret, apiKey]) expect(x.raw).not.toContain(secret);
      expect(x.raw).not.toMatch(/hasiFee|providerEarnings|commission/i);
    }
  });

  it("an organization with the coordinator off is never asked", async () => {
    const before = sent.length;
    await coordinationTick(new Date(Date.now() + 60_000), { orgId: OTHER });
    expect(sent.length).toBe(before);
    expect(refusalFor("message_provider")).toBeNull();
  });

  // ─── 202, then the decision ────────────────────────────────────────────────

  it("202 then the decision: commitments (commitment.changed) and next action (case.next_action_changed) stored; a stale decision is refused", async () => {
    const { c } = await acceptedCase();
    const seq = await askedNow(c.id);
    const arrivalBy = iso(3 * H), completeBy = iso(6 * H), dueAt = iso(3 * H);
    const r = await decide(c.id, {
      basedOnSequence: seq, commitments: { arrivalBy, completeBy },
      nextAction: { kind: "provider_arrival", who: "provider", dueAt, text: "Mark arrives by 3 PM." },
    });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ results: [], followUps: [], nextAction: { kind: "provider_arrival", who: "provider" }, commitments: { arrivalBy, completeBy } });
    const [cm] = await ofType(c.id, "commitment.changed");
    expect(cm.data).toMatchObject({ arrivalBy, completeBy, source: "ai" });
    const [na] = await ofType(c.id, "case.next_action_changed");
    expect(na.stateKind).toBe("next_action");
    expect((na.data as any).nextAction).toMatchObject({ kind: "provider_arrival", who: "provider", dueAt: new Date(dueAt).toISOString() });
    expect((await fresh(c.id)).nextAction).toMatchObject({ kind: "provider_arrival" });
    expect((await requests(c.id)).at(-1)).toMatchObject({ status: "decided", decidedBy: "ai" });
    const ctx = await call("get", `/api/v1/org/cases/${c.id}/context`);
    expect(ctx.body.commitments).toEqual({ arrivalBy, completeBy });
    expect(ctx.body.case.nextAction).toMatchObject({ kind: "provider_arrival" });

    // The same snapshot again: the case's next action changed after it (409 stale_state, nothing applied).
    const again = await decide(c.id, { basedOnSequence: seq, nextAction: { kind: "other", who: "hasi" } });
    expect([again.status, again.body.error]).toEqual([409, "stale_state"]);
    expect(again.body.details).toMatchObject({ basedOnSequence: seq, currentSequence: na.sequence });
    expect((await fresh(c.id)).nextAction).toMatchObject({ kind: "provider_arrival" });
    // A stage change after the snapshot also makes it stale; a message alone does not.
    const now = (await fresh(c.id)).lastSequence;
    await setVisit((await db.select().from(directAssignmentsTable).where(eq(directAssignmentsTable.caseId, c.id)))[0].id, { status: "in_progress" });
    await syncCase(await fresh(c.id));
    const stale = await decide(c.id, { basedOnSequence: now, nextAction: null });
    expect([stale.status, stale.body.error]).toEqual([409, "stale_state"]);
    const ahead = await decide(c.id, { basedOnSequence: 10_000 });
    expect([ahead.status, ahead.body.error]).toEqual([400, "invalid"]);
    const badBody = await decide(c.id, { nextAction: { kind: "x", who: "provider" } });
    expect([badBody.status, badBody.body.error]).toEqual([400, "invalid"]);
    expect((await decide(`cs_nope_${tag}`, { basedOnSequence: 1 })).status).toBe(404);
  });

  // ─── The action checker ────────────────────────────────────────────────────

  it("the action checker refuses money, cancellation, release and entry (and anything unknown) per proposal; the rest still applies", async () => {
    const { c, a } = await acceptedCase();
    const seq = (await fresh(c.id)).lastSequence;
    const ids = { price: pid("price"), cancel: pid("cancel"), release: pid("release"), entry: pid("entry"), verify: pid("verify"), weird: pid("weird"),
      msgBad: pid("msgbad"), otto: pid("otto"), sched: pid("sched"), msg: pid("msg") };
    const r = await decide(c.id, {
      basedOnSequence: seq, nextAction: { kind: "provider_arrival", who: "provider" },
      proposals: [
        { proposalId: ids.price, action: "confirm_price", params: { total: 1 } },
        { proposalId: ids.cancel, action: "cancel_case", params: { reason: "x" } },
        { proposalId: ids.release, action: "release_provider", params: { reason: "late" } },
        { proposalId: ids.entry, action: "approve_entry", params: { window: { from: iso(H), to: iso(2 * H) } } },
        { proposalId: ids.verify, action: "verify_completion" },
        { proposalId: ids.weird, action: "teleport" },
        { proposalId: ids.msgBad, action: "message_provider", params: {} },
        { proposalId: ids.otto, action: "ask_staff", params: { luchaUserId: "u-otto", question: "Is the gate open?" } },
        { proposalId: ids.sched, action: "schedule_visit", params: { window: { from: iso(2 * H), to: iso(3 * H) } } },
        { proposalId: ids.msg, action: "message_provider", params: { text: "Please confirm your arrival time.", subject: "arrival" } },
      ],
    });
    expect(r.status).toBe(200);
    const byId = Object.fromEntries((r.body.results as any[]).map((x) => [x.proposalId, x]));
    expect(byId[ids.price]).toMatchObject({ status: "refused", reason: expect.stringContaining("Money is never decided") });
    expect(byId[ids.cancel]).toMatchObject({ status: "refused", reason: expect.stringContaining("Cancelling is never done") });
    expect(byId[ids.release]).toMatchObject({ status: "refused", reason: expect.stringContaining("Releasing a provider is never done") });
    expect(byId[ids.entry]).toMatchObject({ status: "refused", reason: expect.stringContaining("Entry and access are never") });
    expect(byId[ids.verify]).toMatchObject({ status: "refused", reason: expect.stringContaining("never given by Lucha's coordinator") });
    expect(byId[ids.weird]).toMatchObject({ status: "refused", reason: expect.stringContaining("not an action Hasi lets the coordinator take") });
    expect(byId[ids.msgBad]).toMatchObject({ status: "refused", reason: expect.stringContaining("params.text") });
    expect(byId[ids.otto]).toMatchObject({ status: "refused", reason: expect.stringContaining("not on Lucha's staff list with this home") });
    // No occupancy from Lucha: Hasi cannot tell whether guests are staying, so entry must be approved first.
    expect(byId[ids.sched]).toMatchObject({ status: "refused", reason: expect.stringContaining("entry is not approved") });
    expect(byId[ids.msg]).toMatchObject({ status: "queued_for_approval" });
    // The rest of the decision applied; nothing was cancelled, released, priced or entered.
    expect((await fresh(c.id)).nextAction).toMatchObject({ kind: "provider_arrival" });
    expect((await fresh(c.id)).cancelledAt).toBeNull();
    expect(await visit(a.id)).toMatchObject({ status: "accepted", assignedProviderId: PROV });
    expect((await pool.query("SELECT count(*)::int AS n FROM direct_entry_approvals WHERE assignment_id = $1", [a.id])).rows[0].n).toBe(0);
    const created = await ofType(c.id, "ai.proposal_created");
    expect(created.length).toBe(10);
    expect(created.find((e) => (e.data as any).proposalId === ids.cancel)?.data).toMatchObject({ action: "cancel_case", status: "refused" });
    expect(created.find((e) => (e.data as any).proposalId === ids.msg)?.data).toMatchObject({ action: "message_provider", status: "queued_for_approval" });
    expect(await ofType(c.id, "ai.action_executed")).toEqual([]);
    // A proposal id is used once.
    const dup = await decide(c.id, { basedOnSequence: (await fresh(c.id)).lastSequence, proposals: [{ proposalId: ids.msg, action: "message_provider", params: { text: "again" } }] });
    expect(dup.body.results[0]).toMatchObject({ status: "refused", reason: expect.stringContaining("already used") });
  });

  // ─── Supervised mode ───────────────────────────────────────────────────────

  it("supervised: approve runs it through the human checks (masked, author ai); override uses new params; reject is recorded; actor checks", async () => {
    const { c, a } = await acceptedCase();
    const ids = { msg: pid("msg"), ask: pid("ask"), rej: pid("rej"), block: pid("block") };
    const r = await decide(c.id, {
      basedOnSequence: (await fresh(c.id)).lastSequence,
      proposals: [
        { proposalId: ids.msg, action: "message_provider", params: { text: "Please call Pam at +297 555 0123 when you arrive.", subject: "arrival" }, reason: "No arrival time yet" },
        { proposalId: ids.ask, action: "ask_staff", params: { luchaUserId: "u-pam", question: "Is the gate code still the same?" } },
        { proposalId: ids.rej, action: "message_provider", params: { text: "Hurry up." } },
        { proposalId: ids.block, action: "mark_blocked", params: { reason: "Owner wants to be present" } },
      ],
    });
    expect(r.body.results.map((x: any) => x.status)).toEqual(["queued_for_approval", "queued_for_approval", "queued_for_approval", "queued_for_approval"]);
    // Nothing ran before a person decided.
    expect((await pool.query("SELECT count(*)::int AS n FROM job_messages WHERE org_meta->>'proposalId' = $1", [ids.msg])).rows[0].n).toBe(0);

    const path = (p: string) => `/api/v1/org/proposals/${p}/decision`;
    expect((await call("post", path(ids.msg), { decision: "approve", actor: otto })).status).toBe(403);
    expect((await call("post", path(`nope-${tag}`), { decision: "approve", actor: pam })).status).toBe(404);
    expect((await call("post", path(ids.msg), { decision: "maybe", actor: pam })).status).toBe(400);
    const ok = await call("post", path(ids.msg), { decision: "approve", actor: vera });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ proposalId: ids.msg, status: "applied", decision: "approve", decidedBy: "Vera" });
    const [m] = await db.select().from(jobMessagesTable).where(eq(jobMessagesTable.id, ok.body.result.messageId));
    expect(m.body).not.toContain("555 0123");
    expect(m.orgMeta).toMatchObject({ source: "org_api", kind: "ai", proposalId: ids.msg, label: "Lucha", subject: "arrival" });
    const msgEvent = (await ofType(c.id, "message.created")).find((e) => (e.data as any).messageId === m.id)!;
    expect(msgEvent.data).toMatchObject({ author: { kind: "ai" } });
    expect(msgEvent.actorKind).toBe("ai");
    const executed = await ofType(c.id, "ai.action_executed");
    expect(executed.map((e) => e.data)).toEqual([expect.objectContaining({ proposalId: ids.msg, action: "message_provider", status: "applied", decision: "approve", by: "Vera" })]);
    const twice = await call("post", path(ids.msg), { decision: "approve", actor: pam });
    expect([twice.status, twice.body.error]).toEqual([409, "conflict"]);

    // Override: same checks on the new params (a person outside the home is refused, 422 rule; then Olga).
    const badOverride = await call("post", path(ids.ask), { decision: "override", override: { luchaUserId: "u-otto", question: "?" }, actor: pam });
    expect([badOverride.status, badOverride.body.error]).toEqual([422, "rule"]);
    expect((await proposal(ids.ask)).status).toBe("queued_for_approval");
    const ov = await call("post", path(ids.ask), { decision: "override", override: { luchaUserId: "u-olga", question: "Is the side gate open today?" }, actor: pam, reason: "Olga has the keys" });
    expect(ov.status).toBe(200);
    expect(ov.body).toMatchObject({ status: "applied", decision: "override", params: { luchaUserId: "u-olga" } });
    const q = (await staffActions(c.id)).find((x) => x.kind === "question")!;
    expect(q).toMatchObject({ status: "open", ownerLuchaUserId: "u-olga", assignedLuchaUserId: "u-olga" });
    expect((q.data as any).text).toBe("Is the side gate open today?");

    const rej = await call("post", path(ids.rej), { decision: "reject", actor: pam, reason: "Too pushy" });
    expect(rej.body).toMatchObject({ status: "rejected", decision: "reject", decidedBy: "Pam" });
    expect((await pool.query("SELECT count(*)::int AS n FROM job_messages WHERE org_meta->>'proposalId' = $1", [ids.rej])).rows[0].n).toBe(0);

    // mark_blocked (never automatic): blocked once approved; the coordinator's next step moves it on.
    expect((await call("post", path(ids.block), { decision: "approve", actor: pam })).status).toBe(200);
    expect((await fresh(c.id)).blockedReason).toBe("Owner wants to be present");
    const [blocked] = await ofType(c.id, "case.blocked");
    expect(blocked).toMatchObject({ actorKind: "ai", stateKind: "stage" });
    expect((await adminNotesSettled(`org-ai-blocked:${ids.block}`, 1)).length).toBe(1);
    const un = await decide(c.id, { basedOnSequence: (await fresh(c.id)).lastSequence, nextAction: { kind: "owner_visit", who: "lucha_staff", text: "Owner present Friday" } });
    expect(un.status).toBe(200);
    expect((await fresh(c.id)).blockedReason).toBeNull();
    expect((await ofType(c.id, "case.stage_changed")).at(-1)?.data).toMatchObject({ from: "blocked", to: "assigned" });

    // A newer plan replaces proposals still waiting: approving an old one is stale.
    const old = pid("old");
    await decide(c.id, { basedOnSequence: (await fresh(c.id)).lastSequence, proposals: [{ proposalId: old, action: "message_provider", params: { text: "One" } }] });
    await decide(c.id, { basedOnSequence: (await fresh(c.id)).lastSequence, proposals: [{ proposalId: pid("new"), action: "message_provider", params: { text: "Two" } }] });
    const st = await call("post", path(old), { decision: "approve", actor: pam });
    expect([st.status, st.body.error]).toEqual([409, "stale_state"]);
  });

  it("offer_next_provider and schedule_visit wait for a person even in routine mode; routine runs the low-risk ones at once; evidence is asked twice per item at most", async () => {
    await setOrg({ aiCoordinationMode: "routine" });
    try {
      // A case looking for a provider: the offer goes to Hasi admins (who send every offer).
      const { c: draft } = await newCase();
      const offer = pid("offer");
      const r1 = await decide(draft.id, { basedOnSequence: (await fresh(draft.id)).lastSequence, proposals: [{ proposalId: offer, action: "offer_next_provider", params: { providerId: PROV } }] });
      expect(r1.body.results[0]).toMatchObject({ status: "queued_for_approval" });
      const ok = await call("post", `/api/v1/org/proposals/${offer}/decision`, { decision: "approve", actor: pam });
      expect(ok.body).toMatchObject({ status: "applied", result: { handledBy: "hasi_admin" } });
      expect((await adminNotesSettled(`org-ai-offer:${offer}`, 1))[0]?.body).toContain("Mark's Cooling");
      const notListed = pid("offer2");
      const r1b = await decide(draft.id, { basedOnSequence: (await fresh(draft.id)).lastSequence, proposals: [{ proposalId: notListed, action: "offer_next_provider", params: { providerId: `stranger-${tag}` } }] });
      expect(r1b.body.results[0]).toMatchObject({ status: "refused", reason: expect.stringContaining("enabled provider list") });

      // Provider on the job, occupancy fresh and empty: message and evidence run at once; scheduling waits.
      const { c, a } = await acceptedCase();
      expect((await call("post", `/api/v1/org/cases/${c.id}/occupancy`, { asOf: new Date().toISOString(), feedStatus: "ok", guestsStaying: false, stays: [] })).status).toBe(204);
      const ids = { msg: pid("msg"), sched: pid("sched") };
      const from = iso(3 * H), to = iso(5 * H);
      const r2 = await decide(c.id, {
        basedOnSequence: (await fresh(c.id)).lastSequence,
        proposals: [
          { proposalId: ids.msg, action: "message_provider", params: { text: "What time will you arrive?", subject: "arrival" } },
          { proposalId: ids.sched, action: "schedule_visit", params: { window: { from, to } } },
        ],
      });
      expect(r2.body.results).toEqual([{ proposalId: ids.msg, status: "applied" }, { proposalId: ids.sched, status: "queued_for_approval" }]);
      expect((await ofType(c.id, "ai.action_executed")).map((e) => e.data)).toEqual([expect.objectContaining({ proposalId: ids.msg, status: "applied", decision: "auto" })]);
      const sch = await call("post", `/api/v1/org/proposals/${ids.sched}/decision`, { decision: "approve", actor: pam });
      expect(sch.body).toMatchObject({ status: "applied" });
      const v = await visit(a.id);
      expect(v.appointmentDatetime).toBe(new Date(Date.parse(from) - 4 * H).toISOString().slice(0, 16));
      expect((await fresh(c.id)).commitments).toMatchObject({ arrivalBy: new Date(from).toISOString(), visitId: a.id, source: "ai" });
      expect((await ofType(c.id, "case.stage_changed")).at(-1)).toMatchObject({ actorKind: "ai", data: expect.objectContaining({ to: "scheduled" }) });

      // Evidence (work in progress): twice per item, then the property manager decides.
      await setVisit(a.id, { status: "in_progress" });
      await syncCase(await fresh(c.id));
      const ask = async () => (await decide(c.id, {
        basedOnSequence: (await fresh(c.id)).lastSequence,
        proposals: [{ proposalId: pid("ev"), action: "request_evidence", params: { visitId: a.id, items: ["Photo of the outdoor unit"] } }],
      })).body.results[0];
      expect(await ask()).toMatchObject({ status: "applied" });
      expect(await ask()).toMatchObject({ status: "applied" });
      expect(await ask()).toMatchObject({ status: "refused", reason: expect.stringContaining("asked for 2 times already") });
      const evMsgs = (await pool.query("SELECT body FROM job_messages WHERE org_meta->>'subject' = 'evidence' AND org_meta->>'caseId' = $1", [c.id])).rows;
      expect(evMsgs.length).toBe(2);
      expect(evMsgs[0].body).toContain("Photo of the outdoor unit");
    } finally {
      await setOrg({ aiCoordinationMode: "supervised" });
    }
  });

  it("follow-ups: the coordinator cancels its own question (followup.cancelled), never a decision Hasi waits for", async () => {
    const { c, a } = await acceptedCase();
    const ask = pid("ask");
    await decide(c.id, { basedOnSequence: (await fresh(c.id)).lastSequence, proposals: [{ proposalId: ask, action: "ask_staff", params: { luchaUserId: "u-pam", question: "Gate open?" } }] });
    await call("post", `/api/v1/org/proposals/${ask}/decision`, { decision: "approve", actor: pam });
    await setVisit(a.id, { status: "provider_marked_complete", completionSubmittedAt: new Date(), completionFinalAmount: 100, completionDescription: "Done" });
    await syncCase(await fresh(c.id));
    const list = await staffActions(c.id);
    const question = list.find((x) => x.kind === "question")!, price = list.find((x) => x.kind === "price_confirmation")!;
    expect(price).toBeTruthy();
    const r = await decide(c.id, { basedOnSequence: (await fresh(c.id)).lastSequence, cancelFollowUps: [question.id, price.id, `sa_nope_${tag}`] });
    expect(r.body.followUps).toEqual([
      { id: question.id, status: "cancelled" },
      { id: price.id, status: "refused", reason: expect.stringContaining("Only a Lucha person can close this") },
      { id: `sa_nope_${tag}`, status: "not_found" },
    ]);
    const [fc] = await ofType(c.id, "followup.cancelled");
    expect(fc.data).toMatchObject({ staffActionId: question.id, subject: "Gate open?", reason: "cancelled_by_coordinator" });
    expect((await staffActions(c.id)).find((x) => x.id === price.id)?.status).toBe("open");
  });

  // ─── Staff question (sync) ─────────────────────────────────────────────────

  it("staff_question: the answer within the wait (45 s by contract), a short injected timeout, refusals; Hasi keeps no copy of the text", async () => {
    expect(STAFF_QUESTION_TIMEOUT_MS).toBe(45_000);
    await setOrg({ aiCoordinationState: null });
    const { c } = await acceptedCase();
    lucha.question = "answer";
    const r = await askLuchaCoordinator(ORG, c.id, "u-pam", "When is he coming?");
    expect(r).toEqual({ ok: true, answer: "Mark arrives at 3 PM.", results: [] });
    const s = sentFor(c.id).at(-1)!;
    expect(s.signatureOk).toBe(true);
    expect(s.body).toMatchObject({ caseId: c.id, mode: "staff_question", staff: { luchaUserId: "u-pam", question: "When is he coming?" } });
    expect(s.body.snapshot.case.caseId).toBe(c.id);
    const [ex] = await ofType(c.id, "ai.staff_exchange");
    expect(ex.data).toEqual({ luchaUserId: "u-pam", question: "When is he coming?", answer: "Mark arrives at 3 PM." });
    const row = (await requests(c.id)).find((x) => x.mode === "staff_question")!;
    expect(row).toMatchObject({ status: "answered", caseId: c.id });
    expect(JSON.stringify(row)).not.toContain("When is he coming");

    // An answer with decisions: they go through the action checker too. Supervised mode, but the person who asked
    // is the home's property manager, the coordinator's boss (18 Nov): approved in Pam's name and run at once.
    const p = pid("qmsg");
    lucha.answer = { answer: "I asked Mark.", decision: { basedOnSequence: (await fresh(c.id)).lastSequence, proposals: [{ proposalId: p, action: "message_provider", params: { text: "When will you arrive?" } }] } };
    const r2 = await askLuchaCoordinator(ORG, c.id, "u-pam", "Ask him please");
    expect(r2).toMatchObject({ ok: true, answer: "I asked Mark.", results: [{ proposalId: p, status: "applied" }] });
    const [prop] = await db.select().from(aiCoordinationProposalsTable).where(eq(aiCoordinationProposalsTable.proposalId, p));
    expect([prop.status, prop.decision, prop.decidedByName]).toEqual(["applied", "approve", expect.stringContaining("Pam")]);
    lucha.answer = { answer: "Mark arrives at 3 PM." };

    // Short timeout injected instead of 45 s.
    lucha.question = "slow";
    const t0 = Date.now();
    const slow = await askLuchaCoordinator(ORG, c.id, "u-pam", "Still there?", { timeoutMs: 200 });
    expect(slow).toMatchObject({ ok: false, reason: "timeout" });
    expect(Date.now() - t0).toBeLessThan(3_000);
    lucha.question = "answer";

    expect(await askLuchaCoordinator(ORG, c.id, "u-otto", "Hi?")).toMatchObject({ ok: false, reason: "forbidden" });
    expect(await askLuchaCoordinator(ORG, c.id, "u-pam", "")).toMatchObject({ ok: false, reason: "invalid" });
    expect(await askLuchaCoordinator(OTHER, null, "u-pam", "Hi?")).toMatchObject({ ok: false, reason: "not_enabled" });
    // Without a case: only the person's listing is checked.
    expect(await askLuchaCoordinator(ORG, null, "u-otto", "What is open?")).toMatchObject({ ok: true });
    expect(sent.at(-1)!.body).toMatchObject({ caseId: null, mode: "staff_question", snapshot: null });

    // Without a case in request, Lucha returns { answer, caseId, decision }: applied against that case for an authorized manager.
    const { c: c2, a: a2 } = await acceptedCase();
    const dueIso = iso(24 * H);
    const wFrom = iso(20 * H), wTo = iso(22 * H);
    const pDue = pid("sdue"), pSchFail = pid("sschf");
    lucha.answer = {
      answer: "Setting the deadline now.",
      caseId: c2.id,
      decision: {
        basedOnSequence: (await fresh(c2.id)).lastSequence,
        proposals: [
          { proposalId: pDue, action: "set_deadline", params: { completeBy: dueIso } },
          { proposalId: pSchFail, action: "schedule_visit", params: { window: { from: wFrom, to: wTo } } },
        ],
      },
    };
    const rResolved = await askLuchaCoordinator(ORG, null, "u-pam", "Gold goat needs to finish tomorrow");
    expect(rResolved).toMatchObject({
      ok: true,
      caseId: c2.id,
      results: [{ proposalId: pDue, status: "applied" }, { proposalId: pSchFail, status: "refused", reason: expect.stringContaining("occupancy missing") }],
      actions: [
        { proposalId: pDue, action: "set_deadline", status: "applied", completeBy: new Date(dueIso).toISOString(), providerNotified: true },
        { proposalId: pSchFail, action: "schedule_visit", status: "refused", reason: expect.stringContaining("occupancy missing") },
      ],
    });
    expect((await visit(a2.id)).requestedCompletionDate).toBe(new Intl.DateTimeFormat("en-CA", { timeZone: "America/Aruba" }).format(new Date(dueIso)));

    // Otto (EXT2 only) cannot have Lucha's reply.caseId apply decisions to Pam's EXT case.
    const pBadScope = pid("sscope");
    lucha.answer = {
      answer: "Checking.",
      caseId: c2.id,
      decision: { basedOnSequence: (await fresh(c2.id)).lastSequence, proposals: [{ proposalId: pBadScope, action: "set_deadline", params: { completeBy: dueIso } }] },
    };
    const rForbiddenCase = await askLuchaCoordinator(ORG, null, "u-otto", "Change deadline");
    expect(rForbiddenCase.ok && rForbiddenCase.caseId).toBeUndefined();
    expect(rForbiddenCase.ok && rForbiddenCase.results).toEqual([]);
    expect((await db.select().from(aiCoordinationProposalsTable).where(eq(aiCoordinationProposalsTable.proposalId, pBadScope)))).toEqual([]);

    lucha.answer = { answer: "Mark arrives at 3 PM." };
    await setOrg({ aiCoordinationState: null });
  });

  // ─── Outage ────────────────────────────────────────────────────────────────

  it("outage: failures for 5 minutes (or Lucha's 503) → ai.unavailable once, admins once, a staff action instead; ai.restored when it answers", async () => {
    await setOrg({ aiCoordinationState: null });
    // Every other waiting request of this organization is out of the way.
    await pool.query("UPDATE ai_coordination_requests SET status = 'skipped' WHERE org_id = $1 AND status IN ('pending', 'sent')", [ORG]);
    lucha.caseUpdate = "down";
    await setOtherCasesAside();
    const { c, a } = await acceptedCase();
    await providerSays(a.id, "The part is broken, I need a new one.");
    await syncCase(await fresh(c.id));
    await tick(25_000);
    let [req] = (await requests(c.id)).filter((x) => x.status === "pending");
    expect(req).toMatchObject({ attempts: 1, lastError: "fetch failed" });
    expect((await orgState())?.failingSince).toBeTruthy();
    expect(await ofType(c.id, "ai.unavailable")).toEqual([]);

    // Still failing after 5 minutes: unavailable.
    await tick(7 * MIN);
    const since = (await orgState())!.unavailableSince;
    expect(since).toBeTruthy();
    const [un] = await ofType(c.id, "ai.unavailable");
    expect(un.data).toEqual({ since });
    const fallback = (await staffActions(c.id)).filter((x) => x.kind === "case_review");
    expect(fallback.length).toBe(1);
    expect(fallback[0]).toMatchObject({ status: "open", ownerLuchaUserId: "u-pam" });
    expect((fallback[0].data as any).text).toContain("unavailable since");
    expect((await ofType(c.id, "staff_action.required")).some((e) => (e.data as any).kind === "case_review")).toBe(true);
    expect((await adminNotesSettled(`org-ai-unavailable:${ORG}:%`, 1)).length).toBe(1);

    // Lucha's own 503 while unavailable: no second event, notice or staff action. Staff questions get "unavailable" at once.
    lucha.caseUpdate = "503";
    await tick(40 * MIN);
    await tick(80 * MIN);
    expect((await ofType(c.id, "ai.unavailable")).length).toBe(1);
    expect((await staffActions(c.id)).filter((x) => x.kind === "case_review").length).toBe(1);
    expect((await adminNotes(`org-ai-unavailable:${ORG}:%`)).length).toBe(1);
    const before = sent.length;
    expect(await askLuchaCoordinator(ORG, c.id, "u-pam", "Any news?")).toMatchObject({ ok: false, reason: "unavailable", since });
    expect(sent.length).toBe(before);
    // Nothing was decided by silence.
    expect(await visit(a.id)).toMatchObject({ status: "accepted" });
    expect((await fresh(c.id)).nextAction).toBeNull();
    [req] = (await requests(c.id)).filter((x) => x.status === "pending");
    expect(req.attempts).toBeGreaterThanOrEqual(2);

    // Back: the waiting request goes out, ai.restored, the stand-in staff action is closed, admins told.
    lucha.caseUpdate = "202";
    await tick(3 * H);
    expect(await orgState()).toBeNull();
    const [rs] = await ofType(c.id, "ai.restored");
    expect(rs.data).toMatchObject({ since });
    expect((await requests(c.id)).some((x) => x.status === "sent")).toBe(true);
    expect((await staffActions(c.id)).find((x) => x.kind === "case_review")).toMatchObject({ status: "resolved", outcome: "coordinator_back" });
    expect((await adminNotesSettled(`org-ai-restored:${ORG}:%`, 1)).length).toBe(1);
  });

  it("Lucha's 503 `unavailable` is an outage at once, with Lucha's since", async () => {
    await setOrg({ aiCoordinationState: null });
    await pool.query("UPDATE ai_coordination_requests SET status = 'skipped' WHERE org_id = $1 AND status IN ('pending', 'sent')", [ORG]);
    lucha.caseUpdate = "503";
    await setOtherCasesAside();
    const { c } = await acceptedCase();
    await tick(25_000);
    const since = new Date(lucha.since).toISOString();
    expect((await orgState())?.unavailableSince).toBe(since);
    expect((await ofType(c.id, "ai.unavailable"))[0]?.data).toEqual({ since });
    lucha.caseUpdate = "202";
    await tick(H);
    expect((await ofType(c.id, "ai.restored")).length).toBe(1);
    await setOrg({ aiCoordinationState: null });
  });

  // ─── Missed commitments ────────────────────────────────────────────────────

  it("a missed arrival commitment raises the handover decision (existing missed-arrival logic) and asks the coordinator", async () => {
    await setOrg({ aiCoordinationState: null });
    lucha.caseUpdate = "202";
    await setOtherCasesAside();
    const { c, a } = await acceptedCase();
    await tick(25_000);
    const arrivalBy = new Date(Date.now() - 2 * H).toISOString();
    const r = await decide(c.id, { basedOnSequence: (await fresh(c.id)).lastSequence, commitments: { arrivalBy } });
    expect(r.status).toBe(200);
    await staffActionTick(new Date(), { orgId: ORG });
    const [h] = await ofType(c.id, "handover.decision_needed");
    expect(h.data).toMatchObject({ visitId: a.id, reason: "missed_arrival" });
    const hand = (await staffActions(c.id)).find((x) => x.kind === "handover")!;
    expect((hand.data as any).visitTime).toBe(arrivalBy);
    await tick(25_000);
    const asked = sentFor(c.id).filter((x) => x.body.mode === "case_update").at(-1)!;
    expect(["handover.decision_needed", "commitment_missed", "staff_action.required"]).toContain(asked.body.trigger);
    expect((await requests(c.id)).some((x) => ((x.triggerKeys as string[]) ?? []).includes(`commitment_missed:arrival:${arrivalBy}`)) || asked.body.trigger === "handover.decision_needed").toBe(true);
  });

  it("no secrets, provider contact or fee in anything Hasi answered or sent", () => {
    for (const raw of [...responses, ...sent.map((s) => s.raw)]) {
      expect(raw).not.toContain(PROV_EMAIL);
      expect(raw).not.toMatch(PROV_PHONE);
      for (const secret of [hasiSign.secret, sign.secret, apiKey]) expect(raw).not.toContain(secret);
    }
  });
});
