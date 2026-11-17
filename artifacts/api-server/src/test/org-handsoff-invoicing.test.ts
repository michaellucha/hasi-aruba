/**
 * Hands-off monthly invoices (Michael, 17 Nov 2026, part 3): on the 24th (Aruba time) Hasi issues each
 * provider's invoice for a hands-off organization through the admin Create + Finalize code, emails it to
 * the provider only (copy to Hasi's admin address), and tells Lucha (invoice.issued / emailed /
 * delivery_failed). Flagged and cancelled work waits for a later run; a provider without an email or whose
 * PDFs fail is skipped whole, with a notice, and retried a bounded number of times. Other organizations
 * are untouched.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { MockInstance } from "vitest";
import request from "supertest";
import { and, eq, inArray } from "drizzle-orm";
import { db, pool } from "@workspace/db";
import {
  directAssignmentsTable, directCaseEventsTable, directCasesTable, directClientOrganizationsTable, directEligibleJobsTable,
  directInvoiceJobsTable, directInvoiceRunsTable, directInvoicesTable, directJobReceiptsTable, providerAccountsTable,
  providerInvoiceTemplatesTable, providerProfilesTable,
} from "@workspace/db/schema";
import app from "../app.js";
import { signToken } from "../lib/auth.js";
import { ObjectStorageService } from "../lib/objectStorage.js";
import { handsOffInvoiceTick, invoiceRunWindow, setInvoiceEmailSenderForTests } from "../lib/orgHandsOffInvoicing.js";
import { syncCase } from "../lib/orgCaseSync.js";
import type { EmailAttachment, SendEmailResult } from "../lib/email.js";

const tag = Math.random().toString(36).slice(2, 10);
const ORG = `hoi-org-${tag}`, OTHER = `hoi-other-${tag}`;
const ORG_FINANCE = `finance-${tag}@lucha.test.invalid`, OTHER_FINANCE = `finance-other-${tag}@test.invalid`;
const PA = `hoi-pa-${tag}`, PB = `hoi-pb-${tag}`, PN = `hoi-pn-${tag}`;
const ACCT_B = `hoi-acct-b-${tag}`;
const EMAIL_A = `${PA}@test.invalid`, EMAIL_B = `${PB}@test.invalid`;
const ADMIN_COPY = `hoi-admin-copy-${tag}@test.invalid`;
const CASE1 = `cs_hoi1${tag}`, CASE_X = `cs_hoix${tag}`, CASE2 = `cs_hoi2${tag}`;

const DEC = new Date("2026-12-24T11:00:00Z");   // 07:00 Aruba time on the 24th
const JAN = new Date("2027-01-24T11:00:00Z");
const FEB = new Date("2027-02-24T11:00:00Z");
const min = (d: Date, m: number) => new Date(d.getTime() + m * 60_000);
const BEFORE_DEC = new Date("2026-12-20T15:00:00Z");
const AFTER_DEC_CUTOFF = new Date("2026-12-24T05:00:00Z"); // 01:00 Aruba time on the 24th: next run
const BREAKDOWN = JSON.stringify([{ label: "Pipe", amount: 15 }]);

type Sent = { to: string; subject: string; html: string; attachments?: EmailAttachment[]; idempotencyKey?: string };
const sent: Sent[] = [];
let failTo: string | null = null;
const fakeSender = async (o: Sent): Promise<SendEmailResult> => {
  if (failTo && o.to === failTo) return { status: "failed", outboxId: o.idempotencyKey ?? "x", resendMessageId: null, senderAddress: "test", errorMessage: "mailbox unavailable" };
  sent.push(o);
  return { status: "sent", outboxId: o.idempotencyKey ?? "x", resendMessageId: "re_test", senderAddress: "test", errorMessage: null };
};

let n = 0;
/** An approved Direct job with its eligible job, as the admin approval leaves it. */
async function job(org: string, provider: string, o: { eligibleAt?: Date; caseId?: string; flagged?: boolean; amount?: number; receipt?: number } = {}) {
  const id = `hoi-job-${tag}-${++n}`;
  const amount = o.amount ?? 100;
  await db.insert(directAssignmentsTable).values({
    id, assignmentNumber: `HD-HOI${tag}${n}`, clientOrgId: org, assignmentType: "direct", status: "admin_approved", assignedProviderId: provider,
    propertyName: "Villa Safir", title: "Fix sink", description: "Fix the sink", labourPrice: amount, createdBy: "hoi@test.invalid",
    completionFinalAmount: amount, completionBreakdownJson: BREAKDOWN, completionDate: "2026-12-18", completionDescription: "Cleared the drain",
    completionSubmittedAt: BEFORE_DEC, adminApprovedAt: o.eligibleAt ?? BEFORE_DEC, caseId: o.caseId ?? null,
    orgVerification: o.caseId ? "confirmed" : null, orgVerifiedAt: o.caseId ? BEFORE_DEC : null,
    chargeFlaggedAt: o.flagged ? BEFORE_DEC : null, chargeFlagReason: o.flagged ? "Too high" : null,
  });
  const ej = `hoi-ej-${tag}-${n}`;
  await db.insert(directEligibleJobsTable).values({
    id: ej, assignmentId: id, providerId: provider, clientOrgId: org, approvedAmount: amount, billingPeriod: "2026-12", eligibleAt: o.eligibleAt ?? BEFORE_DEC,
  });
  if (o.receipt) {
    await db.insert(directJobReceiptsTable).values({
      id: `hoi-rc-${tag}-${n}`, assignmentId: id, supplier: "Ace Hardware", amountLocal: o.receipt, currency: "AWG", storageKey: `/objects/hoi-receipt-${n}`, mimeType: "application/pdf",
    });
  }
  return { id, ej };
}

const invoicesOf = (org: string, provider?: string) => db.select().from(directInvoicesTable)
  .where(and(eq(directInvoicesTable.clientOrgId, org), ...(provider ? [eq(directInvoicesTable.providerId, provider)] : [])))
  .orderBy(directInvoicesTable.createdAt);
const linesOf = async (invoiceId: string) => (await db.select().from(directInvoiceJobsTable).where(eq(directInvoiceJobsTable.invoiceId, invoiceId))).map((l) => l.assignmentId).sort();
const runOf = async (provider: string, period: string) => (await db.select().from(directInvoiceRunsTable)
  .where(and(eq(directInvoiceRunsTable.clientOrgId, ORG), eq(directInvoiceRunsTable.providerId, provider), eq(directInvoiceRunsTable.period, period))))[0];
const events = async (caseId: string, type?: string) => db.select().from(directCaseEventsTable)
  .where(and(eq(directCaseEventsTable.caseId, caseId), ...(type ? [eq(directCaseEventsTable.type, type)] : []))).orderBy(directCaseEventsTable.sequence);
const adminNote = async (like: string) => (await pool.query("SELECT title, body FROM notifications WHERE recipient_type = 'admin' AND event_key LIKE $1", [like])).rows as { title: string; body: string }[];
const freshCase = async (id: string) => (await db.select().from(directCasesTable).where(eq(directCasesTable.id, id)))[0];
const tick = (now: Date, org = ORG) => handsOffInvoiceTick(now, { orgId: org });
const admin = { authorization: `Bearer ${signToken({ sub: `hoi-admin-${tag}`, role: "admin", email: `hoi-admin-${tag}@test.invalid` }, 300)}` };

const env = { ADMIN_EMAIL: process.env.ADMIN_EMAIL, MAX: process.env.HANDS_OFF_INVOICE_MAX_ATTEMPTS };
let save: MockInstance<ObjectStorageService["saveBufferAsPrivateObject"]>;
const jobs: Record<string, { id: string; ej: string }> = {};

describe("hands-off monthly invoices (the 24th, without a Hasi admin)", () => {
  beforeAll(async () => {
    process.env.ADMIN_EMAIL = ADMIN_COPY;
    process.env.HANDS_OFF_INVOICE_MAX_ATTEMPTS = "3";
    setInvoiceEmailSenderForTests(fakeSender);
    save = vi.spyOn(ObjectStorageService.prototype, "saveBufferAsPrivateObject").mockImplementation(async (_b, sub) => `/objects/${sub}`);
    vi.spyOn(ObjectStorageService.prototype, "getObjectEntityFile").mockImplementation(async (key) => ({
      download: async () => [Buffer.from(`%PDF-1.4 ${key}`)], delete: async () => undefined,
    }) as never);

    await db.insert(directClientOrganizationsTable).values([
      { id: ORG, name: "Lucha Hands-off Invoices", financeEmail: ORG_FINANCE, handsOff: true },
      { id: OTHER, name: "Other Org", financeEmail: OTHER_FINANCE },
    ]);
    await db.insert(providerAccountsTable).values({ id: ACCT_B, email: EMAIL_B, preferredLanguage: "es" });
    await db.insert(providerProfilesTable).values([
      { id: PA, displayName: "Ruiz Plumbing", email: EMAIL_A, status: "active", hasDirectApproved: true },
      { id: PB, displayName: "Mark's Cooling", accountId: ACCT_B, status: "active", hasDirectApproved: true },
      { id: PN, displayName: "No Mail Electric", email: null, status: "active", hasDirectApproved: true },
    ]);
    for (const p of [PA, PB, PN]) {
      await db.insert(providerInvoiceTemplatesTable).values({
        id: p, providerId: p, kvkNumber: "K-123", bankAccountNumber: "NL00TEST", accountHolderName: "Test Holder", invoicePrefix: "HOI",
      });
    }
    for (const [id, cancelled] of [[CASE1, false], [CASE_X, true], [CASE2, false]] as const) {
      await db.insert(directCasesTable).values({
        id, orgId: ORG, luchaCaseId: `wo-${id}`, externalPropertyId: "ext-1", trade: "plumbing", area: "noord", urgency: "routine",
        reportedAt: BEFORE_DEC, cancelledAt: cancelled ? BEFORE_DEC : null,
      });
    }
    jobs.a1 = await job(ORG, PA, { caseId: CASE1, amount: 100, receipt: 12.5 });
    jobs.a2 = await job(ORG, PA, { amount: 250 });
    jobs.flagged = await job(ORG, PA, { flagged: true, amount: 80 });
    jobs.cancelled = await job(ORG, PA, { caseId: CASE_X, amount: 60 });
    jobs.late = await job(ORG, PA, { eligibleAt: AFTER_DEC_CUTOFF, amount: 40 });
    jobs.b1 = await job(ORG, PB, { amount: 175 });
    jobs.n1 = await job(ORG, PN, { amount: 90 });
    // The same work as a1 + a2 for an organization that is not hands-off: built by an admin below.
    jobs.o1 = await job(OTHER, PA, { amount: 100, receipt: 12.5 });
    jobs.o2 = await job(OTHER, PA, { amount: 250 });
  });

  afterAll(async () => {
    setInvoiceEmailSenderForTests();
    vi.restoreAllMocks();
    if (env.ADMIN_EMAIL === undefined) delete process.env.ADMIN_EMAIL; else process.env.ADMIN_EMAIL = env.ADMIN_EMAIL;
    if (env.MAX === undefined) delete process.env.HANDS_OFF_INVOICE_MAX_ATTEMPTS; else process.env.HANDS_OFF_INVOICE_MAX_ATTEMPTS = env.MAX;
    const orgs = [ORG, OTHER];
    const assignmentIds = (await db.select({ id: directAssignmentsTable.id }).from(directAssignmentsTable).where(inArray(directAssignmentsTable.clientOrgId, orgs))).map((r) => r.id);
    const invoiceIds = (await db.select({ id: directInvoicesTable.id }).from(directInvoicesTable).where(inArray(directInvoicesTable.clientOrgId, orgs))).map((r) => r.id);
    await pool.query("DELETE FROM direct_invoice_runs WHERE client_org_id = ANY($1)", [orgs]).catch(() => {});
    await pool.query("DELETE FROM notifications WHERE event_key LIKE ANY($1)", [[`%${ORG}%`, `%${OTHER}%`, ...assignmentIds.map((a) => `%${a}%`)]]).catch(() => {});
    if (invoiceIds.length) {
      await pool.query("DELETE FROM audit_logs WHERE entity_id = ANY($1)", [invoiceIds]).catch(() => {});
      await db.delete(directInvoiceJobsTable).where(inArray(directInvoiceJobsTable.invoiceId, invoiceIds)).catch(() => {});
    }
    if (assignmentIds.length) {
      for (const t of ["direct_job_receipts", "direct_proof_tokens", "direct_assignment_audit"]) {
        await pool.query(`DELETE FROM ${t} WHERE assignment_id = ANY($1)`, [assignmentIds]).catch(() => {});
      }
    }
    await db.delete(directEligibleJobsTable).where(inArray(directEligibleJobsTable.clientOrgId, orgs)).catch(() => {});
    if (invoiceIds.length) await db.delete(directInvoicesTable).where(inArray(directInvoicesTable.id, invoiceIds)).catch(() => {});
    await pool.query("DELETE FROM direct_case_events WHERE case_id = ANY($1)", [[CASE1, CASE_X, CASE2]]).catch(() => {});
    if (assignmentIds.length) await db.delete(directAssignmentsTable).where(inArray(directAssignmentsTable.id, assignmentIds)).catch(() => {});
    await pool.query("DELETE FROM direct_cases WHERE org_id = ANY($1)", [orgs]).catch(() => {});
    await pool.query("DELETE FROM invoice_sequence WHERE id = ANY($1)", [[PA, PB, PN]]).catch(() => {});
    await db.delete(providerInvoiceTemplatesTable).where(inArray(providerInvoiceTemplatesTable.providerId, [PA, PB, PN])).catch(() => {});
    await db.delete(providerProfilesTable).where(inArray(providerProfilesTable.id, [PA, PB, PN])).catch(() => {});
    await db.delete(providerAccountsTable).where(eq(providerAccountsTable.id, ACCT_B)).catch(() => {});
    await db.delete(directClientOrganizationsTable).where(inArray(directClientOrganizationsTable.id, orgs)).catch(() => {});
  });

  it("runs on the 24th only (Aruba time, from 06:00); the cutoff is 00:00 Aruba time that day", async () => {
    expect(invoiceRunWindow(new Date("2026-12-24T03:59:00Z"))).toBeNull();   // 23:59 on the 23rd in Aruba
    expect(invoiceRunWindow(new Date("2026-12-24T09:59:00Z"))).toBeNull();   // 05:59 on the 24th
    expect(invoiceRunWindow(new Date("2026-12-24T10:00:00Z"))).toEqual({ period: "2026-12", invoiceDate: "2026-12-24", cutoff: new Date("2026-12-24T04:00:00Z") });
    expect(invoiceRunWindow(new Date("2026-12-25T03:59:00Z"))?.period).toBe("2026-12"); // 23:59 on the 24th
    expect(invoiceRunWindow(new Date("2026-12-25T04:00:00Z"))).toBeNull();   // the 25th
    for (const day of [new Date("2026-12-23T15:00:00Z"), new Date("2026-12-25T15:00:00Z"), new Date("2026-12-01T15:00:00Z")]) {
      expect(await tick(day)).toEqual({ issued: 0, emailed: 0, skipped: 0 });
    }
    expect(await invoicesOf(ORG)).toEqual([]);
    expect(sent).toEqual([]);
  });

  it("an organization without hands-off is untouched", async () => {
    expect(await tick(DEC, OTHER)).toEqual({ issued: 0, emailed: 0, skipped: 0 });
    expect(await invoicesOf(OTHER)).toEqual([]);
    expect((await pool.query("SELECT 1 FROM direct_invoice_runs WHERE client_org_id = $1", [OTHER])).rowCount).toBe(0);
  });

  it("two instances at once issue each provider's invoice once; a later pass adds nothing", async () => {
    await syncCase(await freshCase(CASE1)); // Lucha knows the visit as approved
    await Promise.all([tick(DEC), tick(DEC)]);
    await tick(min(DEC, 5));
    const a = await invoicesOf(ORG, PA);
    const b = await invoicesOf(ORG, PB);
    expect(a).toHaveLength(1);
    expect(b).toHaveLength(1);
    expect(await invoicesOf(ORG, PN)).toEqual([]);
    expect(a[0]).toMatchObject({ status: "finalized", invoiceNumber: "HOI-0001", billingPeriod: "2026-12", invoiceDate: "2026-12-24", currency: "AWG" });
    expect(a[0].pdfStorageKey).toMatch(/^\/objects\/direct-invoices\//);
    expect(a[0].proofOfWorkPdfStorageKey).toMatch(/^\/objects\/direct-invoices\//);
    expect(JSON.parse(a[0].snapshotInvoiceDetailsJson ?? "{}")).toMatchObject({ kvkNumber: "K-123", bankAccountNumber: "NL00TEST" });
    // Flagged, cancelled-case and after-cutoff work is left out.
    expect(await linesOf(a[0].id)).toEqual([jobs.a1.id, jobs.a2.id].sort());
    expect(await linesOf(b[0].id)).toEqual([jobs.b1.id]);
    const visits = await db.select().from(directAssignmentsTable).where(inArray(directAssignmentsTable.id, [jobs.a1.id, jobs.a2.id, jobs.flagged.id, jobs.cancelled.id, jobs.late.id]));
    expect(Object.fromEntries(visits.map((v) => [v.id, v.status]))).toEqual({
      [jobs.a1.id]: "invoiced", [jobs.a2.id]: "invoiced", [jobs.flagged.id]: "admin_approved", [jobs.cancelled.id]: "admin_approved", [jobs.late.id]: "admin_approved",
    });
    // Exactly one provider email per issued invoice, even with two instances.
    expect(sent.filter((m) => m.to === EMAIL_A)).toHaveLength(1);
    expect(sent.filter((m) => m.to === EMAIL_B)).toHaveLength(1);
    expect((await runOf(PA, "2026-12"))).toMatchObject({ status: "done", invoiceId: a[0].id, attempts: 1, emailAttempts: 1 });
  });

  it("the amounts are exactly those of an invoice a Hasi admin builds for the same work", async () => {
    const created = await request(app).post("/api/admin/direct/invoices").set(admin).send({ providerId: PA, clientOrgId: OTHER });
    expect(created.status).toBe(201);
    expect((await request(app).post(`/api/admin/direct/invoices/${created.body.id}/finalize`).set(admin).send({})).status).toBe(202);
    let adminInv = (await invoicesOf(OTHER, PA))[0];
    for (let i = 0; i < 100 && adminInv.status !== "finalized"; i++) {
      await new Promise((r) => setTimeout(r, 50));
      adminInv = (await invoicesOf(OTHER, PA))[0];
    }
    expect(adminInv.status).toBe("finalized");
    const auto = (await invoicesOf(ORG, PA))[0];
    expect({ subtotal: auto.subtotal, taxAmount: auto.taxAmount, totalAmount: auto.totalAmount, currency: auto.currency, invoiceType: auto.invoiceType })
      .toEqual({ subtotal: adminInv.subtotal, taxAmount: adminInv.taxAmount, totalAmount: adminInv.totalAmount, currency: adminInv.currency, invoiceType: adminInv.invoiceType });
    expect(auto.totalAmount).toBe(362.5); // 100 + 250 approved, plus the 12.50 receipt
    const amounts = async (id: string) => (await db.select().from(directInvoiceJobsTable).where(eq(directInvoiceJobsTable.invoiceId, id))).map((l) => l.approvedAmount).sort();
    expect(await amounts(auto.id)).toEqual(await amounts(adminInv.id));
    // The provider's one counter: the admin's invoice got the next number.
    expect(adminInv.invoiceNumber).toBe("HOI-0002");
  });

  it("emails the provider only (their language, both PDFs), with a copy to Hasi's admin address; never the organization's finance address", async () => {
    const a = (await invoicesOf(ORG, PA))[0], b = (await invoicesOf(ORG, PB))[0];
    const toA = sent.find((m) => m.to === EMAIL_A)!;
    expect(toA.subject).toBe(`Your invoice ${a.invoiceNumber} for Lucha Hands-off Invoices is ready to send`);
    expect(toA.html).toContain("Please send the invoice to Lucha Hands-off Invoices yourself");
    expect(toA.html).toContain("AWG 362.50");
    expect(toA.attachments?.map((x) => x.filename)).toEqual([`Invoice-${a.invoiceNumber}.pdf`, `Work-report-${a.invoiceNumber}.pdf`]);
    expect(Buffer.from(toA.attachments![0].content, "base64").toString()).toContain(a.pdfStorageKey!);
    const toB = sent.find((m) => m.to === EMAIL_B)!;
    expect(toB.subject).toBe(`Tu factura ${b.invoiceNumber} para Lucha Hands-off Invoices está lista para enviar`);
    const copies = sent.filter((m) => m.to === ADMIN_COPY);
    expect(copies.map((m) => m.subject).sort()).toEqual([`Copy: ${toA.subject}`, `Copy: ${toB.subject}`].sort());
    expect(copies[0].attachments).toHaveLength(2);
    expect(sent.map((m) => m.to)).not.toContain(ORG_FINANCE);
    expect(sent.map((m) => m.to)).not.toContain(OTHER_FINANCE);
    expect(new Set(sent.map((m) => m.to))).toEqual(new Set([EMAIL_A, EMAIL_B, ADMIN_COPY]));
  });

  it("tells Lucha: invoice.issued and invoice.emailed on the case, and the visit's money moves to invoiced", async () => {
    const a = (await invoicesOf(ORG, PA))[0];
    const data = { invoiceId: a.id, number: a.invoiceNumber, period: "2026-12", total: { amount: 362.5, currency: "AWG" }, providerDisplayName: "Ruiz Plumbing" };
    expect((await events(CASE1, "invoice.issued")).map((e) => e.data)).toEqual([data]);
    expect((await events(CASE1, "invoice.emailed")).map((e) => e.data)).toEqual([{ ...data, to: "provider" }]);
    expect(await events(CASE1, "invoice.delivery_failed")).toEqual([]);
    await syncCase(await freshCase(CASE1));
    expect((await events(CASE1, "visit.financial_status_changed")).map((e) => e.data))
      .toContainEqual({ visitId: jobs.a1.id, from: "approved", to: "invoiced" });
    // The cancelled case got nothing.
    expect(await events(CASE_X, "invoice.issued")).toEqual([]);
  });

  it("a provider without an email is skipped with a notice, retried (bounded), then the run is summed up once", async () => {
    expect(await runOf(PN, "2026-12")).toMatchObject({ status: "pending", attempts: 1, lastError: "the provider has no email address in Hasi", invoiceId: null });
    const skip = await adminNote(`hands-off-invoice:${ORG}:${PN}:2026-12:skip:no_email`);
    expect(skip).toHaveLength(1);
    expect(skip[0].body).toContain("No Mail Electric's 2026-12 invoice for Lucha Hands-off Invoices was not issued: the provider has no email address in Hasi");
    expect(skip[0].body).toContain("try 1 of 3");
    // No summary while a provider is still being tried.
    expect(await adminNote(`hands-off-invoices:${ORG}:2026-12`)).toEqual([]);
    await tick(min(DEC, 10));                         // too soon to try again
    expect((await runOf(PN, "2026-12")).attempts).toBe(1);
    await tick(min(DEC, 31));
    expect((await runOf(PN, "2026-12")).attempts).toBe(2);
    await tick(min(DEC, 62));
    expect(await runOf(PN, "2026-12")).toMatchObject({ status: "gave_up", attempts: 3 });
    await tick(min(DEC, 93));
    expect((await runOf(PN, "2026-12")).attempts).toBe(3);
    expect(await invoicesOf(ORG, PN)).toEqual([]);
    const summary = await adminNote(`hands-off-invoices:${ORG}:2026-12`);
    expect(summary).toHaveLength(1);
    expect(summary[0].title).toBe("Lucha invoices 2026-12");
    expect(summary[0].body).toContain("Hasi issued 2 invoices for Lucha Hands-off Invoices (2026-12)");
    expect(summary[0].body).toContain("HOI-0001 · Ruiz Plumbing · AWG 362.50 · emailed to the provider");
    expect(summary[0].body).toContain("No Mail Electric: not issued (the provider has no email address in Hasi)");
    expect(summary[0].body).toContain("Nothing to do here.");
    expect(sent.filter((m) => m.to === ORG_FINANCE)).toEqual([]);
  });

  it("flagged and cancelled work is left out and picked up by the next month's run once cleared", async () => {
    await db.update(directAssignmentsTable).set({ chargeFlaggedAt: null, chargeFlagReason: null }).where(eq(directAssignmentsTable.id, jobs.flagged.id));
    await db.update(directCasesTable).set({ cancelledAt: null }).where(eq(directCasesTable.id, CASE_X));
    await db.update(providerProfilesTable).set({ email: `${PN}@test.invalid` }).where(eq(providerProfilesTable.id, PN));
    await tick(min(DEC, 180)); // the same day: December's run is settled
    expect(await invoicesOf(ORG, PA)).toHaveLength(1);
    await tick(JAN);
    const a = await invoicesOf(ORG, PA);
    expect(a).toHaveLength(2);
    expect(a[1]).toMatchObject({ status: "finalized", billingPeriod: "2027-01", invoiceDate: "2027-01-24", invoiceNumber: "HOI-0003" });
    expect(await linesOf(a[1].id)).toEqual([jobs.flagged.id, jobs.cancelled.id, jobs.late.id].sort());
    expect((await events(CASE_X, "invoice.issued")).map((e) => (e.data as { number: string }).number)).toEqual(["HOI-0003"]);
    const pn = await invoicesOf(ORG, PN);
    expect(pn).toHaveLength(1);
    expect(pn[0].billingPeriod).toBe("2027-01");
    expect(sent.filter((m) => m.to === `${PN}@test.invalid`)).toHaveLength(1);
  });

  it("a PDF failure issues nothing (no draft left), and an email that keeps failing is reported as delivery_failed", async () => {
    const b2 = await job(ORG, PB, { caseId: CASE2, eligibleAt: new Date("2027-02-10T12:00:00Z"), amount: 300 });
    save.mockImplementation(async () => { throw new Error("storage down"); });
    await tick(FEB);
    expect(await invoicesOf(ORG, PB)).toHaveLength(1); // only December's
    expect(await linesOf((await invoicesOf(ORG, PB))[0].id)).toEqual([jobs.b1.id]);
    const run = await runOf(PB, "2027-02");
    expect(run).toMatchObject({ status: "pending", attempts: 1 });
    expect(run.lastError).toContain("the invoice could not be finalized (Could not store the invoice PDFs");
    expect((await db.select().from(directAssignmentsTable).where(eq(directAssignmentsTable.id, b2.id)))[0].status).toBe("admin_approved");
    expect(await adminNote(`hands-off-invoice:${ORG}:${PB}:2027-02:skip:finalize`)).toHaveLength(1);
    expect(await events(CASE2, "invoice.issued")).toEqual([]);

    save.mockImplementation(async (_b, sub) => `/objects/${sub}`);
    failTo = EMAIL_B;
    await tick(min(FEB, 31));
    const feb = (await invoicesOf(ORG, PB))[1];
    expect(feb).toMatchObject({ status: "finalized", billingPeriod: "2027-02" });
    expect(await linesOf(feb.id)).toEqual([b2.id]);
    expect(await runOf(PB, "2027-02")).toMatchObject({ status: "issued", emailAttempts: 1, emailedAt: null });
    expect((await events(CASE2, "invoice.issued")).length).toBe(1);
    await tick(min(FEB, 62));
    await tick(min(FEB, 93));
    expect(await runOf(PB, "2027-02")).toMatchObject({ status: "gave_up", emailAttempts: 3, emailedAt: null });
    expect((await events(CASE2, "invoice.delivery_failed")).map((e) => e.data)).toEqual([{
      invoiceId: feb.id, number: feb.invoiceNumber, period: "2027-02", total: { amount: 300, currency: "AWG" }, providerDisplayName: "Mark's Cooling",
      to: "provider", reason: "provider_email_failed",
    }]);
    expect(await events(CASE2, "invoice.emailed")).toEqual([]);
    const summary = await adminNote(`hands-off-invoices:${ORG}:2027-02`);
    expect(summary).toHaveLength(1);
    expect(summary[0].body).toContain(`${feb.invoiceNumber} · Mark's Cooling · AWG 300.00 · NOT emailed to the provider`);
    failTo = null;
  });
});
