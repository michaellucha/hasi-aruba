/**
 * Lucha ↔ Hasi server API, money and verification (contract hasi-lucha-v1 1.0.0-draft.7):
 * price confirmation, property-manager verification (corrective visit on not_fixed), charge flag,
 * invoices, invoice-line disputes and the provider list. Lucha never sees Hasi's fee, provider
 * earnings or a provider's phone or email.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { eq, inArray } from "drizzle-orm";
import { db, pool } from "@workspace/db";
import {
  directAssignmentAuditTable, directAssignmentsTable, directCaseEventsTable, directCasesTable, directClientOrganizationsTable,
  directClientOrgPropertiesTable, directClientOrgProvidersTable, directEligibleJobsTable, directInvoiceJobsTable, directInvoicesTable,
  directJobReceiptsTable, luchaPropertiesTable, orgAccountsTable, providerAreasTable, providerProfilesTable,
} from "@workspace/db/schema";
import app from "../app.js";
import { issueOrgKey, signOrgRequest } from "../lib/orgApi.js";
import { syncCase } from "../lib/orgCaseSync.js";
import { signToken } from "../lib/auth.js";
import { ObjectStorageService } from "../lib/objectStorage.js";

const tag = Math.random().toString(36).slice(2, 10);
const ORG = `oam-org-${tag}`, OTHER = `oam-other-${tag}`, HOME = `oam-home-${tag}`, HOME2 = `oam-home2-${tag}`;
const EXT = `3e5b7a10-${tag}`, EXT2 = `9a8c6d42-${tag}`, PROV = `oam-prov-${tag}`, OFF = `oam-off-${tag}`;
const PROV_EMAIL = `${PROV}@test.invalid`, PROV_WA = "+2975550177";
let apiKey = "", sign = { id: "", secret: "" }, otherKey = "", otherSign = { id: "", secret: "" };
let n = 0;
const bodies: string[] = [];

type Method = "get" | "post" | "put" | "delete";
async function call(method: Method, path: string, body?: unknown, who: "lucha" | "other" = "lucha") {
  const raw = body === undefined ? "" : JSON.stringify(body);
  const s = who === "lucha" ? sign : otherSign;
  const idem = method === "get" ? undefined : `m-${tag}-${++n}`;
  const h = signOrgRequest({ secret: s.secret, keyId: s.id, method, pathWithQuery: path, idempotencyKey: idem, body: raw });
  let r = request(app)[method](path).set("Authorization", `Bearer ${who === "lucha" ? apiKey : otherKey}`).set(h);
  if (raw) r = r.set("Content-Type", "application/json").send(raw);
  const res = await r;
  bodies.push(JSON.stringify(res.body ?? null));
  return res;
}

const colin = { luchaUserId: "u-colin", displayName: "Colin" };   // operations manager, EXT, canVerify + canConfirmPrice
const vera = { luchaUserId: "u-vera", displayName: "Vera" };      // agent, EXT, no permissions
const otto = { luchaUserId: "u-otto", displayName: "Otto" };      // property manager of EXT2 only

async function newCase(over: Record<string, unknown> = {}) {
  const r = await call("post", "/api/v1/org/cases", {
    luchaCaseId: `wo-${tag}-${++n}`, luchaPropertyId: EXT, propertyName: "x", title: "Sink blocked", description: "Kitchen sink blocked",
    trade: "plumbing", area: "noord", urgency: "routine", reportedAt: "2026-11-16T09:00:00-04:00", preferredProviderId: PROV,
    createdBy: colin, ...over,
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
const ADMIN_EMAIL = `oam-admin-${tag}@test.invalid`;
/** Hasi's admin API as an admin (or staff) user. */
async function admin(method: "get" | "post" | "patch", path: string, body?: unknown, role: "admin" | "staff" = "admin") {
  const token = signToken({ sub: `oam-${role}-${tag}`, role, email: role === "admin" ? ADMIN_EMAIL : `oam-staff-${tag}@test.invalid` }, 300);
  const r = request(app)[method](path).set("Authorization", `Bearer ${token}`);
  return body === undefined ? r : r.send(body as object);
}
const adminNote = async (like: string) => (await pool.query("SELECT title, body FROM notifications WHERE recipient_type = 'admin' AND event_key LIKE $1", [like])).rows as { title: string; body: string }[];
const reported = (extra: Partial<typeof directAssignmentsTable.$inferInsert> = {}) => ({
  status: "provider_marked_complete", completionSubmittedAt: new Date(Date.now() - 60_000), completionFinalAmount: 100,
  completionDescription: "Cleared the drain", ...extra,
});

describe("org API: money and verification", () => {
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
      { id: `oam-rel1-${tag}`, clientOrgId: ORG, luchaPropertyId: HOME, enabled: true, externalPropertyId: EXT },
      { id: `oam-rel2-${tag}`, clientOrgId: ORG, luchaPropertyId: HOME2, enabled: true, externalPropertyId: EXT2 },
    ]);
    await db.insert(providerProfilesTable).values([
      { id: PROV, displayName: "Ruiz Plumbing", email: PROV_EMAIL, whatsapp: PROV_WA, status: "active", hasDirectApproved: true },
      { id: OFF, displayName: "Not Listed", email: `${OFF}@test.invalid`, status: "active", hasDirectApproved: true },
    ]);
    await db.insert(providerAreasTable).values({ id: `oam-pa-${tag}`, providerId: PROV, areaId: "area-002" });
    await db.insert(directClientOrgProvidersTable).values({ id: `oam-op-${tag}`, clientOrgId: ORG, providerId: PROV, enabled: true });
    apiKey = (await issueOrgKey(ORG, "api_key", "test")).secret;
    const s = await issueOrgKey(ORG, "lucha_signing", "test"); sign = { id: s.id, secret: s.secret };
    otherKey = (await issueOrgKey(OTHER, "api_key", "test")).secret;
    const os = await issueOrgKey(OTHER, "lucha_signing", "test"); otherSign = { id: os.id, secret: os.secret };
    const staff = await call("put", "/api/v1/org/staff", { version: 1, staff: [
      { luchaUserId: "u-colin", name: "Colin", phone: "+2975550101", role: "operations_manager", homes: [EXT], canVerify: true, canConfirmPrice: true },
      { luchaUserId: "u-vera", name: "Vera", phone: "+2975550102", role: "agent", homes: [EXT] },
      { luchaUserId: "u-otto", name: "Otto", phone: "+2975550103", role: "property_manager", homes: [EXT2], canVerify: true, canConfirmPrice: true },
    ] });
    expect(staff.status).toBe(200);
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    const orgs = [ORG, OTHER];
    const jobs = (await db.select({ id: directAssignmentsTable.id }).from(directAssignmentsTable).where(inArray(directAssignmentsTable.clientOrgId, orgs))).map((r) => r.id);
    const invoices = (await db.select({ id: directInvoicesTable.id }).from(directInvoicesTable).where(inArray(directInvoicesTable.clientOrgId, orgs))).map((r) => r.id);
    await pool.query("DELETE FROM org_invoice_line_disputes WHERE org_id = ANY($1)", [orgs]).catch(() => {});
    if (invoices.length) await db.delete(directInvoiceJobsTable).where(inArray(directInvoiceJobsTable.invoiceId, invoices)).catch(() => {});
    await db.delete(directEligibleJobsTable).where(inArray(directEligibleJobsTable.clientOrgId, orgs)).catch(() => {});
    if (invoices.length) await db.delete(directInvoicesTable).where(inArray(directInvoicesTable.id, invoices)).catch(() => {});
    if (jobs.length) {
      for (const t of ["direct_assignment_audit", "direct_assignment_media", "direct_job_receipts"]) await pool.query(`DELETE FROM ${t} WHERE assignment_id = ANY($1)`, [jobs]).catch(() => {});
      await pool.query("DELETE FROM notifications WHERE event_key LIKE ANY($1)", [jobs.map((j) => `%${j}%`)]).catch(() => {});
      await db.delete(directAssignmentsTable).where(inArray(directAssignmentsTable.id, jobs)).catch(() => {});
    }
    await pool.query("DELETE FROM audit_logs WHERE entity_id LIKE $1", [`${ORG}:%`]).catch(() => {});
    for (const t of ["direct_cases", "org_staff_members", "org_idempotency_keys", "org_request_signatures", "org_api_keys"]) {
      await pool.query(`DELETE FROM ${t} WHERE org_id = ANY($1)`, [orgs]).catch(() => {});
    }
    await db.delete(providerAreasTable).where(eq(providerAreasTable.providerId, PROV)).catch(() => {});
    await db.delete(directClientOrgProvidersTable).where(eq(directClientOrgProvidersTable.clientOrgId, ORG)).catch(() => {});
    await db.delete(directClientOrgPropertiesTable).where(inArray(directClientOrgPropertiesTable.clientOrgId, orgs)).catch(() => {});
    await db.delete(luchaPropertiesTable).where(inArray(luchaPropertiesTable.id, [HOME, HOME2, `oam-home3-${tag}`])).catch(() => {});
    await db.delete(orgAccountsTable).where(eq(orgAccountsTable.orgId, ORG)).catch(() => {});
    await db.delete(providerProfilesTable).where(inArray(providerProfilesTable.id, [PROV, OFF])).catch(() => {});
    await db.delete(directClientOrganizationsTable).where(inArray(directClientOrganizationsTable.id, orgs)).catch(() => {});
  });

  it("price confirmation: canConfirmPrice + home, exact total, AWG only; recorded like the portal (audit + admin bell)", async () => {
    const { c, a } = await newCase();
    await setVisit(a.id, reported());
    await db.insert(directJobReceiptsTable).values({ id: `oam-rc1-${tag}`, assignmentId: a.id, amountLocal: 20, storageKey: `/objects/oam-${tag}`, mimeType: "image/jpeg", supplier: "Ferreteria +297 555 0123" });
    const path = `/api/v1/org/visits/${a.id}/price-confirmation`;

    expect((await call("post", path, { total: 120 })).body.error).toBe("invalid");
    expect((await call("post", path, { actor: colin })).body.error).toBe("invalid");
    const usd = await call("post", path, { total: { amount: 120, currency: "USD" }, actor: colin });
    expect([usd.status, usd.body.error]).toEqual([422, "rule"]);
    expect((await call("post", path, { total: 120, currency: "EUR", actor: colin })).status).toBe(422);
    expect((await call("post", path, { total: 120, actor: vera })).status).toBe(403);       // no canConfirmPrice
    expect((await call("post", path, { total: 120, actor: otto })).status).toBe(403);       // home not in scope
    expect((await call("post", path, { total: 120, actor: { luchaUserId: "u-nobody", displayName: "X" } })).status).toBe(403);
    const other = await call("post", path, { total: 120, actor: colin }, "other");
    expect([other.status, other.body.error]).toEqual([404, "not_found"]);
    const stale = await call("post", path, { total: 100, actor: colin });
    expect([stale.status, stale.body.error, stale.body.details]).toEqual([409, "stale_state", { total: 120 }]);
    expect((await db.select().from(directAssignmentAuditTable).where(eq(directAssignmentAuditTable.assignmentId, a.id)))
      .some((r) => r.action.startsWith("org_price_confirmed"))).toBe(false);

    const ok = await call("post", path, { total: { amount: 120, currency: "AWG" }, actor: colin });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ work: 100, materials: 20, total: 120, currency: "AWG", confirmedBy: "Colin" });
    expect(ok.body.confirmedAt).toBeTruthy();
    expect(JSON.stringify(ok.body.receipts)).not.toContain("555 0123");
    const audit = (await db.select().from(directAssignmentAuditTable).where(eq(directAssignmentAuditTable.assignmentId, a.id)))
      .filter((r) => r.action.startsWith("org_price_confirmed"));
    expect(audit.map((r) => [r.action, r.actor, r.actorRole])).toEqual([["org_price_confirmed:120.00", "lucha:u-colin Colin", "org_api"]]);
    expect((await adminNote(`direct:${a.id}:org-price-confirmed:%`)).length).toBe(1);
    // A second confirmation of the same total adds nothing.
    expect((await call("post", path, { total: 120, actor: colin })).status).toBe(200);
    expect((await db.select().from(directAssignmentAuditTable).where(eq(directAssignmentAuditTable.assignmentId, a.id)))
      .filter((r) => r.action.startsWith("org_price_confirmed")).length).toBe(1);
    const view = await call("get", `/api/v1/org/cases/${c.id}`);
    expect(view.body.priceToConfirm).toMatchObject({ total: 120, confirmedBy: "Colin" });

    // Refusals by state: an agreed price, no price waiting.
    const agreed = await newCase({ agreedPrice: { amount: 150, currency: "AWG" } });
    await setVisit(agreed.a.id, reported());
    const r1 = await call("post", `/api/v1/org/visits/${agreed.a.id}/price-confirmation`, { total: 150, actor: colin });
    expect([r1.status, r1.body.error]).toEqual([409, "conflict"]);
    const early = await newCase();
    const r2 = await call("post", `/api/v1/org/visits/${early.a.id}/price-confirmation`, { total: 150, actor: colin });
    expect([r2.status, r2.body.error]).toEqual([409, "stale_state"]);
    expect((await call("post", `/api/v1/org/visits/nope-${tag}/price-confirmation`, { total: 1, actor: colin })).status).toBe(404);
  });

  it("verification: canVerify after Hasi approved; request_evidence, then confirm closes the case", async () => {
    const { c, a } = await newCase();
    const path = `/api/v1/org/visits/${a.id}/verification`;
    await setVisit(a.id, reported());
    const notYet = await call("post", path, { result: "confirm", actor: colin });
    expect([notYet.status, notYet.body.error]).toEqual([409, "stale_state"]);

    await setVisit(a.id, { status: "admin_approved", adminApprovedAt: new Date(), adminApprovedAmount: 100 });
    await syncCase(await fresh(c.id));
    expect((await call("get", `/api/v1/org/cases/${c.id}`)).body.stage).toBe("verifying");

    expect((await call("post", path, { result: "maybe", actor: colin })).body.error).toBe("invalid");
    expect((await call("post", path, { result: "not_fixed", actor: colin })).body.error).toBe("invalid");
    expect((await call("post", path, { result: "request_evidence", evidenceItems: [], actor: colin })).body.error).toBe("invalid");
    expect((await call("post", path, { result: "confirm" })).body.error).toBe("invalid");
    expect((await call("post", path, { result: "confirm", actor: vera })).status).toBe(403);
    expect((await call("post", path, { result: "confirm", actor: otto })).status).toBe(403);
    expect((await call("post", path, { result: "confirm", actor: colin }, "other")).status).toBe(404);

    const ev = await call("post", path, { result: "request_evidence", evidenceItems: ["Photo of the drain, call me +297 555 0123"], actor: colin });
    expect(ev.status).toBe(200);
    expect(ev.body.case.stage).toBe("verifying");
    const asked = (await events(c.id)).find((e) => e.type === "verification.evidence_requested")!;
    expect(asked.stateKind).toBeNull();
    expect(JSON.stringify(asked.data)).not.toContain("555 0123");
    expect(asked.data).toMatchObject({ visitId: a.id, by: "Colin" });
    expect((await adminNote(`org-api:evidence:${a.id}:%`)).length).toBe(1);

    const ok = await call("post", path, { result: "confirm", actor: colin });
    expect(ok.status).toBe(200);
    expect(ok.body.case.stage).toBe("closed");
    expect((await visit(a.id)).orgVerification).toBe("confirmed");
    const again = await call("post", path, { result: "confirm", actor: colin });
    expect([again.status, again.body.error]).toEqual([409, "stale_state"]);
    await syncCase(await fresh(c.id));
    const tail = (await events(c.id)).map((e) => [e.type, e.data]);
    expect(tail).toContainEqual(["verification.confirmed", { visitId: a.id, by: "Colin" }]);
    expect(tail[tail.length - 1]).toEqual(["case.closed", { from: "verifying", to: "closed" }]);
    // Money untouched; invoicing does not wait on verification (ready_for_invoice/invoiced stay closed).
    expect((await visit(a.id)).adminApprovedAmount).toBe(100);
  });

  it("verification not_fixed: a corrective draft visit for the same provider; the approved visit keeps its money", async () => {
    const { c, a } = await newCase();
    await setVisit(a.id, reported({ status: "admin_approved", adminApprovedAt: new Date(), adminApprovedAmount: 100 }));
    await db.insert(directEligibleJobsTable).values({ id: `oam-ej0-${tag}`, assignmentId: a.id, providerId: PROV, clientOrgId: ORG, approvedAmount: 100, billingPeriod: "2026-11" });
    const r = await call("post", `/api/v1/org/visits/${a.id}/verification`, { result: "not_fixed", reason: "Still leaking. Guest: +297 555 0123", actor: colin });
    expect(r.status).toBe(200);
    const corr = await visit(r.body.correctiveVisitId);
    expect(corr).toMatchObject({
      caseId: c.id, visitKind: "corrective", followsAssignmentId: a.id, status: "draft", assignedProviderId: PROV,
      labourPrice: null, clientOrgId: ORG, directCategoryId: a.directCategoryId,
    });
    expect(corr.description).toContain("Still leaking");
    expect(corr.description).not.toContain("555 0123");
    const before = await visit(a.id);
    expect(before).toMatchObject({ status: "admin_approved", adminApprovedAmount: 100, orgVerification: "not_fixed" });
    expect((await db.select().from(directEligibleJobsTable).where(eq(directEligibleJobsTable.assignmentId, a.id)))[0].approvedAmount).toBe(100);
    expect(r.body.case.stage).toBe("received");
    const evt = (await events(c.id)).find((e) => e.type === "verification.not_fixed")!;
    expect(evt.data).toMatchObject({ visitId: a.id, correctiveVisitId: corr.id, by: "Colin" });
    expect(JSON.stringify(evt.data)).not.toContain("555 0123");
    expect((await adminNote(`org-api:not-fixed:${a.id}:%`)).length).toBe(1);
    // The old visit is no longer the one to verify.
    const old = await call("post", `/api/v1/org/visits/${a.id}/verification`, { result: "confirm", actor: colin });
    expect([old.status, old.body.error]).toEqual([409, "stale_state"]);
  });

  it("charge flag: any listed staff with the home flags (held); only a manager clears it (?actorLuchaUserId=)", async () => {
    const { c, a } = await newCase();
    const path = `/api/v1/org/visits/${a.id}/charge-flag`;
    const noCharge = await call("post", path, { reason: "Too much", actor: vera });
    expect([noCharge.status, noCharge.body.error]).toEqual([409, "conflict"]);
    await setVisit(a.id, reported());

    expect((await call("post", path, { actor: vera })).body.error).toBe("invalid");
    expect((await call("post", path, { reason: "Too much", actor: otto })).status).toBe(403);
    expect((await call("post", path, { reason: "Too much", actor: vera }, "other")).status).toBe(404);
    const ok = await call("post", path, { reason: "Two hours for a sink? Call +297 555 0123", actor: vera });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ visitId: a.id, flagged: true });
    expect(ok.body.reason).not.toContain("555 0123");
    expect(ok.body.case.financialStatus).toBe("held");
    expect((await visit(a.id)).completionFinalAmount).toBe(100);
    const notes = await adminNote(`org-api:charge-flag:${a.id}:%`);
    expect(notes.length).toBe(1);
    expect(notes[0].body).toContain("Approval of this job is blocked until the flag is cleared (by Lucha, or with Clear flag on the job page)");
    // Flagging again keeps the first flag (no second alert).
    expect((await call("post", path, { reason: "again", actor: colin })).status).toBe(200);
    expect((await adminNote(`org-api:charge-flag:${a.id}:%`)).length).toBe(1);
    await syncCase(await fresh(c.id));
    expect((await events(c.id)).map((e) => [e.type, e.data])).toContainEqual(["visit.financial_status_changed", { visitId: a.id, from: "none", to: "held" }]);

    expect((await call("delete", path)).body.error).toBe("invalid");
    expect((await call("delete", `${path}?actorLuchaUserId=u-vera`)).status).toBe(403);   // an agent cannot clear
    expect((await call("delete", `${path}?actorLuchaUserId=u-otto`)).status).toBe(403);   // manager of another home
    expect((await call("delete", `${path}?actorLuchaUserId=u-colin`, undefined, "other")).status).toBe(404);
    const cleared = await call("delete", `${path}?actorLuchaUserId=u-colin`);
    expect(cleared.status).toBe(204);
    expect((await visit(a.id)).chargeFlaggedAt).toBeNull();
    expect((await call("get", `/api/v1/org/cases/${c.id}`)).body.financialStatus).toBe("price_to_confirm");
    expect((await call("delete", `${path}?actorLuchaUserId=u-colin`)).status).toBe(204);    // already clear: still 204

    await setVisit(a.id, { status: "invoiced" });
    const inv = await call("post", path, { reason: "late", actor: vera });
    expect([inv.status, inv.body.error]).toEqual([409, "conflict"]);
  });

  it("charge flag (review M1): Hasi's approval is refused while it is set; the admin job page shows it; an admin clears it like Lucha does", async () => {
    const { c, a } = await newCase({ agreedPrice: { amount: 100, currency: "AWG" } });
    await setVisit(a.id, reported({ assignedProviderId: null }));
    const flagged = await call("post", `/api/v1/org/visits/${a.id}/charge-flag`, { reason: "Two hours for a sink? Ask ops@example.com", actor: vera });
    expect(flagged.status).toBe(200);
    await syncCase(await fresh(c.id));

    // Approval is refused with a clear 409, nothing approved and no invoice line.
    const refused = await admin("post", `/api/admin/direct/assignments/${a.id}/approve`, {});
    expect([refused.status, refused.body.code]).toEqual([409, "charge_flagged"]);
    expect(refused.body.error).toMatch(/questioned this charge.*Clear flag/);
    expect((await visit(a.id)).status).toBe("provider_marked_complete");
    expect(await db.select().from(directEligibleJobsTable).where(eq(directEligibleJobsTable.assignmentId, a.id))).toEqual([]);

    // The admin job page gets the flag (reason, when, by).
    const page = await admin("get", `/api/admin/direct/assignments/${a.id}`);
    expect(page.body.chargeFlag).toMatchObject({ flaggedBy: "Vera" });
    expect(page.body.chargeFlag.reason).toContain("Two hours for a sink?");
    expect(page.body.chargeFlag.reason).not.toContain("ops@example.com");
    expect(Date.parse(page.body.chargeFlag.flaggedAt)).toBeGreaterThan(Date.now() - 60_000);
    expect(page.body.lineDisputes).toEqual([]);

    // Staff (not admin) may not clear; an admin clears with an audited note, and Lucha is told at once.
    expect((await admin("post", `/api/admin/direct/assignments/${a.id}/charge-flag/clear`, {}, "staff")).status).toBe(403);
    expect((await admin("post", `/api/admin/direct/assignments/nope-${tag}/charge-flag/clear`, {})).status).toBe(404);
    const cleared = await admin("post", `/api/admin/direct/assignments/${a.id}/charge-flag/clear`, { note: "Agreed with Lucha by phone" });
    expect(cleared.status).toBe(200);
    expect(await visit(a.id)).toMatchObject({ chargeFlaggedAt: null, chargeFlagReason: null, completionFinalAmount: 100 });
    const audit = (await db.select().from(directAssignmentAuditTable).where(eq(directAssignmentAuditTable.assignmentId, a.id)))
      .filter((r) => r.action === "org_charge_flag_cleared");
    expect(audit.map((r) => [r.actor, r.actorRole, r.description])).toEqual([[ADMIN_EMAIL, "admin", "Hasi admin cleared the organization's question about the charge: Agreed with Lucha by phone"]]);
    expect((await events(c.id)).map((e) => [e.type, e.data])).toContainEqual(["visit.financial_status_changed", { visitId: a.id, from: "held", to: "none" }]);
    expect((await call("get", `/api/v1/org/cases/${c.id}`)).body.financialStatus).toBe("none");
    expect((await admin("get", `/api/admin/direct/assignments/${a.id}`)).body.chargeFlag).toBeNull();
    const again = await admin("post", `/api/admin/direct/assignments/${a.id}/charge-flag/clear`, {});
    expect(again.status).toBe(409);

    // Now the approval goes through as before.
    const ok = await admin("post", `/api/admin/direct/assignments/${a.id}/approve`, {});
    expect(ok.status).toBe(200);
    expect((await visit(a.id)).status).toBe("admin_approved");
  });

  it("charge flag on a job that is already approved: the bell tells admins to leave it out of invoicing", async () => {
    const { a } = await newCase({ agreedPrice: { amount: 100, currency: "AWG" } });
    await setVisit(a.id, reported({ status: "admin_approved", adminApprovedAt: new Date(), adminApprovedAmount: 100 }));
    expect((await call("post", `/api/v1/org/visits/${a.id}/charge-flag`, { reason: "Wrong home", actor: vera })).status).toBe(200);
    const [note] = await adminNote(`org-api:charge-flag:${a.id}:%`);
    expect(note.body).toContain("This job is already approved: leave it out of invoicing until the flag is cleared");
    // The Lucha manager's DELETE still clears it (same record as the admin route).
    expect((await call("delete", `/api/v1/org/visits/${a.id}/charge-flag?actorLuchaUserId=u-colin`)).status).toBe(204);
    const rows = (await db.select().from(directAssignmentAuditTable).where(eq(directAssignmentAuditTable.assignmentId, a.id)))
      .filter((r) => r.action === "org_charge_flag_cleared");
    expect(rows.map((r) => [r.actor, r.actorRole])).toEqual([["lucha:u-colin Colin", "org_api"]]);
    expect((await adminNote(`org-api:charge-flag-cleared:${a.id}:%`)).length).toBe(1);
  });

  describe("invoices and disputes", () => {
    let invoiceId = "", lineId = "", caseId = "", visitId = "", caseNumber = "";
    beforeAll(async () => {
      const { c, a } = await newCase();
      caseId = c.id; visitId = a.id; caseNumber = a.assignmentNumber;
      await setVisit(a.id, reported({ status: "invoiced", adminApprovedAmount: 110, completionBreakdownJson: JSON.stringify([{ label: "Pipe", amount: 10 }]) }));
      await db.insert(directJobReceiptsTable).values({ id: `oam-rc2-${tag}`, assignmentId: a.id, amountLocal: 25, storageKey: `/objects/oam2-${tag}`, mimeType: "image/jpeg" });
      invoiceId = `oam-inv-${tag}`;
      await db.insert(directInvoicesTable).values([
        { id: invoiceId, providerId: PROV, clientOrgId: ORG, invoiceNumber: `RP-${tag}`, billingPeriod: "2026-10", status: "finalized", invoiceDate: "2026-10-24", subtotal: 135, totalAmount: 135, currency: "AWG", pdfStorageKey: `/objects/inv-${tag}.pdf` },
        { id: `oam-draft-${tag}`, providerId: PROV, clientOrgId: ORG, billingPeriod: "2026-10", status: "draft", totalAmount: 50 },
        { id: `oam-usd-${tag}`, providerId: PROV, clientOrgId: ORG, invoiceNumber: `US-${tag}`, billingPeriod: "2026-10", status: "finalized", totalAmount: 50, currency: "USD" },
        { id: `oam-oth-${tag}`, providerId: PROV, clientOrgId: OTHER, invoiceNumber: `OT-${tag}`, billingPeriod: "2026-10", status: "finalized", totalAmount: 70 },
      ]);
      await db.insert(directEligibleJobsTable).values({ id: `oam-ej-${tag}`, assignmentId: a.id, providerId: PROV, clientOrgId: ORG, approvedAmount: 110, billingPeriod: "2026-10", invoicedAt: new Date(), invoiceId });
      lineId = `oam-line-${tag}`;
      await db.insert(directInvoiceJobsTable).values({ id: lineId, invoiceId, eligibleJobId: `oam-ej-${tag}`, assignmentId: a.id, approvedAmount: 110 });
    });

    it("GET /invoices?period= lists this organization's issued AWG invoices with lines (work, materials, total)", async () => {
      expect((await call("get", "/api/v1/org/invoices")).body.error).toBe("invalid");
      expect((await call("get", "/api/v1/org/invoices?period=2026-13")).body.error).toBe("invalid");
      const r = await call("get", "/api/v1/org/invoices?period=2026-10");
      expect(r.status).toBe(200);
      expect(r.body.invoices.map((i: any) => i.invoiceId)).toEqual([invoiceId]);
      expect(r.body.invoices[0]).toMatchObject({
        number: `RP-${tag}`, period: "2026-10", providerDisplayName: "Ruiz Plumbing", total: { amount: 135, currency: "AWG" }, status: "issued",
        lines: [{ lineId, caseId, caseNumber, visitId, work: 100, materials: 35, total: 135, disputed: false }],
      });
      expect(r.body.invoices[0].pdfUrl).toBeUndefined();
      expect((await call("get", "/api/v1/org/invoices?period=2026-09")).body.invoices).toEqual([]);
    });

    it("GET /invoices/:id adds a PDF link valid at least 15 minutes; other organizations and drafts are 404", async () => {
      const spy = vi.spyOn(ObjectStorageService.prototype, "getSignedDownloadURL").mockResolvedValue("https://storage.example/signed-pdf");
      const r = await call("get", `/api/v1/org/invoices/${invoiceId}`);
      expect(r.status).toBe(200);
      expect(r.body.pdfUrl).toBe("https://storage.example/signed-pdf");
      expect(spy.mock.calls[0][0]).toBe(`/objects/inv-${tag}.pdf`);
      expect(spy.mock.calls[0][1]).toBeGreaterThanOrEqual(900);
      spy.mockRestore();
      expect((await call("get", `/api/v1/org/invoices/${invoiceId}`, undefined, "other")).status).toBe(404);
      expect((await call("get", `/api/v1/org/invoices/oam-draft-${tag}`)).status).toBe(404);
      expect((await call("get", `/api/v1/org/invoices/oam-usd-${tag}`)).status).toBe(404);
      await db.update(directInvoicesTable).set({ paidAt: new Date(), status: "paid" }).where(eq(directInvoicesTable.id, invoiceId));
      expect((await call("get", `/api/v1/org/invoices/${invoiceId}`)).body.status).toBe("paid");
    });

    it("POST /invoice-lines/:id/dispute records it, emits invoice_line.disputed, alerts admins; no amount changes", async () => {
      const path = `/api/v1/org/invoice-lines/${lineId}/dispute`;
      expect((await call("post", path, { actor: colin })).body.error).toBe("invalid");
      expect((await call("post", path, { reason: "Wrong", actor: otto })).status).toBe(403);
      expect((await call("post", path, { reason: "Wrong", actor: colin }, "other")).status).toBe(404);
      expect((await call("post", `/api/v1/org/invoice-lines/nope-${tag}/dispute`, { reason: "Wrong", actor: colin })).status).toBe(404);
      const r = await call("post", path, { reason: "Pipe was ours. Ask me: ops@example.com", actor: colin });
      expect(r.status).toBe(200);
      expect(r.body).toMatchObject({ lineId, disputed: true });
      expect(r.body.reason).not.toContain("ops@example.com");
      const again = await call("post", path, { reason: "Wrong", actor: colin });
      expect([again.status, again.body.error]).toEqual([409, "conflict"]);
      const evt = (await events(caseId)).find((e) => e.type === "invoice_line.disputed")!;
      expect(evt.data).toMatchObject({ lineId, invoiceId });
      expect((await adminNote(`org-api:line-dispute:${visitId}:%`)).length).toBe(1);
      const inv = await call("get", `/api/v1/org/invoices/${invoiceId}`);
      expect(inv.body.lines[0]).toMatchObject({ disputed: true, total: 135 });
      expect(inv.body.total.amount).toBe(135);
      expect((await call("get", `/api/v1/org/cases/${caseId}`)).body.financialStatus).toBe("disputed");
      expect((await db.select().from(directInvoiceJobsTable).where(eq(directInvoiceJobsTable.id, lineId)))[0].approvedAmount).toBe(110);
    });

    it("an admin sees the open dispute on the job page and marks it resolved (audited); Lucha's financialStatus leaves disputed; no amount changes", async () => {
      await syncCase(await fresh(caseId));
      const page = await admin("get", `/api/admin/direct/assignments/${visitId}`);
      expect(page.body.lineDisputes).toHaveLength(1);
      const d = page.body.lineDisputes[0];
      expect(d).toMatchObject({ lineId, invoiceId, invoiceNumber: `RP-${tag}`, by: "Colin", resolvedAt: null, resolvedBy: null });
      expect(d.reason).toContain("Pipe was ours");
      expect(d.reason).not.toContain("ops@example.com");
      const path = `/api/admin/direct/assignments/${visitId}/line-disputes/${d.id}/resolve`;

      expect((await admin("post", path, { resolution: "Credit note" }, "staff")).status).toBe(403);
      expect((await admin("post", path, {})).status).toBe(400);
      expect((await admin("post", path, { resolution: "x".repeat(1001) })).status).toBe(400);
      expect((await admin("post", `/api/admin/direct/assignments/${visitId}/line-disputes/nope-${tag}/resolve`, { resolution: "x" })).status).toBe(404);
      const r = await admin("post", path, { resolution: "Credit note CN-0012 issued for the pipe" });
      expect(r.status).toBe(200);
      expect(r.body.dispute).toMatchObject({ id: d.id, resolvedBy: ADMIN_EMAIL });
      expect(r.body.dispute.resolvedAt).toBeTruthy();
      expect((await admin("post", path, { resolution: "again" })).status).toBe(409);

      const audit = (await db.select().from(directAssignmentAuditTable).where(eq(directAssignmentAuditTable.assignmentId, visitId)))
        .filter((x) => x.action === "org_invoice_line_dispute_resolved");
      expect(audit.map((x) => [x.actor, x.actorRole, x.description]))
        .toEqual([[ADMIN_EMAIL, "admin", `Hasi admin resolved the organization's dispute on invoice RP-${tag}: Credit note CN-0012 issued for the pipe`]]);
      // Lucha: the event at once, the case and the line no longer disputed; amounts unchanged.
      expect((await events(caseId)).map((e) => [e.type, e.data])).toContainEqual(["visit.financial_status_changed", { visitId, from: "disputed", to: "invoiced" }]);
      expect((await call("get", `/api/v1/org/cases/${caseId}`)).body.financialStatus).toBe("invoiced");
      const inv = await call("get", `/api/v1/org/invoices/${invoiceId}`);
      expect(inv.body.lines[0]).toMatchObject({ disputed: false, total: 135 });
      expect(inv.body.total.amount).toBe(135);
      expect((await db.select().from(directInvoiceJobsTable).where(eq(directInvoiceJobsTable.id, lineId)))[0].approvedAmount).toBe(110);
      // Lucha may dispute the line again later (a new dispute).
      expect((await call("post", `/api/v1/org/invoice-lines/${lineId}/dispute`, { reason: "Still wrong", actor: colin })).status).toBe(200);
    });
  });

  it("a portal manager's confirmation reaches Lucha with their account name, never the login email; the audit row is unchanged (review nice-to-have 3)", async () => {
    const acct = `oam-acct-${tag}`, email = `oam-mgr-${tag}@lucha.test`;
    await db.insert(orgAccountsTable).values({ id: acct, orgId: ORG, email, name: "Maria Portal", role: "manager" });
    const { c, a } = await newCase();
    await setVisit(a.id, reported());
    const token = signToken({ sub: acct, role: "org_user", email, orgId: ORG, orgRole: "manager" }, 300);
    const confirmed = await request(app).post(`/api/org/assignments/${a.id}/confirm-price`).set("Authorization", `Bearer ${token}`).send({});
    expect(confirmed.status).toBe(200);
    // Hasi's record keeps the email (orgPriceConfirmation matches on it; admin approval is unblocked).
    const audit = (await db.select().from(directAssignmentAuditTable).where(eq(directAssignmentAuditTable.assignmentId, a.id)))
      .filter((r) => r.action.startsWith("org_price_confirmed"));
    expect(audit.map((r) => [r.actor, r.actorRole])).toEqual([[email, "org_user"]]);
    expect((await admin("get", `/api/admin/direct/assignments/${a.id}`)).body.orgPrice.confirmation).toMatchObject({ by: email });
    // Lucha gets the name: the case view and the price.confirmed event.
    const view = await call("get", `/api/v1/org/cases/${c.id}`);
    expect(view.body.priceToConfirm).toMatchObject({ total: 100, confirmedBy: "Maria Portal" });
    await syncCase(await fresh(c.id));
    const evt = (await events(c.id)).find((e) => e.type === "price.confirmed")!;
    expect(evt.data).toMatchObject({ visitId: a.id, total: 100, by: "Maria Portal" });
    expect(JSON.stringify([view.body, evt.data])).not.toContain(email);
  });

  it("admin: a home's organization id given together with enabled is saved too (review nice-to-have 7)", async () => {
    const home3 = `oam-home3-${tag}`, ext3 = `5c4d3e2f-${tag}`;
    await db.insert(luchaPropertiesTable).values({ id: home3, name: "Malmok 7", address: "Malmok 7", createdBy: "test" });
    const path = `/api/admin/direct/client-orgs/${ORG}/properties/${home3}`;
    const r = await admin("patch", path, { enabled: true, externalPropertyId: ` ${ext3} ` });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ ok: true, enabled: true, externalPropertyId: ext3 });
    const rel = async () => (await db.select().from(directClientOrgPropertiesTable).where(eq(directClientOrgPropertiesTable.luchaPropertyId, home3)))[0];
    expect(await rel()).toMatchObject({ clientOrgId: ORG, enabled: true, externalPropertyId: ext3 });
    // Another home's id is refused (unique per organization), and nothing changes.
    const clash = await admin("patch", path, { enabled: true, externalPropertyId: EXT2 });
    expect(clash.status).toBe(409);
    expect((await rel()).externalPropertyId).toBe(ext3);
    // enabled alone leaves the id as it is; null clears it.
    expect((await admin("patch", path, { enabled: false })).status).toBe(200);
    expect(await rel()).toMatchObject({ enabled: false, externalPropertyId: ext3 });
    expect((await admin("patch", path, { enabled: true, externalPropertyId: null })).body.externalPropertyId).toBeNull();
    expect((await rel()).externalPropertyId).toBeNull();
  });

  it("GET /providers: enabled providers only, trades from their jobs, areas, never phone or email", async () => {
    const r = await call("get", "/api/v1/org/providers");
    expect(r.status).toBe(200);
    expect(r.body.providers.map((p: any) => p.providerId)).toEqual([PROV]);
    expect(r.body.providers[0]).toMatchObject({ providerId: PROV, displayName: "Ruiz Plumbing", trades: ["plumbing"], areas: ["noord"], available: true });
    expect(typeof r.body.providers[0].reliability.jobs90d).toBe("number");
    expect((await call("get", "/api/v1/org/providers", undefined, "other")).body.providers).toEqual([]);
  });

  it("no response carries Hasi's fee, provider earnings or the provider's phone or email", () => {
    const all = bodies.join("\n");
    expect(all).not.toContain(PROV_EMAIL);
    expect(all).not.toContain("5550177");
    // Random ids (UUIDs, hex ids like cs_…/evt_…) can contain the letters "fee"; they are not money
    // words. Every token with a digit in it is an id, never a field name.
    expect(all.replace(/[A-Za-z0-9_-]*\d[A-Za-z0-9_-]*/g, "<id>")).not.toMatch(/fee|earning|commission|amountDueToHasi|payout/i);
    expect(all).not.toMatch(/"(email|phone|whatsapp)"/i);
    expect(bodies.length).toBeGreaterThan(40);
  });
});
