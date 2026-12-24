/**
 * Hands-off approval (Michael, 17 Nov 2026, part 2): for an organization with hands_off on, Lucha's
 * property manager verifies the work as soon as the provider reports it; "fixed" + a settled price + no
 * charge flag approves it through the admin approve path (same eligible job and fee entry as an admin
 * approval); "ask for evidence" / "not fixed" before approval use the admin "request changes" path; not
 * fixed after an approval keeps the corrective visit; Lucha's manager resolves its own invoice-line
 * dispute. With hands_off off everything stays as before. Silence never approves anything.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { and, eq, inArray } from "drizzle-orm";
import { db, pool } from "@workspace/db";
import {
  directAssignmentAuditTable, directAssignmentsTable, directCaseEventsTable, directCaseStaffActionsTable, directCasesTable,
  directClientOrganizationsTable, directClientOrgPropertiesTable, directClientOrgProvidersTable, directEligibleJobsTable,
  directInvoiceJobsTable, directInvoicesTable, directJobReceiptsTable, luchaPropertiesTable, providerFeeEntriesTable, providerProfilesTable,
} from "@workspace/db/schema";
import app from "../app.js";
import { issueOrgKey, signOrgRequest } from "../lib/orgApi.js";
import { syncCase } from "../lib/orgCaseSync.js";
import { staffActionTick } from "../lib/orgStaffActions.js";
import { signToken } from "../lib/auth.js";
import { approveDirectCompletion } from "../lib/directCompletionReview.js";
import { orgPriceChanged, orgPriceConfirmationRequired } from "../lib/directPriceConfirm.js";
import { handsOffWaitingFor, maybeHandsOffApprove } from "../lib/orgHandsOffApproval.js";

const tag = Math.random().toString(36).slice(2, 10);
const ORG = `hoa-org-${tag}`, OTHER = `hoa-other-${tag}`, HOME = `hoa-home-${tag}`, EXT = `7d6c5b4a-${tag}`;
const PROV = `hoa-prov-${tag}`, PROV_EMAIL = `${PROV}@test.invalid`;
let apiKey = "", sign = { id: "", secret: "" }, otherKey = "", otherSign = { id: "", secret: "" };
let n = 0;

type Method = "get" | "post" | "put" | "delete";
async function call(method: Method, path: string, body?: unknown, who: "lucha" | "other" = "lucha") {
  const raw = body === undefined ? "" : JSON.stringify(body);
  const s = who === "lucha" ? sign : otherSign;
  const idem = method === "get" ? undefined : `hoa-${tag}-${++n}`;
  const h = signOrgRequest({ secret: s.secret, keyId: s.id, method, pathWithQuery: path, idempotencyKey: idem, body: raw });
  let r = request(app)[method](path).set("Authorization", `Bearer ${who === "lucha" ? apiKey : otherKey}`).set(h);
  if (raw) r = r.set("Content-Type", "application/json").send(raw);
  return r;
}
const ADMIN_EMAIL = `hoa-admin-${tag}@test.invalid`;
const admin = (path: string, body: unknown = {}) => request(app).post(path)
  .set("Authorization", `Bearer ${signToken({ sub: `hoa-admin-${tag}`, role: "admin", email: ADMIN_EMAIL }, 300)}`).send(body as object);

const pam = { luchaUserId: "u-pam", displayName: "Pam" };     // property manager, canVerify + canConfirmPrice
const olga = { luchaUserId: "u-olga", displayName: "Olga" };  // operations manager
const vera = { luchaUserId: "u-vera", displayName: "Vera" };  // agent, no permissions

const setHandsOff = (on: boolean) => db.update(directClientOrganizationsTable).set({ handsOff: on }).where(eq(directClientOrganizationsTable.id, ORG));
async function newCase(over: Record<string, unknown> = {}) {
  const r = await call("post", "/api/v1/org/cases", {
    luchaCaseId: `wo-${tag}-${++n}`, luchaPropertyId: EXT, title: "Sink blocked", description: "Kitchen sink blocked",
    trade: "plumbing", area: "noord", urgency: "routine", reportedAt: new Date().toISOString(), createdBy: pam, ...over,
  });
  expect(r.status).toBe(201);
  const [c] = await db.select().from(directCasesTable).where(eq(directCasesTable.id, r.body.caseId));
  const [a] = await db.select().from(directAssignmentsTable).where(eq(directAssignmentsTable.caseId, c.id));
  await setVisit(a.id, { status: "in_progress", assignedProviderId: PROV });
  await syncCase(await fresh(c.id));
  return { c, a };
}
const setVisit = (id: string, v: Partial<typeof directAssignmentsTable.$inferInsert>) => db.update(directAssignmentsTable).set(v).where(eq(directAssignmentsTable.id, id));
const visit = async (id: string) => (await db.select().from(directAssignmentsTable).where(eq(directAssignmentsTable.id, id)))[0];
const visitsOf = async (caseId: string) => db.select().from(directAssignmentsTable).where(eq(directAssignmentsTable.caseId, caseId));
const fresh = async (id: string) => (await db.select().from(directCasesTable).where(eq(directCasesTable.id, id)))[0];
const events = async (caseId: string, type?: string) => db.select().from(directCaseEventsTable)
  .where(and(eq(directCaseEventsTable.caseId, caseId), ...(type ? [eq(directCaseEventsTable.type, type)] : []))).orderBy(directCaseEventsTable.sequence);
const actions = async (caseId: string) => db.select().from(directCaseStaffActionsTable)
  .where(and(eq(directCaseStaffActionsTable.caseId, caseId), eq(directCaseStaffActionsTable.kind, "verification"))).orderBy(directCaseStaffActionsTable.createdAt);
const eligible = async (id: string) => db.select().from(directEligibleJobsTable).where(eq(directEligibleJobsTable.assignmentId, id));
const feeEntries = async (id: string) => db.select().from(providerFeeEntriesTable).where(eq(providerFeeEntriesTable.directAssignmentId, id));
const adminNote = async (like: string) => (await pool.query("SELECT title, body FROM notifications WHERE recipient_type = 'admin' AND event_key LIKE $1", [like])).rows as { title: string; body: string }[];
const BREAKDOWN = JSON.stringify([{ label: "Pipe", amount: 15 }]);
/** A report with no materials: an agreed-price job's total is the agreed price (no price confirmation). */
const NONE = { completionBreakdownJson: "[]" };
const priceActions = async (caseId: string) => db.select().from(directCaseStaffActionsTable)
  .where(and(eq(directCaseStaffActionsTable.caseId, caseId), eq(directCaseStaffActionsTable.kind, "price_confirmation"))).orderBy(directCaseStaffActionsTable.createdAt);
/** The provider reports the work (as provider-direct's complete does), then the 15 s sync runs. */
async function report(c: { id: string }, id: string, extra: Partial<typeof directAssignmentsTable.$inferInsert> = {}) {
  await setVisit(id, {
    status: "provider_marked_complete", completionSubmittedAt: new Date(), completionFinalAmount: 100, completionBreakdownJson: BREAKDOWN,
    completionDescription: "Cleared the drain", changesRequestedNotes: null, changesRequestedAt: null, ...extra,
  });
  await syncCase(await fresh(c.id));
}
const verify = (id: string, body: Record<string, unknown>, who: "lucha" | "other" = "lucha") => call("post", `/api/v1/org/visits/${id}/verification`, body, who);

describe("hands-off approval (verification at the report, approval without a Hasi admin)", () => {
  beforeAll(async () => {
    await db.insert(directClientOrganizationsTable).values([
      { id: ORG, name: "Lucha Hands-off Approval", financeEmail: `${ORG}@test.invalid`, handsOff: true },
      { id: OTHER, name: "Other Org", financeEmail: `${OTHER}@test.invalid` },
    ]);
    await db.insert(luchaPropertiesTable).values({ id: HOME, name: "Safir 4", address: "Safir 4", createdBy: "test" });
    await db.insert(directClientOrgPropertiesTable).values({ id: `hoa-rel-${tag}`, clientOrgId: ORG, luchaPropertyId: HOME, enabled: true, externalPropertyId: EXT });
    await db.insert(providerProfilesTable).values({ id: PROV, displayName: "Ruiz Plumbing", email: PROV_EMAIL, status: "active", hasDirectApproved: true });
    await db.insert(directClientOrgProvidersTable).values({ id: `hoa-op-${tag}`, clientOrgId: ORG, providerId: PROV, enabled: true });
    apiKey = (await issueOrgKey(ORG, "api_key", "test")).secret;
    const s = await issueOrgKey(ORG, "lucha_signing", "test"); sign = { id: s.id, secret: s.secret };
    otherKey = (await issueOrgKey(OTHER, "api_key", "test")).secret;
    const os = await issueOrgKey(OTHER, "lucha_signing", "test"); otherSign = { id: os.id, secret: os.secret };
    const staff = await call("put", "/api/v1/org/staff", { version: 1, staff: [
      { luchaUserId: "u-pam", name: "Pam", phone: "+2975550901", role: "property_manager", homes: [EXT], canApproveEntry: true, canVerify: true, canConfirmPrice: true },
      { luchaUserId: "u-olga", name: "Olga", phone: "+2975550902", role: "operations_manager", homes: [EXT], canVerify: true, canConfirmPrice: true },
      { luchaUserId: "u-vera", name: "Vera", phone: "+2975550903", role: "agent", homes: [EXT] },
    ] });
    expect(staff.status).toBe(200);
  });

  beforeEach(async () => { await setHandsOff(true); });

  afterAll(async () => {
    const orgs = [ORG, OTHER];
    const jobs = (await db.select({ id: directAssignmentsTable.id }).from(directAssignmentsTable).where(inArray(directAssignmentsTable.clientOrgId, orgs))).map((r) => r.id);
    const invoices = (await db.select({ id: directInvoicesTable.id }).from(directInvoicesTable).where(inArray(directInvoicesTable.clientOrgId, orgs))).map((r) => r.id);
    await pool.query("DELETE FROM org_invoice_line_disputes WHERE org_id = ANY($1)", [orgs]).catch(() => {});
    if (invoices.length) await db.delete(directInvoiceJobsTable).where(inArray(directInvoiceJobsTable.invoiceId, invoices)).catch(() => {});
    await db.delete(directEligibleJobsTable).where(inArray(directEligibleJobsTable.clientOrgId, orgs)).catch(() => {});
    if (invoices.length) await db.delete(directInvoicesTable).where(inArray(directInvoicesTable.id, invoices)).catch(() => {});
    await db.delete(providerFeeEntriesTable).where(eq(providerFeeEntriesTable.providerId, PROV)).catch(() => {});
    if (jobs.length) {
      await pool.query("DELETE FROM job_conversation_participants WHERE conversation_id IN (SELECT id FROM job_conversations WHERE direct_assignment_id = ANY($1))", [jobs]).catch(() => {});
      await pool.query("DELETE FROM job_messages WHERE conversation_id IN (SELECT id FROM job_conversations WHERE direct_assignment_id = ANY($1))", [jobs]).catch(() => {});
      await pool.query("DELETE FROM job_conversations WHERE direct_assignment_id = ANY($1)", [jobs]).catch(() => {});
      for (const t of ["direct_assignment_audit", "direct_assignment_media", "direct_job_receipts", "direct_assignment_invites", "direct_labour_price_requests"]) {
        await pool.query(`DELETE FROM ${t} WHERE assignment_id = ANY($1)`, [jobs]).catch(() => {});
      }
      await pool.query("DELETE FROM notifications WHERE event_key LIKE ANY($1)", [jobs.map((j) => `%${j}%`)]).catch(() => {});
      await db.delete(directAssignmentsTable).where(inArray(directAssignmentsTable.id, jobs)).catch(() => {});
    }
    const sas = (await pool.query("SELECT id FROM direct_case_staff_actions WHERE org_id = ANY($1)", [orgs])).rows.map((r: { id: string }) => `%${r.id}%`);
    if (sas.length) await pool.query("DELETE FROM notifications WHERE event_key LIKE ANY($1)", [sas]).catch(() => {});
    await pool.query("DELETE FROM audit_logs WHERE entity_id LIKE $1", [`${ORG}:%`]).catch(() => {});
    for (const t of ["direct_case_staff_actions", "direct_cases", "org_staff_members", "org_idempotency_keys", "org_request_signatures", "org_api_keys"]) {
      await pool.query(`DELETE FROM ${t} WHERE org_id = ANY($1)`, [orgs]).catch(() => {});
    }
    await db.delete(directClientOrgProvidersTable).where(eq(directClientOrgProvidersTable.clientOrgId, ORG)).catch(() => {});
    await db.delete(directClientOrgPropertiesTable).where(inArray(directClientOrgPropertiesTable.clientOrgId, orgs)).catch(() => {});
    await db.delete(luchaPropertiesTable).where(eq(luchaPropertiesTable.id, HOME)).catch(() => {});
    await db.delete(providerProfilesTable).where(eq(providerProfilesTable.id, PROV)).catch(() => {});
    await db.delete(directClientOrganizationsTable).where(inArray(directClientOrganizationsTable.id, orgs)).catch(() => {});
  });

  it("switch off: nothing changes (no verification at the report, verification refused until a Hasi admin approves)", async () => {
    await setHandsOff(false);
    const { c, a } = await newCase({ agreedPrice: { amount: 100, currency: "AWG" } });
    await report(c, a.id);
    expect(await events(c.id, "verification.requested")).toEqual([]);
    expect(await actions(c.id)).toEqual([]);
    const r = await verify(a.id, { result: "confirm", actor: pam });
    expect([r.status, r.body.error, r.body.message]).toEqual([409, "stale_state", "Hasi has not approved this visit's work yet."]);
    expect(await visit(a.id)).toMatchObject({ status: "provider_marked_complete", orgVerification: null });
    expect(await eligible(a.id)).toEqual([]);
    // Agreed price + materials, hands-off off: nothing for Lucha to confirm (today's behaviour); the admin approves.
    expect(await events(c.id, "price.confirmation_needed")).toEqual([]);
    expect(await priceActions(c.id)).toEqual([]);
    const view = await call("get", `/api/v1/org/cases/${c.id}`);
    expect([view.body.priceToConfirm, view.body.financialStatus]).toEqual([null, "none"]);
    const pc = await call("post", `/api/v1/org/visits/${a.id}/price-confirmation`, { total: 115, actor: pam });
    expect([pc.status, pc.body.error]).toEqual([409, "conflict"]);
    expect([(await admin(`/api/admin/direct/assignments/${a.id}/approve`)).body]).toEqual([{ ok: true, approvedAmount: 115 }]);
    // The price confirmation bell is a notice: reported work is approved automatically (lib/autoApproveCompletions,
    // run by the case loop, not by this request).
    const noAgreed = await newCase();
    await report(noAgreed.c, noAgreed.a.id, { completionBreakdownJson: "[]" });
    expect((await call("post", `/api/v1/org/visits/${noAgreed.a.id}/price-confirmation`, { total: 100, actor: pam })).status).toBe(200);
    expect((await adminNote(`direct:${noAgreed.a.id}:org-price-confirmed:%`))[0].body).toContain("Hasi approves it automatically; nothing to do.");
    expect((await visit(noAgreed.a.id)).status).toBe("provider_marked_complete");
  });

  it("report → verification requested at once (staff action + verification.requested); silence never approves", async () => {
    const { c, a } = await newCase({ agreedPrice: { amount: 100, currency: "AWG" } });
    await report(c, a.id, NONE);
    expect((await fresh(c.id)).syncState).toMatchObject({ stage: "work_reported" });
    // Agreed price, no materials, the same total: no price confirmation needed.
    expect(await events(c.id, "price.confirmation_needed")).toEqual([]);
    expect(await priceActions(c.id)).toEqual([]);
    expect((await call("get", `/api/v1/org/cases/${c.id}`)).body.priceToConfirm).toBeNull();
    const nothing = await call("post", `/api/v1/org/visits/${a.id}/price-confirmation`, { total: 100, actor: pam });
    expect([nothing.status, nothing.body.error]).toEqual([409, "conflict"]);
    const req = await events(c.id, "verification.requested");
    expect(req).toHaveLength(1);
    const [sa] = await actions(c.id);
    expect(req[0].data).toMatchObject({ visitId: a.id, staffActionId: sa.id, stage: "work_reported" });
    expect(sa).toMatchObject({ status: "open", assignmentId: a.id, ownerLuchaUserId: "u-pam" });
    expect(sa.data).toMatchObject({ stage: "work_reported" });
    // Once per report.
    await syncCase(await fresh(c.id));
    expect(await events(c.id, "verification.requested")).toHaveLength(1);

    // Reminder, escalation and staff silence pass: still not approved, the action still open.
    const t0 = Date.now();
    for (const at of [t0 + 30 * 3600_000, t0 + 50 * 3600_000, t0 + 100 * 3600_000, t0 + 200 * 3600_000]) await staffActionTick(new Date(at), { orgId: ORG });
    const types = (await events(c.id)).map((e) => e.type);
    expect(types).toEqual(expect.arrayContaining(["staff_action.reminded", "staff_action.escalated", "escalation.raised"]));
    await syncCase(await fresh(c.id));
    expect(await visit(a.id)).toMatchObject({ status: "provider_marked_complete", adminApprovedAt: null });
    expect(await eligible(a.id)).toEqual([]);
    expect((await actions(c.id))[0].status).toBe("open");
    // The manager still decides after the escalation.
    const ok = await verify(a.id, { result: "confirm", actor: pam });
    expect(ok.status).toBe(200);
    expect((await visit(a.id)).status).toBe("admin_approved");
  });

  it("fixed + agreed price + materials → waits for Lucha's confirmation of the exact total, then approved through the real approve path; same money as an admin-approved twin", async () => {
    const { c, a } = await newCase({ agreedPrice: { amount: 100, currency: "AWG" } });
    await report(c, a.id); // agreed 100 + the provider's materials 15
    // Lucha is asked to confirm 115 (Hasi Check M1): case view, event, staff action.
    const needed = await events(c.id, "price.confirmation_needed");
    expect(needed.map((e) => e.data)).toEqual([{ visitId: a.id, total: 115, reason: "new" }]);
    expect((await priceActions(c.id)).map((x) => [x.status, (x.data as { total: number }).total])).toEqual([["open", 115]]);
    const shown = await call("get", `/api/v1/org/cases/${c.id}`);
    expect(shown.body.financialStatus).toBe("price_to_confirm");
    expect(shown.body.priceToConfirm).toMatchObject({ work: 100, materials: 15, total: 115, currency: "AWG", confirmedAt: null });
    expect((await verify(a.id, { result: "confirm", actor: vera })).status).toBe(403);
    expect((await verify(a.id, { result: "confirm", actor: pam }, "other")).status).toBe(404);

    const fixed = await verify(a.id, { result: "confirm", actor: pam });
    expect(fixed.status).toBe(200);
    expect(fixed.body.approval).toEqual({ approved: false, waitingFor: ["price_confirmation"] });
    await syncCase(await fresh(c.id));
    expect(await visit(a.id)).toMatchObject({ status: "provider_marked_complete", orgVerification: "confirmed", adminApprovedAt: null });
    expect(await eligible(a.id)).toEqual([]);
    // Even called directly, the hands-off approval refuses on the locked row without the confirmation.
    expect((await approveDirectCompletion(a.id, { actor: "system: test", actorRole: "system", handsOffPriceCheck: true })).body.code).toBe("org_price_unconfirmed");

    // A wrong total is refused (the manager saw another amount).
    const wrong = await call("post", `/api/v1/org/visits/${a.id}/price-confirmation`, { total: 100, actor: olga });
    expect([wrong.status, wrong.body.error, wrong.body.details]).toEqual([409, "stale_state", { total: 115 }]);
    expect((await visit(a.id)).status).toBe("provider_marked_complete");

    const r = await call("post", `/api/v1/org/visits/${a.id}/price-confirmation`, { total: 115, actor: olga });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ total: 115, confirmedBy: "Olga" });
    expect((await priceActions(c.id))[0]).toMatchObject({ status: "resolved", outcome: "confirmed" });
    expect((await call("get", `/api/v1/org/cases/${c.id}`)).body).toMatchObject({ stage: "closed", financialStatus: "approved" });
    const v = await visit(a.id);
    expect(v).toMatchObject({ status: "admin_approved", adminApprovedAmount: 115, adminApprovedBy: "system: Lucha verification by Pam", orgVerification: "confirmed" });
    const audit = (await db.select().from(directAssignmentAuditTable).where(eq(directAssignmentAuditTable.assignmentId, a.id)))
      .filter((x) => x.action === "approve_completion");
    expect(audit.map((x) => [x.actor, x.actorRole, x.description])).toEqual([["system: Lucha verification by Pam", "system", "Completion approved. Amount: 115"]]);
    const [ej] = await eligible(a.id);
    const [fee] = await feeEntries(a.id);
    expect(ej).toMatchObject({ providerId: PROV, clientOrgId: ORG, approvedAmount: 115 });
    expect(fee).toMatchObject({ providerId: PROV, entryType: "hasi_fee", source: "hasi_direct", labourAmount: 100, materialsAmount: 15, isBilled: false });
    // The provider is told as with an admin approval.
    expect((await pool.query("SELECT 1 FROM notifications WHERE recipient_type = 'provider' AND recipient_id = $1 AND event_key LIKE $2", [PROV, `direct:${a.id}:approved:%`])).rowCount).toBe(1);
    // Lucha: verification.confirmed (stage work_reported), the staff action resolved, the visit completed and the case closed.
    const trail = (await events(c.id)).map((e) => [e.type, e.data]);
    expect(trail).toContainEqual(["verification.confirmed", { visitId: a.id, by: "Pam", stage: "work_reported" }]);
    expect(trail).toContainEqual(["visit.completed", { visitId: a.id }]);
    expect(trail).toContainEqual(["case.closed", { from: "work_reported", to: "closed" }]);
    expect((await actions(c.id))[0]).toMatchObject({ status: "resolved", outcome: "confirmed" });
    expect((await adminNote(`hands-off-approved:${a.id}:%`))[0].body).toContain("Nothing to do.");
    expect((await verify(a.id, { result: "confirm", actor: pam })).status).toBe(409);

    // The twin: the same job approved by a Hasi admin on the job page. The money is identical.
    const twin = await newCase({ agreedPrice: { amount: 100, currency: "AWG" } });
    await report(twin.c, twin.a.id);
    const byAdmin = await admin(`/api/admin/direct/assignments/${twin.a.id}/approve`);
    expect([byAdmin.status, byAdmin.body]).toEqual([200, { ok: true, approvedAmount: 115 }]);
    const [ej2] = await eligible(twin.a.id);
    const [fee2] = await feeEntries(twin.a.id);
    const money = (e: typeof ej, f: typeof fee) => ({
      approved: e.approvedAmount, billingPeriod: e.billingPeriod, fee: f.amountAwg, labour: f.labourAmount, materials: f.materialsAmount,
      rate: f.feeRate, basis: f.feeBasis, rule: f.feeRuleId, source: f.source, type: f.entryType,
    });
    expect(money(ej, fee)).toEqual(money(ej2, fee2));
    expect((await visit(twin.a.id)).adminApprovedAmount).toBe(v.adminApprovedAmount);
    expect((await visit(twin.a.id)).adminApprovedBy).not.toMatch(/^system:/);

    // A Hasi admin takes the automatic approval back by hand: Hasi does not approve it again by itself.
    const undo = await admin(`/api/admin/direct/assignments/${a.id}/unapprove`, { reason: "Check the materials" });
    expect(undo.status).toBe(200);
    await syncCase(await fresh(c.id));
    expect((await visit(a.id)).status).toBe("provider_marked_complete");
  });

  it("fixed before the price confirmation → approved the moment Lucha confirms the price (and the other way round)", async () => {
    const { c, a } = await newCase();
    await report(c, a.id, { completionFinalAmount: 120, completionBreakdownJson: "[]" });
    expect((await events(c.id)).map((e) => e.type)).toEqual(expect.arrayContaining(["price.confirmation_needed", "verification.requested"]));
    const r = await verify(a.id, { result: "confirm", actor: pam });
    expect(r.status).toBe(200);
    expect(r.body.approval).toEqual({ approved: false, waitingFor: ["price_confirmation"] });
    expect(r.body.case).toMatchObject({ stage: "work_reported", financialStatus: "price_to_confirm" });
    expect(await visit(a.id)).toMatchObject({ status: "provider_marked_complete", orgVerification: "confirmed" });
    await syncCase(await fresh(c.id));
    expect((await visit(a.id)).status).toBe("provider_marked_complete");

    const priced = await call("post", `/api/v1/org/visits/${a.id}/price-confirmation`, { total: 120, actor: olga });
    expect(priced.status).toBe(200);
    expect(await visit(a.id)).toMatchObject({ status: "admin_approved", adminApprovedAmount: 120, adminApprovedBy: "system: Lucha verification by Pam" });
    expect((await eligible(a.id))[0].approvedAmount).toBe(120);
    expect((await feeEntries(a.id))).toHaveLength(1);
    expect((await adminNote(`direct:${a.id}:org-price-confirmed:%`))[0].body).toContain("nothing to do");
    expect((await events(c.id)).map((e) => e.type)).toEqual(expect.arrayContaining(["price.confirmed", "visit.completed", "case.closed"]));

    // Price first, then "fixed": approved at once.
    const second = await newCase();
    await report(second.c, second.a.id, { completionFinalAmount: 90, completionBreakdownJson: "[]" });
    expect((await call("post", `/api/v1/org/visits/${second.a.id}/price-confirmation`, { total: 90, actor: pam })).status).toBe(200);
    expect((await visit(second.a.id)).status).toBe("provider_marked_complete");
    const fixed = await verify(second.a.id, { result: "confirm", actor: olga });
    expect(fixed.body.approval).toEqual({ approved: true, waitingFor: [] });
    expect(await visit(second.a.id)).toMatchObject({ status: "admin_approved", adminApprovedAmount: 90, adminApprovedBy: "system: Lucha verification by Olga" });
  });

  it("one step (18 Nov): 'fixed' with confirmTotal confirms the price too and Hasi approves at once; a wrong total or a person who may not confirm prices changes nothing", async () => {
    const { c, a } = await newCase();
    await report(c, a.id, { completionFinalAmount: 65, completionBreakdownJson: "[]" });
    // Vera may not verify; Olga may verify and confirm prices; a stale total is refused before anything is recorded.
    expect((await verify(a.id, { result: "confirm", actor: vera, confirmTotal: 65 })).status).toBe(403);
    const stale = await verify(a.id, { result: "confirm", actor: olga, confirmTotal: 60 });
    expect(stale.status).toBe(409);
    expect(stale.body.message).toContain("AWG 65.00");
    expect(await visit(a.id)).toMatchObject({ status: "provider_marked_complete", orgVerification: null });
    expect((await verify(a.id, { result: "not_fixed", reason: "x", actor: olga, confirmTotal: 65 })).status).toBe(400);
    const r = await verify(a.id, { result: "confirm", actor: olga, confirmTotal: { amount: 65, currency: "AWG" } });
    expect(r.status).toBe(200);
    expect(r.body.approval).toEqual({ approved: true, waitingFor: [] });
    expect(await visit(a.id)).toMatchObject({ status: "admin_approved", adminApprovedAmount: 65, adminApprovedBy: "system: Lucha verification by Olga" });
    expect((await feeEntries(a.id))).toHaveLength(1);
    expect((await priceActions(c.id)).every((x) => x.status === "resolved")).toBe(true);
    expect((await events(c.id)).map((e) => e.type)).toEqual(expect.arrayContaining(["price.confirmed", "verification.confirmed", "case.closed"]));

    // The WhatsApp card for a manager who may confirm prices: one button with the total.
    const two = await newCase();
    await report(two.c, two.a.id, { completionFinalAmount: 80, completionBreakdownJson: BREAKDOWN });
    const { staffActionCard } = await import("../lib/whatsapp/staffNotify.js");
    const [act] = await actions(two.c.id);
    const pm = { orgId: ORG, luchaUserId: "u-pam", name: "Pam", phone: "+2975550901", role: "property_manager", homes: [EXT], canApproveEntry: true, canVerify: true, canConfirmPrice: true, language: "en" } as never;
    const card = await staffActionCard(pm, act, "required");
    expect(card.body).toContain("Price: AWG 95.00 (work 80.00, materials 15.00)");
    expect(card.buttons[0]).toEqual({ id: `ls:vp:${act.id}:9500`, title: "Fixed · AWG 95.00" });
    // Someone who may verify but not confirm prices keeps the plain Fixed button.
    const noPrice = await staffActionCard({ ...(pm as object), canConfirmPrice: false } as never, act, "required");
    expect(noPrice.buttons[0]).toEqual({ id: `ls:vf:${act.id}`, title: "Fixed" });
  });

  it("the confirmation is for the exact total: a receipt added afterwards needs a new one before Hasi approves", async () => {
    const { c, a } = await newCase({ agreedPrice: { amount: 100, currency: "AWG" } });
    await report(c, a.id);
    expect((await call("post", `/api/v1/org/visits/${a.id}/price-confirmation`, { total: 115, actor: pam })).status).toBe(200);
    expect((await visit(a.id)).status).toBe("provider_marked_complete"); // not verified yet
    await db.insert(directJobReceiptsTable).values({ id: `hoa-rc-${tag}`, assignmentId: a.id, supplier: "Ace", amountLocal: 10, currency: "AWG", storageKey: "/objects/hoa-rc", mimeType: "application/pdf" });
    await orgPriceChanged(a.id); // what the receipt routes call
    await syncCase(await fresh(c.id));
    expect((await events(c.id, "price.confirmation_needed")).map((e) => e.data)).toEqual([
      { visitId: a.id, total: 115, reason: "new" }, { visitId: a.id, total: 125, reason: "changed" }]);
    const fixed = await verify(a.id, { result: "confirm", actor: pam });
    expect(fixed.body.approval).toEqual({ approved: false, waitingFor: ["price_confirmation"] });
    expect((await call("post", `/api/v1/org/visits/${a.id}/price-confirmation`, { total: 115, actor: pam })).status).toBe(409);
    expect((await call("post", `/api/v1/org/visits/${a.id}/price-confirmation`, { total: 125, actor: pam })).status).toBe(200);
    // Approved with the same amount an admin approval gives (labour + breakdown; the receipt is added on the invoice).
    expect(await visit(a.id)).toMatchObject({ status: "admin_approved", adminApprovedAmount: 115 });
  });

  it("M1: a provider-created job's own price on a hands-off case waits for Lucha's price confirmation (as a job without a price); an admin may still approve by hand", async () => {
    const providerJob = async () => {
      const r = await request(app).post("/api/provider/direct/assignments/create")
        .set("Authorization", `Bearer ${signToken({ sub: PROV, role: "provider", email: PROV_EMAIL, providerId: PROV }, 300)}`)
        .send({ organizationId: ORG, propertyId: HOME, propertyName: "Safir 4", title: "Gate does not close", description: "The garden gate does not close",
          directCategoryId: "dcat-001", priceMode: "custom", customPrice: 500 });
      expect(r.status).toBe(201);
      const a = await visit(r.body.id);
      const c = await fresh(a.caseId!);
      await setVisit(a.id, { status: "in_progress" });
      await syncCase(await fresh(c.id));
      await report(c, a.id, { completionFinalAmount: 500, completionBreakdownJson: "[]" });
      return { a, c };
    };
    const { a, c } = await providerJob();
    expect((await events(c.id, "case.created"))[0].data).toMatchObject({ origin: "provider" });
    // Hasi Check's probe, now: "Lucha price confirmation required: true / waits for: [price_confirmation]".
    expect(await orgPriceConfirmationRequired(await visit(a.id))).toBe(true);
    expect((await events(c.id, "price.confirmation_needed")).map((e) => e.data)).toEqual([{ visitId: a.id, total: 500, reason: "new" }]);
    expect((await priceActions(c.id)).map((x) => [x.status, (x.data as { total: number }).total])).toEqual([["open", 500]]);
    const shown = await call("get", `/api/v1/org/cases/${c.id}`);
    expect(shown.body.financialStatus).toBe("price_to_confirm");
    expect(shown.body.priceToConfirm).toMatchObject({ work: 500, materials: 0, total: 500, confirmedAt: null });
    const fixed = await verify(a.id, { result: "confirm", actor: pam });
    expect(fixed.body.approval).toEqual({ approved: false, waitingFor: ["price_confirmation"] });
    expect(await handsOffWaitingFor(await visit(a.id))).toEqual(["price_confirmation"]);
    expect(await maybeHandsOffApprove(a.id)).toEqual({ approved: false, waitingFor: ["price_confirmation"] });
    expect((await approveDirectCompletion(a.id, { actor: "system: test", actorRole: "system", handsOffPriceCheck: true })).body.code).toBe("org_price_unconfirmed");
    expect(await visit(a.id)).toMatchObject({ status: "provider_marked_complete", adminApprovedAt: null });
    expect(await eligible(a.id)).toEqual([]);
    // Lucha confirms the exact total: approved, the amount unchanged.
    const ok = await call("post", `/api/v1/org/visits/${a.id}/price-confirmation`, { total: 500, actor: olga });
    expect(ok.status).toBe(200);
    expect(await visit(a.id)).toMatchObject({ status: "admin_approved", adminApprovedAmount: 500, adminApprovedBy: "system: Lucha verification by Pam" });
    expect((await priceActions(c.id))[0]).toMatchObject({ status: "resolved", outcome: "confirmed" });
    // Lucha hears it (18 Nov, HD-0098): price.confirmed, and the closed case still shows the price as confirmed.
    await syncCase(await fresh(c.id));
    expect((await events(c.id, "price.confirmed")).map((e) => (e.data as { total: number }).total)).toEqual([500]);
    const after = await call("get", `/api/v1/org/cases/${c.id}`);
    expect(after.body.priceToConfirm?.confirmedAt ?? "missing").not.toBe("missing");

    // Price first, then "fixed" (HD-0098's order): the same.
    const first = await providerJob();
    expect((await call("post", `/api/v1/org/visits/${first.a.id}/price-confirmation`, { total: 500, actor: olga })).status).toBe(200);
    await syncCase(await fresh(first.c.id));
    expect((await verify(first.a.id, { result: "confirm", actor: pam })).body.approval).toEqual({ approved: true, waitingFor: [] });
    await syncCase(await fresh(first.c.id));
    expect((await events(first.c.id, "price.confirmed")).length).toBe(1);
    const firstView = await call("get", `/api/v1/org/cases/${first.c.id}`);
    expect(firstView.body.priceToConfirm?.confirmedAt ?? "missing").not.toBe("missing");

    // The admin's manual approval is unchanged (no Lucha confirmation needed there).
    const twin = await providerJob();
    const byAdmin = await admin(`/api/admin/direct/assignments/${twin.a.id}/approve`);
    expect([byAdmin.status, byAdmin.body]).toEqual([200, { ok: true, approvedAmount: 500 }]);
  });

  it("a charge flag blocks the approval until Lucha clears it", async () => {
    const { c, a } = await newCase({ agreedPrice: { amount: 100, currency: "AWG" } });
    await report(c, a.id, NONE);
    expect((await call("post", `/api/v1/org/visits/${a.id}/charge-flag`, { reason: "Two hours for a sink?", actor: vera })).status).toBe(200);
    expect((await adminNote(`org-api:charge-flag:${a.id}:%`))[0].body).toContain("nothing to do");
    const r = await verify(a.id, { result: "confirm", actor: pam });
    expect(r.body.approval).toEqual({ approved: false, waitingFor: ["charge_flag"] });
    await syncCase(await fresh(c.id));
    expect(await visit(a.id)).toMatchObject({ status: "provider_marked_complete", orgVerification: "confirmed" });
    expect(await eligible(a.id)).toEqual([]);

    expect((await call("delete", `/api/v1/org/visits/${a.id}/charge-flag?actorLuchaUserId=u-olga`)).status).toBe(204);
    expect(await visit(a.id)).toMatchObject({ status: "admin_approved", adminApprovedAmount: 100, chargeFlaggedAt: null });
    expect((await eligible(a.id))[0].approvedAmount).toBe(100);
    expect((await events(c.id)).map((e) => [e.type, e.data])).toContainEqual(["visit.financial_status_changed", { visitId: a.id, from: "held", to: "approved" }]);
  });

  it("ask for evidence / not fixed at the report → the admin request-changes path (no corrective visit); the next report is verified again", async () => {
    const { c, a } = await newCase({ agreedPrice: { amount: 100, currency: "AWG" } });
    await report(c, a.id);
    const ev = await verify(a.id, { result: "request_evidence", evidenceItems: ["Photo of the drain, call me +297 555 0123"], actor: pam });
    expect(ev.status).toBe(200);
    expect(ev.body).toMatchObject({ result: "request_evidence", changesRequested: true });
    expect(ev.body.case.stage).toBe("in_progress");
    let v = await visit(a.id);
    expect(v.status).toBe("changes_requested");
    expect(v.changesRequestedNotes).toContain("Lucha asks for more evidence: Photo of the drain");
    expect(v.changesRequestedNotes).not.toContain("555 0123");
    expect(await visitsOf(c.id)).toHaveLength(1);
    const rc = (await db.select().from(directAssignmentAuditTable).where(eq(directAssignmentAuditTable.assignmentId, a.id))).filter((x) => x.action === "request_changes");
    expect(rc.map((x) => [x.actor, x.actorRole])).toEqual([["lucha:u-pam Pam", "org_api"]]);
    expect((await pool.query("SELECT 1 FROM notifications WHERE recipient_type = 'provider' AND recipient_id = $1 AND event_key LIKE $2", [PROV, `direct:${a.id}:changes_requested:%`])).rowCount).toBe(1);
    const asked = (await events(c.id, "verification.evidence_requested"))[0];
    expect(asked.data).toMatchObject({ visitId: a.id, by: "Pam", stage: "work_reported", changesRequested: true });
    expect(JSON.stringify(asked.data)).not.toContain("555 0123");
    expect((await actions(c.id))[0]).toMatchObject({ status: "resolved", outcome: "evidence_requested" });
    expect((await adminNote(`org-api:changes-by-lucha:${a.id}:%`))[0].body).toContain("nothing to do");

    // The provider reports again: a new verification request for the new report.
    await new Promise((r) => setTimeout(r, 5));
    await report(c, a.id);
    expect(await events(c.id, "verification.requested")).toHaveLength(2);
    expect((await actions(c.id)).filter((x) => x.status === "open")).toHaveLength(1);
    const nf = await verify(a.id, { result: "not_fixed", reason: "Still slow. Guest: +297 555 0123", actor: pam });
    expect(nf.status).toBe(200);
    expect(nf.body).toMatchObject({ result: "not_fixed", changesRequested: true });
    expect(nf.body.correctiveVisitId).toBeUndefined();
    v = await visit(a.id);
    expect(v).toMatchObject({ status: "changes_requested", orgVerification: null });
    expect(v.changesRequestedNotes).toContain("Lucha says the work is not fixed: Still slow.");
    expect(v.changesRequestedNotes).not.toContain("555 0123");
    expect(await visitsOf(c.id)).toHaveLength(1);
    expect((await events(c.id, "verification.not_fixed"))[0].data).toMatchObject({ visitId: a.id, correctiveVisitId: null, stage: "work_reported", changesRequested: true });
    expect(await eligible(a.id)).toEqual([]);

    // A third report; "fixed" now approves it (the earlier answers never count for a newer report).
    await new Promise((r) => setTimeout(r, 5));
    await report(c, a.id, NONE);
    expect((await verify(a.id, { result: "confirm", actor: pam })).body.approval).toEqual({ approved: true, waitingFor: [] });
    expect((await visit(a.id)).status).toBe("admin_approved");
  });

  it("not fixed after a Hasi admin approved by hand → today's corrective visit", async () => {
    const { c, a } = await newCase({ agreedPrice: { amount: 100, currency: "AWG" } });
    await report(c, a.id);
    const byAdmin = await admin(`/api/admin/direct/assignments/${a.id}/approve`);
    expect(byAdmin.status).toBe(200);
    await syncCase(await fresh(c.id));
    expect((await fresh(c.id)).syncState).toMatchObject({ stage: "verifying" });
    // The admin approved it by hand (agreed price + materials) without Lucha's price confirmation: the admin
    // path is unchanged; the price is no longer shown as to confirm, and its staff action ends.
    const after = await call("get", `/api/v1/org/cases/${c.id}`);
    expect([after.body.priceToConfirm, after.body.financialStatus]).toEqual([null, "approved"]);
    await staffActionTick(new Date(), { orgId: ORG });
    expect((await priceActions(c.id)).map((x) => [x.status, x.outcome])).toEqual([["resolved", "not_needed"]]);
    // The verification asked at the report stays the one open action (no second one).
    expect((await actions(c.id)).map((x) => x.status)).toEqual(["open"]);
    expect(await events(c.id, "verification.requested")).toHaveLength(1);

    const r = await verify(a.id, { result: "not_fixed", reason: "Still leaking", actor: pam });
    expect(r.status).toBe(200);
    const corr = await visit(r.body.correctiveVisitId);
    expect(corr).toMatchObject({ caseId: c.id, visitKind: "corrective", followsAssignmentId: a.id, status: "draft", labourPrice: null });
    expect(await visit(a.id)).toMatchObject({ status: "admin_approved", orgVerification: "not_fixed", adminApprovedAmount: 115 });
    expect((await eligible(a.id))[0].approvedAmount).toBe(115);
    expect((await actions(c.id))[0]).toMatchObject({ status: "resolved", outcome: "not_fixed" });
  });

  it("admin approve / request changes without a request body answer as before (404), not 500", async () => {
    const auth = `Bearer ${signToken({ sub: `hoa-admin-${tag}`, role: "admin", email: ADMIN_EMAIL }, 300)}`;
    for (const step of ["approve", "request-changes"]) {
      const r = await request(app).post(`/api/admin/direct/assignments/nope-${tag}/${step}`).set("Authorization", auth);
      expect([step, r.status]).toEqual([step, 404]);
    }
  });

  describe("invoice-line disputes settled by Lucha", () => {
    let lineId = "", invoiceId = "", caseId = "", visitId = "";
    beforeAll(async () => {
      const { c, a } = await newCase({ agreedPrice: { amount: 100, currency: "AWG" } });
      caseId = c.id; visitId = a.id;
      await setVisit(a.id, { status: "invoiced", adminApprovedAmount: 110, completionSubmittedAt: new Date(), completionFinalAmount: 100, completionBreakdownJson: JSON.stringify([{ label: "Pipe", amount: 10 }]) });
      invoiceId = `hoa-inv-${tag}`;
      await db.insert(directInvoicesTable).values({ id: invoiceId, providerId: PROV, clientOrgId: ORG, invoiceNumber: `RP-${tag}`, billingPeriod: "2026-10", status: "finalized", invoiceDate: "2026-10-24", subtotal: 110, totalAmount: 110, currency: "AWG" });
      await db.insert(directEligibleJobsTable).values({ id: `hoa-ej-${tag}`, assignmentId: a.id, providerId: PROV, clientOrgId: ORG, approvedAmount: 110, billingPeriod: "2026-10", invoicedAt: new Date(), invoiceId });
      lineId = `hoa-line-${tag}`;
      await db.insert(directInvoiceJobsTable).values({ id: lineId, invoiceId, eligibleJobId: `hoa-ej-${tag}`, assignmentId: a.id, approvedAmount: 110 });
      await syncCase(await fresh(c.id));
    });

    it("the manager resolves it with a note (agent 403, other organization 404); financialStatus leaves disputed; no amount changes", async () => {
      const disputed = await call("post", `/api/v1/org/invoice-lines/${lineId}/dispute`, { reason: "Pipe was ours", actor: vera });
      expect(disputed.status).toBe(200);
      expect((await adminNote(`org-api:line-dispute:${visitId}:%`))[0].body).toContain("nothing to do");
      await syncCase(await fresh(caseId));
      expect((await call("get", `/api/v1/org/cases/${caseId}`)).body.financialStatus).toBe("disputed");

      const path = `/api/v1/org/invoice-lines/${lineId}/dispute/resolve`;
      expect((await call("post", path, { actor: pam })).body.error).toBe("invalid");                       // note required
      expect((await call("post", path, { note: "ok" })).body.error).toBe("invalid");                       // actor required
      const agent = await call("post", path, { note: "Settled", actor: vera });
      expect([agent.status, agent.body.error]).toEqual([403, "forbidden"]);
      const other = await call("post", path, { note: "Settled", actor: pam }, "other");
      expect([other.status, other.body.error]).toEqual([404, "not_found"]);
      expect((await call("post", `/api/v1/org/invoice-lines/nope-${tag}/dispute/resolve`, { note: "x", actor: pam })).status).toBe(404);

      const ok = await call("post", path, { note: "Provider agreed the pipe was ours; credit next month. ops@example.com", actor: pam });
      expect(ok.status).toBe(200);
      expect(ok.body).toMatchObject({ lineId, disputed: false });
      expect(ok.body.note).not.toContain("ops@example.com");
      expect(ok.body.case.financialStatus).toBe("invoiced");
      const audit = (await db.select().from(directAssignmentAuditTable).where(eq(directAssignmentAuditTable.assignmentId, visitId)))
        .filter((x) => x.action === "org_invoice_line_dispute_resolved");
      expect(audit.map((x) => [x.actor, x.actorRole])).toEqual([["lucha:u-pam Pam", "org_api"]]);
      expect(audit[0].description).toContain("Organization (Pam) resolved the organization's dispute on invoice");
      const trail = (await events(caseId)).map((e) => [e.type, e.data]);
      expect(trail).toContainEqual(["visit.financial_status_changed", { visitId, from: "disputed", to: "invoiced" }]);
      expect(trail.find(([t]) => t === "invoice_line.dispute_resolved")?.[1]).toMatchObject({ lineId, invoiceId, by: "Pam" });
      expect((await adminNote(`org-api:line-dispute-resolved:${visitId}:%`))[0].body).toContain("nothing to do");
      const inv = await call("get", `/api/v1/org/invoices/${invoiceId}`);
      expect(inv.body.lines[0]).toMatchObject({ disputed: false, total: 110 });
      expect(inv.body.total.amount).toBe(110);
      expect((await db.select().from(directInvoiceJobsTable).where(eq(directInvoiceJobsTable.id, lineId)))[0].approvedAmount).toBe(110);
      const again = await call("post", path, { note: "again", actor: olga });
      expect([again.status, again.body.error]).toEqual([409, "conflict"]);
    });

    it("switch off: Lucha cannot resolve (422 rule), the bell asks the admin as before", async () => {
      await setHandsOff(false);
      expect((await call("post", `/api/v1/org/invoice-lines/${lineId}/dispute`, { reason: "Still wrong", actor: pam })).status).toBe(200);
      const notes = await adminNote(`org-api:line-dispute:${visitId}:%`);
      expect(notes.some((x) => x.body.includes("Resolve it with a corrected invoice or a credit note"))).toBe(true);
      const r = await call("post", `/api/v1/org/invoice-lines/${lineId}/dispute/resolve`, { note: "Settled", actor: pam });
      expect([r.status, r.body.error]).toEqual([422, "rule"]);
      expect((await call("get", `/api/v1/org/cases/${caseId}`)).body.financialStatus).toBe("disputed");
    });
  });
});
