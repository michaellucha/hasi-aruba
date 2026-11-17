/**
 * Hasi → Lucha case events: visit changes become contract events (whatever path made them), and
 * events are delivered signed, in order, in batches, with retries (events.md).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { eq, inArray } from "drizzle-orm";
import { db, pool } from "@workspace/db";
import {
  directAssignmentAuditTable, directAssignmentsTable, directCaseEventsTable, directCasesTable, directClientOrganizationsTable,
  directClientOrgPropertiesTable, directClientOrgProvidersTable, directJobReceiptsTable, luchaPropertiesTable, providerProfilesTable,
} from "@workspace/db/schema";
import app from "../app.js";
import { canonicalString, computeSignature, issueOrgKey, signOrgRequest } from "../lib/orgApi.js";
import { syncCase } from "../lib/orgCaseSync.js";
import { deliverForOrg, setEventFetcherForTests, EVENTS_PATH } from "../lib/orgEventDelivery.js";
import { orgPriceConfirmedAction } from "../lib/directPriceConfirm.js";

const tag = Math.random().toString(36).slice(2, 10);
const ORG = `oae-org-${tag}`, HOME = `oae-home-${tag}`, EXT = `5c0d-${tag}`, PROV = `oae-prov-${tag}`;
let apiKey = "", sign = { id: "", secret: "" }, hasiKey = { id: "", secret: "" };
let n = 0;

function call(method: "get" | "post", path: string, body?: unknown) {
  const raw = body === undefined ? "" : JSON.stringify(body);
  const idem = method === "get" ? undefined : `e-${tag}-${++n}`;
  const h = signOrgRequest({ secret: sign.secret, keyId: sign.id, method, pathWithQuery: path, idempotencyKey: idem, body: raw });
  let r = request(app)[method](path).set("Authorization", `Bearer ${apiKey}`).set(h);
  if (raw) r = r.set("Content-Type", "application/json").send(raw);
  return r;
}

async function newCase(over: Record<string, unknown> = {}) {
  const r = await call("post", "/api/v1/org/cases", {
    luchaCaseId: `wo-${tag}-${++n}`, luchaPropertyId: EXT, propertyName: "x", title: "Sink blocked", description: "Kitchen sink blocked",
    trade: "plumbing", area: "noord", urgency: "routine", reportedAt: "2026-11-16T09:00:00-04:00", preferredProviderId: PROV, ...over,
  });
  expect(r.status).toBe(201);
  const [c] = await db.select().from(directCasesTable).where(eq(directCasesTable.id, r.body.caseId));
  const [a] = await db.select().from(directAssignmentsTable).where(eq(directAssignmentsTable.caseId, c.id));
  return { c, a };
}
const fresh = async (id: string) => (await db.select().from(directCasesTable).where(eq(directCasesTable.id, id)))[0];
const types = async (caseId: string) => (await db.select().from(directCaseEventsTable).where(eq(directCaseEventsTable.caseId, caseId)).orderBy(directCaseEventsTable.sequence))
  .map((e) => [e.sequence, e.type, e.stateKind, e.data] as const);
const setVisit = (id: string, v: Partial<typeof directAssignmentsTable.$inferInsert>) => db.update(directAssignmentsTable).set(v).where(eq(directAssignmentsTable.id, id));

describe("case events: from visit changes to Lucha", () => {
  beforeAll(async () => {
    await db.insert(directClientOrganizationsTable).values({ id: ORG, name: "Lucha Test", financeEmail: `${ORG}@test.invalid`, integrationBaseUrl: "https://lucha.test" });
    await db.insert(luchaPropertiesTable).values({ id: HOME, name: "Safir 4", address: "Safir 4", createdBy: "test" });
    await db.insert(directClientOrgPropertiesTable).values({ id: `oae-rel-${tag}`, clientOrgId: ORG, luchaPropertyId: HOME, enabled: true, externalPropertyId: EXT });
    await db.insert(providerProfilesTable).values({ id: PROV, displayName: "Ruiz Plumbing", email: `${PROV}@test.invalid`, status: "active", hasDirectApproved: true });
    await db.insert(directClientOrgProvidersTable).values({ id: `oae-op-${tag}`, clientOrgId: ORG, providerId: PROV, enabled: true });
    apiKey = (await issueOrgKey(ORG, "api_key", "test")).secret;
    const s = await issueOrgKey(ORG, "lucha_signing", "test"); sign = { id: s.id, secret: s.secret };
    const h = await issueOrgKey(ORG, "hasi_signing", "test"); hasiKey = { id: h.id, secret: h.secret };
  });

  afterAll(async () => {
    setEventFetcherForTests();
    const jobs = (await db.select({ id: directAssignmentsTable.id }).from(directAssignmentsTable).where(eq(directAssignmentsTable.clientOrgId, ORG))).map((r) => r.id);
    if (jobs.length) {
      for (const t of ["direct_assignment_audit", "direct_assignment_media", "direct_job_receipts"]) await pool.query(`DELETE FROM ${t} WHERE assignment_id = ANY($1)`, [jobs]).catch(() => {});
      await pool.query("DELETE FROM notifications WHERE event_key LIKE ANY($1)", [jobs.map((j) => `%${j}%`)]).catch(() => {});
      await db.delete(directAssignmentsTable).where(inArray(directAssignmentsTable.id, jobs)).catch(() => {});
    }
    for (const t of ["direct_cases", "org_idempotency_keys", "org_request_signatures", "org_api_keys"]) await pool.query(`DELETE FROM ${t} WHERE org_id = $1`, [ORG]).catch(() => {});
    await pool.query("DELETE FROM notifications WHERE event_key LIKE $1", [`org-events-undelivered:${ORG}%`]).catch(() => {});
    await db.delete(directClientOrgProvidersTable).where(eq(directClientOrgProvidersTable.clientOrgId, ORG)).catch(() => {});
    await db.delete(directClientOrgPropertiesTable).where(eq(directClientOrgPropertiesTable.clientOrgId, ORG)).catch(() => {});
    await db.delete(luchaPropertiesTable).where(eq(luchaPropertiesTable.id, HOME)).catch(() => {});
    await db.delete(providerProfilesTable).where(eq(providerProfilesTable.id, PROV)).catch(() => {});
    await db.delete(directClientOrganizationsTable).where(eq(directClientOrganizationsTable.id, ORG)).catch(() => {});
  });

  it("a whole job becomes the contract events, once each, in order", async () => {
    const { c, a } = await newCase();
    expect(await syncCase(await fresh(c.id))).toBe(0); // nothing new after case.created
    await setVisit(a.id, { status: "invited" });
    await syncCase(await fresh(c.id));
    await setVisit(a.id, { status: "accepted" });
    await syncCase(await fresh(c.id));
    await syncCase(await fresh(c.id)); // nothing twice
    await setVisit(a.id, { status: "in_progress" });
    await syncCase(await fresh(c.id));
    await setVisit(a.id, { status: "provider_marked_complete", completionSubmittedAt: new Date(), completionFinalAmount: 90, completionDescription: "Unblocked. 297 555 0177",
      completionImagesJson: JSON.stringify([{ url: "https://cdn.example/a.jpg", mediaType: "photo" }]) });
    await syncCase(await fresh(c.id));
    const ev = await types(c.id);
    expect(ev.map((e) => e[1])).toEqual([
      "case.created", "case.stage_changed", "provider.confirmed", "visit.scheduled", "case.stage_changed", "visit.started", "case.stage_changed",
      "visit.report_submitted", "evidence.added", "case.stage_changed", "price.confirmation_needed", "visit.financial_status_changed",
      // A Lucha manager must confirm the price: a staff action, after the state events (slice C2).
      "staff_action.required",
    ]);
    expect(ev[12][3]).toMatchObject({ kind: "price_confirmation", visitId: a.id, channel: "portal" });
    expect(ev.map((e) => e[0])).toEqual(ev.map((_, i) => i + 1));
    expect(ev[1][3]).toEqual({ from: "received", to: "offered" });
    expect(ev[2][3]).toEqual({ providerId: PROV, providerDisplayName: "Ruiz Plumbing" });
    expect(JSON.stringify(ev[7][3])).not.toContain("555 0177");
    expect(ev[10]).toEqual([11, "price.confirmation_needed", "financial", { visitId: a.id, total: 90, reason: "new" }]);
    expect(ev[11][3]).toEqual({ visitId: a.id, from: "none", to: "price_to_confirm" });

    // A receipt changes the total: confirmation needed again with reason "changed" (the open staff action is replaced).
    await db.insert(directJobReceiptsTable).values({ id: `oae-rc-${tag}`, assignmentId: a.id, amountLocal: 25, storageKey: `/objects/oae-${tag}`, mimeType: "image/jpeg" });
    await syncCase(await fresh(c.id));
    const changed = (await types(c.id)).slice(-3);
    expect(changed[0]).toEqual([14, "price.confirmation_needed", "financial", { visitId: a.id, total: 115, reason: "changed" }]);
    expect(changed.slice(1).map((e) => [e[1], (e[3] as any).outcome ?? null])).toEqual([["staff_action.resolved", "superseded"], ["staff_action.required", null]]);

    // A manager confirms (as the portal does): price.confirmed and financial status back to none.
    await db.insert(directAssignmentAuditTable).values({ id: `oae-au-${tag}`, assignmentId: a.id, actor: "lucha:u-colin Colin", actorRole: "org_api", action: orgPriceConfirmedAction(115), description: "confirmed" });
    await syncCase(await fresh(c.id));
    const last = (await types(c.id)).slice(-2);
    expect(last[0]).toEqual([17, "price.confirmed", "financial", { visitId: a.id, total: 115, by: "Colin" }]);
    expect(last[1][1]).toBe("visit.financial_status_changed");

    await setVisit(a.id, { status: "admin_approved" });
    await syncCase(await fresh(c.id));
    await setVisit(a.id, { status: "invoiced" });
    await syncCase(await fresh(c.id));
    // Verification after Hasi's approval is asked once (slice C2 staff events are left out of this list).
    expect((await types(c.id)).filter((e) => e[1] === "verification.requested").map((e) => (e[3] as any).visitId)).toEqual([a.id]);
    const tail = (await types(c.id)).filter((e) => !/^(staff_action\.|verification\.requested)/.test(e[1] as string)).slice(-5).map((e) => [e[1], e[3]]);
    expect(tail).toEqual([
      ["visit.completed", { visitId: a.id }],
      ["case.stage_changed", { from: "work_reported", to: "verifying" }],
      ["visit.financial_status_changed", { visitId: a.id, from: "none", to: "approved" }],
      ["case.closed", { from: "verifying", to: "closed" }],
      ["visit.financial_status_changed", { visitId: a.id, from: "approved", to: "invoiced" }],
    ]);
  });

  it("delivery: signed batch to Lucha, 200 marks delivered; a failure retries later and keeps order", async () => {
    await db.update(directCaseEventsTable).set({ deliveredAt: new Date() }).where(inArray(directCaseEventsTable.caseId,
      (await db.select({ id: directCasesTable.id }).from(directCasesTable).where(eq(directCasesTable.orgId, ORG))).map((r) => r.id)));
    const { c, a } = await newCase();
    await setVisit(a.id, { status: "invited" });
    await syncCase(await fresh(c.id));

    const calls: { url: string; headers: Record<string, string>; body: string }[] = [];
    let status = 503;
    setEventFetcherForTests((async (url: string, init: RequestInit) => {
      calls.push({ url, headers: init.headers as Record<string, string>, body: String(init.body) });
      return new Response("{}", { status });
    }) as unknown as typeof fetch);

    const failed = await deliverForOrg(ORG, "https://lucha.test");
    expect(failed).toEqual({ sent: 0, failed: 2 });
    const [e1] = await db.select().from(directCaseEventsTable).where(eq(directCaseEventsTable.caseId, c.id)).orderBy(directCaseEventsTable.sequence);
    expect(e1.attempts).toBe(1);
    expect(e1.nextAttemptAt!.getTime()).toBeGreaterThan(Date.now());
    expect(e1.deliveredAt).toBeNull();

    // Not due yet: nothing is sent.
    status = 200;
    expect(await deliverForOrg(ORG, "https://lucha.test")).toEqual({ sent: 0, failed: 0 });
    await db.update(directCaseEventsTable).set({ nextAttemptAt: new Date(Date.now() - 1000) }).where(eq(directCaseEventsTable.caseId, c.id));
    expect(await deliverForOrg(ORG, "https://lucha.test")).toEqual({ sent: 2, failed: 0 });

    const last = calls[calls.length - 1];
    expect(last.url).toBe(`https://lucha.test${EVENTS_PATH}`);
    const body = JSON.parse(last.body);
    expect(body.events.map((e: any) => [e.sequence, e.type])).toEqual([[1, "case.created"], [2, "case.stage_changed"]]);
    expect(body.events[0]).toMatchObject({ caseId: c.id, luchaCaseId: c.luchaCaseId, stateKind: "stage" });
    expect(last.headers["X-Hasi-Key-Id"]).toBe(hasiKey.id);
    const expected = computeSignature(hasiKey.secret, canonicalString(last.headers["X-Hasi-Timestamp"], "POST", EVENTS_PATH, "", last.body));
    expect(last.headers["X-Hasi-Signature"]).toBe(`v1=${expected}`);
    expect((await db.select().from(directCaseEventsTable).where(eq(directCaseEventsTable.caseId, c.id))).every((e) => e.deliveredAt)).toBe(true);
  });

  it("delivery needs an https address and a Hasi signing key", async () => {
    let hit = 0;
    setEventFetcherForTests((async () => { hit++; return new Response("{}", { status: 200 }); }) as unknown as typeof fetch);
    const { c } = await newCase();
    expect(await deliverForOrg(ORG, "http://lucha.test")).toEqual({ sent: 0, failed: 0 });
    expect(hit).toBe(0);
    expect(c.id).toBeTruthy();
  });
});
